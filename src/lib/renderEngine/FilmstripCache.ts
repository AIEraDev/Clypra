/**
 * Filmstrip Cache
 *
 * Owned by RenderEngine. NOT accessible from React.
 * Manages viewport-bounded thumbnail requests and bitmap lifecycle.
 *
 * Architecture:
 *   RenderEngine → FilmstripCache → Transport → Rust decoder
 *                                  ↓
 *                            RenderState.visibleArtifacts
 *
 * Ownership:
 *   - FilmstripCache OWNS all ImageBitmaps
 *   - Bitmaps closed on: epoch change, eviction, disposal
 *   - React components BORROW artifacts (read-only)
 *
 * Memory Management:
 *   - Hard budget (default 100MB)
 *   - LRU eviction by viewport update time
 *   - Automatic cleanup on clip invalidation
 *
 * RAF Batching (Anti-Rerender Storm):
 *   - Artifacts buffered in pendingArtifacts[]
 *   - Flushed once per frame via requestAnimationFrame
 *   - Single React rerender per clip per frame (not per artifact)
 *   - Professional NLE behavior: batch updates to prevent UI thrashing
 */

import { SpatialTier, VelocityState, type RenderEpochId } from "./types";
import {
  requestFilmstripArtifacts,
  checkCoarseBaselineCache,
  type TransportArtifact,
} from "./transport";
import { FilmstripTileCache } from "../filmstrip/FilmstripTileCache";
import { getCacheCoordinator } from "@/core/cache/cacheCoordinator";
import {
  generateViewportTileAddresses,
  FILMSTRIP_DENSITY_TIERS,
  type FilmstripTileAddress,
} from "../filmstrip/filmstripTiers";
import { timeToPixel, pixelToTime } from "../timeline/timelineViewport";
import { recordCacheApply } from "./filmstripMetrics";
import {
  filmstripTelemetry,
  type FilmstripSourceType,
  type FilmstripTierLabel,
} from "../filmstrip/filmstripTelemetry";

interface FilmstripCacheEntry {
  clipId: string;
  videoPath: string;
  epochId: RenderEpochId;
  artifacts: TransportArtifact[];
  cancelFn: (() => void) | null;
  lastViewportUpdate: number;
  memoryBytes: number;
  onUpdate: (artifacts: readonly TransportArtifact[]) => void;
  /** Current viewport tile addresses for this clip */
  tileAddresses: FilmstripTileAddress[];
  /** Current spatial tier */
  spatialTier: SpatialTier;
  /**
   * Derived key for media work. Presentation geometry deliberately does not
   * participate: the canvas can resize for every zoom animation frame without
   * requiring new thumbnails when the requested tile addresses are unchanged.
   */
  layoutKey: string;
  /** A P0 preview interrupted extraction; a later external viewport demand
   * may resume only the missing tiles. */
  requiresViewportRefresh: boolean;
  /** Missing tiles are deliberately held until the first Program Preview frame. */
  startupDeferred: boolean;
}

function computeFilmstripLayoutKey(options: {
  clipId: string;
  spatialTier: SpatialTier;
  epochId: RenderEpochId;
  clipStartTime: number;
  trimIn: number;
  trimOut: number;
  tileAddresses: readonly FilmstripTileAddress[];
}): string {
  const addrSig = options.tileAddresses
    .map((a) => `${a.zoomTier}:${Math.round(a.timestamp * 1000)}`)
    .join(",");
  return `${options.clipId}|${options.epochId}|${options.spatialTier}|${options.clipStartTime}|${options.trimIn}|${options.trimOut}|${addrSig}`;
}

interface PendingArtifact {
  clipId: string;
  artifact: TransportArtifact;
}

function isValidArtifact(artifact: TransportArtifact): boolean {
  return (
    !!artifact.bitmap && artifact.bitmap.width > 0 && artifact.bitmap.height > 0
  );
}

function sourceToTelemetrySource(source?: string): FilmstripSourceType {
  if (/disk|atlas/i.test(source ?? "")) return "disk_atlas";
  if (/memory|cache/i.test(source ?? "")) return "memory_tier";
  if (/fallback|pyramid/i.test(source ?? "")) return "pyramid_fallback";
  return "fresh_decode";
}

function spatialTierToTelemetryTier(tier: SpatialTier): FilmstripTierLabel {
  return `l${tier}` as FilmstripTierLabel;
}

interface ViewportFilmstripOptions {
  trimIn: number;
  trimOut: number;
  duration: number;
  clipStartTime: number;
  clipWidthPx: number;
  tileWidthPx: number;
  viewportScrollLeft: number;
  viewportWidth: number;
  pixelsPerSecond: number;
  overscanFactor: number;
}

/**
 * Generate timestamps for visible viewport only (not entire clip)
 *
 * Professional NLE behavior: Only decode what's visible + overscan.
 */
