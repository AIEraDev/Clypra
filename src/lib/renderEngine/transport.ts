/**
 * transport.ts — Tauri IPC transport layer for the Render Engine
 *
 * Responsibilities:
 *   1. Epoch registry — tracks which epochId is active per clipId
 *   2. RGBA → ImageBitmap conversion (SAB fast-path or copy-path)
 *   3. requestRenderArtifacts — single timestamp, epoch-gated delivery
 *   4. requestBatchArtifacts  — concurrent multi-timestamp, epoch-gated
 *   5. requestProgressiveTiers — L0 fast-paint → target tier upgrade sequence
 *
 * All artifact delivery is silently dropped when the epoch has become stale.
 */

import { invoke, Channel } from "@tauri-apps/api/core";
import { SpatialTier, SPATIAL_TIER_DIMS, normalizeSpatialTier } from "./types";
import type { RenderEpochId } from "./types";
import { generateId } from "@/lib/utils/id";
import { isTauriRuntime, renderNativeFrame } from "@/lib/platform/tauri";
import {
  DEFAULT_NATIVE_COLOR_POLICY,
  frameIndexToNativeTime,
  secondsToNativeTime,
  NATIVE_CORE_CONTRACT_VERSION,
} from "@/lib/platform/nativeCore";
import { recordFirstArtifactLatency } from "./filmstripMetrics";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";
import { dlog } from "@/lib/devLog";

// ─── SAB Detection ────────────────────────────────────────────────────────────

/**
 * True when SharedArrayBuffer is available and cross-origin-isolated.
 * Evaluated once at module load so it's toggleable via vi.stubGlobal in tests.
 */
export const SAB_SUPPORTED: boolean = (() => {
  try {
    return (
      typeof crossOriginIsolated !== "undefined" &&
      crossOriginIsolated === true &&
      typeof SharedArrayBuffer !== "undefined"
    );
  } catch {
    return false;
  }
})();

// ─── Spatial Tier Label Conversion ────────────────────────────────────────────

/**
 * Convert SpatialTier enum to Rust-compatible string label.
 * L0 → "l0", L1 → "l1", L2 → "l2", L3 → "l3"
 */
function spatialTierToLabel(tier: SpatialTier): string {
  return `l${tier}`;
}

export { normalizeSpatialTier };

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Backend RenderArtifact - raw RGBA data from Rust.
 *
 * This is the BACKEND representation received from Tauri commands.
 * Must be converted to frontend RenderArtifact (with ImageBitmap) before use.
 *
 * Conversion: rgbaToImageBitmap() creates ImageBitmap from rgba_data.
 *
 * CRITICAL: Field names are snake_case to match Rust serde serialization.
 * See: src-tauri/src/thumbnail_engine/pyramid.rs RenderArtifact struct
 */
export interface BackendRenderArtifact {
  frame_id: string;
  content_hash: string;
  spatial_tier: SpatialTier | string;
  /** RGBA bytes — length must equal width * height * 4 */
  rgba_data: number[] | Uint8ClampedArray | ArrayBuffer | Uint8Array;
  width: number;
  height: number;
  timestamp_ms: number;
  /** Optional: present when epoch is embedded in the response */
  epoch_id?: string;
  source?: string;
}

/**
 * Frontend-ready artifact: RGBA decoded into an ImageBitmap,
 * stamped with the requesting epoch for downstream validation.
 */
export interface TransportArtifact {
  frameId: string;
  contentHash: string;
  spatialTier: SpatialTier;
  bitmap: ImageBitmap;
  width: number;
  height: number;
  timestampMs: number;
  epochId: RenderEpochId;
  // Optional source identifier for debugging / test assertions
  source?: string;
  /** Native request latency before the RGBA payload reaches the WebView. */
  nativeRequestMs?: number;
  /** Browser-side RGBA → ImageBitmap conversion latency. */
  bitmapCreationMs?: number;
  /** Time spent waiting in the per-video coalescing scheduler. */
  queueWaitMs?: number;
}

/** Check if a TransportArtifact has a valid non-empty bitmap. */
export function isValidArtifact(
  artifact: TransportArtifact | null | undefined,
): boolean {
  if (!artifact) return false;
  if (!artifact.bitmap) return false;
  if (
    typeof artifact.bitmap.width !== "number" ||
    typeof artifact.bitmap.height !== "number"
  )
    return false;
  return artifact.bitmap.width > 0 && artifact.bitmap.height > 0;
}

// ─── Epoch Registry ───────────────────────────────────────────────────────────

/**
 * Maps clipId → currently active epochId.
 * Used to gate artifact delivery: any artifact arriving after the epoch has
 * changed is silently dropped.
 */
// Export type for tests

const _activeEpochs = new Map<string, RenderEpochId>();

/** Register (or replace) the active epoch for a clip. */
export function registerActiveEpoch(
  clipId: string,
  epochId: RenderEpochId,
): void {
  const prev = _activeEpochs.get(clipId);
  _activeEpochs.set(clipId, epochId);
}

/** Unregister the active epoch when a clip is unmounted. */
export function unregisterActiveEpoch(clipId: string): void {
  _activeEpochs.delete(clipId);
}

/**
 * Returns true if the given epochId is still the active epoch.
 * When clipId is provided, validates strictly for that clip (prevents cross-clip stale artifacts).
 * Without clipId, checks if ANY clip holds this epoch (backward compat).
 */
