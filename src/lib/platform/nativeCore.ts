export type MediaLocationClass = "fixed" | "removable" | "network" | "unknown";

export interface ColdSpan {
  stage: string;
  startedAtUs: number;
  workUs: number;
  waitedByInteractiveUs: number;
  overlappedWithCriticalPathUs?: number;
  cached: boolean;
  ok: boolean;
  purpose?: string;
  clipIndex?: number;
  containerFormat?: string;
  fileSizeBucketMb?: number;
  mediaLocation?: MediaLocationClass;
}

export interface StageAggregate {
  count: number;
  totalWorkUs: number;
  maxWorkUs: number;
  totalWaitedUs: number;
  maxWaitedUs: number;
  okCount: number;
  errCount: number;
}

export interface AudioColdMetrics {
  pcmBytes: number;
  capTruncations: number;
  cliFallbacks: number;
  fallbackReasons?: string[];
}

export interface LaunchMilestones {
  preMainMs?: number;
  windowCreatedAtUs?: number;
  windowShownAtUs?: number;
  tauriReadyAtUs?: number;
  navigationStartMs?: number;
  domContentLoadedMs?: number;
  appMountedMs?: number;
  shellPaintedMs?: number;
  firstSoundAtUs?: number;
  firstSoundLatencyUs?: number;
  interactiveAtUs?: number;
  projectOpenRequestedAtUs?: number;
  firstFrameAtUs?: number;
  firstFramePaintedMs?: number;
  firstFramePaintedFromOpenMs?: number;
  smoothPlaybackAtUs?: number;
  smoothPlaybackTargetFps?: number;
  documentVisibilityState?: string;
  documentHasFocus?: boolean;
  windowIsFocused?: boolean;
  windowIsVisible?: boolean;
  quiescenceWaitMs?: number;
  appNapDisabled?: boolean;
  valid?: boolean;
  invalidReason?: string;
}

export interface MilestoneDefinitions {
  preMain: string;
  navigationStart: string;
  domContentLoaded: string;
  appMounted: string;
  shellPainted: string;
  interactive: string;
  firstFrameFromOpen: string;
  smoothPlayback: string;
}

export interface ColdStartReport {
  reportVersion?: number;
  milestoneDefs?: MilestoneDefinitions;
  processEpochMs: number;
  preMainMs?: number;
  systemUptimeSecs?: number;
  buildProfile?: string;
  gitCommit?: string;
  gitDirty?: boolean;
  milestones: LaunchMilestones;
  audioMetrics: AudioColdMetrics;
  aggregates: Record<string, StageAggregate>;
  droppedSpans: number;
  spans: ColdSpan[];
}

export const NATIVE_CORE_CONTRACT_VERSION = 2;
export const NATIVE_CORE_TIME_SCALE = 1_000_000;

import type { DxgiLatchReasonCode } from "./dxgiLatchCodes";
/**
 * Controls whether the wgpu child-surface presenter is allowed to engage.
 *
 * When false (default), the native surface path is engaged. The surface
 * controller calls probe_native_surface / resize_native_surface and, once
 * geometry is settled, the render loop switches to the direct wgpu/Metal/D3D12
 * present path. On failure the bridge fallback remains active; no user-visible
 * degradation occurs.
 *
 * Set VITE_CLYPRA_NATIVE_SURFACE=0 or VITE_CLYPRA_EMBEDDED_PREVIEW_ONLY=1 to
 * force the WebView IPC bridge readback path.
 */
export const EMBEDDED_PREVIEW_ONLY =
  import.meta.env.VITE_CLYPRA_NATIVE_SURFACE === "0" ||
  import.meta.env.VITE_CLYPRA_EMBEDDED_PREVIEW_ONLY === "1";

/**
 * Keep the old native-only switch for browser test harnesses. A Tauri runtime
 * must never implicitly opt into a detached native preview window.
 */
export const NATIVE_PREVIEW_ONLY =
  import.meta.env.DEV &&
  import.meta.env.VITE_CLYPRA_NATIVE_PREVIEW_ONLY === "1";

export type NativeQualityTier = "full" | "half" | "quarter" | "proxy";
export type NativePixelFormat = "rgba8Srgb" | "rgba16Float";
export type NativePlaybackClockStatus =
  | "audio"
  | "monotonicFallback"
  | "buffering"
  | "stopped";
export type NativeSurfaceStatus =
  | "ready"
  | "resizing"
  | "deviceLost"
  | "recovering"
  | "failed";
export type NativeGpuRuntimeState = "initializing" | "ready" | "failed";

export interface NativeAudioStatus {
  available: boolean;
  running: boolean;
  playing: boolean;
  host: string | null;
  deviceName: string | null;
  sampleRate: number | null;
  channels: number | null;
  sampleFormat: string | null;
  audioPositionTicks: number;
  callbackCount: number;
  renderedFrames: number;
  nonSilentFrames: number;
  lastError: string | null;
  speed: number;
  volume: number;
  muted: boolean;
  /** Number of output callbacks that could not acquire the mixer read lock. */
  mixerLockMisses: number;
  /** Accumulated callback execution time, measured off the network path. */
  callbackTimeUs: number;
  callbackMaxTimeUs: number;
  callbackOverBudgetCount: number;
  /** Output callbacks that rendered silence because the mixer could not be read. */
  underrunCount: number;
  /** CPAL stream errors observed by the non-real-time error callback. */
  streamErrorCount: number;
  /** Total seek() calls since the stream was last started. */
  seekCount: number;
  /** Cumulative seek latency in microseconds since the stream was last started. */
  seekLatencyTotalUs: number;
  /**
   * Microseconds since the last CPAL callback advanced the audio clock.
   * Undefined if the stream has never fired a callback.
   */
  clockFreshnessUs?: number;
  /**
   * Median inter-callback spacing in microseconds.
   * Undefined when fewer than 2 callbacks have fired.
   */
  medianCallbackIntervalUs?: number;
  /**
   * Linear 1 ms histogram of output latency (`playback − callback`) in microseconds,
   * with 513 buckets (0..511 ms + overflow). Undefined when the host audio driver does
   * not populate output timestamps.
   */
  outputLatencyUsHistogram?: number[];
  /** Most recent output latency measurement in microseconds. */
  outputLatencyLastUs?: number;
  /** Minimum output latency measurement in microseconds. */
  outputLatencyMinUs?: number;
  /** Maximum output latency measurement in microseconds. */
  outputLatencyMaxUs?: number;
  /** Cumulative sum of output latency measurements in microseconds. */
  outputLatencySumUs?: number;
  /** Total count of output latency measurements. */
  outputLatencyCount?: number;
}

