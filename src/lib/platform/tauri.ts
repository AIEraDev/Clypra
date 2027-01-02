import { invoke, Channel } from "@tauri-apps/api/core";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AudioFadeCurve, DensityLevel, ThumbnailTile } from "../../types";
import type { ColdStartReport } from "./nativeCore";
import { toNativePath } from "./pathConversion";
import { getApiBaseUrl } from "@/lib/api/apiUtils";
import { getAppVersion } from "@/lib/app/appVersion";
import { dlog, dspan } from "@/lib/devLog";
import type {
  NativeFrameRequest,
  NativeFrameServiceStats,
  NativePerformanceSampleBatch,
  NativeAudioDiagnostics,
  NativeAudioStatus,
  NativeAudioClipStatus,
  NativeGpuRuntimeStatus,
  NativePreviewPerformanceReport,
  NativePlaybackPlan,
  NativePlaybackFrameDemand,
  NativePlaybackDemandAbandonment,
  NativePlaybackState,
  NativeFrameTime,
  NativeSurfaceGeometry,
  NativeSurfaceProbe,
  NativeSurfacePresentation,
  NativeRasterLayerSnapshot,
  NativeSyncMetricsSnapshot,
  NativeFramesBySource,
} from "./nativeCore";
import { recordRasterUpload } from "@/lib/playback/textMetrics";

export type { NativeFramesBySource };

export const isTauriRuntime = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export interface DevLogUploadResult {
  sessionId: string;
  location: string;
  archiveSize: number;
}

export async function uploadLatestDevLogSession(): Promise<DevLogUploadResult> {
  if (!isTauriRuntime()) {
    throw new Error("Diagnostic log upload requires the desktop runtime");
  }
  const appVersion = await getAppVersion().catch(() => undefined);
  return invoke<DevLogUploadResult>("devlog_upload_latest_session", {
    apiBaseUrl: getApiBaseUrl(),
    appVersion,
  });
}

export interface NativeMediaStream {
  index: number;
  type: "audio" | "video" | "data" | "subtitle" | "unknown";
  codec: string;
  codecLongName?: string;
  duration?: number;
  timeBaseNum?: number;
  timeBaseDen?: number;
  sampleRate?: number;
  channels?: number;
  channelLayout?: string;
  bitrate?: number;
  language?: string;
  label?: string;
  width?: number;
  height?: number;
  rFrameRate?: string;
  avgFrameRate?: string;
  pixFmt?: string;
  colorSpace?: string;
  colorTransfer?: string;
  colorPrimaries?: string;
  deviceOrigin?: string;
  deviceModel?: string;
  isVfr?: boolean;
  isHighRisk?: boolean;
  riskFactors?: string[];
}

export interface AudioExtractionRequest {
  sourceAssetId: string;
  sourcePath: string;
  sourceStreamIndex: number;
  mode?: "auto" | "streamCopy" | "transcode";
  outputCodec?: string;
  outputContainer?: string;
}

export interface AudioClipExportRequest {
  sourcePath: string;
  sourceStreamIndex: number;
  outputPath: string;
  trimStartSeconds: number;
  sourceDurationSeconds: number;
  speed: number;
  volume: number;
  loudnessGainDb?: number;
  truePeakDbtp?: number;
}

export interface AudioLoudnessRequest {
  sourcePath: string;
  sourceStreamIndex: number;
  trimStartSeconds: number;
  durationSeconds: number;
}

export interface AudioLoudnessResult {
  integratedLufs: number;
  truePeakDbtp: number;
}

export interface MediaJobUpdate {
  jobId: string;
  operation: string;
  state: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress?: number;
  resultingAssetId?: string;
  errorSummary?: string;
}

export interface MediaJobResult {
  jobId: string;
  state: string;
  asset?: {
    id: string;
    name: string;
    path: string;
    mediaType: "audio";
    duration: number;
    size: number;
    streams: NativeMediaStream[];
    sourceAssetId: string;
    sourceStreamIndex: number;
    extractionMethod: "streamCopy" | "transcode";
    operationFingerprint: string;
  };
  errorSummary?: string;
}

export async function probeMediaStreams(
  path: string,
): Promise<NativeMediaStream[]> {
  if (!isTauriRuntime())
    throw new Error("Media stream probing requires the Tauri runtime");
  return invoke<NativeMediaStream[]>("probe_media_streams", {
    path: toNativePath(path),
  });
}

export async function startAudioExtraction(
  request: AudioExtractionRequest,
): Promise<string> {
  if (!isTauriRuntime())
    throw new Error("Audio extraction requires the Tauri runtime");
  return invoke<string>("start_audio_extraction", {
    request: { ...request, sourcePath: toNativePath(request.sourcePath) },
  });
}

export async function exportAudioClip(
  request: AudioClipExportRequest,
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("Audio export requires the Tauri runtime");
  }
  return invoke<string>("export_audio_clip", {
    request: {
      ...request,
      sourcePath: toNativePath(request.sourcePath),
      outputPath: toNativePath(request.outputPath),
    },
  });
}

export interface EmbedVideoCoverArtRequest {
  videoPath: string;
  thumbnailDataUrl: string;
  thumbnailOutputPath: string;
}

export interface EmbedVideoCoverArtResult {
  videoPath: string;
  thumbnailPath: string;
}

export async function embedVideoCoverArt(
  request: EmbedVideoCoverArtRequest,
): Promise<EmbedVideoCoverArtResult> {
  if (!isTauriRuntime()) {
    throw new Error("Cover art embedding requires the Tauri runtime");
  }
  return invoke<EmbedVideoCoverArtResult>("embed_video_cover_art", {
    request: {
      ...request,
      videoPath: toNativePath(request.videoPath),
      thumbnailOutputPath: toNativePath(request.thumbnailOutputPath),
    },
  });
}

export async function measureAudioLoudness(
  request: AudioLoudnessRequest,
): Promise<AudioLoudnessResult> {
  if (!isTauriRuntime()) {
    throw new Error("Loudness analysis requires the Tauri runtime");
  }
  return invoke<AudioLoudnessResult>("measure_audio_loudness", {
    request: { ...request, sourcePath: toNativePath(request.sourcePath) },
  });
}

export async function cancelMediaJob(jobId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("cancel_media_job", { jobId });
}

export async function getMediaJobResult(
  jobId: string,
): Promise<MediaJobResult | null> {
  if (!isTauriRuntime()) return null;
  return invoke<MediaJobResult | null>("get_media_job_result", { jobId });
}

export function listenForMediaJobUpdates(
  handler: (update: MediaJobUpdate) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return Promise.resolve(() => undefined);
  return listen<MediaJobUpdate>("media_job_update", (event) =>
    handler(event.payload),
  );
}

/**
 * Tauri `invoke` / FFmpeg need a native filesystem path.
 * Use centralized path conversion utility.
 * @deprecated Use toNativePath from pathConversion.ts directly
 */
export function normalizePathForTauriInvoke(inputPath: string): string {
  return toNativePath(inputPath);
}

export interface VideoRenderMetadata {
  width: number;
  height: number;
  durationSeconds: number;
  timeBaseNum: number;
  timeBaseDen: number;
  nominalFrameRateNum: number;
  nominalFrameRateDen: number;
  averageFrameRateNum: number;
  averageFrameRateDen: number;
  pixelFormatCode: number;
  bitsPerRawSample: number;
  sampleAspectRatioNum: number;
  sampleAspectRatioDen: number;
  rotation: number;
  color: {
    range: string;
    rangeCode: number;
    matrix: string;
    matrixCode: number;
    primaries: string;
    primariesCode: number;
    transfer: string;
    transferCode: number;
    chromaLocation: string;
    chromaLocationCode: number;
  };
}

/**
 * Read the complete native decoder contract used by the future program
 * renderer. The legacy get_media_metadata response intentionally stays small.
 */
export async function getVideoRenderMetadata(
  videoPath: string,
): Promise<VideoRenderMetadata> {
  if (!isTauriRuntime()) {
    throw new Error("getVideoRenderMetadata requires the Tauri runtime");
  }

  return invoke<VideoRenderMetadata>("get_video_render_metadata", {
    path: toNativePath(videoPath),
  });
}

/**
 * Decode one frame through the native FFmpeg + wgpu proof path.
 * The returned buffer is tightly packed RGBA8 at the source frame dimensions.
 */