export function isEpochStillValid(
  epochId: RenderEpochId,
  clipId?: string,
): boolean {
  if (epochId === ("epoch-preload" as RenderEpochId)) {
    return true;
  }
  if (clipId) {
    const active = _activeEpochs.get(clipId);
    if (!active) return true;
    return active === epochId;
  }
  for (const active of _activeEpochs.values()) {
    if (active === epochId) return true;
  }
  return false;
}

// ─── RGBA → ImageBitmap ───────────────────────────────────────────────────────

/**
 * Convert raw RGBA bytes to an ImageBitmap.
 *
 * Fast zero-copy path for Uint8ClampedArray, ArrayBuffer, and TypedArrays;
 * single-allocation fallback for numeric array payloads.
 */
async function rgbaToImageBitmap(
  rgba: number[] | Uint8ClampedArray | ArrayBuffer | Uint8Array,
  width: number,
  height: number,
  _tileKey?: string,
): Promise<ImageBitmap> {
  const clamped =
    rgba instanceof Uint8ClampedArray
      ? rgba
      : rgba instanceof ArrayBuffer
      ? new Uint8ClampedArray(rgba)
      : ArrayBuffer.isView(rgba)
      ? new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength)
      : new Uint8ClampedArray(rgba);

  const imageData = new ImageData(clamped, width, height);
  return createImageBitmap(imageData);
}

// ─── requestRenderArtifacts ───────────────────────────────────────────────────

export interface RequestRenderArtifactsOptions {
  videoPath: string;
  timestampMs: number;
  spatialTiers: SpatialTier[];
  epochId: RenderEpochId;
  clipId: string;
  onArtifact: (artifact: TransportArtifact) => void;
  onComplete?: () => void;
  onError?: (err: unknown) => void;
}

export interface RequestNativeFilmstripArtifactsOptions {
  videoPath: string;
  timestampsMs: number[];
  spatialTier: SpatialTier;
  epochId: RenderEpochId;
  clipId: string;
  onArtifact: (artifact: TransportArtifact) => void;
  onComplete?: () => void;
  /** Native P0 work cooperatively stopped this batch before all tiles arrived. */
  onInterrupted?: () => void;
  onError?: (err: unknown) => void;
  concurrency?: number;
  /** Higher numbers run before background preload/prefetch. Default 10. */
  priority?: number;
}

/**
 * Native-core filmstrip transport. Filmstrip tiles use the same versioned
 * FrameRequest and native decode/color path as paused program frames. The
 * existing epoch/cache ownership remains in FilmstripCache; this function is
 * only an IPC adapter and never owns a bitmap after delivery.
 */
export function requestNativeFilmstripArtifacts(
  opts: RequestNativeFilmstripArtifactsOptions,
): () => void {
  const {
    videoPath,
    timestampsMs,
    spatialTier,
    epochId,
    clipId,
    onArtifact,
    onComplete,
    onError,
    concurrency = 3,
  } = opts;
  const [width, height] = SPATIAL_TIER_DIMS[spatialTier];
  let cancelled = false;
  let nextIndex = 0;
  let active = 0;
  let completed = 0;
  const total = timestampsMs.length;

  const cancel = () => {
    cancelled = true;
  };

  if (total === 0) {
    onComplete?.();
    return cancel;
  }

  const dispatch = () => {
    // Filmstrip tiles are background decoration but share the hardware decode
    // and GPU queues with program playback. Yield them while transport runs
    // so a long tile decode cannot create an A/V pacing spike.
    if (getPlaybackClock().state === "playing") {
      if (!cancelled) window.setTimeout(dispatch, 100);
      return;
    }
    while (
      !cancelled &&
      active < Math.max(1, concurrency) &&
      nextIndex < total
    ) {
      const timestampMs = Math.max(0, Math.round(timestampsMs[nextIndex++]));
      active++;
      const seconds = timestampMs / 1000;
      const frameIndex = Math.max(0, Math.round(seconds * 30));
      const projectRevision = `${clipId}:${epochId}`;
      const request = {
        contractVersion: NATIVE_CORE_CONTRACT_VERSION,
        requestId: `filmstrip:${projectRevision}:${timestampMs}:${spatialTier}`,
        frameTime: frameIndexToNativeTime(frameIndex, 30),
        project: {
          schemaVersion: 1,
          projectRevision,
          canvasWidth: width,
          canvasHeight: height,
          clearColor: [0, 0, 0, 1] as [number, number, number, number],
          videoLayers: [
            {
              assetId: clipId,
              videoPath,
              sourceTime: secondsToNativeTime(seconds, frameIndex),
              x: 0,
              y: 0,
              width,
              height,
              rotation: 0,
              opacity: 1,
              zIndex: 0,
              blendMode: "normal",
            },
          ],
        },
        outputWidth: width,
        outputHeight: height,
        quality: "full" as const,
        colorPolicy: DEFAULT_NATIVE_COLOR_POLICY,
        renderGraphVersion: 1,
      };

      const tileStart = performance.now();
      renderNativeFrame(request)
        .then(async (rgba) => {
          const decodeMs = performance.now() - tileStart;
          if (cancelled || !isEpochStillValid(epochId, clipId)) return;
          const bitmapStartedAt = performance.now();
          const bitmap = await rgbaToImageBitmap(
            rgba,
            width,
            height,
            `${clipId}:${timestampMs}`,
          );
          if (cancelled || !isEpochStillValid(epochId, clipId)) {
            bitmap.close();
            return;
          }
          onArtifact({
            frameId: request.requestId,
            contentHash: request.requestId,
            spatialTier,
            bitmap,
            width,
            height,
            timestampMs,
            epochId,
            source: "native-core",
            nativeRequestMs: decodeMs,
            bitmapCreationMs: performance.now() - bitmapStartedAt,
          });
        })
        .catch((error) => {
          console.error(
            `[Transport ❌] Failed to decode tile at ${(timestampMs / 1000).toFixed(2)}s for clip "${clipId}":`,
            error,
          );
          if (!cancelled) onError?.(error);
        })
        .finally(() => {
          active--;
          completed++;
          if (completed >= total) {
            if (!cancelled) onComplete?.();
          } else {
            dispatch();
          }
        });
    }
  };

  dispatch();
  return cancel;
}

