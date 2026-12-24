import type {
  AudioChannelMode,
  AudioDownmixMode,
  AudioFadeCurve,
  Clip,
  MediaAsset,
  Track,
} from "@/types";
import {
  getActiveAudioClips,
  type ExportAudioClipConfig,
} from "@/core/timeline/audioClips";
import { toNativePath } from "@/lib/platform/pathConversion";
import {
  replaceNativeAudioClips,
  startNativeAudio,
  recordColdStartSpan,
} from "@/lib/platform/tauri";
import type { NativeAudioClipStatus } from "@/lib/platform/nativeCore";

export { replaceNativeAudioClips, startNativeAudio };

export const NATIVE_AUDIO_TIME_SCALE = 1_000_000;
let hasRecordedAudioSync = false;

export interface NativeAudioTimelineClip {
  clipId: string;
  path: string;
  timelineStartTicks: number;
  sourceStartTicks: number;
  durationTicks: number;
  gain: number;
  pan: number;
  fadeInTicks: number;
  fadeOutTicks: number;
  fadeInCurve: AudioFadeCurve;
  fadeOutCurve: AudioFadeCurve;
  /** Relative clip ticks, not seconds. */
  volumeKeyframes: Array<{
    id: string;
    time: number;
    gain: number;
    easing?: "linear" | "exponential" | "bezier";
  }>;
  channelMode: AudioChannelMode;
  downmix: AudioDownmixMode;
  channelMap?: number[];
  preservePitch: boolean;
  /**
   * Per-clip playback speed multiplier (1.0 = real-time, 2.0 = 2× fast, 0.5 = half speed).
   *
   * This is independent of the global transport speed (`setNativeAudioSpeed`).
   * The native mixer uses this to remap source-media time within the clip's
   * timeline footprint: source_position = relative_ticks * clip_speed.
   * Default 1.0 when absent (no time remapping needed).
   */
  clipSpeed: number;
  /** Optional voice-cleanup noise suppression strength (0..1). */
  noiseSuppression?: number;
  /** Optional voice-cleanup de-esser strength (0..1). */
  deEsser?: number;
}

export interface NativeAudioTimelineSnapshot {
  startTime: number;
  endTime: number;
  clips: NativeAudioTimelineClip[];
}

export interface NativeAudioTimelineSyncResult {
  snapshot: NativeAudioTimelineSnapshot;
  installed: NativeAudioClipStatus[];
}

export interface NativeAudioTimelineOptions {
  /** Preview transport speed is a monitoring control and must not alter voice pitch. */
  preserveTransportPitch?: boolean;
  /** Optional window [windowStart, windowEnd] in seconds for fast-start chunked sync. */
  windowStart?: number;
  windowEnd?: number;
}

/**
 * Convert the shared timeline audio query into the native clock contract.
 * The snapshot is relative to `startTime`, matching export audio semantics.
 */
export function buildNativeAudioTimeline(
  clips: Clip[],
  tracks: Track[],
  assets: MediaAsset[],
  startTime: number,
  endTime: number,
  options: NativeAudioTimelineOptions = {},
): NativeAudioTimelineSnapshot {
  const active = getActiveAudioClips(clips, tracks, assets, startTime, endTime);
  return {
    startTime,
    endTime,
    clips: active.map((clip) => toNativeAudioTimelineClip(clip, options)),
  };
}

export const FAST_START_AUDIO_WINDOW_SECONDS = 12;

/**
 * Slices a `NativeAudioTimelineSnapshot` to `[windowStart, windowEnd]` seconds
 * so cold-start playback only decodes a short head chunk around the playhead
 * before streaming the full timeline audio in the background.
 */