export interface NativeAudioClipStatus {
  id: string;
  sampleRate: number;
  channels: number;
  sampleCount: number;
  durationTicks: number;
  timelineStartTicks: number;
  gain: number;
  pan: number;
  fadeInTicks: number;
  fadeOutTicks: number;
  channelMode: string;
  downmix: string;
  channelMap: number[] | null;
  preservePitch: boolean;
}

/** Derived evidence from the live native audio clock and mixer. */
export interface NativeAudioDiagnostics {
  status: NativeAudioStatus;
  installedClips: NativeAudioClipStatus[];
  activeClipIds: string[];
  mixerPeak: number;
  clipDiagnostics: Array<{ id: string; active: boolean; mixerPeak: number }>;
}

export interface NativeGpuRuntimeStatus {
  contractVersion: number;
  state: NativeGpuRuntimeState;
  available: boolean;
  adapterName: string | null;
  backend: string | null;
  /** Backend requested for a controlled launch; `backend` is actual. */
  requestedBackend: string | null;
  deviceType: string | null;
  vendorId: number | null;
  deviceId: number | null;
  driver: string | null;
  driverInfo: string | null;
  isSoftwareAdapter: boolean | null;
  surfaceAvailable: boolean;
  failureReason: string | null;
}

/** User-initiated local diagnostics snapshot; safe to serialize or copy. */
export interface NativePreviewPerformanceReport {
  reportVersion: number;
  capturedAtMs: number;
  applicationVersion: string;
  /** Cargo profile of the running native binary: debug or release. */
  buildProfile: "debug" | "release" | string;
  operatingSystem: string;
  architecture: string;
  /** Git commit SHA of the binary. Absent when built outside a git repo. */
  gitCommit?: string;
  /** True when the binary was built from a dirty working tree. */
  gitDirty?: boolean;
  gpu: NativeGpuRuntimeStatus | null;
  audio?: NativeAudioStatus | null;
  preview: NativeFrameServiceStats | null;
  stageDiagnoses: NativePreviewStageDiagnosis[];
  pushBridge: NativePlaybackPushStatus | null;
  playbackCacheInsertSkipped?: boolean;
  coldStart?: ColdStartReport;
  lifecycle?: NativeLifecycleAccounting;
}

export interface NativeLifecycleAccounting {
  requests: {
    accepted: number;
    terminal: number;
    presented: number;
    superseded: number;
    coalesced: number;
    cancelled: number;
    droppedBeforePresent: number;
    failed: number;
    abandoned: number;
  };
  requestsUnresolved: number;
  frames: {
    produced: number;
    presented: number;
    droppedUnderBackpressure: number;
    obsoleteBeforePresentation: number;
    failedAfterRecovery: number;
    abandoned: number;
  };
}

export interface NativePlaybackPushStatus {
  active: boolean;
  senderStarted: boolean;
  renderWorkerStarted: boolean;
  supersededMailbox: number;
  streamStall: number;
  stallRecovered: number;
  closedChannel: number;
}

export interface NativePreviewStageDiagnosis {
  mode: NativePreviewMode;
  sampleCount: number;
  dominantStage: string;
  dominantP95Us: number;
  recommendedNextStep:
    | "prioritize-decode"
    | "investigate-hardware-download"
    | "investigate-bridge"
    | "investigate-render-upload"
    | "investigate-queue"
    | "warm-up-or-cache"
    | "collect-more-samples"
    | string;
}

export interface NativePerformanceBudget {
  targetFps: number;
  maxFrameRenderTimeUs: number;
  maxSeekLatencyMs: number;
  maxCpuBridgeBytesPerSecond: number;
  maxCacheBytes: number;
}