const DEFAULT_FILMSTRIP_BATCH_PRIORITY = 10;

interface FilmstripBatchSubscriber {
  clipId: string;
  epochId: RenderEpochId;
  spatialTier: SpatialTier;
  timestamps: Set<number>;
  receivedTimestamps: Set<number>;
  cacheChecked: boolean;
  priority: number;
  queuedAt: number;
  cancelled: boolean;
  onArtifact: (artifact: TransportArtifact) => void;
  onComplete?: () => void;
  onInterrupted?: () => void;
  onError?: (err: unknown) => void;
}

interface VideoFilmstripLane {
  inFlight: {
    token: symbol;
    timestamps: Set<number>;
    spatialTier: SpatialTier;
    clipIds: Set<string>;
    subscribers: FilmstripBatchSubscriber[];
    cancelFn?: () => void;
    playbackSafe: boolean;
  } | null;
  queued: FilmstripBatchSubscriber[];
}

const filmstripLanes = new Map<string, VideoFilmstripLane>();

function getFilmstripLane(videoPath: string): VideoFilmstripLane {
  let lane = filmstripLanes.get(videoPath);
  if (!lane) {
    lane = { inFlight: null, queued: [] };
    filmstripLanes.set(videoPath, lane);
  }
  return lane;
}

function timestampWanted(timestamps: Set<number>, ts: number): boolean {
  if (timestamps.has(ts)) return true;
  for (const requested of timestamps) {
    if (Math.abs(requested - ts) <= 25) return true;
  }
  return false;
}

async function fanOutFilmstripArtifact(
  subscribers: FilmstripBatchSubscriber[],
  artifact: TransportArtifact,
  dispatchedAt: number,
): Promise<void> {
  const artifactTier = normalizeSpatialTier(artifact.spatialTier);
  const targets = subscribers.filter(
    (sub) =>
      !sub.cancelled &&
      normalizeSpatialTier(sub.spatialTier) === artifactTier &&
      isEpochStillValid(sub.epochId, sub.clipId) &&
      timestampWanted(sub.timestamps, artifact.timestampMs),
  );

  for (let i = 0; i < targets.length; i++) {
    const payload = {
      ...(i === targets.length - 1
        ? artifact
        : { ...artifact, bitmap: await createImageBitmap(artifact.bitmap) }),
      // Queue residence ends when this native batch is dispatched. Measuring
      // until the artifact arrives duplicates nativeRequestMs and makes the
      // total-to-visible span report roughly twice the actual elapsed time.
      queueWaitMs: Math.max(0, dispatchedAt - targets[i].queuedAt),
    };
    targets[i].onArtifact(payload);
  }
  if (targets.length === 0) {
    try {
      artifact.bitmap.close();
    } catch {
      // Bitmap may already be closed.
    }
  }
}

const PLAYBACK_MICRO_BATCH_SIZE = 3;
const PLAYBACK_MICRO_BATCH_COOLDOWN_MS = 180;
const PLAYBACK_VISIBLE_PRIORITY_FLOOR = 10;
const PLAYBACK_SINGLE_SHARD_PRIORITY = 5;

export interface PlaybackFilmstripPolicyInput {
  isPlaying: boolean;
  isSeeking: boolean;
  playbackSpeed: number;
  priority: number;
  cacheChecked: boolean;
}

export type PlaybackFilmstripStrategy =
  | { mode: "full" }
  | { mode: "cache-only" }
  | { mode: "micro-batch"; maxTiles: number; priority: number; cooldownMs: number }
  | { mode: "defer"; delayMs: number };

/**
 * Tier 1 + Health-Gated Tier 2 filmstrip playback policy:
 * - Paused: full immediate batch decode.
 * - Playing + seeking: defer so P0 seek has 100% decoder priority.
 * - Playing + un-checked batch: Tier 1 zero-decode cache/Atlas-only pass (<5ms).
 * - Playing + cache misses on visible viewport at normal speed: Tier 2 single-shard
 *   micro-batches (3 tiles + 180ms cooldown) so new clips stream gently without A/V drift.
 * - Playing + overscan prefetch or high-speed shuttle: defer until pause.
 */
export function resolvePlaybackFilmstripStrategy(
  input: PlaybackFilmstripPolicyInput,
): PlaybackFilmstripStrategy {
  if (!input.isPlaying) return { mode: "full" };
  // Tier 1 (cache/Atlas-only) does zero video decoding (<5ms) so it can serve
  // cached tiles immediately even while a playback seek is settling.
  if (!input.cacheChecked) return { mode: "cache-only" };
  if (input.isSeeking) return { mode: "defer", delayMs: 100 };
  if (
    input.priority >= PLAYBACK_VISIBLE_PRIORITY_FLOOR &&
    Math.abs(input.playbackSpeed) <= 1.5
  ) {
    return {
      mode: "micro-batch",
      maxTiles: PLAYBACK_MICRO_BATCH_SIZE,
      priority: PLAYBACK_SINGLE_SHARD_PRIORITY,
      cooldownMs: PLAYBACK_MICRO_BATCH_COOLDOWN_MS,
    };
  }
  return { mode: "defer", delayMs: 120 };
}