export async function renderNativePreviewFrame(
  videoPath: string,
  timeSecs: number,
  outputWidth?: number,
  outputHeight?: number,
): Promise<ArrayBuffer> {
  if (!isTauriRuntime()) {
    throw new Error("renderNativePreviewFrame requires the Tauri runtime");
  }

  const args: {
    videoPath: string;
    timeSecs: number;
    outputWidth?: number;
    outputHeight?: number;
  } = {
    videoPath: toNativePath(videoPath),
    timeSecs,
  };
  if (outputWidth !== undefined) args.outputWidth = outputWidth;
  if (outputHeight !== undefined) args.outputHeight = outputHeight;

  return invoke<ArrayBuffer>("render_native_preview_frame", args);
}

/** Decode one native still-image frame as alpha-preserving RGBA8 pixels. */
export async function decodeNativeRgbaFrame(
  sourcePath: string,
  width: number,
  height: number,
): Promise<ArrayBuffer> {
  if (!isTauriRuntime()) {
    throw new Error("decodeNativeRgbaFrame requires the Tauri runtime");
  }
  return invoke<ArrayBuffer>("decode_image_rgba", {
    path: toNativePath(sourcePath),
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  });
}

/**
 * Decode and upload a still image entirely inside the native compositor.
 *
 * The pixel buffer must not cross the WebView boundary: doing so turns a
 * first-use image into a multi-megabyte JSON/IPC operation and can stall the
 * editor when playback enters the image clip.
 */
export async function registerNativeImageAsset(options: {
  assetId: string;
  sourcePath: string;
  width: number;
  height: number;
}): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("registerNativeImageAsset requires the Tauri runtime");
  }
  await invoke("register_native_image_asset", {
    assetId: options.assetId,
    path: toNativePath(options.sourcePath),
    width: Math.max(1, Math.round(options.width)),
    height: Math.max(1, Math.round(options.height)),
  });
}

/**
 * Evict and purge a raster/image asset from the native GPU texture cache.
 */
export async function unregisterNativeRasterAsset(
  assetId: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("unregister_native_raster_asset", {
    assetId,
  });
}

export interface NativeProjectSolidLayer {
  color: [number, number, number, number];
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  opacity?: number;
  zIndex?: number;
  blendMode?: string;
}

export interface NativeProjectFrameRequest {
  canvasWidth: number;
  canvasHeight: number;
  clearColor?: [number, number, number, number];
  layers: NativeProjectSolidLayer[];
}

/**
 * Render one project-sized native compositor frame.
 * The returned buffer is tightly packed RGBA8 at the requested canvas size.
 */
export async function renderNativeProjectFrame(
  request: NativeProjectFrameRequest,
): Promise<ArrayBuffer> {
  if (!isTauriRuntime()) {
    throw new Error("renderNativeProjectFrame requires the Tauri runtime");
  }

  return invoke<ArrayBuffer>("render_native_project_frame", { request });
}

export interface NativeProjectVideoLayer {
  layerId?: string;
  videoPath: string;
  timeSecs: number;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  opacity?: number;
  zIndex?: number;
  blendMode?: string;
  crop?: import("@/core/media/cropMath").NormalizedCrop;
  colorGrade?: import("./nativeCore").NativeColorGradeSnapshot;
  bodyEffect?: import("./nativeCore").NativeBodyEffectSnapshot;
}

export interface NativeProjectEffectLayer {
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
  transform?: import("./nativeCore").NativeTransform2D;
}

export interface NativeVideoProjectFrameRequest {
  canvasWidth: number;
  canvasHeight: number;
  clearColor?: [number, number, number, number];
  layers: NativeProjectVideoLayer[];
  rasterLayers?: import("./nativeCore").NativeRasterLayerSnapshot[];
  textLayers?: import("./nativeCore").NativeTextLayerSnapshot[];
  effectLayers?: NativeProjectEffectLayer[];
  effectPacks?: import("./nativeCore").NativeEffectPackSnapshot[];
  transition?: import("./nativeCore").NativeTransitionSnapshot;
}

/**
 * Decode and composite project video layers entirely in native Rust/wgpu.
 */
export async function renderNativeVideoProjectFrame(
  request: NativeVideoProjectFrameRequest,
): Promise<ArrayBuffer> {
  if (!isTauriRuntime()) {
    throw new Error("renderNativeVideoProjectFrame requires the Tauri runtime");
  }

  const nativeRequest: NativeVideoProjectFrameRequest = {
    ...request,
    layers: request.layers.map((layer) => ({
      ...layer,
      videoPath: toNativePath(layer.videoPath),
    })),
    effectLayers: request.effectLayers?.map((layer) => ({
      ...layer,
      assetPath: toNativePath(layer.assetPath),
    })),
  };
  return invoke<ArrayBuffer>("render_native_video_project_frame", {
    request: nativeRequest,
  });
}

/**
 * Alias for renderNativeVideoProjectFrame matching the effect runtime interface.
 */
export async function renderFrameNative(
  request: NativeVideoProjectFrameRequest,
): Promise<ArrayBuffer> {
  return renderNativeVideoProjectFrame(request);
}

/**
 * Render through the versioned native-core contract. This is the preferred
 * boundary for new preview, filmstrip, and export callers.
 */
export async function renderNativeFrame(
  request: NativeFrameRequest,
): Promise<ArrayBuffer> {
  if (!isTauriRuntime()) {
    throw new Error("renderNativeFrame requires the Tauri runtime");
  }

  const nativeRequest: NativeFrameRequest = {
    ...request,
    project: {
      ...request.project,
      videoLayers: request.project.videoLayers.map((layer) => ({
        ...layer,
        videoPath: toNativePath(layer.videoPath),
      })),
      effectLayers: request.project.effectLayers?.map((layer) => ({
        ...layer,
        assetPath: toNativePath(layer.assetPath),
      })),
    },
  };
  const ipcSpan = dspan(
    "preview",
    "preview.ipc.render_native_frame",
    { frame: request.frameTime.frameIndex },
    request.devlogFlow ?? 0,
  );
  try {
    return await invoke<ArrayBuffer>("render_native_frame", {
      request: nativeRequest,
      ...(request.devlogFlow ? { devlogFlow: request.devlogFlow } : {}),
    });
  } finally {
    ipcSpan.end();
  }
}

/**
 * Measure the raw Tauri binary response bridge without decode or GPU work.
 * Diagnostics callers should run this only on demand; production preview must
 * never use it.
 */
export async function renderNativePreviewTransportProbe(
  byteLength = 518 * 1024,
): Promise<ArrayBuffer> {
  if (!isTauriRuntime()) {
    throw new Error(
      "renderNativePreviewTransportProbe requires the Tauri runtime",
    );
  }
  return invoke<ArrayBuffer>("render_native_preview_transport_probe", {
    byteLength: Math.max(1, Math.min(4 * 1024 * 1024, Math.floor(byteLength))),
  });
}

/**
 * Phase 2a only: exercise the candidate one-way playback Channel with the
 * same approximately-518 KiB RGBA payload used by the bridge probe. The
 * packet begins with a versioned binary header; production playback is not
 * switched to this transport until its t8 → t9 gate passes.
 */
export async function streamNativePlaybackFrames(
  generation: bigint,
  onFrame: (packet: ArrayBuffer) => void,
  options: {
    frameCount?: number;
    payloadBytes?: number;
    paceMs?: number;
  } = {},
): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("streamNativePlaybackFrames requires the Tauri runtime");
  }
  const channel = new Channel<ArrayBuffer>();
  channel.onmessage = onFrame;
  return invoke("stream_native_playback_frames", {
    // Tauri's serde boundary expects a JSON number for Rust `u64`. The Phase
    // 2a diagnostic generation is deliberately tiny; production code will
    // keep its own checked u64-to-wire conversion with the stream state.
    generation: Number(generation),
    frameCount: Math.max(
      1,
      Math.min(120, Math.floor(options.frameCount ?? 20)),
    ),
    payloadBytes: Math.max(
      1024,
      Math.min(
        4 * 1024 * 1024,
        Math.floor(options.payloadBytes ?? 480 * 270 * 4),
      ),
    ),
    paceMs: Math.max(0, Math.min(1000, Math.floor(options.paceMs ?? 0))),
    onFrame: channel,
  });
}

/**
 * Phase 2b benchmark transport. It is opt-in per session: callers retain the
 * invoke-response bridge unless they explicitly open this stream.
 */