export interface NativePerformanceSample {
  requestId: string;
  frameIndex: number;
  decodeTimeUs: number;
  composeTimeUs: number;
  readbackTimeUs: number;
  totalTimeUs: number;
  bytesTransferred: number;
  cacheHit: boolean;
  generation?: number;
  mode?: NativePreviewMode;
  quality?: NativeQualityTier;
  strategy?: "HOT" | "WARM" | "COLD";
  /** Actual decoded-frame transfer path, not the scheduling/cache strategy. */
  transferPath?:
    | "dxgi-zero-copy"
    | "metal-zero-copy-nv12"
    | "metal-zero-copy-p010"
    | "cpu-nv12"
    | "cpu-p010"
    | "cpu-rgba"
    | "lookahead-queue"
    | "unchanged-skipped"
    | "mixed"
    | "gpu-raster"
    | "unknown"
    | string;
  cancelled?: boolean;
  stale?: boolean;
  dropped?: boolean;
  seekTimeUs?: number;
  conversionTimeUs?: number;
  uploadTimeUs?: number;
  presentTimeUs?: number;
  decodeUs?: number;
  conversionUploadUs?: number;
  composeUs?: number;
  readbackUs?: number;
  /** Coarse CPU bracket from readback submission to map_async completion. */
  mapWaitUs?: number;
  /** False means mapWaitUs is a portable CPU bracket, not a GPU query. */
  timestampQueryAvailable?: boolean;
  presentUs?: number;
  schedulerWaitUs?: number;
  lookaheadWaitUs?: number;
  coldStartInitUs?: number;
  /** Time a decoded lookahead frame waited ready to be presented. */
  queueResidencyUs?: number;
  ipcWaitUs?: number;
  decoderMutexWaitUs?: number;
  actorWaitUs?: number;
  channelEnqueueUs?: number;
  actorQueueWaitUs?: number;
  gpuQueueWaitUs?: number;
  surfaceAcquireUs?: number;
  submitPresentUs?: number;
  /** Capability policy chosen once at native playback-session startup. */
  capabilityPolicy?: "full" | "reduced" | "proxy" | string;
  /** Duration of the startup capability probe, in microseconds. */
  capabilityProbeUs?: number;
  /** Time spent demuxing packets from container and file I/O (Option 3). */
  demuxWaitUs?: number;
  /** Container format name (e.g. "mp4", "matroska,webm", "mov"). */
  containerFormat?: string;
  /** Whether hardware decoding acceleration is active for the frame stream. */
  isHardwareAccelerated?: boolean;
  /** Container seeks required for this decode; steady playback should be zero after warm-up. */
  decoderSeekCount?: number;
  /** Decoder output frames consumed to resolve one preview request. */
  decoderFramesDecoded?: number;
  /** CPU download time when a hardware frame had to leave GPU memory. */
  hardwareFrameDownloadUs?: number;
  /** CPU scale/colorspace conversion time before GPU upload. */
  scaleColorspaceUs?: number;
  sourceWidth?: number;
  sourceHeight?: number;
  sourceBitsPerRawSample?: number;
  /** Source FPS × 1,000 (e.g. 29.97 FPS is 29970). */
  sourceFrameRateMilli?: number;
  unaccountedUs?: number;
  codecName?: string;
  hardwareFramesDownloaded?: number;
  stageOverlapUs?: number;
  /** How this request was satisfied by the decoder. */
  servedFrom?:
    | "decoded-in-request"
    | "ready-cache"
    | "reused-current"
    | "unchanged-skipped";
  /** Hardware decode device type (e.g. "d3d11va", "videotoolbox", "vaapi", "software"). */
  hwDeviceType?: string;
  /** Time waiting to acquire the NativeFrameService cache lock (consumer path). */
  cacheLockWaitUs?: number;
  /** Time to insert the decoded frame into the NativeFrameService cache. */
  cacheInsertUs?: number;
  dropReason?:
    | "stale"
    | "cancelled"
    | "late-for-audio"
    | "present-failed"
    | string;
  /**
   * Windows only: whether DXGI zero-copy was latched off when this sample
   * was collected.  `null` = non-Windows or state unknown.
   * Never coerce `null` to `false` — they have different meanings.
   */
  dxgiLatchedOff?: boolean | null;
  /** Kebab-case reason code for the latch; null unless dxgiLatchedOff is true. */
  dxgiLatchReason?: DxgiLatchReasonCode | null;
  /**
   * Context captured at the moment the latch fired.
   * Contains codec, bitDepth, sourceWidth, sourceHeight, hwDeviceType, latchedAtMs.
   * Null on non-Windows or for samples recorded after the latch (context is
   * only populated on the triggering sample).
   */
  dxgiLatchContext?: {
    codec?: string | null;
    bitDepth?: number | null;
    sourceWidth?: number | null;
    sourceHeight?: number | null;
    hwDeviceType?: string | null;
    latchedAtMs?: number;
  } | null;
  /** Normalised codec / decoder name (e.g. "h264", "hevc", "av1"). */
  decoderName?: string;
  /** Presenter path active at frame time ("native-surface" or "bridge"). */
  presenter?: "native-surface" | "bridge" | string;
  /**
   * Effective lookahead depth chosen by the scheduler for this prefetch pass.
   * Only populated on PlaybackLookahead samples. Correlate with actorWait
   * and queueResidencyUs to tune the horizon for a given GPU/framerate.
   */
  lookaheadHorizonFrames?: number;
  /**
   * Which gate in deadline_aware_lookahead_count determined the horizon.
   * One of "unclamped" | "latency-cap" | "rate-bound" | "decode-floor".
   * Only present when lookaheadHorizonFrames is set.
   */
  lookaheadClampReason?: "unclamped" | "latency-cap" | "rate-bound" | "decode-floor" | string;
}

export interface NativePerformanceSampleBatch {
  samples: NativePerformanceSample[];
  firstSequence: number;
  lastSequence: number;
  nextSequence: number;
  oldestSequence: number;
  latestSequence: number;
  truncated: boolean;
}

export type NativePreviewMode =
  | "playback"
  | "playback-lookahead"
  | "seek"
  | "scrub"
  | "frame-step"
  | "prefetch";

export interface NativeStagePercentiles {
  p50: number | null;
  p95: number | null;
  p99: number | null;
  sampleCount: number;
}

export type NativeFrameDisposition =
  | "presented"
  | "late"
  | "superseded"
  | "queue-starved";