function pumpFilmstripLane(videoPath: string): void {
  const lane = getFilmstripLane(videoPath);
  const clock = getPlaybackClock();
  const isPlaying = clock.state === "playing";

  if (lane.inFlight) {
    // If playback just started while a large paused multi-shard batch is in
    // flight, preempt it and re-queue its remaining undelivered timestamps so
    // Tier 1 (cache-only) and Tier 2 (single-shard micro-batch) can take over.
    if (isPlaying && !lane.inFlight.playbackSafe) {
      lane.inFlight.cancelFn?.();
      for (const sub of lane.inFlight.subscribers) {
        if (!sub.cancelled) lane.queued.push(sub);
      }
      lane.inFlight = null;
    } else if (isPlaying && clock.isSeeking) {
      lane.inFlight.cancelFn?.();
      for (const sub of lane.inFlight.subscribers) {
        if (!sub.cancelled) lane.queued.push(sub);
      }
      lane.inFlight = null;
      if (lane.queued.some((sub) => !sub.cancelled)) {
        window.setTimeout(() => pumpFilmstripLane(videoPath), 100);
      }
      return;
    } else {
      // If all subscribers in the current in-flight batch have cancelled (e.g. user scrolled/zoomed away),
      // preempt it immediately so queued requests for the new viewport start without waiting.
      const allCancelled = lane.inFlight.subscribers.every(
        (sub) => sub.cancelled,
      );
      const inFlightPriority = Math.max(
        ...lane.inFlight.subscribers.map((sub) => sub.priority),
        0,
      );
      const maxQueuedPriority = Math.max(
        ...lane.queued
          .filter((sub) => !sub.cancelled)
          .map((sub) => sub.priority),
        0,
      );
      const shouldPreemptForHighPriority =
        maxQueuedPriority >= 10 && inFlightPriority <= 3;

      if (allCancelled || shouldPreemptForHighPriority) {
        lane.inFlight.cancelFn?.();
        if (shouldPreemptForHighPriority) {
          for (const sub of lane.inFlight.subscribers) {
            if (!sub.cancelled) {
              lane.queued.push(sub);
            }
          }
        }
        lane.inFlight = null;
      } else {
        return;
      }
    }
  }

  lane.queued = lane.queued.filter((sub) => !sub.cancelled);
  if (lane.queued.length === 0) {
    filmstripLanes.delete(videoPath);
    return;
  }

  const preferredPriority = Math.max(...lane.queued.map((sub) => sub.priority));
  const preferredTier = Math.max(
    ...lane.queued
      .filter((sub) => sub.priority === preferredPriority)
      .map((sub) => sub.spatialTier),
  ) as SpatialTier;

  const runNow: FilmstripBatchSubscriber[] = [];
  const defer: FilmstripBatchSubscriber[] = [];
  for (const sub of lane.queued) {
    if (
      sub.spatialTier === preferredTier &&
      sub.priority === preferredPriority
    ) {
      runNow.push(sub);
    } else {
      defer.push(sub);
    }
  }

  const allCacheChecked = runNow.every((sub) => sub.cacheChecked);
  const strategy = resolvePlaybackFilmstripStrategy({
    isPlaying,
    isSeeking: clock.isSeeking,
    playbackSpeed: clock.speed,
    priority: preferredPriority,
    cacheChecked: allCacheChecked,
  });

  if (strategy.mode === "defer") {
    window.setTimeout(() => pumpFilmstripLane(videoPath), strategy.delayMs);
    return;
  }

  lane.queued = defer;

  const remainingTimestamps = Array.from(
    new Set(
      runNow.flatMap((sub) =>
        Array.from(sub.timestamps).filter(
          (ts) => !sub.receivedTimestamps.has(ts),
        ),
      ),
    ),
  ).sort((a, b) => a - b);

  if (remainingTimestamps.length === 0) {
    for (const sub of runNow) {
      if (!sub.cancelled) sub.onComplete?.();
    }
    pumpFilmstripLane(videoPath);
    return;
  }

  const isCacheOnlyPass = strategy.mode === "cache-only";
  const isMicroBatch = strategy.mode === "micro-batch";
  const timestamps = isMicroBatch
    ? remainingTimestamps.slice(0, strategy.maxTiles)
    : remainingTimestamps;
  const effectivePriority = isMicroBatch ? strategy.priority : preferredPriority;
  const playbackSafe = isCacheOnlyPass || isMicroBatch;
  if (isCacheOnlyPass) {
    for (const sub of runNow) sub.cacheChecked = true;
  }
  if (isPlaying) {
    dlog.info("preview", "filmstrip.playback_dispatch", {
      mode: strategy.mode,
      priority: preferredPriority,
      effectivePriority,
      tileCount: timestamps.length,
      remainingCount: remainingTimestamps.length,
      isSeeking: clock.isSeeking,
      speed: clock.speed,
    });
  }

  const batchToken = Symbol("batch");
  const dispatchedAt = performance.now();
  const cancelBatch = requestBatchRenderArtifacts({
    videoPath,
    timestampsMs: timestamps,
    spatialTiers: [preferredTier],
    epochId: runNow[0].epochId,
    clipId: runNow[0].clipId,
    priority: effectivePriority,
    cacheOnly: isCacheOnlyPass,
    onArtifact: (artifact) => {
      const roundedTs = Math.round(artifact.timestampMs);
      for (const sub of runNow) {
        if (sub.cancelled) continue;
        for (const requested of sub.timestamps) {
          if (Math.abs(requested - roundedTs) <= 25) {
            sub.receivedTimestamps.add(requested);
          }
        }
      }
      void fanOutFilmstripArtifact(runNow, artifact, dispatchedAt);
    },
    onComplete: (outcome) => {
      const current = getFilmstripLane(videoPath);
      const stillOwned = current.inFlight?.token === batchToken;
      if (stillOwned) {
        current.inFlight = null;
      }

      const hasMoreAfterSlice =
        isMicroBatch && remainingTimestamps.length > timestamps.length;
      const needsFollowUpDecode =
        (isCacheOnlyPass && outcome?.hasMissing) || hasMoreAfterSlice;

      if (needsFollowUpDecode) {
        const remainingSubs: FilmstripBatchSubscriber[] = [];
        for (const sub of runNow) {
          if (sub.cancelled) continue;
          const subHasRemaining = Array.from(sub.timestamps).some(
            (ts) => !sub.receivedTimestamps.has(ts),
          );
          if (subHasRemaining) {
            remainingSubs.push(sub);
          } else {
            sub.onComplete?.();
          }
        }
        if (remainingSubs.length > 0) {
          current.queued.push(...remainingSubs);
          const delayMs =
            isMicroBatch && getPlaybackClock().state === "playing"
              ? strategy.cooldownMs
              : 0;
          if (delayMs > 0) {
            window.setTimeout(() => pumpFilmstripLane(videoPath), delayMs);
          } else {
            pumpFilmstripLane(videoPath);
          }
          return;
        }
      } else {
        for (const sub of runNow) {
          if (!sub.cancelled) sub.onComplete?.();
        }
      }

      if (stillOwned) {
        pumpFilmstripLane(videoPath);
      }
    },
    onInterrupted: () => {
      for (const sub of runNow) {
        if (!sub.cancelled) sub.onInterrupted?.();
      }
      const current = getFilmstripLane(videoPath);
      if (current.inFlight?.token === batchToken) {
        current.inFlight = null;
        pumpFilmstripLane(videoPath);
      }
    },
    onError: (err) => {
      for (const sub of runNow) {
        if (!sub.cancelled) sub.onError?.(err);
      }
      const current = getFilmstripLane(videoPath);
      if (current.inFlight?.token === batchToken) {
        current.inFlight = null;
        pumpFilmstripLane(videoPath);
      }
    },
  });

  lane.inFlight = {
    token: batchToken,
    timestamps: new Set(timestamps),
    spatialTier: preferredTier,
    clipIds: new Set(runNow.map((sub) => sub.clipId)),
    subscribers: runNow,
    cancelFn: cancelBatch,
    playbackSafe,
  };
}