function generateViewportFilmstripTimestamps(
  options: ViewportFilmstripOptions,
): number[] {
  const {
    trimIn,
    trimOut,
    duration,
    clipStartTime,
    clipWidthPx,
    tileWidthPx,
    viewportScrollLeft,
    viewportWidth,
    pixelsPerSecond,
    overscanFactor,
  } = options;

  // Calculate visible time range
  const viewportStartPx = viewportScrollLeft;
  const viewportEndPx = viewportScrollLeft + viewportWidth;

  // Expand with overscan
  const overscanPx = (viewportWidth * (overscanFactor - 1)) / 2;
  const expandedStartPx = Math.max(0, viewportStartPx - overscanPx);
  const expandedEndPx = viewportEndPx + overscanPx;

  // Clip bounds in timeline space — use timeToPixel for rounded pixel-grid consistency.
  const clipStartPx = timeToPixel(clipStartTime, pixelsPerSecond);
  const clipEndPx = clipStartPx + clipWidthPx;

  // Check if clip is visible
  if (clipEndPx < expandedStartPx || clipStartPx > expandedEndPx) {
    return []; // Clip not in viewport
  }

  // Calculate visible portion of clip
  const visibleClipStartPx = Math.max(clipStartPx, expandedStartPx);
  const visibleClipEndPx = Math.min(clipEndPx, expandedEndPx);

  // Convert to clip-local time — use pixelToTime for canonical inverse.
  const visibleStartTime =
    pixelToTime(visibleClipStartPx - clipStartPx, pixelsPerSecond) + trimIn;
  const visibleEndTime =
    pixelToTime(visibleClipEndPx - clipStartPx, pixelsPerSecond) + trimIn;

  // Clamp to trim range
  const start = Math.max(trimIn, Math.min(visibleStartTime, trimOut));
  const end = Math.max(trimIn, Math.min(visibleEndTime, trimOut));

  if (end <= start) return [];

  // Generate timestamps for visible region
  const visibleWidthPx = visibleClipEndPx - visibleClipStartPx;
  const tileCount = Math.max(1, Math.ceil(visibleWidthPx / tileWidthPx));
  const span = end - start;

  const timestamps: number[] = [];
  for (let i = 0; i < tileCount; i++) {
    const ratio = (i + 0.5) / tileCount;
    const timestamp = start + span * ratio;
    timestamps.push(Math.min(Math.max(timestamp, 0), duration));
  }

  return timestamps;
}

/**
 * Get tile width for spatial tier
 */
function getTileWidthForTier(tier: SpatialTier): number {
  const widths: Record<SpatialTier, number> = {
    [SpatialTier.L0]: 48,
    [SpatialTier.L1]: 72,
    [SpatialTier.L2]: 96,
    [SpatialTier.L3]: 128,
  };
  return widths[tier] ?? 72;
}

interface FilmstripRequestOptions {
  clipId: string;
  videoPath: string;
  trimIn: number;
  trimOut: number;
  duration: number;
  clipStartTime: number;
  clipWidthPx: number;
  spatialTier: SpatialTier;
  epochId: RenderEpochId;
  viewportScrollLeft: number;
  viewportWidth: number;
  pixelsPerSecond: number;
  playheadTime?: number;
  onUpdate: (artifacts: readonly TransportArtifact[]) => void;
  /** Internal attribution retained when a wheel gesture is coalesced. */
  requestCause?: "viewport" | "zoom";
  /** Informs the demand coordinator that P0 preview work interrupted this batch. */
  onInterrupted?: () => void;
}

export class FilmstripCache {
  private entries = new Map<string, FilmstripCacheEntry>();
  private memoryBudgetBytes: number;
  private currentMemoryBytes: number = 0;

  // RAF batching to prevent rerender storms
  private pendingArtifacts: PendingArtifact[] = [];
  private rafId: number | null = null;

  /** Tile-addressable cache for zoom transitions and tile-level invalidation */
  private tileCache: FilmstripTileCache;

  /** Current velocity state — drives aggressive cheating behavior */
  private velocityState: VelocityState = VelocityState.Stable;

  /** Low-priority requests that populate only the shared tile cache. */
  private prefetchCancels = new Map<string, Set<() => void>>();
  /**
   * On a cold desktop project open, native thumbnail decode competes with the
   * first Program Preview frame for GPU/decoder initialization. Keep only the
   * newest request per clip until that frame has presented.
   */
  private nativePreviewReady = true;
  private startupDeferredRequests = new Map<string, FilmstripRequestOptions>();
  private startupDeferredPreloads = new Map<
    string,
    { videoPath: string; duration: number }
  >();

  constructor(memoryBudgetMB: number = 100) {
    this.memoryBudgetBytes = memoryBudgetMB * 1024 * 1024;
    this.tileCache = new FilmstripTileCache(memoryBudgetMB, (art) =>
      this.isArtifactActive(art),
    );
    getCacheCoordinator().register({
      name: "filmstrip-tile-cache",
      tier: "memory",
      lifespan: "session",
      getBytesUsed: () => this.tileCache.getBytesUsed(),
      trimTo: (t) => this.tileCache.trimTo(t),
      clear: () => this.tileCache.clear(),
    });
  }

  /** Expose the underlying FilmstripTileCache for fast zero-decode presentation fallbacks */
  get tileCacheInstance(): FilmstripTileCache {
    return this.tileCache;
  }

  /**
   * Returns true if the given artifact is currently referenced in active clip entries
   * or pending updates.
   */
  isArtifactActive(artifact: TransportArtifact): boolean {
    for (const entry of this.entries.values()) {
      if (entry.artifacts.includes(artifact)) {
        return true;
      }
    }
    for (const pending of this.pendingArtifacts) {
      if (pending.artifact === artifact) {
        return true;
      }
    }
    return false;
  }

  /**
   * Update velocity state from ISM (Interaction State Machine).
   * Called by RenderEngine on every scroll/zoom update.
   */
  setVelocityState(v: VelocityState): void {
    this.velocityState = v;
  }

  setNativePreviewReady(ready: boolean): void {
    if (this.nativePreviewReady === ready) return;
    this.nativePreviewReady = ready;
    if (!ready) return;

    const deferredRequests = [...this.startupDeferredRequests.values()];
    const deferredPreloads = [...this.startupDeferredPreloads.values()];
    this.startupDeferredRequests.clear();
    this.startupDeferredPreloads.clear();

    // Defer one turn: the native first-frame event is emitted on the render
    // worker; giving it this turn avoids immediately replacing its work with
    // a fan-out of thumbnail requests.
    setTimeout(() => {
      if (!this.nativePreviewReady) return;
      for (const options of deferredRequests) this.requestFilmstrip(options);
      for (const options of deferredPreloads)
        this.preloadAssetCoarseBaseline(options);
    }, 0);
  }

