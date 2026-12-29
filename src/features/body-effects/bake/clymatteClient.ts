import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauriRuntime } from "@/lib/platform/tauri";
import type { Clip, ClipEffect, SubjectMatteCoverageStats, SubjectMatteModelIdentity } from "@/types";
import type { SubjectMatteEngine } from "@/store/settingsTypes";
import { getPersistedMatteArtifact } from "./matteArtifact";
import {
  selectFlaggedAutoSubjectMatteEngine,
  selectSubjectMatteEngine,
} from "./subjectMatteModels";
import { validateReleaseModelArtifact } from "./releaseModelGate";
import type { SubjectMatteBenchmarkRecord } from "./subjectMatteBenchmark";
import { findSubjectMatteBenchmarkResults } from "./subjectMatteBenchmark";
import type { SubjectMatteAccuracyRecommendation } from "./subjectMatteModels";
import {
  BODY_MATTE_MODEL_SIGNATURE,
  MODNET_MATTE_MODEL_SIGNATURE,
} from "./matteArtifact";
import { dlog, dspan, nextFlowId } from "@/lib/devLog";
import { isFeatureEnabled } from "@/core/config/featureFlags";

export interface ClymatteStatus {
  exists: boolean;
  path?: string;
  frameCount: number;
  width: number;
  height: number;
  fpsNum: number;
  fpsDen: number;
  fileSizeBytes: number;
}

export interface ClymatteFrame {
  timestampUs: number;
  width: number;
  height: number;
  r8Data: Uint8Array;
}

interface MatteFrameCacheEntry {
  key: string;
  clipId: string;
  generation: number | null;
  frame: ClymatteFrame;
  lastUsed: number;
}

const MAX_MATTE_FRAME_CACHE_ENTRIES = 32;
const matteFrameCache = new Map<string, MatteFrameCacheEntry>();
const matteFrameGenerationByClip = new Map<string, number | null>();
let matteFrameCacheSequence = 0;
let clymatteInvalidationVersion = 0;

/** Monotonic version bumped whenever matte frames are explicitly invalidated. */
export function getClymatteInvalidationVersion(): number {
  return clymatteInvalidationVersion;
}

function makeMatteFrameCacheKey(
  clipId: string,
  timestampUs: number,
  options: { clipHash?: string; toleranceUs?: number } = {},
): string {
  return `${clipId}:${options.clipHash ?? ""}:${timestampUs}:${options.toleranceUs ?? 50_000}`;
}

/**
 * Synchronously read a baked R8 matte frame from the WebView RAM cache.
 * Returns null on a miss without touching IPC.
 */
export function getCachedClymatteFrame(
  clipId: string,
  timestampUs: number,
  options: {
    clipHash?: string;
    toleranceUs?: number;
    generation?: number | null;
  } = {},
): ClymatteFrame | null {
  const generation = options.generation ?? null;
  if (
    generation !== null &&
    matteFrameGenerationByClip.has(clipId) &&
    matteFrameGenerationByClip.get(clipId) !== generation
  ) {
    return null;
  }
  const key = makeMatteFrameCacheKey(clipId, timestampUs, options);
  const cached = matteFrameCache.get(key);
  if (!cached) return null;
  cached.lastUsed = ++matteFrameCacheSequence;
  return cached.frame;
}

function invalidateMatteFramesForGeneration(
  clipId: string,
  generation: number | null,
): void {
  if (matteFrameGenerationByClip.get(clipId) === generation) return;
  matteFrameGenerationByClip.set(clipId, generation);
  for (const [key, entry] of matteFrameCache) {
    if (entry.clipId === clipId) matteFrameCache.delete(key);
  }
}

export function resetClymatteFrameCache(): void {
  matteFrameCache.clear();
  matteFrameGenerationByClip.clear();
  clymatteInvalidationVersion += 1;
}