function enqueueFilmstripBatch(
  opts: RequestNativeFilmstripArtifactsOptions,
): () => void {
  const timestamps = opts.timestampsMs.map((t) => Math.round(t));
  const sub: FilmstripBatchSubscriber = {
    clipId: opts.clipId,
    epochId: opts.epochId,
    spatialTier: opts.spatialTier,
    timestamps: new Set(timestamps),
    receivedTimestamps: new Set<number>(),
    cacheChecked: false,
    priority: opts.priority ?? DEFAULT_FILMSTRIP_BATCH_PRIORITY,
    queuedAt: performance.now(),
    cancelled: false,
    onArtifact: opts.onArtifact,
    onComplete: opts.onComplete,
    onInterrupted: opts.onInterrupted,
    onError: opts.onError,
  };

  const lane = getFilmstripLane(opts.videoPath);
  if (
    lane.inFlight &&
    lane.inFlight.spatialTier === sub.spatialTier &&
    lane.inFlight.clipIds.has(sub.clipId) &&
    timestamps.every((t) => timestampWanted(lane.inFlight!.timestamps, t))
  ) {
    lane.inFlight.subscribers.push(sub);
    return () => {
      if (sub.cancelled) return;
      sub.cancelled = true;
      if (
        lane.inFlight &&
        lane.inFlight.subscribers.every((s) => s.cancelled)
      ) {
        lane.inFlight.cancelFn?.();
        lane.inFlight = null;
        pumpFilmstripLane(opts.videoPath);
      }
    };
  }

  lane.queued.push(sub);
  pumpFilmstripLane(opts.videoPath);
  return () => {
    if (sub.cancelled) return;
    sub.cancelled = true;
    lane.queued = lane.queued.filter((s) => !s.cancelled);
    if (lane.inFlight && lane.inFlight.subscribers.every((s) => s.cancelled)) {
      lane.inFlight.cancelFn?.();
      lane.inFlight = null;
      pumpFilmstripLane(opts.videoPath);
    }
  };
}

/** Test-only: drop coalesced native filmstrip batches between cases. */
export function resetFilmstripBatchSchedulerForTests(): void {
  filmstripLanes.clear();
}

/**
 * Runtime adapter for the migration boundary. Desktop Tauri is native-core
 * authoritative; frozen web/mobile adapters retain their existing transport
 * until those runtimes are intentionally revisited.
 */
export function requestFilmstripArtifacts(
  opts: RequestNativeFilmstripArtifactsOptions,
): () => void {
  if (isTauriRuntime()) {
    return enqueueFilmstripBatch(opts);
  }
  return requestProgressiveTiers({
    videoPath: opts.videoPath,
    timestampsMs: opts.timestampsMs,
    startTier: SpatialTier.L0,
    targetTier: opts.spatialTier,
    epochId: opts.epochId,
    clipId: opts.clipId,
    onArtifact: opts.onArtifact,
    onComplete: opts.onComplete,
    onError: opts.onError,
    concurrency: opts.concurrency,
  });
}