  /**
   * Present the last owned projection without creating decoder demand.
   * FilmstripDemandController uses this while an interaction is active.
   */
  publishRetained(
    clipId: string,
    onUpdate: (artifacts: readonly TransportArtifact[]) => void,
  ): void {
    const entry = this.entries.get(clipId);
    if (!entry) return;
    entry.lastViewportUpdate = Date.now();
    onUpdate([...entry.artifacts]);
  }

  private _cancelPrefetch(clipId: string): void {
    const cancels = this.prefetchCancels.get(clipId);
    if (!cancels) return;
    for (const cancel of cancels) cancel();
    this.prefetchCancels.delete(clipId);
  }

  /**
   * Decode a small neighborhood around the settled viewport into the tile
   * cache. These artifacts never update a live render entry, so prefetch
   * cannot replace committed pixels or create a fallback frame.
   */
  prefetchFilmstrip(options: {
    clipId: string;
    videoPath: string;
    trimIn: number;
    trimOut: number;
    duration: number;
    clipStartTime: number;
    clipWidthPx: number;
    spatialTier: SpatialTier;
    epochId: RenderEpochId;
    viewportScrollLeft: number;
    viewportWidth: number;
    pixelsPerSecond: number;
  }): void {
    if (!this.nativePreviewReady) return;
    this._cancelPrefetch(options.clipId);

    const tiers = [options.spatialTier - 1, options.spatialTier + 1].filter(
      (tier): tier is SpatialTier =>
        tier >= SpatialTier.L0 && tier <= SpatialTier.L3,
    );
    const requests: Array<{
      tier: SpatialTier;
      addresses: FilmstripTileAddress[];
    }> = [];
    const regionOffsets = [-1, 0, 1];

    for (const tier of tiers) {
      for (const regionOffset of regionOffsets) {
        const addresses = generateViewportTileAddresses({
          clipId: options.clipId,
          videoPath: options.videoPath,
          zoomTier: tier,
          trimIn: options.trimIn,
          trimOut: options.trimOut,
          clipStartTime: options.clipStartTime,
          clipWidthPx: options.clipWidthPx,
          viewportScrollLeft: Math.max(
            0,
            options.viewportScrollLeft + regionOffset * options.viewportWidth,
          ),
          viewportWidth: options.viewportWidth,
          pixelsPerSecond: options.pixelsPerSecond,
          overscanFactor: regionOffset === 0 ? 1.0 : 0.75,
          videoDuration: options.duration,
        }).filter((address) => !this.tileCache.hasTile(address));

        if (addresses.length > 0) requests.push({ tier, addresses });
      }
    }

    if (requests.length === 0) return;
    const cancels = new Set<() => void>();
    this.prefetchCancels.set(options.clipId, cancels);

    for (const { tier, addresses } of requests) {
      const cancel = requestFilmstripArtifacts({
        videoPath: options.videoPath,
        timestampsMs: addresses.map((address) =>
          Math.round(address.timestamp * 1000),
        ),
        spatialTier: tier,
        epochId: options.epochId,
        clipId: options.clipId,
        concurrency: 1,
        priority: 3,
        onArtifact: (artifact) => {
          if (
            !isValidArtifact(artifact) ||
            artifact.epochId !== options.epochId ||
            artifact.spatialTier !== tier
          ) {
            try {
              artifact.bitmap.close();
            } catch {}
            return;
          }
          const address = addresses.find(
            (candidate) =>
              Math.round(candidate.timestamp * 1000) ===
              Math.round(artifact.timestampMs),
          );
          if (!address) {
            try {
              artifact.bitmap.close();
            } catch {}
            return;
          }
          this.tileCache.setTile(address, artifact);
        },
        onError: () => {},
      });
      cancels.add(cancel);
    }
  }

  /**
   * Preload bounded asset-wide coarse baseline (≤300 tiles) across th  /**
   * Restore coarse baseline tiles from Rust in-memory tier cache or on-disk WebP atlases.
   * On project reopen or clip re-mount, this populates the FilmstripTileCache in <10ms
   * without triggering any FFmpeg decoding.
   */
  restoreCoarseBaselineFromDisk(options: {
    videoPath: string;
    duration: number;
    onComplete?: (restoredCount: number) => void;
  }): () => void {
    const { videoPath, duration, onComplete } = options;
    if (!videoPath || !duration || duration <= 0) {
      onComplete?.(0);
      return () => {};
    }

    const tier = SpatialTier.L0;
    const baseInterval = FILMSTRIP_DENSITY_TIERS[tier].thumbnailIntervalSeconds; // 5.0s
    const MAX_COARSE_TILES = 300;
    const multiplier = Math.max(
      1,
      Math.ceil(duration / (MAX_COARSE_TILES * baseInterval)),
    );
    const interval = baseInterval * multiplier;
    const tileCount = Math.ceil(duration / interval);

    const addresses: FilmstripTileAddress[] = [];
    for (let i = 0; i <= tileCount; i++) {
      const timestamp = Math.round(i * interval * 10000) / 10000;
      if (timestamp > duration) break;
      const address: FilmstripTileAddress = {
        clipId: videoPath,
        videoPath,
        zoomTier: tier,
        tileIndex: i * multiplier,
        timestamp,
      };
      if (!this.tileCache.hasTile(address)) {
        addresses.push(address);
      }
    }

    if (addresses.length === 0) {
      onComplete?.(0);
      return () => {};
    }

    let restoredCount = 0;
    return checkCoarseBaselineCache({
      videoPath,
      timestampsMs: addresses.map((a) => Math.round(a.timestamp * 1000)),
      spatialTier: tier,
      onArtifact: (artifact) => {
        if (!isValidArtifact(artifact)) {
          try {
            artifact.bitmap.close();
          } catch {}
          return;
        }
        const matchingAddr = addresses.find(
          (a) => Math.abs(a.timestamp * 1000 - artifact.timestampMs) < 1,
        );
        if (matchingAddr) {
          this.tileCache.setTile(matchingAddr, artifact);
          restoredCount++;
          // Re-use existing notification pipeline: notify any mounted clip referencing this videoPath
          for (const [activeClipId, entry] of this.entries) {
            if (entry.videoPath === videoPath) {
              this.scheduleArtifactUpdate(activeClipId, artifact);
            }
          }
        } else {
          try {
            artifact.bitmap.close();
          } catch {}
        }
      },
      onComplete: () => {
        onComplete?.(restoredCount);
      },
      onError: () => {
        onComplete?.(restoredCount);
      },
    });
  }