export interface NativeModeStats {
  mode: NativePreviewMode;
  decode: NativeStagePercentiles;
  packetDecode: NativeStagePercentiles;
  conversionUpload: NativeStagePercentiles;
  compose: NativeStagePercentiles;
  readback: NativeStagePercentiles;
  mapWait: NativeStagePercentiles;
  present: NativeStagePercentiles;
  schedulerWait: NativeStagePercentiles;
  lookaheadWait: NativeStagePercentiles;
  coldStartInit: NativeStagePercentiles;
  queueResidency: NativeStagePercentiles;
  ipcWait: NativeStagePercentiles;
  decoderMutexWait: NativeStagePercentiles;
  actorWait?: NativeStagePercentiles;
  channelEnqueue?: NativeStagePercentiles;
  actorQueueWait?: NativeStagePercentiles;
  demuxWait: NativeStagePercentiles;
  decoderSeekCount: NativeStagePercentiles;
  decoderFramesDecoded: NativeStagePercentiles;
  hardwareFrameDownload: NativeStagePercentiles;
  scaleColorspace: NativeStagePercentiles;
  gpuQueueWait: NativeStagePercentiles;
  surfaceAcquire: NativeStagePercentiles;
  submitPresent: NativeStagePercentiles;
  stageOverlap: NativeStagePercentiles;
  /** Time within each invoke not attributed to any measured stage (µs). */
  unaccounted: NativeStagePercentiles;
  uniqueFramesDelivered: number;
  repeatedFramesDelivered: number;
  deliveredUniqueFps: number | null;
  windowSource: string;
  sampleSpanMs: number | null;
  droppedCount: number;
  staleCount: number;
  presentedCount?: number;
  lateCount?: number;
  supersededCount?: number;
  queueStarvedCount?: number;
  /**
   * Percentiles of lookaheadHorizonFrames across PlaybackLookahead samples.
   * Use to verify which effective depth the scheduler chose most often.
   */
  lookaheadHorizon: NativeStagePercentiles;
  /** Passes where latency-cap was the binding gate. */
  lookaheadClampLatencyCount: number;
  /** Passes where rate-bound was the binding gate (typical steady state). */
  lookaheadClampRateCount: number;
  /** Passes where decode-floor expanded the horizon above rate-bound. */
  lookaheadClampFloorCount: number;
  /** Passes where the configured count was within all gates (unclamped). */
  lookaheadClampUnclampedCount: number;
  /** Consumer cache lock wait percentiles. */
  cacheLockWait: NativeStagePercentiles;
  /** Cache insert duration percentiles (consumer path). */
  cacheInsert: NativeStagePercentiles;
  /** Frames served directly from the decode path (no cache hit). */
  servedFromDecodedCount: number;
  /** Frames served from the ready (already-decoded) cache. */
  servedFromReadyCacheCount: number;
  /** Frames served by reusing the most recently presented frame. */
  servedFromReusedCurrentCount: number;
  /** Frames short-circuited via the 12-byte UNCH sentinel because the playback head has not advanced. */
  skippedUnchangedCount: number;
  /** Lookahead frames decoded on GPU without host CPU transfer (Arm 2b in production). */
  lookaheadDownloadsSkippedCount: number;
  /** Producer frames decoded+downloaded and then evicted before being presented. */
  downloadsWastedCount: number;
}

export interface NativeFrameServiceStats {
  totalRequests: number;
  cacheHits: number;
  cacheMisses: number;
  cachedEntries: number;
  cachedBytes: number;
  cacheBudgetBytes: number;
  cacheEvictionCount: number;
  cacheRejectedEntryCount: number;
  lastSample: NativePerformanceSample | null;
  lastSampleSequence?: number;
  windowStartedAtMs?: number;
  windowRequestCount?: number;
  windowDroppedFrames?: number;
  windowStaleFrames?: number;
  windowCancelledFrames?: number;
  windowSeekP50Ms?: number;
  windowSeekP95Ms?: number;
  windowSeekP99Ms?: number;
  windowCacheHitRate?: number;
  modeStats?: NativeModeStats[];
  /** PR4: total times schedule_lookahead_predecode was called. */
  lookaheadTriggerCount?: number;
  /** PR4: times a trigger was dropped by the in-flight guard. */
  lookaheadTriggerDropped?: number;
  /** PR4: cumulative producer idle time in ms between prime calls. */
  producerIdleTotalMs?: number;
  /** PR4: latest ahead-of-audio-clock measurement in ms (positive = ahead). */
  producerAheadOfClockMs?: number;
  /** Lifetime hits on the VRAM SDF text layer cache since process start. Expected 0 for Canvas 2D / worker paths. */
  textLayerCacheHits?: number;
  /** Lifetime hits on the native SDF glyph cache since process start. */
  glyphCacheHits?: number;
  /** Lifetime misses on the native SDF glyph cache since process start. */
  glyphCacheMisses?: number;
}

export const NATIVE_PLAYBACK_POLICY = {
  maxAvDriftMs: 16,
  videoDropThresholdMs: 20,
  minAudioBufferMs: 100,
  maxVideoLookaheadMs: 200,
} as const;

export const NATIVE_PERFORMANCE_BUDGET: NativePerformanceBudget = {
  targetFps: 60,
  maxFrameRenderTimeUs: 16_667,
  maxSeekLatencyMs: 100,
  maxCpuBridgeBytesPerSecond: 500_000_000,
  maxCacheBytes: 1_073_741_824,
};

export interface NativeSurfaceGeometry {
  xPhysical: number;
  yPhysical: number;
  widthPhysical: number;
  heightPhysical: number;
  devicePixelRatio: number;
  viewportCropX?: number;
  viewportCropY?: number;
  viewportCropW?: number;
  viewportCropH?: number;
}