/** Drop derived matte frames for a source clip before a replacement bake. */
export function invalidateClymatteFrames(clipId: string): void {
  for (const [key, entry] of matteFrameCache) {
    if (entry.clipId === clipId) matteFrameCache.delete(key);
  }
  matteFrameGenerationByClip.delete(clipId);
  clymatteInvalidationVersion += 1;
  dlog.debug("preview", "clymatte.webview-cache-invalidated", { clipId });
}

const CLYMATTE_BINARY_HEADER_BYTES = 12;

type LegacyClymatteFrameResponse = {
  timestampUs: number;
  width: number;
  height: number;
  r8Data: number[] | Uint8Array;
};

/**
 * Decode a `clymatte_read_frame` IPC response.
 * Supports the binary `tauri::ipc::Response` wire format (12-byte LE header +
 * raw R8 bytes) and falls back to the legacy JSON shape used by mocked tests.
 */
export function decodeClymatteFrameResponse(
  response:
    | ArrayBuffer
    | Uint8Array
    | LegacyClymatteFrameResponse
    | null
    | undefined,
): ClymatteFrame | null {
  if (response == null) return null;

  if (response instanceof ArrayBuffer || response instanceof Uint8Array) {
    const bytes =
      response instanceof Uint8Array ? response : new Uint8Array(response);
    if (bytes.byteLength === 0) return null;
    if (bytes.byteLength < CLYMATTE_BINARY_HEADER_BYTES) {
      throw new Error(
        `Truncated clymatte binary response: ${bytes.byteLength} bytes`,
      );
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const lo = view.getUint32(0, true);
    const hi = view.getUint32(4, true);
    const timestampUs = hi * 0x1_0000_0000 + lo;
    const width = view.getUint16(8, true);
    const height = view.getUint16(10, true);
    const expectedLen = width * height;
    const payloadLen = bytes.byteLength - CLYMATTE_BINARY_HEADER_BYTES;
    if (payloadLen !== expectedLen) {
      throw new Error(
        `Malformed clymatte binary payload: expected ${expectedLen} bytes for ${width}x${height}, got ${payloadLen}`,
      );
    }
    return {
      timestampUs,
      width,
      height,
      r8Data: bytes.subarray(CLYMATTE_BINARY_HEADER_BYTES),
    };
  }

  return {
    timestampUs: response.timestampUs,
    width: response.width,
    height: response.height,
    r8Data:
      response.r8Data instanceof Uint8Array
        ? response.r8Data
        : Uint8Array.from(response.r8Data),
  };
}

export async function readClymatteFrame(
  clipId: string,
  timestampUs: number,
  options: {
    clipHash?: string;
    toleranceUs?: number;
    generation?: number | null;
    isStale?: () => boolean;
  } = {},
): Promise<ClymatteFrame | null> {
  if (!isTauriRuntime()) return null;
  if (options.isStale?.()) {
    dlog.debug("preview", "clymatte.webview-read-skipped-stale", {
      clipId,
      requestedTimestampUs: timestampUs,
      stage: "before-ipc",
    });
    return null;
  }
  const generation = options.generation ?? null;
  invalidateMatteFramesForGeneration(clipId, generation);
  const key = makeMatteFrameCacheKey(clipId, timestampUs, options);
  const cached = matteFrameCache.get(key);
  if (cached) {
    cached.lastUsed = ++matteFrameCacheSequence;
    dlog.debug("preview", "clymatte.webview-cache-hit", {
      clipId,
      requestedTimestampUs: timestampUs,
      selectedTimestampUs: cached.frame.timestampUs,
      generation,
    });
    return cached.frame;
  }

  const flow = nextFlowId();
  const span = dspan(
    "preview",
    "clymatte.webview-read-frame",
    {
      presenter: "dom-canvas",
      clipId,
      requestedTimestampUs: timestampUs,
      generation,
      clipHash: options.clipHash ?? null,
    },
    flow,
  );
  try {
    const response = await invoke<
      ArrayBuffer | Uint8Array | LegacyClymatteFrameResponse | null
    >("clymatte_read_frame", {
      clipId,
      clipHash: options.clipHash,
      timestampUs,
      toleranceUs: options.toleranceUs,
    });
    if (options.isStale?.()) {
      span.end({ outcome: "stale" });
      dlog.debug("preview", "clymatte.webview-read-skipped-stale", {
        clipId,
        requestedTimestampUs: timestampUs,
        stage: "before-convert",
      });
      return null;
    }
    const frame = decodeClymatteFrameResponse(response);
    if (!frame) {
      span.end({ outcome: "missing" });
      return null;
    }
    matteFrameCache.set(key, {
      key,
      clipId,
      generation,
      frame,
      lastUsed: ++matteFrameCacheSequence,
    });
    while (matteFrameCache.size > MAX_MATTE_FRAME_CACHE_ENTRIES) {
      const oldest = [...matteFrameCache.values()].sort(
        (a, b) => a.lastUsed - b.lastUsed,
      )[0];
      if (!oldest) break;
      matteFrameCache.delete(oldest.key);
    }
    span.end({
      outcome: "ready",
      selectedTimestampUs: frame.timestampUs,
      width: frame.width,
      height: frame.height,
      bytes: frame.r8Data.byteLength,
    });
    return frame;
  } catch (error) {
    span.end({
      outcome: "error",
      errorName: error instanceof Error ? error.name : "unknown",
    });
    throw error;
  }
}

export interface ClymatteFrameInput {
  timestampUs: number;
  r8Data: number[] | Uint8Array;
}

export interface ClymatteWriteRequest {
  clipId: string;
  clipHash: string;
  width: number;
  height: number;
  fpsNum: number;
  fpsDen: number;
  modelSignature?: string;
  modelIdentity?: SubjectMatteModelIdentity;
  frames: ClymatteFrameInput[];
}

export interface ClymatteBakeRequest {
  jobId: string;
  clipId: string;
  videoPath: string;
  /** Resolved engine requested by the UI; the native worker validates availability. */
  engine?: SubjectMatteEngine;
  clipHash?: string;
  modelSignature?: string;
  modelIdentity?: SubjectMatteModelIdentity;
  /** Consumer union before the bake margin, used for redacted telemetry. */
  neededStartSecs?: number;
  neededEndSecs?: number;
  startSecs?: number;
  endSecs?: number;
  fps?: number;
  width?: number;
  height?: number;
}

export function createClymatteJobId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `clymatte-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface ClymatteProgressPayload {
  jobId: string;
  clipId: string;
  progress: number;
  elapsedMs: number;
  stage: string;
  clipHash?: string;
  artifactPath?: string;
  coverage?: SubjectMatteCoverageStats;
}

export interface ClymatteBenchmarkRequest {
  sourceFingerprint: string;
  modelFingerprint: string;
  videoPath: string;
  clipId: string;
  engine: "mediapipe" | "modnet";
  startSecs?: number;
  endSecs?: number;
  sampleCount?: number;
  width?: number;
  height?: number;
}

export async function benchmarkClymatteEngine(
  request: ClymatteBenchmarkRequest,
): Promise<SubjectMatteBenchmarkRecord> {
  if (!isTauriRuntime()) {
    throw new Error("Subject matte benchmarking requires Tauri runtime");
  }
  return invoke<SubjectMatteBenchmarkRecord>("clymatte_benchmark_engine", {
    request,
  });
}

export interface ClymatteAccuracyBenchmarkRequest {
  manifestPath: string;
  reportPath?: string;
  evidenceDir?: string;
  productionRoundTrip?: boolean;
}

export interface ClymatteAccuracyFrameResult {
  clipId: string;
  split: "development" | "holdout";
  referenceTier: "provisional" | "human-preference" | "keyed" | "hand-made";
  categories: string[];
  model: "mediapipe" | "modnet" | "birefnet" | "u2net";
  timestampUs: number;
  softIou: number | null;
  thresholdedIou: number | null;
  boundaryFScore: number | null;
  edgeBandAlphaError: number | null;
  falseForegroundFraction: number | null;
  falseBackgroundFraction: number | null;
  latencyMs: number | null;
  sanityFlags: string[];
}

export interface ClymatteAccuracyModelSummary {
  model: "mediapipe" | "modnet" | "birefnet" | "u2net";
  frameCount: number;
  clipCount: number;
  medianSoftIou: number | null;
  worst10PercentSoftIou: number | null;
  medianThresholdedIou: number | null;
  medianBoundaryFScore: number | null;
  medianEdgeBandAlphaError: number | null;
  medianFalseForegroundFraction: number | null;
  medianFalseBackgroundFraction: number | null;
  meanTemporalFlickerScore: number | null;
  medianLatencyMs: number | null;
}

export interface ClymatteAccuracyContiguousFlickerResult {
  clipId: string;
  split: "development" | "holdout";
  referenceTier: "provisional" | "human-preference" | "keyed" | "hand-made";
  model: "mediapipe" | "modnet" | "birefnet" | "u2net";
  frameCount: number;
  savedFramePaths: string[];
  medianFlicker: number | null;
  medianTextEdgeFlicker: number | null;
}

export interface ClymatteAccuracyBenchmarkReport {
  schemaVersion: 1;
  manifestId: string;
  appCommit: string;
  measuredAt: number;
  frameResults: ClymatteAccuracyFrameResult[];
  modelSummaries: ClymatteAccuracyModelSummary[];
  productionModelSummaries: ClymatteAccuracyModelSummary[];
  contactSheetPaths: string[];
  textBehindRenderPaths: string[];
  pipelineVersion: string;
  seed: number;
  stageTimingsMs: Record<string, number>;
  cacheHits: number;
  cacheMisses: number;
  minimumClips: number;
  inconclusive: boolean;
  productionContiguousFlicker: ClymatteAccuracyContiguousFlickerResult[];
  productionArtifactFrameCount: number;
  productionArtifactCacheHits: number;
  productionArtifactCacheMisses: number;
}

export async function runClymatteAccuracyBenchmark(
  request: ClymatteAccuracyBenchmarkRequest,
): Promise<ClymatteAccuracyBenchmarkReport> {
  if (!isTauriRuntime()) {
    throw new Error("Subject matte accuracy benchmarking requires Tauri runtime");
  }
  return invoke<ClymatteAccuracyBenchmarkReport>("clymatte_run_accuracy_benchmark", {
    request,
  });
}

const MODNET_MODEL_ID = "modnet-photographic";
const MEDIAPIPE_MODEL_ID = "selfie-segmenter";
let verifiedSubjectMatteModelPromise: Promise<boolean> | null = null;
let verifiedMediaPipeModelPromise: Promise<boolean> | null = null;

export async function verifyMediaPipeSubjectModel(
  forceRefresh = false,
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  if (!forceRefresh && verifiedMediaPipeModelPromise) {
    return verifiedMediaPipeModelPromise;
  }
  verifiedMediaPipeModelPromise = invoke<boolean>("verify_mediapipe_model", {
    modelName: MEDIAPIPE_MODEL_ID,
  }).catch((error) => {
    verifiedMediaPipeModelPromise = null;
    throw error;
  });
  return verifiedMediaPipeModelPromise;
}

export function invalidateMediaPipeModelVerification(): void {
  verifiedMediaPipeModelPromise = null;
}

export async function verifySubjectMatteModel(
  modelName: string = MODNET_MODEL_ID,
  forceRefresh = false,
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  if (modelName !== MODNET_MODEL_ID) {
    return invoke<boolean>("verify_subject_matte_model", { modelName });
  }
  if (!forceRefresh && verifiedSubjectMatteModelPromise) {
    return verifiedSubjectMatteModelPromise;
  }
  verifiedSubjectMatteModelPromise = invoke<boolean>("verify_subject_matte_model", {
    modelName,
  }).catch((error) => {
    verifiedSubjectMatteModelPromise = null;
    throw error;
  });
  return verifiedSubjectMatteModelPromise;
}

export function invalidateSubjectMatteModelVerification(): void {
  verifiedSubjectMatteModelPromise = null;
}

function normalizeReleaseModelId(modelName: string): string {
  if (modelName === MODNET_MODEL_ID || modelName === "modnet") return "modnet";
  if (modelName === MEDIAPIPE_MODEL_ID || modelName === "mediapipe") return "mediapipe";
  return modelName;
}

export async function downloadSubjectMatteModel(
  modelName: string = MODNET_MODEL_ID,
): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("Subject matte model downloads require Tauri runtime");
  }
  const gate = validateReleaseModelArtifact({
    modelId: normalizeReleaseModelId(modelName),
  });
  if (!gate.allowed) {
    throw new Error(
      `Model "${modelName}" rejected by release model gate: ${gate.violations.map((v) => v.detail).join("; ")}`,
    );
  }
  await invoke("download_subject_matte_model", { modelName });
  invalidateSubjectMatteModelVerification();
}

export type ResolvedSubjectMatteEngine = "mediapipe" | "modnet";
export type AutoSubjectMatteFallbackReason =
  | "modnet-unavailable"
  | "estimated-bake-too-long";
export interface SubjectMatteEngineResolution {
  engine: ResolvedSubjectMatteEngine;
  fallbackReason?: AutoSubjectMatteFallbackReason;
}

export async function resolveSubjectMatteEngine(
  preference: SubjectMatteEngine,
  options: {
    quality?: import("@/store/settingsTypes").SubjectMatteQuality;
    sourceFingerprint?: string;
    neededDurationSeconds?: number;
    accuracyRecommendation?: SubjectMatteAccuracyRecommendation;
  } = {},
): Promise<ResolvedSubjectMatteEngine> {
  return (await resolveSubjectMatteEngineInfo(preference, options)).engine;
}

export async function resolveSubjectMatteEngineInfo(
  preference: SubjectMatteEngine,
  options: {
    quality?: import("@/store/settingsTypes").SubjectMatteQuality;
    sourceFingerprint?: string;
    neededDurationSeconds?: number;
    accuracyRecommendation?: SubjectMatteAccuracyRecommendation;
  } = {},
): Promise<SubjectMatteEngineResolution> {
  const modnetAvailable = await verifySubjectMatteModel();
  const benchmarks = options.sourceFingerprint
    ? findSubjectMatteBenchmarkResults(options.sourceFingerprint, undefined, {
        mediapipe: BODY_MATTE_MODEL_SIGNATURE,
        modnet: MODNET_MATTE_MODEL_SIGNATURE,
      })
    : [];
  const availability = {
    mediapipe: true,
    modnet: modnetAvailable,
    rvm: false,
    sam2: false,
  } as const;
  const baseline = selectSubjectMatteEngine(preference, availability, {
    quality: options.quality,
    benchmarks,
    accuracyRecommendation: options.accuracyRecommendation,
    mode: "export",
  });
  if (
    preference === "auto" &&
    isFeatureEnabled("subjectMatteModels") &&
    options.accuracyRecommendation?.status !== "winner"
  ) {
    const engine = selectFlaggedAutoSubjectMatteEngine({
      modnetAvailable,
      neededDurationSeconds: options.neededDurationSeconds ?? 0,
      modnetBenchmark: benchmarks.find((benchmark) => benchmark.model === "modnet"),
      assumedFps: 30,
    });
    return {
      engine,
      fallbackReason: engine === "mediapipe"
        ? (modnetAvailable ? "estimated-bake-too-long" : "modnet-unavailable")
        : undefined,
    };
  }
  return { engine: baseline };
}

export async function checkClymatteStatus(
  clipId: string,
  clipHash?: string,
  modelSignature?: string,
): Promise<ClymatteStatus> {
  if (!isTauriRuntime()) {
    return {
      exists: false,
      frameCount: 0,
      width: 0,
      height: 0,
      fpsNum: 0,
      fpsDen: 0,
      fileSizeBytes: 0,
    };
  }
  return invoke<ClymatteStatus>("clymatte_check_status", {
    clipId,
    clipHash,
    ...(modelSignature ? { modelSignature } : {}),
  });
}

export async function registerActiveMatte(
  clipId: string,
  filePath?: string,
  clipHash?: string,
  modelSignature?: string,
): Promise<ClymatteStatus> {
  if (!isTauriRuntime()) {
    return {
      exists: false,
      frameCount: 0,
      width: 0,
      height: 0,
      fpsNum: 0,
      fpsDen: 0,
      fileSizeBytes: 0,
    };
  }
  return invoke<ClymatteStatus>("clymatte_register_active_matte", {
    clipId,
    filePath,
    clipHash,
    ...(modelSignature ? { modelSignature } : {}),
  });
}

export async function unregisterActiveMatte(clipId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clymatte_unregister_active_matte", { clipId });
}

export async function writeClymatteFrames(
  request: ClymatteWriteRequest,
): Promise<ClymatteStatus> {
  if (!isTauriRuntime()) {
    throw new Error("writeClymatteFrames requires Tauri runtime");
  }
  const sanitizedFrames = request.frames.map((f) => ({
    timestampUs: f.timestampUs,
    r8Data: Array.isArray(f.r8Data) ? f.r8Data : Array.from(f.r8Data),
  }));

  return invoke<ClymatteStatus>("clymatte_write_frames", {
    request: {
      ...request,
      frames: sanitizedFrames,
    },
  });
}

export async function bakeClymatteClip(
  request: ClymatteBakeRequest,
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("bakeClymatteClip requires Tauri runtime");
  }
  const candidateModelId = normalizeReleaseModelId(
    request.engine ?? request.modelIdentity?.modelId ?? "mediapipe",
  );
  const gate = validateReleaseModelArtifact({
    modelId: candidateModelId,
    ...(request.modelIdentity?.checkpointSha256
      ? { checkpointSha256: request.modelIdentity.checkpointSha256 }
      : {}),
  });
  if (!gate.allowed) {
    throw new Error(
      `Bake blocked by release model gate: ${gate.violations.map((v) => v.detail).join("; ")}`,
    );
  }
  return invoke<string>("clymatte_bake_clip", { request });
}

export async function cancelClymatteBake(clipId: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("clymatte_cancel_bake", { clipId });
}

export async function onClymatteProgress(
  callback: (payload: ClymatteProgressPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<ClymatteProgressPayload>("clymatte-progress", (event) => {
    callback(event.payload);
  });
}

/** Restore valid persisted matte artifacts after the native preview session exists. */
export async function restorePersistedMattes(
  clips: Clip[],
  isCurrent: () => boolean = () => true,
): Promise<void> {
  if (!isTauriRuntime()) return;

  const registrations = clips.flatMap((clip) => {
    const effect = (clip.effects ?? []).find(
      (candidate: ClipEffect) =>
        candidate.renderer === "body_cutout" || candidate.effectId === "body_cutout",
    );
    const artifact = getPersistedMatteArtifact(effect);
    if (artifact) return [{ clipId: clip.id, artifact }];

    if (
      clip.behindSubject &&
      clip.subjectMatteSourceClipId &&
      clip.subjectMatteArtifact
    ) {
      return [
        {
          clipId: clip.subjectMatteSourceClipId,
          artifact: clip.subjectMatteArtifact,
        },
      ];
    }

    return [];
  });

  await Promise.all(
    registrations.map(async ({ clipId, artifact }) => {
      if (!isCurrent()) return;
      if (artifact.status === "no-person") return;
      try {
        const status = await checkClymatteStatus(
          clipId,
          artifact.clipHash,
          artifact.modelSignature,
        );
        if (status.exists && isCurrent()) {
          await registerActiveMatte(
            clipId,
            status.path,
            artifact.clipHash,
            artifact.modelSignature,
          );
        }
      } catch (error) {
        console.warn("[Clymatte] Failed to restore persisted matte", {
          clipId,
          error,
        });
      }
    }),
  );
}