export async function openNativePlaybackPushStream(
  generation: bigint,
  onFrame: (packet: ArrayBuffer) => void,
): Promise<void> {
  if (!isTauriRuntime())
    throw new Error("openNativePlaybackPushStream requires the Tauri runtime");
  const channel = new Channel<ArrayBuffer>();
  channel.onmessage = onFrame;
  await invoke("open_native_playback_push_stream", {
    generation: Number(generation),
    onFrame: channel,
  });
}

export async function submitNativePlaybackPushFrame(
  request: NativeFrameRequest,
): Promise<void> {
  if (!isTauriRuntime()) return;
  const nativeRequest: NativeFrameRequest = {
    ...request,
    project: {
      ...request.project,
      videoLayers: request.project.videoLayers.map((layer) => ({
        ...layer,
        videoPath: toNativePath(layer.videoPath),
      })),
      ...(request.project.effectLayers
        ? {
            effectLayers: request.project.effectLayers.map((layer) => ({
              ...layer,
              assetPath: toNativePath(layer.assetPath),
            })),
          }
        : {}),
    },
  };
  await invoke("submit_native_playback_push_frame", { request: nativeRequest });
}

export async function acknowledgeNativePlaybackPushFrame(
  generation: bigint,
  consumedDeliverySeq: bigint,
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("acknowledge_native_playback_push_frame", {
    generation: Number(generation),
    consumedDeliverySeq: Number(consumedDeliverySeq),
  });
}

export async function closeNativePlaybackPushStream(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("close_native_playback_push_stream");
}

export interface NativePushTransportCapabilities {
  channel: boolean;
  customProtocolLongPoll: boolean;
  webview2SharedBuffer: boolean;
  webviewRuntime?: string | null;
}

/** Candidate discovery for the measured Phase 2 transport selector. */
export async function getNativePushTransportCapabilities(): Promise<NativePushTransportCapabilities> {
  if (!isTauriRuntime()) {
    return {
      channel: false,
      customProtocolLongPoll: false,
      webview2SharedBuffer: false,
    };
  }
  return invoke<NativePushTransportCapabilities>(
    "get_native_push_transport_capabilities",
  );
}

/** Register a bundled/editor font in the strict native font registry. */
export async function registerNativeFont(
  fontId: string,
  path: string,
): Promise<number> {
  if (!isTauriRuntime())
    throw new Error("registerNativeFont requires the Tauri runtime");
  return invoke<number>("register_native_font", {
    fontId,
    path: toNativePath(path),
  });
}

/** Register a bundled font asset directly from the WebView bundle. */
export async function registerNativeFontBytes(
  fontId: string,
  bytes: ArrayBuffer | Uint8Array,
): Promise<number> {
  if (!isTauriRuntime())
    throw new Error("registerNativeFontBytes requires the Tauri runtime");
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return invoke<number>("register_native_font_bytes", {
    fontId,
    bytes: Array.from(data),
  });
}

export async function listNativeFonts(): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("list_native_fonts");
}

export async function getNativeFontWarnings(): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("get_native_font_warnings");
}

export async function clearNativeFontWarnings(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("clear_native_font_warnings");
}

/**
 * Submit a versioned frame directly to the retained native wgpu surface.
 * Readback via renderNativeFrame remains the fallback when the preview is
 * hosted in a browser canvas or the native surface is unavailable.
 */
export async function presentNativeFrame(
  request: NativeFrameRequest,
): Promise<NativeSurfacePresentation> {
  if (!isTauriRuntime()) {
    throw new Error("presentNativeFrame requires the Tauri runtime");
  }

  const nativeRequest: NativeFrameRequest = {
    ...request,
    project: {
      ...request.project,
      videoLayers: request.project.videoLayers.map((layer) => ({
        ...layer,
        videoPath: toNativePath(layer.videoPath),
      })),
      ...(request.project.effectLayers
        ? {
            effectLayers: request.project.effectLayers.map((layer) => ({
              ...layer,
              assetPath: toNativePath(layer.assetPath),
            })),
          }
        : {}),
    },
  };
  return invoke<NativeSurfacePresentation>("present_native_frame", {
    request: nativeRequest,
  });
}

let hasRecordedNativeSessionCreate = false;

/** Configure the persistent Rust-owned Native playback render graph. */
export async function configureNativePlaybackRender(
  request: NativeFrameRequest,
): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("configureNativePlaybackRender requires the Tauri runtime");
  }
  const nativeRequest: NativeFrameRequest = {
    ...request,
    project: {
      ...request.project,
      videoLayers: request.project.videoLayers.map((layer) => ({
        ...layer,
        videoPath: toNativePath(layer.videoPath),
      })),
      ...(request.project.effectLayers
        ? {
            effectLayers: request.project.effectLayers.map((layer) => ({
              ...layer,
              assetPath: toNativePath(layer.assetPath),
            })),
          }
        : {}),
    },
  };
  const t0 = performance.now();
  await invoke("configure_native_playback_render", { snapshot: nativeRequest });
  const t1 = performance.now();
  if (
    !hasRecordedNativeSessionCreate &&
    (window as any).__clypraProjectOpenRequestedWallMs
  ) {
    hasRecordedNativeSessionCreate = true;
    performance.mark("clypra:native_session_create");
    void invoke("record_cold_start_span", {
      stage: "s2_native_session_create",
      startedAtUs: Math.round(t0 * 1000),
      workUs: Math.round((t1 - t0) * 1000),
      waitedUs: Math.round((t1 - t0) * 1000),
      cached: false,
      ok: true,
      purpose: "preview",
    });
  }
}

/** Dynamically update the persistent Rust-owned Native playback render graph without tearing down the worker or purging lookahead. */
export async function updateNativePlaybackRender(
  request: NativeFrameRequest,
): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("updateNativePlaybackRender requires the Tauri runtime");
  }
  const nativeRequest: NativeFrameRequest = {
    ...request,
    project: {
      ...request.project,
      videoLayers: request.project.videoLayers.map((layer) => ({
        ...layer,
        videoPath: toNativePath(layer.videoPath),
      })),
      ...(request.project.effectLayers
        ? {
            effectLayers: request.project.effectLayers.map((layer) => ({
              ...layer,
              assetPath: toNativePath(layer.assetPath),
            })),
          }
        : {}),
    },
  };
  await invoke("update_native_playback_render", { snapshot: nativeRequest });
}

/** Submit a compact latest-value Native playback demand without awaiting render. */
export async function submitNativePlaybackDemand(
  demand: NativePlaybackFrameDemand,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("submit_native_playback_demand", { demand });
}

/** Finalize a native demand that the frontend abandoned waiting for. */
export async function abandonNativePlaybackDemand(
  abandonment: NativePlaybackDemandAbandonment,
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("abandon_native_playback_demand", { payload: abandonment });
}

/**
 * Fired by the Rust-owned latest-only render session after an explicit demand
 * has actually reached the retained surface. Unlike the demand command's
 * acknowledgement, this event is emitted after decode and presentation.
 */
export function listenForNativePlaybackDemandPresented(
  onPresented: (presentation: NativeSurfacePresentation) => void,
): Promise<UnlistenFn> {
  return listen<NativeSurfacePresentation>(
    "clypra://native-playback-demand-presented",
    (event) => onPresented(event.payload),
  );
}

/** Fired when an accepted latest-value demand terminates before presentation. */
export function listenForNativePlaybackDemandTerminal(
  onTerminal: (terminal: import("./nativeCore").NativePlaybackDemandTerminal) => void,
): Promise<UnlistenFn> {
  return listen<import("./nativeCore").NativePlaybackDemandTerminal>(
    "clypra://native-playback-demand-terminal",
    (event) => onTerminal(event.payload),
  );
}

export interface NativePlaybackStatsPayload {
  framesRendered: number;
  fps: number;
  hitRatePercent: number;
  avgTotalMs: number;
  avgDecodeMs: number;
  maxFrameMs: number;
  dropped: number;
  stackedStreams: number;
  /** Continuous playback accounting; paused seeks are excluded. */
  playbackSubmissions: number;
  playbackCompletions: number;
  playbackSupersessions: number;
  playbackLookaheadMisses: number;
  phaseId?: string | null;
  nativeState: "playing";
  demandClass: "continuous_playback";
}