/**
 * Request render artifacts for a single timestamp from the Rust backend.
 * Returns a cancel() function — calling it prevents any further delivery
 * from this request even if artifacts are already in-flight.
 */
export function requestRenderArtifacts(
  opts: RequestRenderArtifactsOptions,
): () => void {
  const {
    videoPath,
    timestampMs,
    spatialTiers,
    epochId,
    clipId,
    onArtifact,
    onComplete,
    onError,
  } = opts;

  let cancelled = false;
  const cancel = () => {
    cancelled = true;
  };

  const channel = new Channel<BackendRenderArtifact>();
  channel.onmessage = async (raw) => {
    if (cancelled) return;
    if (!isEpochStillValid(epochId, clipId)) return;

    try {
      // Generate tile key for worker identification
      const tileKey = `${clipId}:${raw.spatial_tier}:${timestampMs}`;
      const bitmap = await rgbaToImageBitmap(
        raw.rgba_data,
        raw.width,
        raw.height,
        tileKey,
      );
      if (cancelled || !isEpochStillValid(epochId, clipId)) {
        bitmap.close();
        return;
      }
      onArtifact({
        frameId: raw.frame_id,
        contentHash: raw.content_hash,
        spatialTier: normalizeSpatialTier(raw.spatial_tier),
        bitmap,
        width: raw.width,
        height: raw.height,
        timestampMs: Math.round(timestampMs),
        epochId,
      });
    } catch (err) {
      onError?.(err);
    }
  };

  invoke("get_render_artifact", {
    videoPath,
    timestampMs: Math.round(timestampMs),
    spatialTiers: spatialTiers.map(spatialTierToLabel),
    effectGraphVersion: 0,
    onArtifact: channel,
  })
    .then(() => {
      if (!cancelled) onComplete?.();
    })
    .catch((err) => {
      if (!cancelled) onError?.(err);
    });

  return cancel;
}

// ─── checkCoarseBaselineCache ──────────────────────────────────────────────────

export interface CheckCoarseBaselineCacheOptions {
  videoPath: string;
  timestampsMs: number[];
  spatialTier: SpatialTier;
  onArtifact: (artifact: TransportArtifact) => void;
  onComplete?: () => void;
  onError?: (err: unknown) => void;
}

/**
 * Check which coarse baseline timestamps are already cached in Rust (TIER_CACHE or on-disk atlases).
 * Delivers warm artifacts instantly over the channel without triggering any FFmpeg decoding.
 */
export function checkCoarseBaselineCache(
  opts: CheckCoarseBaselineCacheOptions,
): () => void {
  const {
    videoPath,
    timestampsMs,
    spatialTier,
    onArtifact,
    onComplete,
    onError,
  } = opts;
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
  };

  if (!isTauriRuntime()) {
    onComplete?.();
    return cancel;
  }

  const channel = new Channel<BackendRenderArtifact>();
  channel.onmessage = async (raw) => {
    if (cancelled) return;
    try {
      const tileKey = `${videoPath}:${raw.spatial_tier}:${raw.timestamp_ms}`;
      const bitmap = await rgbaToImageBitmap(
        raw.rgba_data,
        raw.width,
        raw.height,
        tileKey,
      );
      if (cancelled) {
        bitmap.close();
        return;
      }
      onArtifact({
        frameId: raw.frame_id,
        contentHash: raw.content_hash,
        spatialTier: normalizeSpatialTier(raw.spatial_tier),
        bitmap,
        width: raw.width,
        height: raw.height,
        timestampMs: Math.round(raw.timestamp_ms),
        epochId: "epoch-preload" as RenderEpochId,
        source: "disk_cache",
      });
    } catch (err) {
      onError?.(err);
    }
  };

  invoke("check_coarse_baseline_cache", {
    videoPath,
    timestampsMs: timestampsMs.map((t) => Math.round(t)),
    spatialTier: spatialTierToLabel(spatialTier),
    effectGraphVersion: 1,
    onArtifact: channel,
  })
    .then(() => {
      if (!cancelled) onComplete?.();
    })
    .catch((err) => {
      if (!cancelled) onError?.(err);
    });

  return cancel;
}

// ─── requestBatchArtifacts ────────────────────────────────────────────────────

export interface RequestBatchArtifactsOptions {
  videoPath: string;
  timestampsMs: number[];
  spatialTiers: SpatialTier[];
  epochId: RenderEpochId;
  clipId: string;
  onArtifact: (artifact: TransportArtifact) => void;
  onComplete?: () => void;
  onError?: (err: unknown) => void;
  /** Max concurrent invoke calls. Default: 4 */
  concurrency?: number;
}

/**
 * Request artifacts for multiple timestamps concurrently, with a concurrency cap.
 * Returns a cancel() that stops all in-flight requests.
 */