export interface NativeSurfaceProbe {
  contractVersion: number;
  status: NativeSurfaceStatus;
  geometry: NativeSurfaceGeometry;
  windowWidthPhysical: number;
  windowHeightPhysical: number;
  adapterName: string;
  backend: string;
  format: string;
  presentMode: string;
  alphaMode: string;
  supportedFormats: string[];
}

export interface NativeSurfacePresentation {
  contractVersion: number;
  requestId: string;
  frameIndex: number;
  phaseId?: string | null;
  presented: boolean;
  dropped: boolean;
  audioPositionTicks: number;
  frameAgeTicks: number;
  surface: NativeSurfaceProbe;
  generation?: number;
  mode?: "playback" | "scrub" | "seek" | "frameStep" | "transformDrag";
  stale?: boolean;
  cancelled?: boolean;
  terminalDisposition?:
    | "presented"
    | "superseded"
    | "cancelled"
    | "dropped-before-present"
    | "failed";
  /** Stable source-level classification; prefer this over legacy strings. */
  outcome?: "presented" | "superseded" | "droppedBeforePresent";
  dropReason?:
    | "stale"
    | "cancelled"
    | "late-for-audio"
    | "present-failed"
    | "lookahead-miss"
    | "superseded"
    | "backpressure";
  dropReasonCode?:
    | "lookahead-miss"
    | "late-for-audio"
    | "superseded"
    | "backpressure";
  timings?: {
    totalUs: number;
    decodeUs: number;
    decoderMutexWaitUs: number;
    actorWaitUs?: number;
    channelEnqueueUs?: number;
    actorQueueWaitUs?: number;
    demuxWaitUs?: number;
    conversionUploadUs: number;
    composeUs: number;
    surfaceAcquireUs: number;
    gpuQueueWaitUs?: number;
    submitPresentUs: number;
    lookaheadWaitUs?: number;
    coldStartInitUs?: number;
    queueResidencyUs?: number;
    queueHit: boolean;
  };
}

/**
 * A latest-value native demand can terminate before presentation when it is
 * superseded, cancelled at a recency fence, or fails in the presentation
 * pipeline. The visible target generation is kept separate from the native
 * cancellation epoch so forward scrub acknowledgements remain correlatable.
 */
export interface NativePlaybackDemandTerminal {
  requestId: string;
  /** Internal native lifecycle identity; external request IDs may be reused. */
  lifecycleRequestId?: string;
  generation?: number;
  cancellationEpoch: number;
  frameIndex: number;
  phaseId?: string | null;
  disposition:
    | "presented"
    | "coalesced"
    | "superseded"
    | "cancelled"
    | "dropped-before-present"
    | "failed";
  outcome?:
    | "presented"
    | "coalesced"
    | "superseded"
    | "cancelled"
    | "droppedBeforePresent"
    | "failed";
  workload?:
    | "playback"
    | "pausedInteraction"
    | "seekCold"
    | "seekWarm"
    | "scrub"
    | "frameStep";
  stage: "mailbox" | "audio-clock" | "recency-fence" | "decode" | "presentation";
  reason: string;
  scrubDirection?: "forward" | "backward" | "stationary";
  actorWaitUs?: number;
  actorQueueWaitUs?: number;
  decoderMutexWaitUs?: number;
  queueResidencyUs?: number;
  queueHit?: boolean;
  /** Concrete native presentation error, when disposition is failed. */
  error?: string;
  surfaceState?: {
    runtimeEpoch: number;
    configured: boolean;
    hasSurface: boolean;
    hasSurfaceWindow: boolean;
    shown: boolean;
    format?: string;
    probeStatus?: string;
  };
}

/** Frontend-owned timeout/abandonment finalization for an accepted demand. */
export interface NativePlaybackDemandAbandonment {
  requestId: string;
  frameIndex: number;
  generation?: number;
  cancellationEpoch: number;
  isScrubbing: boolean;
  mode?: NativeFrameRequest["mode"];
  scrubDirection?: NativeScrubDirection;
  outcome: "superseded" | "cancelled" | "droppedBeforePresent" | "failed";
  reason: string;
}

export interface NativeSyncDriftSnapshot {
  n: number;
  avg_micros: number;
  min_signed_micros?: number | null;
  max_signed_micros?: number | null;
  max_abs_micros: number;
  p50_abs_micros?: number;
  p95_abs_micros: number;
  suppressed_n?: number;
  p95_abs_micros_suppressed?: number | null;
  suppression_multiplier?: number;
  suppression_floor_us?: number;
}

export interface NativeSyncFramePacingSnapshot {
  n: number;
  target_interval_micros: number;
  stddev_micros: number;
  jank_events: number;
}

export interface NativeSyncSeekSnapshot {
  n: number;
  avg_latency_micros: number;
  max_latency_micros: number;
  correct: number;
  events: Array<{
    requested_ticks: number;
    presented_ticks: number;
    latency_micros: number;
    correct: boolean;
    generation?: number;
  }>;
}

/** Snapshot returned by the native A/V synchronization metrics command. */
export interface NativeSyncMetricsSnapshot {
  av_drift: NativeSyncDriftSnapshot;
  frame_pacing: NativeSyncFramePacingSnapshot;
  dropped_frames: number;
  seeks: NativeSyncSeekSnapshot;
  timestamp_epoch_ms: number;
}

/** Source breakdown of rendered frames in the session. */
export interface NativeFramesBySource {
  dxgiNv12: number;
  metalNv12: number;
  metalP010: number;
  cpuNv12: number;
  cpuP010: number;
  cpuRgba: number;
  unknown: number;
}

export interface NativeFrameTime {
  frameIndex: number;
  ticks: number;
  timescale: number;
}