export function sliceNativeAudioSnapshotToWindow(
  snapshot: NativeAudioTimelineSnapshot,
  windowStart: number,
  windowEnd: number,
): NativeAudioTimelineSnapshot {
  const winStartTicks = secondsToTicks(Math.max(0, windowStart));
  const winEndTicks = secondsToTicks(Math.max(0, windowEnd));
  if (winEndTicks <= winStartTicks) {
    return { startTime: windowStart, endTime: windowEnd, clips: [] };
  }

  const slicedClips: NativeAudioTimelineClip[] = [];
  for (const clip of snapshot.clips) {
    const clipStart = clip.timelineStartTicks;
    const clipEnd = clipStart + clip.durationTicks;
    const clampedStart = Math.max(clipStart, winStartTicks);
    const clampedEnd = Math.min(clipEnd, winEndTicks);
    if (clampedEnd <= clampedStart) continue;

    const headTrimTicks = clampedStart - clipStart;
    const tailTrimTicks = clipEnd - clampedEnd;
    const speed = clip.clipSpeed > 0 ? clip.clipSpeed : 1;
    const sourceShiftTicks = Math.round(headTrimTicks * speed);

    slicedClips.push({
      ...clip,
      timelineStartTicks: clampedStart,
      sourceStartTicks: clip.sourceStartTicks + sourceShiftTicks,
      durationTicks: clampedEnd - clampedStart,
      fadeInTicks: Math.max(0, clip.fadeInTicks - headTrimTicks),
      fadeOutTicks: Math.max(0, clip.fadeOutTicks - tailTrimTicks),
    });
  }

  return {
    startTime: Math.max(0, windowStart),
    endTime: Math.max(0, windowEnd),
    clips: slicedClips,
  };
}

/**
 * Replace the native audio graph from one immutable timeline snapshot.
 * Decode happens natively; only clip metadata crosses the IPC boundary.
 */
export async function syncNativeAudioTimeline(
  clips: Clip[],
  tracks: Track[],
  assets: MediaAsset[],
  startTime: number,
  endTime: number,
  options: NativeAudioTimelineOptions = {},
): Promise<NativeAudioTimelineSyncResult> {
  let snapshot = buildNativeAudioTimeline(
    clips,
    tracks,
    assets,
    startTime,
    endTime,
    options,
  );
  if (
    typeof options.windowStart === "number" &&
    typeof options.windowEnd === "number"
  ) {
    const sliced = sliceNativeAudioSnapshotToWindow(
      snapshot,
      options.windowStart,
      options.windowEnd,
    );
    if (sliced.clips.length > 0) {
      snapshot = sliced;
    }
  }
  await startNativeAudio();
  // Native decodes the complete candidate before atomically replacing the
  // current graph. This prevents clear-first gaps and stale partial installs.
  const t0Audio = performance.now();
  const installed = await replaceNativeAudioClips(snapshot.clips);
  const t1Audio = performance.now();
  if (
    !hasRecordedAudioSync &&
    typeof window !== "undefined" &&
    (window as any).__clypraProjectOpenRequestedWallMs
  ) {
    hasRecordedAudioSync = true;
    performance.mark("clypra:audio_sync_started");
    void recordColdStartSpan(
      "s2_audio_sync_started",
      Math.round(t0Audio * 1000),
      Math.round((t1Audio - t0Audio) * 1000),
      0,
      false,
      true,
      "audio",
    );
  }

  return {
    snapshot,
    installed,
  };
}

function toNativeAudioTimelineClip(
  config: ExportAudioClipConfig,
  options: NativeAudioTimelineOptions,
): NativeAudioTimelineClip {
  return {
    clipId: config.clipId,
    path: config.path,
    timelineStartTicks: secondsToTicks(config.startTime),
    sourceStartTicks: secondsToTicks(config.trimIn),
    durationTicks: secondsToTicks(config.duration),
    gain: config.volume,
    pan: config.pan,
    fadeInTicks: secondsToTicks(config.fadeIn),
    fadeOutTicks: secondsToTicks(config.fadeOut),
    fadeInCurve: config.fadeInCurve,
    fadeOutCurve: config.fadeOutCurve,
    volumeKeyframes: config.volumeKeyframes.map((point) => ({
      ...point,
      time: secondsToTicks(point.time),
    })),
    channelMode: config.channelMode,
    downmix: config.downmix,
    channelMap: config.channelMap,
    preservePitch:
      options.preserveTransportPitch === true || config.preservePitch,
    // Per-clip speed: how many source-media ticks to advance per timeline tick.
    // Default 1.0 keeps existing clips unchanged.
    clipSpeed: config.speed ?? 1.0,
    ...(typeof config.noiseSuppression === "number" && config.noiseSuppression > 0
      ? { noiseSuppression: config.noiseSuppression }
      : {}),
    ...(typeof config.deEsser === "number" && config.deEsser > 0
      ? { deEsser: config.deEsser }
      : {}),
  };
}