export interface RuntimeFlagProfile {
  profile: "dev" | "release";
  trace: { enabled: boolean; source: string };
  validateStages: { enabled: boolean; source: string };
  requireZeroCopy: { enabled: boolean; source: string };
  decodePath: string;
  decodePathSource: string;
  allowUnverified: { enabled: boolean; source: string };
  disableDirtyRecovery: { enabled: boolean; source: string };
}

export interface NativeDiagnosticPayload {
  marker?: string;
  phaseId?: string | null;
  phaseEvent?: "start" | "end" | "error";
  level?: string;
  source?: string;
  code?: string;
  message?: string;
  timestampEpochMs?: number;
}

export async function getRuntimeFlagProfile(): Promise<RuntimeFlagProfile> {
  if (!isTauriRuntime()) {
    throw new Error("getRuntimeFlagProfile requires the Tauri runtime");
  }
  return invoke<RuntimeFlagProfile>("get_runtime_flag_profile");
}

export function listenForNativeDiagnostics(
  onDiagnostic: (diagnostic: NativeDiagnosticPayload) => void,
): Promise<UnlistenFn> {
  return listen<NativeDiagnosticPayload>("clypra://native-diagnostic", (event) => {
    onDiagnostic(event.payload);
  });
}

/** Emit a local diagnostic event for the perf-log bridge. */
export async function emitNativeDiagnostic(
  payload: Record<string, unknown>,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await emit("clypra://native-diagnostic", payload);
}

/** Listen for rolling real-time playback telemetry from Rust. */
export function listenForNativePlaybackStats(
  onStats: (stats: NativePlaybackStatsPayload) => void,
): Promise<UnlistenFn> {
  return listen<NativePlaybackStatsPayload>(
    "native-playback-stats",
    (event) => {
      onStats(event.payload);
    },
  );
}

/** Listen for presentation progress from continuous native playback. */
export function listenForNativePlaybackProgress(
  onProgress: (progress: { frameIndex: number; generation?: number }) => void,
): Promise<UnlistenFn> {
  return listen<{ frameIndex: number; generation?: number }>(
    "clypra://native-playback-progress",
    (event) => onProgress(event.payload),
  );
}

/** Listen for feature-gated perf-driver transport requests. */
export function listenForPerfDriverTransport(
  onTransport: (transport: {
    action?: "play" | "pause" | "seek";
    timeSeconds?: number;
  }) => void,
): Promise<UnlistenFn> {
  return listen<{ action?: "play" | "pause" | "seek"; timeSeconds?: number }>(
    "clypra://perf-driver-transport",
    (event) => onTransport(event.payload),
  );
}

/** Listen for the feature-gated perf-driver visibility/rAF probe. */
export function listenForPerfDriverProbe(
  onProbe: (probe: { probeId?: string; durationMs?: number }) => void,
): Promise<UnlistenFn> {
  return listen<{ probeId?: string; durationMs?: number }>(
    "clypra://perf-driver-probe",
    (event) => onProbe(event.payload),
  );
}

/** Listen for feature-gated perf-driver export requests. */
export function listenForPerfDriverExport(
  onExport: (req: {
    requestId: string;
    outputPath: string;
    width?: number;
    height?: number;
    frameRate?: number;
  }) => void,
): Promise<UnlistenFn> {
  return listen<{
    requestId: string;
    outputPath: string;
    width?: number;
    height?: number;
    frameRate?: number;
  }>("clypra://perf-driver-export", (event) => onExport(event.payload));
}

/** Listen for native playback startup milestones emitted by Rust. */
export function listenForNativePlaybackStartup(
  onMilestone: (payload: { stage?: string }) => void,
): Promise<UnlistenFn> {
  return listen<{ stage?: string }>(
    "clypra://native-playback-startup",
    (event) => {
      onMilestone(event.payload);
    },
  );
}

/** Listen for real-time QoS decisions emitted by the native media engine. */
export function listenForEngineQoSDecision(
  onDecision: (decision: unknown) => void,
): Promise<UnlistenFn> {
  return listen<unknown>("clypra://engine-qos-decision", (event) => {
    onDecision(event.payload);
  });
}

/** Listen for out-of-band mask texture eviction notifications from Rust compositor. */
export function listenForNativeMaskEviction(
  onEvicted: (assetIds: string[]) => void,
): Promise<UnlistenFn> {
  return listen<string[]>("native-mask-evicted", (event) => {
    onEvicted(event.payload);
  });
}

/** Listen for out-of-band raster (text, sticker, image) texture eviction notifications from Rust compositor. */
export function listenForNativeRasterEviction(
  onEvicted: (assetIds: string[]) => void,
): Promise<UnlistenFn> {
  return listen<string[]>("native-raster-evicted", (event) => {
    onEvicted(event.payload);
  });
}

/**
 * Subscribe to the one-shot GPU-ready event emitted by the Rust backend once
 * wgpu adapter selection and device creation complete. This fires earlier and
 * more reliably than polling get_native_gpu_status because it is emitted
 * immediately after app.manage(gpu_ctx) rather than on a timer.
 */
export function listenForGpuReady(onReady: () => void): Promise<UnlistenFn> {
  return listen<void>("clypra://gpu-ready", () => {
    onReady();
  });
}

/**
 * Subscribe to the GPU-failed event emitted when wgpu initialization fails.
 * The payload is the error message string.
 */
export function listenForGpuFailed(
  onFailed: (error: string) => void,
): Promise<UnlistenFn> {
  return listen<string>("clypra://gpu-failed", (event) => {
    onFailed(event.payload);
  });
}

/** Decode a native playback frame ahead of presentation. */
export async function queueNativeFrame(
  request: NativeFrameRequest,
): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("queueNativeFrame requires the Tauri runtime");
  }

  const nativeRequest: NativeFrameRequest = {
    ...request,
    project: {
      ...request.project,
      videoLayers: request.project.videoLayers.map((layer) => ({
        ...layer,
        videoPath: toNativePath(layer.videoPath),
      })),
      ...(request.project.effectLayers
        ? {
            effectLayers: request.project.effectLayers.map((layer) => ({
              ...layer,
              assetPath: toNativePath(layer.assetPath),
            })),
          }
        : {}),
    },
  };
  await invoke("queue_native_frame", { request: nativeRequest });
}

/** Generate or retrieve a cached all-intra edit proxy for smooth shuttle & reverse preview. */
export async function getOrCreateEditProxy(
  path: string,
  maxHeight: number = 540,
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("getOrCreateEditProxy requires the Tauri runtime");
  }
  return invoke<string>("get_or_create_edit_proxy", {
    path: toNativePath(path),
    maxHeight,
  });
}

/** Pause or resume background edit-proxy transcoding so live playback gets 100% GPU decode bandwidth. */
export async function setEditProxyPaused(paused: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke("set_edit_proxy_paused", { paused });
  } catch {
    // Non-fatal: older harnesses/mocks may not register this command
  }
}

/** Invalidate native preview work from older seek generations. */
export async function cancelNativePreviewRequests(
  generation: number,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("cancel_native_preview_requests", { generation });
}

/**
 * Reset all per-project Rust native preview state on project close.
 * Resets the frame queue generation counter, frame cache, surface presentation
 * sequence, native audio clock, and native playback session so the next project
 * starts completely clean.
 */
export async function resetNativeRuntime(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("reset_native_preview_runtime");
}

/** Open a new Rust-owned native preview session before media/surface setup. */
export async function openNativeRuntime(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_native_preview_runtime");
}

/**
 * Stop native preview before an application-close prompt or final exit.
 *
 * The order is intentional: remove the visible child surface first, invalidate
 * queued work, stop audio, then reset the native render session and surface.
 * Each step is best-effort so one stale IPC operation cannot leave the native
 * preview above the close dialog or block application shutdown.
 */
export async function prepareNativeShutdown(): Promise<void> {
  if (!isTauriRuntime()) return;
  await hideNativeSurface().catch(() => undefined);
  // Rust owns the native preview lifecycle. This single transition cancels
  // render operations, stops playback/audio, drains queues, and resets the
  // surface under its platform thread boundary.
  await resetNativeRuntime().catch(() => undefined);
}

function uint8ArrayToBase64(bytes: Uint8Array | Uint8ClampedArray): string {
  let binary = "";
  const len = bytes.byteLength;
  const chunkSize = 0x8000; // 32KB chunks prevent argument stack limits
  for (let i = 0; i < len; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, len));
    binary += String.fromCharCode.apply(null, chunk as unknown as number[]);
  }
  return btoa(binary);
}