export interface NativeColorPolicy {
  version: number;
  workingSpace: "linear-rec709";
  outputFormat: NativePixelFormat;
  toneMapHdrToSdr: boolean;
  displayProfile: "srgb-reference";
}

export interface NativeVideoLayerSnapshot {
  layerId?: string;
  assetId: string;
  videoPath: string;
  sourceTime: NativeFrameTime;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  zIndex: number;
  blendMode: string;
  crop?: import("@/core/media/cropMath").NormalizedCrop;
  colorGrade?: NativeColorGradeSnapshot;
  bodyEffect?: NativeBodyEffectSnapshot;
}

export interface NativeTransitionSnapshot {
  outgoingLayer: string;
  incomingLayer: string;
  transitionType: string;
  progress: number;
  feather?: number;
  intensity?: number;
  /** Optional color used by fade-through-color transitions. */
  fadeColor?: [number, number, number, number];
}

export interface NativeBodyEffectSnapshot {
  maskAssetId: string;
  renderer:
    | "body_outline"
    | "body_glow"
    | "body_segmentation_glow"
    | "body_particles"
    | "body_cutout"
    | "subject_cutout"
    | "body_cutout_stroke_straight"
    | "body_cutout_stroke_solid"
    | "body_cutout_stroke_offset"
    | "body_cutout_stroke_dotted";
  colorR: number;
  colorG: number;
  colorB: number;
  strength: number;
  radius: number;
  time: number;
  strokeOpacity?: number;
  /** `0` = legacy `body_cutout` (default); `1` = `spatial_cutout_v1` output-width-normalized choke & feather. */
  matteParamsVersion?: number;
  /** Output width in pixels used when `matteParamsVersion === 1`. */
  outputWidthPx?: number;
}

export interface NativeColorGradeSnapshot {
  exposure: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  brightness: number;
  sepia: number;
  grayscale: number;
  hueRotate: number;
  vignette: number;
  invert: number;
  grainIntensity: number;
  grainSize: number;
  /** Tonal-range adjustments (−1..1, 0 = neutral) */
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  /** Fade to mid-gray (0..1) */
  fade: number;
  lutId?: string;
  lutIntensity: number;
  lutSize: number;
  lutProtectSkinTone?: number;
  blurStrength: number;
  blurRadius: number;
  pixelateSize: number;
  scanlineCount: number;
  scanlineIntensity: number;
  rgbSplitX: number;
  rgbSplitY: number;
  chromaticAmount?: number;
  chromaticAngle?: number;
  chromaticEdgeFeather?: number;
  vibranceAmount: number;
  vibranceProtectedHueR: number;
  vibranceProtectedHueG: number;
  vibranceProtectedHueB: number;
  lift: number;
  crossProcessAmount: number;
  channelMixR: number;
  channelMixG: number;
  channelMixB: number;
  channelMixEnabled: number;
  duotoneDarkR: number;
  duotoneDarkG: number;
  duotoneDarkB: number;
  duotoneLightR: number;
  duotoneLightG: number;
  duotoneLightB: number;
  duotoneEnabled: number;
  shadowTintR: number;
  shadowTintG: number;
  shadowTintB: number;
  shadowTintStrength: number;
  highlightTintR: number;
  highlightTintG: number;
  highlightTintB: number;
  highlightTintStrength: number;
  splitBalance: number;
  glowColorR: number;
  glowColorG: number;
  glowColorB: number;
  glowStrength: number;
  glowRadius: number;
  flashColorR: number;
  flashColorG: number;
  flashColorB: number;
  flashStrength: number;
  flickerStrength: number;
  strobeFrequency: number;
  strobeTime: number;
  strobeStrength: number;
  lightLeakColorR: number;
  lightLeakColorG: number;
  lightLeakColorB: number;
  lightLeakStrength: number;
  lightLeakAngle: number;
  lightLeakTime: number;
  glitchIntensity?: number;
  glitchTime?: number;
  glitchSliceCount?: number;
  glitchColorShift?: number;
  distortionType?: number;
  distortionStrength?: number;
  distortionTime?: number;
  distortionFrequency?: number;
  /** Procedural fire overlay: height, particle count, intensity, time. */
  fireParams?: [number, number, number, number];
  fireColor1?: [number, number, number, number];
  fireColor2?: [number, number, number, number];
  fireColor3?: [number, number, number, number];
  /** Procedural particles: count, size, drift speed, intensity. */
  particleParams?: [number, number, number, number];
  /** RGB plus mode (1 particles, 2 dust; fractional .5 means edge fade). */
  particleColor?: [number, number, number, number];
  particleTime?: number;
  /** Number of active per-channel HSL entries (0 = disabled). */
  hslChannelCount?: number;
  /** Each entry: [hue_offset_rad, sat_offset (−1..1), bri_offset (−1..1), center_hue_rad]. Up to 8. */
  hslChannels?: Array<[number, number, number, number]>;
  /** Geometric SDF mask shape: 0 = off, 1 = rect, 2 = circle, 3 = split (negative = inverted). */
  maskShape?: number;
  /** Normalized mask extent [0.05..1.0]. */
  maskSize?: number;
  /** Normalized mask feather [0.0..0.5]. */
  maskFeather?: number;
  /** Optional monotone cubic Hermite color curves (Master, Red, Green, Blue). */
  curves?: {
    master: Array<{ x: number; y: number }>;
    red: Array<{ x: number; y: number }>;
    green: Array<{ x: number; y: number }>;
    blue: Array<{ x: number; y: number }>;
  };
  /** Skin retouch smoothing [0.0..=1.0]. */
  retouchSmooth?: number;
  /** Skin retouch brightening [0.0..=1.0]. */
  retouchBrighten?: number;
  /** Skin retouch warmth [-1.0..=1.0]. */
  retouchWarmth?: number;
}