function secondsToTicks(seconds: number): number {
  return Math.max(0, Math.round(seconds * NATIVE_AUDIO_TIME_SCALE));
}

export interface SourceAudioWindow {
  start: number;
  end: number;
}

export const SOURCE_AUDIO_WINDOW_SECONDS = 60;
export const SOURCE_AUDIO_LOOKBACK_SECONDS = 2;
export const SOURCE_AUDIO_PREFETCH_MARGIN_SECONDS = 12;

export function computeSourceAudioWindow(
  centerTime: number,
  duration: number,
  windowSeconds = SOURCE_AUDIO_WINDOW_SECONDS,
  lookbackSeconds = SOURCE_AUDIO_LOOKBACK_SECONDS,
): SourceAudioWindow {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (safeDuration <= 0) {
    return { start: 0, end: 0 };
  }
  const safeCenter = Number.isFinite(centerTime)
    ? Math.max(0, Math.min(centerTime, safeDuration))
    : 0;
  const start = Math.max(0, Math.floor(safeCenter - lookbackSeconds));
  const end = Math.min(safeDuration, start + Math.max(1, windowSeconds));
  return { start, end };
}

export function shouldRefreshSourceAudioWindow(
  currentTime: number,
  loadedWindow: SourceAudioWindow | null,
  duration: number,
  marginSeconds = SOURCE_AUDIO_PREFETCH_MARGIN_SECONDS,
): boolean {
  if (duration <= 0) return false;
  if (!loadedWindow || loadedWindow.end <= loadedWindow.start) return true;
  if (currentTime < loadedWindow.start) return true;
  if (currentTime >= loadedWindow.end) return true;
  return (
    loadedWindow.end < duration &&
    currentTime + marginSeconds >= loadedWindow.end
  );
}

export function buildSourceWindowAudioTimeline(
  asset: Pick<MediaAsset, "id" | "path">,
  windowStart: number,
  windowEnd: number,
  options: { volume?: number; clipId?: string } = {},
): NativeAudioTimelineSnapshot {
  const safeStart = Math.max(0, Number.isFinite(windowStart) ? windowStart : 0);
  const safeEnd = Math.max(
    safeStart,
    Number.isFinite(windowEnd) ? windowEnd : safeStart,
  );
  const duration = safeEnd - safeStart;
  const nativePath = asset.path ? toNativePath(asset.path) : "";
  if (!nativePath || duration <= 0) {
    return { startTime: safeStart, endTime: safeEnd, clips: [] };
  }

  return {
    startTime: safeStart,
    endTime: safeEnd,
    clips: [
      {
        clipId: options.clipId ?? `source-preview-${asset.id}`,
        path: nativePath,
        timelineStartTicks: secondsToTicks(safeStart),
        sourceStartTicks: secondsToTicks(safeStart),
        durationTicks: secondsToTicks(duration),
        gain: options.volume ?? 1,
        pan: 0,
        fadeInTicks: 0,
        fadeOutTicks: 0,
        fadeInCurve: "linear",
        fadeOutCurve: "linear",
        volumeKeyframes: [],
        channelMode: "auto",
        downmix: "auto",
        preservePitch: true,
        clipSpeed: 1.0,
      },
    ],
  };
}

export async function syncSourceWindowAudio(
  asset: Pick<MediaAsset, "id" | "path">,
  windowStart: number,
  windowEnd: number,
  options: { volume?: number; clipId?: string } = {},
): Promise<NativeAudioTimelineSyncResult> {
  const snapshot = buildSourceWindowAudioTimeline(
    asset,
    windowStart,
    windowEnd,
    options,
  );
  await startNativeAudio();
  const installed = await replaceNativeAudioClips(snapshot.clips);
  return { snapshot, installed };
}