/** Upload immutable raster pixels once so frame requests can reference them by id. */
export async function registerNativeRasterAsset(
  asset: NativeRasterLayerSnapshot & { rgba: Uint8ClampedArray | number[] },
): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("registerNativeRasterAsset requires the Tauri runtime");
  }
  const startTime =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  try {
    // Zero-copy binary IPC transfer: send raw buffer directly to avoid
    // base64 inflation (+37% heap) and JSON array stringification.
    if (
      asset.rgba instanceof Uint8ClampedArray ||
      asset.rgba instanceof Uint8Array
    ) {
      const typed = asset.rgba as Uint8ClampedArray | Uint8Array;
      const rawBuffer =
        typed.buffer.byteLength === typed.byteLength
          ? typed.buffer
          : typed.slice().buffer;
      try {
        await invoke("register_native_raster_asset_raw", rawBuffer, {
          headers: {
            "asset-id": asset.assetId,
            width: String(asset.width),
            height: String(asset.height),
          },
        });
        return;
      } catch (err) {
        console.warn(
          "[Tauri] register_native_raster_asset_raw failed, falling back to base64:",
          err,
        );
        const rgbaBase64 = uint8ArrayToBase64(asset.rgba);
        await invoke("register_native_raster_asset", {
          asset: {
            assetId: asset.assetId,
            width: asset.width,
            height: asset.height,
            rgbaBase64,
          },
        });
        return;
      }
    }

    await invoke("register_native_raster_asset", {
      asset: {
        assetId: asset.assetId,
        width: asset.width,
        height: asset.height,
        rgba: asset.rgba,
      },
    });
  } finally {
    const elapsedMs =
      (typeof performance !== "undefined" ? performance.now() : Date.now()) -
      startTime;
    const outputPixels = asset.width * asset.height;
    const bytes = outputPixels * 4;
    recordRasterUpload(outputPixels, bytes, elapsedMs, {
      phase: "render",
    });
  }
}

export async function getNativeFrameServiceStats(): Promise<NativeFrameServiceStats> {
  if (!isTauriRuntime()) {
    throw new Error("getNativeFrameServiceStats requires the Tauri runtime");
  }
  return invoke<NativeFrameServiceStats>("get_native_frame_service_stats");
}

/**
 * Debug/test utility — forces the DXGI runtime latch to the given reason code.
 * Returns the canonical kebab-case string that was stored.
 * Useful for verifying the full Rust→IPC→TypeScript→Worker→Neon chain.
 * This command is registered in all builds but should only be called in
 * development sessions.
 */
export async function forceDxgiLatch(reason?: string): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("forceDxgiLatch requires the Tauri runtime");
  }
  return invoke<string>("force_dxgi_latch", { reason });
}

/**
 * Debug/test utility — clears the DXGI latch state atomics so subsequent
 * stats() calls return the unlatched state.
 */
export async function resetDxgiLatch(): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("resetDxgiLatch requires the Tauri runtime");
  }
  return invoke<void>("reset_dxgi_latch");
}

export async function getNativeFrameServiceSamples(
  afterSequence: number,
  limit = 256,
): Promise<NativePerformanceSampleBatch> {
  if (!isTauriRuntime()) {
    throw new Error("getNativeFrameServiceSamples requires the Tauri runtime");
  }
  return invoke<NativePerformanceSampleBatch>(
    "get_native_frame_service_samples",
    {
      afterSequence,
      limit,
    },
  );
}

/**
 * Gets the explicit, local-only native-preview diagnostic report. Callers can
 * copy `JSON.stringify(report, null, 2)` only after user action.
 */
export async function getNativePreviewPerformanceReport(): Promise<NativePreviewPerformanceReport> {
  if (!isTauriRuntime()) {
    throw new Error(
      "getNativePreviewPerformanceReport requires the Tauri runtime",
    );
  }
  return invoke<NativePreviewPerformanceReport>(
    "get_native_preview_performance_report",
  );
}

export async function getNativeSyncMetricsSnapshot(): Promise<NativeSyncMetricsSnapshot> {
  if (!isTauriRuntime()) {
    throw new Error("getNativeSyncMetricsSnapshot requires the Tauri runtime");
  }
  return invoke<NativeSyncMetricsSnapshot>("get_sync_metrics_snapshot");
}

/** Debug-only controlled scrub experiment marker for local Tauri sessions. */
export async function getNativeGpuStatus(): Promise<NativeGpuRuntimeStatus> {
  if (!isTauriRuntime()) {
    throw new Error("getNativeGpuStatus requires the Tauri runtime");
  }

  return invoke<NativeGpuRuntimeStatus>("get_native_gpu_status");
}

/** Retrieve the cold-start span report collected by the native process since launch. */
export async function getColdStartReport(): Promise<ColdStartReport> {
  if (!isTauriRuntime()) {
    return {
      processEpochMs: 0,
      milestones: {},
      audioMetrics: { pcmBytes: 0, capTruncations: 0, cliFallbacks: 0 },
      aggregates: {},
      droppedSpans: 0,
      spans: [],
    };
  }
  return invoke<ColdStartReport>("get_cold_start_report");
}

/** Mark the instant the interactive frontend starts awaiting GPU ready. */
export async function markGpuAwaited(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("mark_gpu_awaited");
}

/** Mark main thread interactive on native monotonic clock. */
export async function markInteractive(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("mark_interactive");
}

/** Mark project open requested on native monotonic clock. */
export async function markProjectOpenRequested(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("mark_project_open_requested");
}

/** Mark first frame painted on native monotonic clock. */
export async function markFirstFramePainted(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("mark_first_frame_painted");
}

/** Record frontend launch and presentation milestones to native cold-start telemetry. */
export async function recordFrontendLaunchMilestones(milestones: {
  navigationStartMs?: number;
  domContentLoadedMs?: number;
  appMountedMs?: number;
  shellPaintedMs?: number;
  interactiveUs?: number;
  projectOpenRequestedWallMs?: number;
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
}): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("record_frontend_launch_milestones", {
    navigationStartMs: milestones.navigationStartMs,
    domContentLoadedMs: milestones.domContentLoadedMs,
    appMountedMs: milestones.appMountedMs,
    shellPaintedMs: milestones.shellPaintedMs,
    interactiveUs: milestones.interactiveUs,
    projectOpenRequestedWallMs: milestones.projectOpenRequestedWallMs,
    firstFramePaintedMs: milestones.firstFramePaintedMs,
    firstFramePaintedFromOpenMs: milestones.firstFramePaintedFromOpenMs,
    smoothPlaybackAtUs: milestones.smoothPlaybackAtUs,
    smoothPlaybackTargetFps: milestones.smoothPlaybackTargetFps,
    documentVisibilityState: milestones.documentVisibilityState,
    documentHasFocus: milestones.documentHasFocus,
    windowIsFocused: milestones.windowIsFocused,
    windowIsVisible: milestones.windowIsVisible,
    quiescenceWaitMs: milestones.quiescenceWaitMs,
    appNapDisabled: milestones.appNapDisabled,
  });
}

export interface BenchRunConfig {
  enabled: boolean;
  projectPath?: string;
  reportOutputPath?: string;
  seekTargetSecs?: number;
  playDurationSecs?: number;
  autoExit: boolean;
}

export async function getBenchRunConfig(): Promise<BenchRunConfig> {
  if (!isTauriRuntime()) {
    return { enabled: false, autoExit: false };
  }
  return invoke<BenchRunConfig>("get_bench_run_config");
}

export async function writeBenchReport(
  filePath: string,
  jsonContent: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("write_bench_report", { filePath, jsonContent });
}

export async function recordColdStartSpan(
  stage: string,
  startedAtUs: number,
  workUs: number,
  waitedUs = 0,
  cached = false,
  ok = true,
  purpose?: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("record_cold_start_span", {
    stage,
    startedAtUs,
    workUs,
    waitedUs,
    cached,
    ok,
    purpose,
  });
}

export interface PlaybackPolicySnapshot {
  mediaVariant: "Original" | { Proxy: number };
  renderQuality: "Full" | "Half" | "Quarter";
  effectsPolicy: "Full" | "Reduced" | "Minimal" | "BypassOptional";
  reason: any;
  isDecodeStarved: boolean;
}