export function requestBatchArtifacts(
  opts: RequestBatchArtifactsOptions,
): () => void {
  const {
    videoPath,
    timestampsMs,
    spatialTiers,
    epochId,
    clipId,
    onArtifact,
    onComplete,
    onError,
    concurrency = 4,
  } = opts;

  if (timestampsMs.length === 0) {
    onComplete?.();
    return () => {};
  }

  let cancelled = false;
  const cancels: Array<() => void> = [];
  const cancel = () => {
    cancelled = true;
    cancels.forEach((fn) => fn());
  };

  let completed = 0;
  const total = timestampsMs.length;

  const handleComplete = () => {
    completed++;
    if (completed >= total && !cancelled) {
      onComplete?.();
    }
  };

  // Dispatch with concurrency window using a simple queue
  const queue = [...timestampsMs];
  let active = 0;

  const dispatch = () => {
    while (active < concurrency && queue.length > 0 && !cancelled) {
      const ts = queue.shift()!;
      active++;
      const c = requestRenderArtifacts({
        videoPath,
        timestampMs: ts,
        spatialTiers,
        epochId,
        clipId,
        onArtifact,
        onComplete: () => {
          active--;
          handleComplete();
          dispatch(); // fill the slot
        },
        onError: (err) => {
          active--;
          onError?.(err);
          handleComplete();
          dispatch();
        },
      });
      cancels.push(c);
    }
  };

  dispatch();
  return cancel;
}

// ─── requestBatchRenderArtifacts ───────────────────────────────────────────────

export interface RequestBatchRenderArtifactsOptions {
  videoPath: string;
  timestampsMs: number[];
  spatialTiers: SpatialTier[];
  epochId: RenderEpochId;
  clipId: string;
  onArtifact: (artifact: TransportArtifact) => void;
  onComplete?: (outcome?: { hasMissing?: boolean }) => void;
  onInterrupted?: () => void;
  onError?: (err: unknown) => void;
  requestId?: string; // For tracing
  /** Native work priority: 10 visible viewport, 1 overscan/prefetch. */
  priority?: number;
  /** Tier 1 playback pass: return only Atlas/TIER_CACHE hits with 0ms decode. */
  cacheOnly?: boolean;
}

/**
 * Request artifacts for multiple timestamps in a single batch invoke.
 * Streams artifacts as they become available (cached first, then decoded).
 * Returns a cancel() that stops the entire batch request.
 */
export function requestBatchRenderArtifacts(
  opts: RequestBatchRenderArtifactsOptions,
): () => void {
  const {
    videoPath,
    timestampsMs,
    spatialTiers,
    epochId,
    clipId,
    onArtifact,
    onComplete,
    onInterrupted,
    onError,
    requestId,
    priority,
    cacheOnly,
  } = opts;

  const reqId = requestId || generateId("req");

  if (timestampsMs.length === 0) {
    onComplete?.();
    return () => {};
  }

  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    if (isTauriRuntime()) {
      invoke("cancel_render_artifacts_batch", { requestId: reqId }).catch(
        () => {},
      );
    }
  };

  const dispatchStartTime =
    typeof performance !== "undefined" ? performance.now() : 0;
  let firstArtifactRecorded = false;

  let artifactCount = 0;
  const channel = new Channel<BackendRenderArtifact>();
  channel.onmessage = async (raw) => {
    if (cancelled) return;
    if (!isEpochStillValid(epochId, clipId)) {
      return;
    }

    if (!firstArtifactRecorded && dispatchStartTime > 0) {
      firstArtifactRecorded = true;
      recordFirstArtifactLatency(
        raw.spatial_tier,
        performance.now() - dispatchStartTime,
      );
    }

    artifactCount++;

    try {
      const bitmapStartedAt = performance.now();
      const bitmap = await rgbaToImageBitmap(
        raw.rgba_data,
        raw.width,
        raw.height,
      );
      if (cancelled || !isEpochStillValid(epochId, clipId)) {
        bitmap.close();
        return;
      }
      onArtifact({
        frameId: raw.frame_id,
        contentHash: raw.content_hash,
        spatialTier: normalizeSpatialTier(raw.spatial_tier),
        bitmap,
        width: raw.width,
        height: raw.height,
        timestampMs: raw.timestamp_ms,
        epochId,
        source: raw.source,
        nativeRequestMs: performance.now() - dispatchStartTime,
        bitmapCreationMs: performance.now() - bitmapStartedAt,
      });
    } catch (err) {
      onError?.(err);
    }
  };

  invoke("get_render_artifacts_batch", {
    videoPath,
    timestampsMs: timestampsMs.map(Math.round),
    spatialTiers: spatialTiers.map(spatialTierToLabel),
    effectGraphVersion: 0,
    requestId: reqId,
    priority,
    cacheOnly: cacheOnly ?? false,
    onArtifact: channel,
  })
    .then((outcome) => {
      if (!cancelled) {
        const wasInterrupted =
          typeof outcome === "object" &&
          outcome !== null &&
          "cancelled" in outcome &&
          outcome.cancelled === true;
        const hasMissing =
          typeof outcome === "object" &&
          outcome !== null &&
          "hasMissing" in outcome &&
          outcome.hasMissing === true;
        if (wasInterrupted) {
          onInterrupted?.();
        } else {
          onComplete?.({ hasMissing });
        }
      }
    })
    .catch((err) => {
      if (!cancelled) {
        onError?.(err);
      }
    });

  return cancel;
}

// ─── requestProgressiveTiers ──────────────────────────────────────────────────

export interface RequestProgressiveTiersOptions {
  videoPath: string;
  timestampsMs: number[];
  /** First tier to request (always L0 for fast-paint). */
  startTier: SpatialTier;
  /** Final tier to converge to. */
  targetTier: SpatialTier;
  epochId: RenderEpochId;
  clipId: string;
  onArtifact: (artifact: TransportArtifact) => void;
  onComplete?: () => void;
  onError?: (err: unknown) => void;
  concurrency?: number;
  requestId?: string; // For tracing
}

// Export type for tests – alias to the request options interface
export type ProgressiveTierRequest = RequestProgressiveTiersOptions;