export interface NativeRasterLayerSnapshot {
  layerId?: string;
  assetId: string;
  /** RGBA8 bytes, omitted after native asset registration. */
  rgba?: Uint8ClampedArray | number[];
  /** Dimensions of the immutable uploaded texture. */
  width: number;
  height: number;
  /** Placement dimensions. Defaults to the texture dimensions for legacy callers. */
  displayWidth?: number;
  displayHeight?: number;
  x: number;
  y: number;
  rotation: number;
  opacity: number;
  zIndex: number;
  blendMode: string;
  /** Color grading and adjustments applied during compositing. Applies to image clips. */
  colorGrade?: NativeColorGradeSnapshot;
  /** Mask-only assets are uploaded but omitted from visible compositing. */
  isMask?: boolean;
  /** Text bridge assets are tracked separately from other native overlays. */
  isText?: boolean;
  /** Optional kinetic plane (`"front" | "behind"`). Omit for legacy z-order. */
  layerPlane?: "front" | "behind";
  /** `0` = legacy blur (default); `1` = two-pass separable Gaussian blur. */
  blurParamsVersion?: number;
  /** Blur radius in output pixels when `blurParamsVersion === 1`. */
  blurRadiusPx?: number;
}

export interface NativeTextLayerSnapshot {
  layerId?: string;
  text: string;
  fontId: string;
  fontSize: number;
  /** CSS weight normalized to a stable native string (normal, bold, or 100–900). */
  fontWeight?: string;
  fontStyle?: "normal" | "italic";
  letterSpacing?: number;
  lineHeight?: number;
  color?: [number, number, number, number];
  textAlign?: string;
  verticalAlign?: string;
  x: number;
  y: number;
  boxWidth?: number;
  boxHeight?: number;
  rotation?: number;
  opacity?: number;
  zIndex?: number;
  blendMode?: string;
  strokeColor?: [number, number, number, number];
  strokeWidth?: number;
  shadowColor?: [number, number, number, number];
  shadowOffset?: [number, number];
  shadowBlur?: number;
  background?: {
    color: [number, number, number, number];
    padding: number;
    borderRadius: number;
  };
  runs?: Array<{
    text: string;
    color?: [number, number, number, number];
    highlighted?: boolean;
  }>;
  /** Template identity and already-resolved customization payload. */
  templateId?: string;
  templateData?: Record<string, unknown>;
  effect?: {
    effectId: string;
    effectVersion: number;
    parameterOverrides?: Record<string, any>;
    definition?: {
      displayName?: string;
      params?: Record<string, any>;
      passes: Array<{
        primitive: string;
        tier?: string;
        params?: Record<string, any>;
      }>;
    };
  };
}

export interface NativeTransform2D {
  tx?: number;
  ty?: number;
  sx?: number;
  sy?: number;
  rotation?: number;
}

export interface NativeEffectLayerSnapshot {
  layerId?: string;
  assetPath: string;
  frame: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  opacity?: number;
  zIndex?: number;
  blendMode?: string;
  transform?: NativeTransform2D;
}

export interface NativeEffectPackSnapshot {
  layerId: string;
  id: string;
  wgsl: string;
  sha256: string;
  time: number;
  duration: number;
  progress: number;
  params: number[];
}

export interface NativeProjectSnapshot {
  schemaVersion: number;
  projectRevision: string;
  /** Authoritative project frame rate used by native pacing telemetry. */
  frameRate?: number;
  canvasWidth: number;
  canvasHeight: number;
  clearColor: [number, number, number, number];
  videoLayers: NativeVideoLayerSnapshot[];
  rasterLayers?: NativeRasterLayerSnapshot[];
  textLayers?: NativeTextLayerSnapshot[];
  effectLayers?: NativeEffectLayerSnapshot[];
  effectPacks?: NativeEffectPackSnapshot[];
  transition?: NativeTransitionSnapshot;
}

export interface NativeFrameRequest {
  contractVersion: number;
  requestId: string;
  frameTime: NativeFrameTime;
  project: NativeProjectSnapshot;
  outputWidth: number;
  outputHeight: number;
  quality: NativeQualityTier;
  colorPolicy: NativeColorPolicy;
  renderGraphVersion: number;
  /** Optional asynchronous seek identity; omitted by legacy callers. */
  generation?: number;
  mode?:
    | "playback"
    | "playback-lookahead"
    | "scrub"
    | "seek"
    | "frameStep"
    | "transformDrag"
    | "prefetch";
  scrubVelocityPxPerSecond?: number;
  requestedAtMs?: number;
  isScrubbing?: boolean;
  allowKeyframeApprox?: boolean;
  /** Optional normalized [0..1] screen-X threshold for preview-only before/after wipe. */
  compareWipeX?: number;
  /** Optional dev-only correlation ID for devlog request-to-paint spans. */
  devlogFlow?: number;
}

export type NativeFrameRequestInput = Omit<
  NativeFrameRequest,
  "contractVersion"
>;

/** Single construction point for preview, filmstrip, and export requests. */
export function createNativeFrameRequest(
  input: NativeFrameRequestInput,
): NativeFrameRequest {
  return {
    contractVersion: NATIVE_CORE_CONTRACT_VERSION,
    ...input,
  };
}

export interface NativePlaybackPlan {
  contractVersion: number;
  projectRevision: string;
  frameRate: number;
  durationFrames: number;
  audioTrackCount: number;
}