export async function getPlaybackPolicy(): Promise<PlaybackPolicySnapshot> {
  if (!isTauriRuntime()) {
    return {
      mediaVariant: "Original",
      renderQuality: "Full",
      effectsPolicy: "Full",
      reason: "Healthy",
      isDecodeStarved: false,
    };
  }

  return invoke<PlaybackPolicySnapshot>("get_playback_policy");
}

export async function probeNativeSurface(
  geometry: NativeSurfaceGeometry,
): Promise<NativeSurfaceProbe> {
  if (!isTauriRuntime()) {
    throw new Error("probeNativeSurface requires the Tauri runtime");
  }
  return invoke<NativeSurfaceProbe>("probe_native_surface", { geometry });
}

/** Convert a DOM preview rectangle into physical screen coordinates for the
 * native child surface. The native host is deliberately sized in physical
 * pixels so DPI changes cannot introduce a one-frame scaling mismatch. */
export async function getNativePreviewSurfaceGeometry(
  element: HTMLElement,
): Promise<NativeSurfaceGeometry> {
  if (!isTauriRuntime()) {
    throw new Error(
      "getNativePreviewSurfaceGeometry requires the Tauri runtime",
    );
  }

  const rect = element.getBoundingClientRect();
  const stage = element.parentElement;
  const stageRect = stage ? stage.getBoundingClientRect() : null;
  let targetLeft = rect.left;
  let targetTop = rect.top;
  let targetWidth = rect.width;
  let targetHeight = rect.height;
  let viewportCrop:
    | {
        viewportCropX: number;
        viewportCropY: number;
        viewportCropW: number;
        viewportCropH: number;
      }
    | undefined;

  if (stageRect && stageRect.width > 0 && stageRect.height > 0 && rect.width > 0 && rect.height > 0) {
    const clippedLeft = Math.max(rect.left, stageRect.left);
    const clippedTop = Math.max(rect.top, stageRect.top);
    const clippedRight = Math.min(rect.right, stageRect.right);
    const clippedBottom = Math.min(rect.bottom, stageRect.bottom);
    if (clippedRight > clippedLeft && clippedBottom > clippedTop) {
      const isClipped =
        clippedLeft > rect.left + 0.5 ||
        clippedTop > rect.top + 0.5 ||
        clippedRight < rect.right - 0.5 ||
        clippedBottom < rect.bottom - 0.5;
      if (isClipped) {
        targetLeft = clippedLeft;
        targetTop = clippedTop;
        targetWidth = clippedRight - clippedLeft;
        targetHeight = clippedBottom - clippedTop;
        viewportCrop = {
          viewportCropX: (clippedLeft - rect.left) / rect.width,
          viewportCropY: (clippedTop - rect.top) / rect.height,
          viewportCropW: targetWidth / rect.width,
          viewportCropH: targetHeight / rect.height,
        };
      }
    }
  }

  const dpr = window.devicePixelRatio || 1;
  const currentWindow = getCurrentWindow();
  // `innerPosition()` returns the screen coordinates of the webview viewport's top-left
  // (client area). `rect` is measured relative to that same viewport origin.
  // The child surface window is undecorated, so its physical position corresponds
  // directly to client-area screen coordinates. Using `innerPosition()` ensures exact
  // alignment with the DOM canvas on all platforms (including macOS with titleBarStyle: "Overlay").
  const windowPosition = await currentWindow.innerPosition();
  // Snap outward to physical pixel edges (floor origin, ceil far edge) so
  // fractional DOM rects never leave a 1px seam where a stale underlying
  // canvas frame peeks through around the opaque native preview surface.
  const xPhysical = Math.floor(windowPosition.x + targetLeft * dpr);
  const yPhysical = Math.floor(windowPosition.y + targetTop * dpr);
  const rightPhysical = Math.ceil(
    windowPosition.x + (targetLeft + targetWidth) * dpr,
  );
  const bottomPhysical = Math.ceil(
    windowPosition.y + (targetTop + targetHeight) * dpr,
  );
  const widthPhysical = Math.max(2, rightPhysical - xPhysical);
  const heightPhysical = Math.max(2, bottomPhysical - yPhysical);

  const geometry: NativeSurfaceGeometry = {
    xPhysical,
    yPhysical,
    widthPhysical,
    heightPhysical,
    devicePixelRatio: dpr,
    ...(viewportCrop ?? {}),
  };

  return geometry;
}

/** Notify native preview geometry when the host window moves, resizes, or changes scale. */
export async function onNativePreviewWindowMoved(
  handler: () => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    throw new Error("onNativePreviewWindowMoved requires the Tauri runtime");
  }
  const win = getCurrentWindow();
  const unlistenMoved = await win.onMoved(() => handler());
  const unlistenResized = await win.onResized(() => handler());
  const unlistenScale = await win.onScaleChanged(() => handler());
  return () => {
    unlistenMoved();
    unlistenResized();
    unlistenScale();
  };
}

export async function resizeNativeSurface(
  geometry: NativeSurfaceGeometry,
): Promise<NativeSurfaceProbe> {
  if (!isTauriRuntime()) {
    throw new Error("resizeNativeSurface requires the Tauri runtime");
  }

  return invoke<NativeSurfaceProbe>("resize_native_surface", { geometry });
}

export async function hideNativeSurface(): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error("hideNativeSurface requires the Tauri runtime");
  }
  await invoke("hide_native_surface");
}

export async function getNativeSurfaceStatus(): Promise<NativeSurfaceProbe | null> {
  if (!isTauriRuntime()) {
    throw new Error("getNativeSurfaceStatus requires the Tauri runtime");
  }

  return invoke<NativeSurfaceProbe | null>("get_native_surface_status");
}

export async function configureNativePlayback(
  plan: NativePlaybackPlan,
): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("configureNativePlayback requires the Tauri runtime");
  return invoke<NativePlaybackState>("configure_native_playback", { plan });
}

export async function getNativePlaybackState(): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("getNativePlaybackState requires the Tauri runtime");
  return invoke<NativePlaybackState>("get_native_playback_state");
}

export async function nativePlay(
  clock: NativeFrameTime,
): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("nativePlay requires the Tauri runtime");
  return invoke<NativePlaybackState>("native_play", { clock });
}

export async function nativePause(
  clock: NativeFrameTime,
): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("nativePause requires the Tauri runtime");
  return invoke<NativePlaybackState>("native_pause", { clock });
}

export async function nativeSeek(
  frameIndex: number,
): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("nativeSeek requires the Tauri runtime");
  return invoke<NativePlaybackState>("native_seek", { frameIndex });
}

export async function nativeSeekFromAudio(
  frameIndex: number,
): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("nativeSeekFromAudio requires the Tauri runtime");
  return invoke<NativePlaybackState>("native_seek_from_audio", { frameIndex });
}

export async function nativeTick(
  clock: NativeFrameTime,
): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("nativeTick requires the Tauri runtime");
  return invoke<NativePlaybackState>("native_tick", { clock });
}

export async function nativePlayFromAudio(): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("nativePlayFromAudio requires the Tauri runtime");
  return invoke<NativePlaybackState>("native_play_from_audio");
}

export async function nativePauseFromAudio(): Promise<NativePlaybackState> {
  if (!isTauriRuntime())
    throw new Error("nativePauseFromAudio requires the Tauri runtime");
  return invoke<NativePlaybackState>("native_pause_from_audio");
}

export async function nativeTickFromAudio(): Promise<
  NativePlaybackState & { pollRttMs?: number }
> {
  if (!isTauriRuntime())
    throw new Error("nativeTickFromAudio requires the Tauri runtime");
  const t0 =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const state = await invoke<NativePlaybackState>("native_tick_from_audio");
  const t1 =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  return { ...state, pollRttMs: t1 - t0 };
}

export async function startNativeAudio(): Promise<NativeAudioStatus> {
  if (!isTauriRuntime())
    throw new Error("startNativeAudio requires the Tauri runtime");
  return invoke<NativeAudioStatus>("start_native_audio");
}

export async function stopNativeAudio(): Promise<void> {
  if (!isTauriRuntime())
    throw new Error("stopNativeAudio requires the Tauri runtime");
  await invoke("stop_native_audio");
}

export async function getNativeAudioStatus(): Promise<NativeAudioStatus> {
  if (!isTauriRuntime())
    throw new Error("getNativeAudioStatus requires the Tauri runtime");
  return invoke<NativeAudioStatus>("get_native_audio_status");
}