  /**
   * Preload bounded asset-wide coarse baseline (≤300 tiles) across the entire video.
   * Runs in the background on timeline drop so horizontal scrolling hits cache 100% of the time.
   * First checks Rust/disk cache for instant zero-decode restore, then decodes any remaining missing tiles.
   */
  preloadAssetCoarseBaseline(options: {
    videoPath: string;
    duration: number;
  }): void {
    const { videoPath, duration } = options;
    if (!videoPath || !duration || duration <= 0) return;
    if (!this.nativePreviewReady) {
      this.startupDeferredPreloads.set(videoPath, options);
      return;
    }

    // Phase 1: Try instant restore from on-disk/in-memory cache
    this.restoreCoarseBaselineFromDisk({
      videoPath,
      duration,
      onComplete: () => {
        // Phase 2: Compute remaining missing addresses and dispatch background decode
        const tier = SpatialTier.L0;
        const baseInterval =
          FILMSTRIP_DENSITY_TIERS[tier].thumbnailIntervalSeconds;
        const MAX_COARSE_TILES = 300;
        const multiplier = Math.max(
          1,
          Math.ceil(duration / (MAX_COARSE_TILES * baseInterval)),
        );
        const interval = baseInterval * multiplier;
        const tileCount = Math.ceil(duration / interval);

        const missingAddresses: FilmstripTileAddress[] = [];
        for (let i = 0; i <= tileCount; i++) {
          const timestamp = Math.round(i * interval * 10000) / 10000;
          if (timestamp > duration) break;
          const address: FilmstripTileAddress = {
            clipId: videoPath,
            videoPath,
            zoomTier: tier,
            tileIndex: i * multiplier,
            timestamp,
          };
          if (!this.tileCache.hasTile(address)) {
            missingAddresses.push(address);
          }
        }

        if (missingAddresses.length === 0) return;

        // Low-priority background decode request (concurrency 2 to avoid competing with playback/export)
        requestFilmstripArtifacts({
          videoPath,
          timestampsMs: missingAddresses.map((a) =>
            Math.round(a.timestamp * 1000),
          ),
          spatialTier: tier,
          epochId: "epoch-preload" as RenderEpochId,
          clipId: videoPath,
          concurrency: 2,
          priority: 0,
          onArtifact: (artifact) => {
            if (!isValidArtifact(artifact)) {
              try {
                artifact.bitmap.close();
              } catch {}
              return;
            }
            const matchingAddr = missingAddresses.find(
              (a) => Math.abs(a.timestamp * 1000 - artifact.timestampMs) < 1,
            );
            if (matchingAddr) {
              this.tileCache.setTile(matchingAddr, artifact);
              // Re-use existing notification pipeline: notify any mounted clip referencing this videoPath
              for (const [activeClipId, entry] of this.entries) {
                if (entry.videoPath === videoPath) {
                  this.scheduleArtifactUpdate(activeClipId, artifact);
                }
              }
            } else {
              try {
                artifact.bitmap.close();
              } catch {}
            }
          },
          onError: () => {},
        });
      },
    });
  }