export interface NativePlaybackFrameDemand {
  contractVersion: number;
  requestId: string;
  frameTime: NativeFrameTime;
  generation?: number;
  /** Decoder/queue cancellation boundary; separate from the visible target. */
  cancellationEpoch?: number;
  mode?: NativeFrameRequest["mode"];
  quality?: NativeFrameRequest["quality"];
  allowKeyframeApprox?: boolean;
  isScrubbing?: boolean;
  scrubDirection?: NativeScrubDirection;
  effectPacks?: NativeEffectPackSnapshot[];
  videoLayers: Array<{
    layerId?: string;
    sourceTime: NativeFrameTime;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    opacity: number;
    zIndex: number;
    colorGrade?: NativeColorGradeSnapshot;
    bodyEffect?: NativeBodyEffectSnapshot;
  }>;
  rasterLayers: Array<{
    layerId?: string;
    assetId: string;
    width: number;
    height: number;
    displayWidth?: number;
    displayHeight?: number;
    x: number;
    y: number;
    rotation: number;
    opacity: number;
    zIndex: number;
    blendMode?: string;
    isMask?: boolean;
  }>;
  textLayers: Array<{
    layerId?: string;
    x: number;
    y: number;
    rotation: number;
    opacity: number;
    zIndex: number;
  }>;
  transitionProgress?: number;
}

export type NativeScrubDirection = "forward" | "backward" | "stationary";

/** Build the compact per-frame update for the persistent Rust Native session. */
export function createNativePlaybackFrameDemand(
  request: NativeFrameRequest,
  lifecycle?: {
    cancellationEpoch?: number;
    isScrubbing?: boolean;
    scrubDirection?: NativeScrubDirection;
  },
): NativePlaybackFrameDemand {
  return {
    contractVersion: request.contractVersion,
    requestId: request.requestId,
    frameTime: request.frameTime,
    generation: request.generation,
    cancellationEpoch: lifecycle?.cancellationEpoch,
    mode: request.mode,
    quality: request.quality,
    allowKeyframeApprox: request.allowKeyframeApprox,
    isScrubbing: lifecycle?.isScrubbing ?? request.isScrubbing === true,
    scrubDirection: lifecycle?.scrubDirection,
    effectPacks: request.project.effectPacks ?? [],
    videoLayers: request.project.videoLayers.map((layer) => ({
      layerId: layer.layerId,
      sourceTime: layer.sourceTime,
      x: Number.isFinite(layer.x) ? layer.x : 0,
      y: Number.isFinite(layer.y) ? layer.y : 0,
      width: Number.isFinite(layer.width) && (layer.width ?? 0) > 0 ? layer.width : request.project.canvasWidth,
      height: Number.isFinite(layer.height) && (layer.height ?? 0) > 0 ? layer.height : request.project.canvasHeight,
      rotation: Number.isFinite(layer.rotation) ? layer.rotation : 0,
      opacity: Number.isFinite(layer.opacity) ? layer.opacity : 1,
      zIndex: Number.isFinite(layer.zIndex) ? layer.zIndex : 0,
      colorGrade: layer.colorGrade,
      bodyEffect: layer.bodyEffect,
    })),
    rasterLayers: (request.project.rasterLayers ?? []).map((layer) => ({
      layerId: layer.layerId,
      assetId: layer.assetId,
      width: layer.width,
      height: layer.height,
      displayWidth: layer.displayWidth,
      displayHeight: layer.displayHeight,
      x: Number.isFinite(layer.x) ? layer.x : 0,
      y: Number.isFinite(layer.y) ? layer.y : 0,
      rotation: layer.rotation ?? 0,
      opacity: layer.opacity ?? 1,
      zIndex: layer.zIndex ?? 0,
      blendMode: layer.blendMode,
      isMask: layer.isMask ?? false,
    })),
    textLayers: (request.project.textLayers ?? []).map((layer) => ({
      layerId: layer.layerId,
      x: Number.isFinite(layer.x) ? layer.x : 0,
      y: Number.isFinite(layer.y) ? layer.y : 0,
      rotation: layer.rotation ?? 0,
      opacity: layer.opacity ?? 1,
      zIndex: layer.zIndex ?? 0,
    })),
    transitionProgress: request.project.transition?.progress,
  };
}

export interface NativePlaybackState {
  contractVersion: number;
  projectRevision: string;
  audioPositionTicks: number;
  presentedFrame: number | null;
  droppedFrames: number;
  buffering: boolean;
  clockStatus: NativePlaybackClockStatus;
  /** Native monotonic timestamp in nanoseconds captured when audio position was sampled. */
  sampledAtNs?: number;
}

export function secondsToNativeTime(
  seconds: number,
  frameIndex = 0,
): NativeFrameTime {
  return {
    frameIndex,
    ticks: Math.max(0, Math.round(seconds * NATIVE_CORE_TIME_SCALE)),
    timescale: NATIVE_CORE_TIME_SCALE,
  };
}

export function frameIndexToNativeTime(
  frameIndex: number,
  frameRate: number,
): NativeFrameTime {
  const safeRate = Number.isFinite(frameRate) && frameRate > 0 ? frameRate : 30;
  return secondsToNativeTime(frameIndex / safeRate, frameIndex);
}

export const DEFAULT_NATIVE_COLOR_POLICY: NativeColorPolicy = {
  version: 1,
  workingSpace: "linear-rec709",
  outputFormat: "rgba8Srgb",
  toneMapHdrToSdr: true,
  displayProfile: "srgb-reference",
};

export {
  getColdStartReport,
  recordFrontendLaunchMilestones,
  markGpuAwaited,
  recordColdStartSpan,
  getBenchRunConfig,
  writeBenchReport,
} from "./tauri";
export type { BenchRunConfig } from "./tauri";