/**
 * Progressive tier upgrade: delivers startTier first (fast-paint), then
 * upgrades through each intermediate tier until targetTier.
 *
 * Each tier waits for the previous to complete before starting.
 * Epoch is re-validated before each tier batch begins.
 * Returns a cancel() that stops the entire sequence.
 */
export function requestProgressiveTiers(
  opts: RequestProgressiveTiersOptions,
): () => void {
  const {
    videoPath,
    timestampsMs,
    startTier,
    targetTier,
    epochId,
    clipId,
    onArtifact,
    onComplete,
    onError,
    concurrency,
    requestId,
  } = opts;

  let cancelled = false;
  let currentCancel: (() => void) | null = null;

  const cancel = () => {
    cancelled = true;
    currentCancel?.();
  };

  // Build the tier sequence: startTier → ... → targetTier (inclusive)
  const tiers: SpatialTier[] = [];
  for (let t = startTier; t <= targetTier; t++) {
    tiers.push(t as SpatialTier);
  }

  const runTier = (idx: number) => {
    if (cancelled || idx >= tiers.length) {
      if (!cancelled) onComplete?.();
      return;
    }

    const tier = tiers[idx];

    // Re-validate epoch before each tier batch
    if (!isEpochStillValid(epochId, clipId)) return;

    const [width, height] = SPATIAL_TIER_DIMS[tier];

    currentCancel = requestBatchRenderArtifacts({
      videoPath,
      timestampsMs,
      spatialTiers: [tier],
      epochId,
      clipId,
      onArtifact,
      onComplete: () => {
        if (!cancelled) runTier(idx + 1);
      },
      onError,
      requestId,
    });

    // Suppress unused variable warning — width/height used by Rust side via spatialTiers
    void width;
    void height;
  };

  runTier(0);
  return cancel;
}

// ─── Batch Coalescing Scheduler ─────────────────────────────────────────────────

/**
 * Simple batch coalescing scheduler for viewport requests.
 * Merges multiple requests for the same clip within a debounce window.
 * Prevents redundant requests during rapid scrolling/scrubbing.
 */
interface PendingRequest {
  clipId: string;
  timestampsMs: number[];
  epochId: RenderEpochId;
  spatialTiers: SpatialTier[];
  callbacks: Set<(artifact: TransportArtifact) => void>;
  completes: Set<() => void>;
  errors: Set<(err: unknown) => void>;
  cancelFns: Set<() => void>;
}

const pendingRequests = new Map<string, PendingRequest>();
let schedulerTimeout: ReturnType<typeof setTimeout> | null = null;
const COALESCE_WINDOW_MS = 50; // Debounce window for coalescing

/**
 * Schedule a batch request with coalescing.
 * Multiple requests for the same clip within the coalesce window are merged.
 */
export function scheduleCoalescedBatch(opts: {
  clipId: string;
  videoPath: string;
  timestampsMs: number[];
  epochId: RenderEpochId;
  spatialTiers: SpatialTier[];
  onArtifact: (artifact: TransportArtifact) => void;
  onComplete?: () => void;
  onError?: (err: unknown) => void;
}): () => void {
  const {
    clipId,
    videoPath,
    timestampsMs,
    epochId,
    spatialTiers,
    onArtifact,
    onComplete,
    onError,
  } = opts;

  // Get or create pending request for this clip
  let pending = pendingRequests.get(clipId);
  if (!pending) {
    pending = {
      clipId,
      timestampsMs: [],
      epochId,
      spatialTiers,
      callbacks: new Set(),
      completes: new Set(),
      errors: new Set(),
      cancelFns: new Set(),
    };
    pendingRequests.set(clipId, pending);
  }

  // Merge timestamps (deduplicate and sort)
  const mergedTimestamps = new Set([...pending.timestampsMs, ...timestampsMs]);
  pending.timestampsMs = Array.from(mergedTimestamps).sort((a, b) => a - b);
  pending.epochId = epochId; // Update to latest epoch
  pending.spatialTiers = spatialTiers; // Update to latest tiers
  pending.callbacks.add(onArtifact);
  if (onComplete) pending.completes.add(onComplete);
  if (onError) pending.errors.add(onError);

  // Cancel function for this specific request
  const cancel = () => {
    pending?.callbacks.delete(onArtifact);
    if (onComplete) pending?.completes.delete(onComplete);
    if (onError) pending?.errors.delete(onError);
  };
  pending.cancelFns.add(cancel);

  // Reset scheduler timeout
  if (schedulerTimeout) {
    clearTimeout(schedulerTimeout);
  }

  schedulerTimeout = setTimeout(() => {
    // Execute coalesced request
    for (const [clipId, pending] of pendingRequests.entries()) {
      const batchCancel = requestBatchRenderArtifacts({
        videoPath,
        timestampsMs: pending.timestampsMs,
        spatialTiers: pending.spatialTiers,
        epochId: pending.epochId,
        clipId,
        onArtifact: (artifact) => {
          // Distribute to all waiting callbacks
          for (const cb of pending.callbacks) {
            cb(artifact);
          }
        },
        onComplete: () => {
          // Call all complete callbacks
          for (const cb of pending.completes) {
            cb();
          }
        },
        onError: (err) => {
          // Call all error callbacks
          for (const cb of pending.errors) {
            cb(err);
          }
        },
      });

      // Store batch cancel for cleanup
      pending.cancelFns.add(batchCancel);
    }

    // Clear pending requests
    pendingRequests.clear();
    schedulerTimeout = null;
  }, COALESCE_WINDOW_MS);

  return cancel;
}