export async function getNativeAudioDiagnostics(): Promise<NativeAudioDiagnostics> {
  if (!isTauriRuntime())
    throw new Error("getNativeAudioDiagnostics requires the Tauri runtime");
  return invoke<NativeAudioDiagnostics>("get_native_audio_diagnostics");
}

export async function pauseNativeAudio(): Promise<void> {
  if (!isTauriRuntime())
    throw new Error("pauseNativeAudio requires the Tauri runtime");
  await invoke("pause_native_audio");
}

export async function resumeNativeAudio(): Promise<void> {
  if (!isTauriRuntime())
    throw new Error("resumeNativeAudio requires the Tauri runtime");
  await invoke("resume_native_audio");
}

export async function setNativeAudioSpeed(speed: number): Promise<void> {
  if (!isTauriRuntime())
    throw new Error("setNativeAudioSpeed requires the Tauri runtime");
  await invoke("set_native_audio_speed", { speed });
}

export async function setNativeAudioOutput(
  volume: number,
  muted: boolean,
): Promise<void> {
  if (!isTauriRuntime())
    throw new Error("setNativeAudioOutput requires the Tauri runtime");
  await invoke("set_native_audio_output", { volume, muted });
}

export interface NativeAudioSeekTelemetry {
  intentId?: string | null;
  reason?: string | null;
  caller?: string;
  source?: string;
  audioClockBeforeTicks?: number | null;
  videoClockBeforeMs?: number | null;
  audioClockAfterTicks?: number | null;
  videoClockAfterMs?: number | null;
  reconcileThresholdMs?: number | null;
  after?: () => Pick<
    NativeAudioSeekTelemetry,
    "audioClockAfterTicks" | "videoClockAfterMs"
  >;
}

let nativeAudioSeekInFlight = 0;
let nativeAudioSeekSequence = 0;

export async function seekNativeAudio(
  positionTicks: number,
  correlation?: { generation?: number; telemetry?: NativeAudioSeekTelemetry },
): Promise<void> {
  if (!isTauriRuntime())
    throw new Error("seekNativeAudio requires the Tauri runtime");
  const telemetry = correlation?.telemetry;
  const seekId = ++nativeAudioSeekSequence;
  const inFlightBefore = nativeAudioSeekInFlight;
  nativeAudioSeekInFlight += 1;
  dlog.info("audio", "audio.seek_in_flight", {
    seekId,
    inFlightBefore,
    inFlightAfterStart: nativeAudioSeekInFlight,
    overlapped: inFlightBefore > 0,
    targetTimeTicks: positionTicks,
    intentId: telemetry?.intentId ?? null,
    reason: telemetry?.reason ?? "native-clock-seek",
    caller: telemetry?.caller ?? "seekNativeAudio",
    source: telemetry?.source ?? "unattributed",
  });
  const span = dspan("audio", "audio.flush_on_seek", {
    targetTimeTicks: positionTicks,
    generation: correlation?.generation ?? null,
    bufferedFramesBefore: null,
    discardedFrames: null,
    bufferedFramesAfter: null,
    reason: telemetry?.reason ?? "native-clock-seek",
    intentId: telemetry?.intentId ?? null,
    seekId,
    caller: telemetry?.caller ?? "seekNativeAudio",
    source: telemetry?.source ?? "unattributed",
    seekInFlightBefore: inFlightBefore,
    seekOverlapped: inFlightBefore > 0,
    audioClockBeforeTicks: telemetry?.audioClockBeforeTicks ?? null,
    videoClockBeforeMs: telemetry?.videoClockBeforeMs ?? null,
    audioClockAfterTicks: telemetry?.audioClockAfterTicks ?? null,
    videoClockAfterMs: telemetry?.videoClockAfterMs ?? null,
    reconcileThresholdMs: telemetry?.reconcileThresholdMs ?? null,
    clockSnapshotMissing: [
      telemetry?.audioClockBeforeTicks == null ? "audioClockBeforeTicks" : null,
      telemetry?.videoClockBeforeMs == null ? "videoClockBeforeMs" : null,
      telemetry?.audioClockAfterTicks == null ? "audioClockAfterTicks" : null,
      telemetry?.videoClockAfterMs == null ? "videoClockAfterMs" : null,
      telemetry?.reconcileThresholdMs == null ? "reconcileThresholdMs" : null,
    ].filter((field): field is string => field !== null),
  });
  try {
    await invoke("seek_native_audio", {
      positionTicks,
      generation: correlation?.generation,
    });
    nativeAudioSeekInFlight -= 1;
    span.end({
      ok: true,
      seekInFlightAfter: nativeAudioSeekInFlight,
      ...(telemetry?.after?.() ?? {}),
    });
  } catch (error) {
    nativeAudioSeekInFlight -= 1;
    span.end({ ok: false, seekInFlightAfter: nativeAudioSeekInFlight });
    throw error;
  }
}

export async function loadNativeAudioClip(options: {
  path: string;
  clipId: string;
  timelineStartTicks: number;
  sourceStartTicks?: number;
  durationTicks?: number;
  gain?: number;
  pan?: number;
  fadeInTicks?: number;
  fadeOutTicks?: number;
  fadeInCurve?: AudioFadeCurve;
  fadeOutCurve?: AudioFadeCurve;
  /** Relative clip ticks, matching the native audio contract. */
  volumeKeyframes?: Array<{
    id: string;
    time: number;
    gain: number;
    easing?: "linear" | "exponential" | "bezier";
  }>;
  channelMode?: "auto" | "mono" | "stereo" | "multichannel";
  downmix?: "auto" | "mono" | "stereo";
  channelMap?: number[];
  preservePitch?: boolean;
  clipSpeed?: number;
}): Promise<NativeAudioClipStatus> {
  if (!isTauriRuntime())
    throw new Error("loadNativeAudioClip requires the Tauri runtime");
  return invoke<NativeAudioClipStatus>("load_native_audio_clip", {
    path: toNativePath(options.path),
    clipId: options.clipId,
    timelineStartTicks: options.timelineStartTicks,
    sourceStartTicks: options.sourceStartTicks ?? 0,
    durationTicks: options.durationTicks ?? 0,
    gain: options.gain ?? 1,
    pan: options.pan ?? 0,
    fadeInTicks: options.fadeInTicks ?? 0,
    fadeOutTicks: options.fadeOutTicks ?? 0,
    fadeInCurve: options.fadeInCurve ?? "linear",
    fadeOutCurve: options.fadeOutCurve ?? "linear",
    volumeKeyframes: options.volumeKeyframes ?? [],
    channelMode: options.channelMode ?? "auto",
    downmix: options.downmix ?? "auto",
    channelMap: options.channelMap ?? null,
    preservePitch: options.preservePitch ?? false,
    clipSpeed: options.clipSpeed ?? 1,
  });
}

export async function replaceNativeAudioClips(
  options: Array<Parameters<typeof loadNativeAudioClip>[0]>,
): Promise<NativeAudioClipStatus[]> {
  if (!isTauriRuntime())
    throw new Error("replaceNativeAudioClips requires the Tauri runtime");
  return invoke<NativeAudioClipStatus[]>("replace_native_audio_clips", {
    clips: options.map((clip) => ({
      path: toNativePath(clip.path),
      clipId: clip.clipId,
      timelineStartTicks: clip.timelineStartTicks,
      sourceStartTicks: clip.sourceStartTicks ?? 0,
      durationTicks: clip.durationTicks ?? 0,
      gain: clip.gain ?? 1,
      pan: clip.pan ?? 0,
      fadeInTicks: clip.fadeInTicks ?? 0,
      fadeOutTicks: clip.fadeOutTicks ?? 0,
      fadeInCurve: clip.fadeInCurve ?? "linear",
      fadeOutCurve: clip.fadeOutCurve ?? "linear",
      volumeKeyframes: clip.volumeKeyframes ?? [],
      channelMode: clip.channelMode ?? "auto",
      downmix: clip.downmix ?? "auto",
      channelMap: clip.channelMap ?? null,
      preservePitch: clip.preservePitch ?? false,
      clipSpeed: clip.clipSpeed ?? 1,
    })),
  });
}