  /**
   * Schedule artifact for batched update (RAF-gated)
   * Prevents React rerender storms during progressive decode
   */
  private scheduleArtifactUpdate(
    clipId: string,
    artifact: TransportArtifact,
  ): void {
    this.pendingArtifacts.push({ clipId, artifact });

    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(() => this.flushPendingArtifacts());
    }
  }

  /**
   * Flush all pending artifacts in a single batch (once per frame)
   * Professional NLE behavior: batch updates to prevent UI thrashing
   */
  private flushPendingArtifacts(): void {
    const updatesByClip = new Map<string, TransportArtifact[]>();

    // Group artifacts by clip
    for (const { clipId, artifact } of this.pendingArtifacts) {
      if (!updatesByClip.has(clipId)) {
        updatesByClip.set(clipId, []);
      }
      updatesByClip.get(clipId)!.push(artifact);
    }

    // Process each clip's artifacts
    for (const [clipId, artifacts] of updatesByClip) {
      const entry = this.entries.get(clipId);
      if (!entry) {
        // Entry was invalidated during RAF delay - close bitmaps if not cached
        for (const artifact of artifacts) {
          if (!this.tileCache.isArtifactCached(artifact)) {
            try {
              artifact.bitmap.close();
            } catch (e) {}
          }
        }
        continue;
      }

      // Merge artifacts (dedupe by timestamp, keep highest tier)
      for (const artifact of artifacts) {
        // DEFENSIVE: Skip if already closed/invalid
        if (
          !artifact.bitmap ||
          artifact.bitmap.width === 0 ||
          artifact.bitmap.height === 0
        ) {
          continue;
        }

        const existingIdx = entry.artifacts.findIndex(
          (a) => a.timestampMs === artifact.timestampMs,
        );

        if (existingIdx >= 0) {
          const existing = entry.artifacts[existingIdx];
          if (
            artifact.epochId !== existing.epochId ||
            artifact.spatialTier > existing.spatialTier
          ) {
            // A new epoch must replace the old bitmap even at the same tier.
            // Otherwise the exact readiness gate would remain stuck on stale
            // epoch artifacts after a zoom/viewport transition.
            if (!this.tileCache.isArtifactCached(existing)) {
              try {
                existing.bitmap.close();
              } catch (e) {}
            }
            entry.memoryBytes -= existing.width * existing.height * 4;
            this.currentMemoryBytes -= existing.width * existing.height * 4;
            entry.artifacts[existingIdx] = artifact;
            entry.memoryBytes += artifact.width * artifact.height * 4;
            this.currentMemoryBytes += artifact.width * artifact.height * 4;
          } else {
            // Lower or same tier - discard new artifact if not cached
            if (!this.tileCache.isArtifactCached(artifact)) {
              try {
                artifact.bitmap.close();
              } catch (e) {}
            }
            continue;
          }
        } else {
          // New timestamp - add
          entry.artifacts.push(artifact);
          const sizeBytes = artifact.width * artifact.height * 4;
          entry.memoryBytes += sizeBytes;
          this.currentMemoryBytes += sizeBytes;
        }
      }

      // Sort by timestamp
      entry.artifacts.sort((a, b) => a.timestampMs - b.timestampMs);

      // Single update per clip per frame — prevents rerender storm
      entry.onUpdate([...entry.artifacts]);
    }

    // Clear pending queue
    this.pendingArtifacts = [];
    this.rafId = null;
  }

  /** Build artifact array from tile cache for exact current-epoch addresses only. */
  private _buildArtifactsFromTiles(
    addresses: FilmstripTileAddress[],
    epochId: RenderEpochId,
    spatialTier: SpatialTier,
  ): TransportArtifact[] {
    const artifacts: TransportArtifact[] = [];

    for (const addr of addresses) {
      const exact = this.tileCache.getTile(addr);
      if (
        exact &&
        isValidArtifact(exact.artifact) &&
        exact.artifact.epochId === epochId &&
        exact.artifact.spatialTier === spatialTier
      ) {
        artifacts.push(exact.artifact);
      }
    }

    // Sort by timestamp for consistent rendering
    artifacts.sort((a, b) => a.timestampMs - b.timestampMs);
    return artifacts;
  }

  requestFilmstrip(options: FilmstripRequestOptions): void {
    const { clipId, epochId, onUpdate, videoPath, spatialTier, duration } =
      options;
    const requestedAt = performance.now();
    this._cancelPrefetch(clipId);

    // Generate tile addresses using FIXED grid (not dynamic timestamps)
    const tileAddresses = generateViewportTileAddresses({
      clipId,
      videoPath,
      zoomTier: spatialTier,
      trimIn: options.trimIn,
      trimOut: options.trimOut,
      clipStartTime: options.clipStartTime,
      clipWidthPx: options.clipWidthPx,
      viewportScrollLeft: options.viewportScrollLeft,
      viewportWidth: options.viewportWidth,
      pixelsPerSecond: options.pixelsPerSecond,
      overscanFactor: 2.0,
      videoDuration: duration,
    });

    const layoutKey = computeFilmstripLayoutKey({
      clipId,
      spatialTier,
      epochId,
      clipStartTime: options.clipStartTime,
      trimIn: options.trimIn,
      trimOut: options.trimOut,
      tileAddresses,
    });

    let keptArtifacts: TransportArtifact[] = [];
    const existing = this.entries.get(clipId);
    // A wheel gesture can change tile coverage without crossing an SRP tier.
    // Attribute it to zoom from the gesture source, not from tier changes alone.
    const requestReason: "viewport" | "zoom" =
      options.requestCause ??
      (filmstripTelemetry.isZoomGestureActive() ||
      (existing !== undefined && existing.spatialTier !== spatialTier)
        ? "zoom"
        : "viewport");
    if (
      requestReason === "zoom" &&
      existing !== undefined &&
      existing.spatialTier !== spatialTier
    ) {
      filmstripTelemetry.recordZoomTierTransition();
    }
    if (existing) {
      if (existing.epochId !== epochId) {
        // Epoch changed: cancel the old request, clean up clip-level entry, but keep matching artifacts and do NOT invalidate global tile cache!
        existing.cancelFn?.();
        const disposedArtifacts: TransportArtifact[] = [];
        const isZooming =
          requestReason === "zoom" || filmstripTelemetry.isZoomGestureActive();
        const matchToleranceMs = isZooming ? 2500 : 50;
        for (const art of existing.artifacts) {
          const isMatched = tileAddresses.some(
            (addr) =>
              Math.abs(addr.timestamp * 1000 - art.timestampMs) <
              matchToleranceMs,
          );
          if (isMatched) {
            keptArtifacts.push(art);
          } else {
            disposedArtifacts.push(art);
          }
        }

        this._disposeArtifacts(disposedArtifacts);
        const disposedMemory = disposedArtifacts.reduce(
          (acc, art) => acc + art.width * art.height * 4,
          0,
        );
        this.currentMemoryBytes -= disposedMemory;
        this.entries.delete(clipId);
      } else {
        if (
          existing.layoutKey === layoutKey &&
          !existing.startupDeferred &&
          !existing.requiresViewportRefresh
        ) {
          existing.lastViewportUpdate = Date.now();
          onUpdate([...existing.artifacts]);
          return;
        }

        // Skip if same layout and recent viewport update (debounce)
        const timeSinceUpdate = Date.now() - existing.lastViewportUpdate;
        if (
          timeSinceUpdate < 100 &&
          existing.layoutKey === layoutKey &&
          !existing.startupDeferred &&
          !existing.requiresViewportRefresh
        ) {
          // Debounce: return cached artifacts from tiles
          const cachedArtifacts = this._buildArtifactsFromTiles(
            tileAddresses,
            epochId,
            spatialTier,
          );
          onUpdate(cachedArtifacts);
          return;
        }

        // Epoch and spatialTier are same, but layout/addresses changed: cancel the old request
        // only on zoom changes so viewport/playback-autoscroll updates let in-flight tiles finish.
        if (requestReason === "zoom") {
          existing.cancelFn?.();
        }

        // Separate artifacts to prevent memory leak and reuse valid ones
        const disposedArtifacts: TransportArtifact[] = [];
        const isZooming =
          requestReason === "zoom" || filmstripTelemetry.isZoomGestureActive();
        const matchToleranceMs = isZooming ? 2500 : 50;
        for (const art of existing.artifacts) {
          const isMatched = tileAddresses.some(
            (addr) =>
              Math.abs(addr.timestamp * 1000 - art.timestampMs) <
              matchToleranceMs,
          );
          if (isMatched) {
            keptArtifacts.push(art);
          } else {
            disposedArtifacts.push(art);
          }
        }

        // Dispose non-matching artifacts
        this._disposeArtifacts(disposedArtifacts);
        const disposedMemory = disposedArtifacts.reduce(
          (acc, art) => acc + art.width * art.height * 4,
          0,
        );
        this.currentMemoryBytes -= disposedMemory;
      }
    }

    if (tileAddresses.length === 0) {
      // Clip not in viewport
      const currentExisting = this.entries.get(clipId);
      if (currentExisting) {
        currentExisting.cancelFn?.();
        this._disposeArtifacts(currentExisting.artifacts);
        this.currentMemoryBytes -= currentExisting.memoryBytes;
        this.entries.delete(clipId);
      }
      onUpdate([]);
      return;
    }

    // Try to fill in any missing tiles from the global tileCache (exact matches or cross-tier fallbacks)
    for (const addr of tileAddresses) {
      const alreadyKept = keptArtifacts.some(
        (art) => Math.abs(addr.timestamp * 1000 - art.timestampMs) < 1,
      );
      if (!alreadyKept) {
        const cached = this.tileCache.getTile(addr);
        if (cached && isValidArtifact(cached.artifact)) {
          keptArtifacts.push(cached.artifact);
          this._recordTileTelemetry(
            cached.artifact,
            "memory_tier",
            requestedAt,
            requestReason,
          );
        } else {
          const fallback = this.tileCache.findBestFallback(
            clipId,
            spatialTier,
            addr.timestamp,
            videoPath,
            6.0,
            addr.effectGraphVersion ?? 1,
          );
          if (fallback && isValidArtifact(fallback.artifact)) {
            keptArtifacts.push(fallback.artifact);
            this._recordTileTelemetry(
              fallback.artifact,
              "pyramid_fallback",
              requestedAt,
              requestReason,
            );
          }
        }
      }
    }

    // During fast/ballistic scroll, publish exact cached tiles or pyramid fallbacks immediately.
    if (this.velocityState >= VelocityState.Fast) {
      if (keptArtifacts.length > 0) {
        onUpdate([...keptArtifacts]);
      } else {
        const cachedArtifacts = this._buildArtifactsFromTiles(
          tileAddresses,
          epochId,
          spatialTier,
        );
        onUpdate(cachedArtifacts);
      }

      // If we have ALL tiles cached, skip the request entirely
      const allCached = tileAddresses.every((addr) => {
        const cached = this.tileCache.getTile(addr);
        return (
          !!cached &&
          isValidArtifact(cached.artifact) &&
          cached.artifact.epochId === epochId &&
          cached.artifact.spatialTier === spatialTier
        );
      });
      if (allCached) {
        return;
      }

      // Otherwise: defer actual request — only request missing tiles
      // (fall through to normal request below, but with cached artifacts already shown)
    }

    // Extract timestamps from tile addresses for transport layer, sorted playhead-first
    // Prioritize playhead if provided and within visible window; otherwise prioritize visible start
    // (natural left-to-right reading order) so the beginning of the video fills in immediately.
    const clipStartPx = timeToPixel(
      options.clipStartTime,
      options.pixelsPerSecond,
    );
    const visibleClipStartPx = Math.max(
      clipStartPx,
      options.viewportScrollLeft,
    );
    const visibleClipEndPx = Math.min(
      clipStartPx + options.clipWidthPx,
      options.viewportScrollLeft + options.viewportWidth,
    );
    const visibleStartTime =
      pixelToTime(visibleClipStartPx - clipStartPx, options.pixelsPerSecond) +
      options.trimIn;
    const visibleEndTime =
      pixelToTime(visibleClipEndPx - clipStartPx, options.pixelsPerSecond) +
      options.trimIn;

    const targetTime =
      options.playheadTime !== undefined &&
      options.playheadTime >= visibleStartTime &&
      options.playheadTime <= visibleEndTime
        ? options.playheadTime
        : visibleStartTime;

    const sortedTileAddresses = [...tileAddresses].sort((a, b) => {
      const distA = Math.abs(a.timestamp - targetTime);
      const distB = Math.abs(b.timestamp - targetTime);
      return distA - distB;
    });

    // `requestReason` remains "zoom" after a coalesced demand settles so
    // telemetry can attribute its latency to the gesture. It is not a control
    // signal: only an actively moving gesture may suppress replacement work
    // for a fallback tile.
    const isZoomingGesture = filmstripTelemetry.isZoomGestureActive();
    const missingTileAddresses = sortedTileAddresses.filter((addr) => {
      // During active zoom gestures, if an existing artifact or fallback tile is already covering this address,
      // do not dispatch new native decode requests on every spring frame!
      if (isZoomingGesture) {
        const hasCoveringArtifact = keptArtifacts.some(
          (art) => Math.abs(addr.timestamp * 1000 - art.timestampMs) < 2500,
        );
        if (hasCoveringArtifact) {
          return false;
        }
      }
      const cached = this.tileCache.getTile(addr);
      return !(
        cached &&
        isValidArtifact(cached.artifact) &&
        cached.artifact.spatialTier === spatialTier
      );
    });

    // Create entry
    const entry: FilmstripCacheEntry = {
      clipId,
      videoPath,
      epochId,
      artifacts: keptArtifacts,
      cancelFn: null,
      lastViewportUpdate: Date.now(),
      memoryBytes: keptArtifacts.reduce(
        (acc, art) => acc + art.width * art.height * 4,
        0,
      ),
      onUpdate,
      tileAddresses,
      spatialTier,
      layoutKey,
      requiresViewportRefresh: false,
      startupDeferred: false,
    };

    this.entries.set(clipId, entry);

    if (keptArtifacts.length > 0) {
      onUpdate([...keptArtifacts]);
    }

    if (missingTileAddresses.length === 0) {
      return;
    }

    // Cached/fallback tiles above remain visible immediately. New native
    // decodes wait until the first Program Preview frame is presented, which
    // prevents an 8-tile cold fan-out from delaying GPU pipeline warm-up.
    if (!this.nativePreviewReady) {
      entry.startupDeferred = true;
      this.startupDeferredRequests.set(clipId, options);
      return;
    }
    entry.startupDeferred = false;

    // Partition missing tiles into:
    // 1. Visible tiles: within the current viewport window (priority 10, playhead/center-first)
    // 2. Overscan tiles: outside the current viewport window (priority 1, background prefetch)
    const timeEps = 0.05;
    const visibleMissingAddresses: FilmstripTileAddress[] = [];
    const overscanMissingAddresses: FilmstripTileAddress[] = [];

    for (const addr of missingTileAddresses) {
      if (
        addr.timestamp >= visibleStartTime - timeEps &&
        addr.timestamp <= visibleEndTime + timeEps
      ) {
        visibleMissingAddresses.push(addr);
      } else {
        overscanMissingAddresses.push(addr);
      }
    }

    let arrivedCount = 0;

    const handleArtifact = (artifact: TransportArtifact) => {
      // Check if entry still valid (not invalidated during async decode)
      const currentEntry = this.entries.get(clipId);
      if (!currentEntry) {
        artifact.bitmap.close();
        return;
      }
      if (currentEntry.epochId !== epochId) {
        artifact.bitmap.close();
        return;
      }
      if (!isValidArtifact(artifact)) {
        try {
          artifact.bitmap.close();
        } catch {}
        return;
      }

      arrivedCount++;
      this._recordTileTelemetry(
        artifact,
        sourceToTelemetrySource(artifact.source),
        requestedAt,
        requestReason,
      );

      // Find the tile address this artifact belongs to
      const matchingAddr = currentEntry.tileAddresses.find(
        (a) => Math.abs(a.timestamp * 1000 - artifact.timestampMs) < 1,
      );
      if (matchingAddr) {
        // Store in tile cache for reuse across zoom transitions
        const t0 = typeof performance !== "undefined" ? performance.now() : 0;
        this.tileCache.setTile(matchingAddr, artifact);
        if (t0 > 0) {
          recordCacheApply(artifact.spatialTier, performance.now() - t0);
        }
      }

      // Enforce memory budget BEFORE scheduling
      const sizeBytes = artifact.width * artifact.height * 4;
      while (
        this.currentMemoryBytes + sizeBytes > this.memoryBudgetBytes &&
        this.entries.size > 1
      ) {
        this._evictLRU(clipId); // Don't evict current clip
      }

      // Schedule for RAF-batched update (prevents rerender storm)
      this.scheduleArtifactUpdate(clipId, artifact);
    };

    let cancelVisible: (() => void) | null = null;
    let cancelOverscan: (() => void) | null = null;

    const checkAllComplete = () => {
      if (!cancelVisible && !cancelOverscan) {
        const currentEntry = this.entries.get(clipId);
        if (currentEntry && currentEntry.epochId === epochId) {
          currentEntry.cancelFn = null;
        }
      }
    };

    // 1. Dispatch visible tiles with high priority (priority 10)
    if (visibleMissingAddresses.length > 0) {
      cancelVisible = requestFilmstripArtifacts({
        videoPath,
        timestampsMs: visibleMissingAddresses.map((addr) =>
          Math.round(addr.timestamp * 1000),
        ),
        spatialTier,
        epochId,
        clipId,
        priority: 10,
        onArtifact: handleArtifact,
        onComplete: () => {
          cancelVisible = null;
          checkAllComplete();
        },
        onInterrupted: () => {
          cancelVisible = null;
          filmstripTelemetry.recordCancellation();
          checkAllComplete();
          this._markViewportDemandInterrupted(clipId, epochId, layoutKey);
          options.onInterrupted?.();
        },
        onError: (err) => {
          console.warn(
            `[Filmstrip ⚠️] Error decoding visible tiles for clip="${clipId}":`,
            err,
          );
        },
      });
    }

    // 2. Dispatch overscan tiles with low priority (priority 1 - background prefetch)
    // Deferred until native preview is ready to avoid startup GPU contention
    if (overscanMissingAddresses.length > 0 && this.nativePreviewReady) {
      cancelOverscan = requestFilmstripArtifacts({
        videoPath,
        timestampsMs: overscanMissingAddresses.map((addr) =>
          Math.round(addr.timestamp * 1000),
        ),
        spatialTier,
        epochId,
        clipId,
        priority: 1,
        onArtifact: handleArtifact,
        onComplete: () => {
          cancelOverscan = null;
          checkAllComplete();
        },
        onInterrupted: () => {
          cancelOverscan = null;
          filmstripTelemetry.recordCancellation();
          checkAllComplete();
          this._markViewportDemandInterrupted(clipId, epochId, layoutKey);
          options.onInterrupted?.();
        },
        onError: (err) => {
          console.warn(
            `[Filmstrip ⚠️] Error decoding overscan tiles for clip="${clipId}":`,
            err,
          );
        },
      });
    }

    entry.cancelFn = () => {
      cancelVisible?.();
      cancelOverscan?.();
    };
  }

  /**
   * Native P0 preview work can stop a batch after it has streamed only part of
   * the viewport. Keep cached pixels, but never autonomously restart native
   * extraction: that bypasses FilmstripDemandController and creates a
   * retry/preempt loop while the user continues scrubbing. The next external,
   * settled viewport demand resumes only the missing addresses.
   */
  private _markViewportDemandInterrupted(
    clipId: string,
    epochId: RenderEpochId,
    layoutKey: string,
  ): void {
    const entry = this.entries.get(clipId);
    if (!entry || entry.epochId !== epochId || entry.layoutKey !== layoutKey) {
      return;
    }
    entry.requiresViewportRefresh = true;
  }

  private _recordTileTelemetry(
    artifact: TransportArtifact,
    source: FilmstripSourceType,
    requestedAt: number,
    requestReason: "viewport" | "zoom",
  ): void {
    // JS tile-cache hits reuse an existing ImageBitmap. Their timing fields
    // describe the request that originally populated the cache, not this
    // presentation. Treat them as new local lookup spans so one slow cold
    // decode cannot be reported again on every zoom fallback.
    const isLocalCacheReuse =
      source === "memory_tier" || source === "pyramid_fallback";
    const nativeRequestMs = isLocalCacheReuse
      ? 0
      : Math.max(
          0,
          artifact.nativeRequestMs ?? performance.now() - requestedAt,
        );
    const bitmapCreationMs = isLocalCacheReuse
      ? 0
      : Math.max(0, artifact.bitmapCreationMs ?? 0);
    const queueWaitMs = isLocalCacheReuse
      ? 0
      : Math.max(0, artifact.queueWaitMs ?? 0);
    const cacheLookupMs = isLocalCacheReuse
      ? Math.max(0, performance.now() - requestedAt)
      : 0;
    filmstripTelemetry.record({
      // No project ID or path: rendering coordinates only.
      tileKey: `${artifact.spatialTier}:${Math.round(artifact.timestampMs)}`,
      source,
      cacheLookupMs,
      ipcTransferMs: source === "fresh_decode" ? nativeRequestMs : 0,
      decodeMs: 0,
      bitmapCreationMs,
      rasterPaintMs: 0,
      totalTimeToVisibleMs:
        cacheLookupMs + nativeRequestMs + bitmapCreationMs + queueWaitMs,
      queueWaitMs,
      spatialTier: spatialTierToTelemetryTier(artifact.spatialTier),
      requestReason,
    });
  }

  /**
   * Get cached artifacts for a clip (immutable snapshot)
   */
  getArtifacts(clipId: string): readonly TransportArtifact[] {
    return this.entries.get(clipId)?.artifacts ?? [];
  }

  /**
   * Invalidate clip (cancel requests, dispose bitmaps)
   */
  invalidateClip(clipId: string): void {
    this._cancelPrefetch(clipId);
    const entry = this.entries.get(clipId);
    if (!entry) return;

    entry.cancelFn?.();
    this._disposeArtifacts(entry.artifacts);
    this.currentMemoryBytes -= entry.memoryBytes;
    this.entries.delete(clipId);

    // Remove any pending artifacts for this clip
    const remainingPending = this.pendingArtifacts.filter((p) => {
      if (p.clipId === clipId) {
        p.artifact.bitmap.close();
        return false;
      }
      return true;
    });
    this.pendingArtifacts = remainingPending;
  }

  /**
   * Dispose all resources
   */
  dispose(): void {
    for (const clipId of this.prefetchCancels.keys())
      this._cancelPrefetch(clipId);

    // Cancel pending RAF
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    // Close any pending artifacts
    for (const { artifact } of this.pendingArtifacts) {
      if (isValidArtifact(artifact)) {
        artifact.bitmap.close();
      }
    }
    this.pendingArtifacts = [];

    // Dispose all entries
    for (const entry of this.entries.values()) {
      entry.cancelFn?.();
      this._disposeArtifacts(entry.artifacts);
    }
    this.entries.clear();
    this.startupDeferredRequests.clear();
    this.startupDeferredPreloads.clear();
    this.currentMemoryBytes = 0;

    // Dispose tile cache
    this.tileCache.dispose();
  }

  private _disposeArtifacts(artifacts: TransportArtifact[]): void {
    for (const artifact of artifacts) {
      if (!isValidArtifact(artifact)) {
        continue;
      }
      if (this.tileCache.isArtifactCached(artifact)) {
        continue;
      }
      try {
        artifact.bitmap.close();
      } catch (err) {
        // Bitmap already closed or invalid
      }
    }
  }

  private _evictLRU(excludeClipId?: string): void {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;

    for (const [clipId, entry] of this.entries) {
      if (clipId === excludeClipId) continue;
      if (entry.lastViewportUpdate < oldestTime) {
        oldestTime = entry.lastViewportUpdate;
        oldestKey = clipId;
      }
    }

    if (oldestKey) {
      this.invalidateClip(oldestKey);
    }
  }

  getStats() {
    const tileStats = this.tileCache.getStats();
    return {
      clipCount: this.entries.size,
      memoryMB: (this.currentMemoryBytes / (1024 * 1024)).toFixed(2),
      budgetMB: this.memoryBudgetBytes / (1024 * 1024),
      utilizationPercent: (
        (this.currentMemoryBytes / this.memoryBudgetBytes) *
        100
      ).toFixed(1),
      tileCount: tileStats.tileCount,
      tileMemoryMB: (tileStats.memoryBytes / (1024 * 1024)).toFixed(2),
      tileUtilizationPercent: tileStats.utilizationPercent.toFixed(1),
    };
  }
}