export async function updateNativeAudioClipParameters(options: {
  clipId: string;
  gain: number;
  pan: number;
  fadeInTicks: number;
  fadeOutTicks: number;
  fadeInCurve: AudioFadeCurve;
  fadeOutCurve: AudioFadeCurve;
  volumeKeyframes: Array<{
    id: string;
    time: number;
    gain: number;
    easing?: "linear" | "exponential" | "bezier";
  }>;
}): Promise<NativeAudioClipStatus> {
  if (!isTauriRuntime())
    throw new Error(
      "updateNativeAudioClipParameters requires the Tauri runtime",
    );
  return invoke<NativeAudioClipStatus>(
    "update_native_audio_clip_parameters",
    options,
  );
}

/**
 * Applies parameter-only updates for multiple clips in a single Tauri IPC invocation
 * and a single mixer lock acquisition, fixing the N-way parallel IPC anti-pattern
 * (CLY-BUG-023, Architecture Invariant 5).
 */
export async function updateNativeAudioClipParametersBatch(
  updates: Array<{
    clipId: string;
    gain: number;
    pan: number;
    fadeInTicks: number;
    fadeOutTicks: number;
    fadeInCurve: AudioFadeCurve;
    fadeOutCurve: AudioFadeCurve;
    volumeKeyframes: Array<{
      id: string;
      time: number;
      gain: number;
      easing?: "linear" | "exponential" | "bezier";
    }>;
  }>,
): Promise<NativeAudioClipStatus[]> {
  if (!isTauriRuntime())
    throw new Error(
      "updateNativeAudioClipParametersBatch requires the Tauri runtime",
    );
  return invoke<NativeAudioClipStatus[]>(
    "update_native_audio_clip_parameters_batch",
    { updates },
  );
}

export async function clearNativeAudioClip(): Promise<void> {
  if (!isTauriRuntime())
    throw new Error("clearNativeAudioClip requires the Tauri runtime");
  await invoke("clear_native_audio_clip");
}

export async function getNativeAudioClip(): Promise<NativeAudioClipStatus | null> {
  if (!isTauriRuntime())
    throw new Error("getNativeAudioClip requires the Tauri runtime");
  return invoke<NativeAudioClipStatus | null>("get_native_audio_clip");
}

export async function getNativeAudioClips(): Promise<NativeAudioClipStatus[]> {
  if (!isTauriRuntime())
    throw new Error("getNativeAudioClips requires the Tauri runtime");
  return invoke<NativeAudioClipStatus[]>("get_native_audio_clips");
}

// ─── Native FFmpeg Decoder Commands ───────────────────────────────────────
// All video operations use the native ffmpeg-next decoder

/**
 * Extract a single frame using the native decoder (fast path).
 * ~20-50ms first frame, ~3-15ms subsequent frames.
 *
 * Returns raw RGBA bytes from Rust as an ArrayBuffer (binary IPC, no base64
 * on the Rust side). Converts to a data URL here so callers are unchanged.
 */
export async function decodeFrame(
  videoPath: string,
  timeSecs: number,
  width: number,
  height: number,
): Promise<string> {
  if (!isTauriRuntime()) {
    console.warn("[Tauri] decodeFrame bypassed: Non-Tauri environment.");
    return "data:image/png;base64,mockedDataURL";
  }
  // Binary IPC — Rust returns raw RGBA bytes or data URL string
  const buf = await invoke<ArrayBuffer | Uint8Array | number[] | string>(
    "decode_frame",
    {
      videoPath: toNativePath(videoPath),
      timeSecs,
      width,
      height,
    },
  );
  if (typeof buf === "string") {
    return buf;
  }
  // Convert ArrayBuffer / typed array → data URL on JS side (single pass, no extra copy)
  const bytes =
    buf instanceof Uint8Array
      ? buf
      : Array.isArray(buf)
        ? new Uint8Array(buf)
        : new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:image/rgba;base64,${btoa(binary)}`;
}

/**
 * Extract multiple frames using the native decoder with streaming, instead of sidecar FFmpeg. Much faster for batch extractions.
 */
export async function decodeFramesStreaming(
  videoPath: string,
  timestamps: number[],
  density: DensityLevel,
  width: number,
  height: number,
  duration: number,
  onTile: (tile: ThumbnailTile) => void,
): Promise<void> {
  if (!isTauriRuntime()) {
    console.warn(
      "[Tauri] decodeFramesStreaming bypassed: Non-Tauri environment.",
    );
    return;
  }
  const channel = new Channel<ThumbnailTile>();
  channel.onmessage = onTile;

  return invoke("decode_frames_streaming", {
    videoPath: toNativePath(videoPath),
    timestamps,
    density,
    width,
    height,
    duration,
    onTile: channel,
  });
}

/**
 * Release the native decoder for a video to free memory. Call this when a clip is removed from the project.
 */
export function releaseVideoDecoder(videoPath: string): void {
  if (!isTauriRuntime()) {
    console.warn(
      "[Tauri] releaseVideoDecoder bypassed: Non-Tauri environment.",
    );
    return;
  }
  invoke("release_video_decoder", {
    videoPath: toNativePath(videoPath),
  });
}

/**
 * Prewarm video decoders to eliminate first-frame latency.
 *
 * Creates decoders in the pool before they're needed (50-100ms → 5-10ms).
 * Call this when:
 * - Project loads (prewarm all timeline videos)
 * - Clips added to timeline (prewarm new videos)
 * - Switching sequences
 *
 * Non-blocking, runs in background. Never fails (graceful degradation).
 *
 * @param videoPaths - Array of video file paths to prewarm
 * @returns Promise<number> - Count of successfully prewarmed decoders
 */
export async function prewarmDecoders(videoPaths: string[]): Promise<number> {
  if (!isTauriRuntime()) {
    console.warn("[Tauri] prewarmDecoders bypassed: Non-Tauri environment.");
    return 0;
  }

  if (videoPaths.length === 0) {
    return 0;
  }

  const normalizedPaths = videoPaths.map((p) => {
    if (p.includes("::stream::")) {
      const [path, streamId] = p.split("::stream::");
      return `${toNativePath(path)}::stream::${streamId}`;
    }
    return toNativePath(p);
  });

  try {
    const count = await invoke<number>("prewarm_decoders", {
      videoPaths: normalizedPaths,
    });
    return count;
  } catch (error) {
    // Graceful degradation - log but don't fail
    console.warn("[Tauri] prewarmDecoders failed:", error);
    return 0;
  }
}

/**
 * Stream timeline frames as raw binary ArrayBuffer over a Tauri Channel.
 * Zero string/Base64 serialization overhead.
 */
export async function streamTimelineFramesBinary(
  videoPath: string,
  timestamps: number[],
  width: number,
  height: number,
  onFrame: (buffer: ArrayBuffer) => void,
): Promise<void> {
  if (!isTauriRuntime()) {
    console.warn(
      "[Tauri] streamTimelineFramesBinary bypassed: Non-Tauri environment.",
    );
    return;
  }
  const channel = new Channel<ArrayBuffer>();
  channel.onmessage = onFrame;

  return invoke("stream_timeline_frames_binary", {
    videoPath: toNativePath(videoPath),
    timestamps,
    width,
    height,
    onFrame: channel,
  });
}

/**
 * Get render cache statistics (atlas hits, tier cache hits, decodes).
 * Useful for monitoring cache effectiveness.
 */
export async function getRenderCacheStats(): Promise<{
  atlas_hits: number;
  tier_cache_hits: number;
  decodes: number;
  total_requests: number;
}> {
  if (!isTauriRuntime()) {
    return {
      atlas_hits: 0,
      tier_cache_hits: 0,
      decodes: 0,
      total_requests: 0,
    };
  }
  return invoke("get_render_cache_stats");
}

export interface ExportCreatorThumbnailPayload {
  dataUrl?: string;
  rgbaBytes?: number[] | Uint8Array;
  width?: number;
  height?: number;
  outputPath: string;
  format?: "png" | "jpeg" | "webp";
  quality?: number;
}

export interface ExportCreatorThumbnailResult {
  outputPath: string;
  bytesWritten: number;
  width: number;
  height: number;
  format: string;
}

/**
 * Save a creator thumbnail to the filesystem using native disk IO and format encoding.
 */
export async function exportCreatorThumbnail(
  payload: ExportCreatorThumbnailPayload,
): Promise<ExportCreatorThumbnailResult> {
  if (!isTauriRuntime()) {
    throw new Error("exportCreatorThumbnail requires the Tauri runtime");
  }
  return invoke<ExportCreatorThumbnailResult>("export_creator_thumbnail", {
    payload,
  });
}
