import { DEFAULT_STILL_DURATION_SECONDS } from "../../constants/config";
import type { Clip, MediaAsset } from "../../types";
import { generateId } from "../utils/id";
import { DEFAULT_PLACEMENT_POLICY } from "./placementPolicy";
import type { ClipConform } from "@clypra-studio/engine";
import { normalizeClipAudioProperties } from "@/types/audio";

export const resolveClipDuration = (asset: MediaAsset): number => {
  if (asset.type === "image") return DEFAULT_STILL_DURATION_SECONDS;
  if (asset.duration > 0) return asset.duration;
  return DEFAULT_STILL_DURATION_SECONDS;
};

// Centralized timeline timing helpers

export function isClipActiveAtTime(
  clip: { startTime: number; duration: number },
  time: number,
): boolean {
  const end = clip.startTime + clip.duration;
  return clip.startTime <= time && time < end;
}

/**
 * Canonical timeline duration of a clip (in seconds).
 * Uses `clip.duration` when present (authoritative for speed, freeze, speed_ramp,
 * and trimmed/still clips), falling back to `(trimOut - trimIn) / speed` when
 * `duration` is absent on partial clip objects.
 */
export function getClipVisibleDuration(
  clip: Partial<Pick<Clip, "duration" | "trimIn" | "trimOut" | "speed" | "playbackMapping">>,
): number {
  if (
    typeof clip.duration === "number" &&
    Number.isFinite(clip.duration) &&
    clip.duration >= 0
  ) {
    return clip.duration;
  }
  const trimIn =
    typeof clip.trimIn === "number" && !isNaN(clip.trimIn) ? clip.trimIn : 0;
  const trimOut =
    typeof clip.trimOut === "number" && !isNaN(clip.trimOut) ? clip.trimOut : 0;
  const diff = trimOut - trimIn;
  if (isNaN(diff) || diff < 0) return 0;
  const mapping = clip.playbackMapping;
  const rawSpeed =
    mapping?.kind === "normal" || mapping?.kind === "reverse"
      ? mapping.speed
      : clip.speed;
  const effectiveSpeed =
    typeof rawSpeed === "number" && Number.isFinite(rawSpeed) && rawSpeed > 0
      ? Math.max(0.001, rawSpeed)
      : 1;
  return diff / effectiveSpeed;
}

export function normalizeClipTiming(clip: Clip, asset?: MediaAsset): Clip {
  // Still images are durationless sources. Their default duration is only the
  // insertion-time value; once a user extends or trims the image on the
  // timeline, that authored duration is canonical and must survive reload.
  // Video/audio clips remain bounded by their decoded source duration.
  const sourceDuration =
    asset?.type === "image"
      ? Infinity
      : asset
        ? resolveClipDuration(asset)
        : Infinity;
  const rawTrimIn =
    typeof clip.trimIn === "number" && !isNaN(clip.trimIn) ? clip.trimIn : 0;
  const rawTrimOut =
    typeof clip.trimOut === "number" && !isNaN(clip.trimOut)
      ? clip.trimOut
      : typeof clip.duration === "number" && !isNaN(clip.duration)
        ? clip.duration
        : 0;
  const rawStartTime =
    typeof clip.startTime === "number" && !isNaN(clip.startTime)
      ? clip.startTime
      : 0;

  // Ensure trim bounds are within source duration
  const trimIn = Math.max(0, Math.min(rawTrimIn, sourceDuration));
  const trimOut = Math.max(trimIn, Math.min(rawTrimOut, sourceDuration));

  // Calculate timeline duration respecting speed / playbackMapping
  const sourceSpan = Math.max(0, trimOut - trimIn);
  const mapping = clip.playbackMapping;
  let duration: number;
  if (mapping?.kind === "freeze" || mapping?.kind === "speed_ramp") {
    duration =
      typeof clip.duration === "number" &&
      Number.isFinite(clip.duration) &&
      clip.duration > 0
        ? clip.duration
        : sourceSpan;
  } else {
    const rawSpeed =
      mapping?.kind === "normal" || mapping?.kind === "reverse"
        ? mapping.speed
        : clip.speed;
    const effectiveSpeed =
      typeof rawSpeed === "number" && Number.isFinite(rawSpeed) && rawSpeed > 0
        ? Math.max(0.001, rawSpeed)
        : 1;
    duration = sourceSpan / effectiveSpeed;
  }

  return {
    ...clip,
    startTime: rawStartTime,
    trimIn,
    trimOut,
    duration,
  };
}

export function getClipEndTime(
  clip: Partial<Pick<Clip, "startTime" | "duration" | "trimIn" | "trimOut" | "speed" | "playbackMapping">>,
): number {
  const visibleDuration = getClipVisibleDuration(clip);
  const startTime =
    typeof clip.startTime === "number" && !isNaN(clip.startTime)
      ? clip.startTime
      : 0;
  return startTime + visibleDuration;
}

export function getTimelineContentEnd(
  clips: Partial<Pick<Clip, "startTime" | "duration" | "trimIn" | "trimOut" | "speed" | "playbackMapping">>[],
): number {
  if (!clips || clips.length === 0) return 0;
  const ends = clips
    .map(getClipEndTime)
    .filter((val) => typeof val === "number" && !isNaN(val));
  return ends.length > 0 ? Math.max(...ends, 0) : 0;
}

export const TIMELINE_MIN_CANVAS_DURATION_SECONDS = 5;
export const TIMELINE_CANVAS_PADDING_SECONDS = 2;

export function getTimelineCanvasDuration(sequenceDuration: number): number {
  const validDuration =
    typeof sequenceDuration === "number" && !isNaN(sequenceDuration)
      ? sequenceDuration
      : 0;
  return Math.max(
    validDuration + TIMELINE_CANVAS_PADDING_SECONDS,
    TIMELINE_MIN_CANVAS_DURATION_SECONDS,
  );
}

export function getTimelineViewportEnd(contentEnd: number): number {
  return getTimelineCanvasDuration(contentEnd);
}

interface CreateClipFromAssetParams {
  asset: MediaAsset;
  trackId: string;
  startTime: number;
  width: number;
  height: number;
  fitMode?: ClipFitModeExtended;
  /** Optional direct audio path for audio library items that bypass mediaAssets */
  audioPath?: string;
}

/**
 * Fit modes for clip placement in sequence space.
 * Mirrors professional NLE behavior (Premiere, Resolve, FCP).
 */
export type ClipFitMode = "contain" | "cover" | "stretch" | "original";
export type ClipFitModeExtended = ClipFitMode | "fill";

function getAssetBoundsForFit(
  asset: MediaAsset,
  fitMode: ClipFitModeExtended,
): { width: number; height: number } {
  const sourceWidth = asset.width ?? 0;
  const sourceHeight = asset.height ?? 0;
  const content = asset.contentBounds;

  // "fill" is perceptual-fit mode: use content bounds when available.
  if (
    fitMode === "fill" &&
    content &&
    content.width > 0 &&
    content.height > 0
  ) {
    return { width: content.width, height: content.height };
  }

  return { width: sourceWidth, height: sourceHeight };
}

/**
 * Calculate clip dimensions that preserve aspect ratio within canvas bounds.
 *
 * Professional behavior:
 * - "contain": Fit entire media inside canvas (letterbox/pillarbox if needed)
 * - "cover": Fill canvas completely (crop overflow)
 * - "stretch": Force to canvas dimensions (destructive, rarely used)
 * - "original": Use source dimensions 1:1 (may exceed canvas)
 *
 * Default is "cover" - common short-form editor behavior where media fills frame.
 */
export function calculateClipDimensions(
  asset: MediaAsset,
  canvasWidth: number,
  canvasHeight: number,
  fitMode: ClipFitModeExtended = "contain",
): { x: number; y: number; width: number; height: number } {
  const bounds = getAssetBoundsForFit(asset, fitMode);
  const assetWidth = bounds.width || canvasWidth;
  const assetHeight = bounds.height || canvasHeight;

  // Fallback for assets without dimensions
  if (assetWidth <= 0 || assetHeight <= 0) {
    return { x: 0, y: 0, width: canvasWidth, height: canvasHeight };
  }

  const assetAspect = assetWidth / assetHeight;
  const canvasAspect = canvasWidth / canvasHeight;

  let width: number;
  let height: number;

  switch (fitMode) {
    case "contain": {
      // Fit inside canvas, preserve aspect ratio (professional default)
      if (assetAspect > canvasAspect) {
        // Asset is wider - fit to width
        width = canvasWidth;
        height = canvasWidth / assetAspect;
      } else {
        // Asset is taller - fit to height
        height = canvasHeight;
        width = canvasHeight * assetAspect;
      }
      break;
    }

    case "cover":
    case "fill": {
      // Fill canvas completely, preserve aspect ratio, crop overflow
      if (assetAspect > canvasAspect) {
        // Asset is wider - fit to height, crop width
        height = canvasHeight;
        width = canvasHeight * assetAspect;
      } else {
        // Asset is taller - fit to width, crop height
        width = canvasWidth;
        height = canvasWidth / assetAspect;
      }
      break;
    }

    case "stretch": {
      // Force to canvas dimensions (destructive)
      width = canvasWidth;
      height = canvasHeight;
      break;
    }

    case "original": {
      // Use source dimensions 1:1
      width = assetWidth;
      height = assetHeight;
      break;
    }
  }

  // Center in canvas
  const x = (canvasWidth - width) / 2;
  const y = (canvasHeight - height) / 2;

  return { x, y, width, height };
}

export const createClipFromAsset = ({
  asset,
  trackId,
  startTime,
  width,
  height,
  fitMode = DEFAULT_PLACEMENT_POLICY.defaultVisualFitMode,
  audioPath,
}: CreateClipFromAssetParams): Clip => {
  const duration = resolveClipDuration(asset);

  // Calculate dimensions that preserve aspect ratio.
  // Default fit mode is centralized in placement policy.
  const {
    x,
    y,
    width: clipWidth,
    height: clipHeight,
  } = calculateClipDimensions(asset, width, height, fitMode);

  // Calculate source aspect ratio for transform constraints
  const sourceAspectRatio =
    asset.type !== "audio" && asset.width && asset.height
      ? asset.width / asset.height
      : clipWidth / clipHeight;

  const isSticker = asset.id.startsWith("sticker-");
  const kind = (isSticker ? "sticker" : asset.type) as Clip["kind"];

  const isVisual = asset.type === "video" || asset.type === "image";
  const conformMode =
    fitMode === "cover" || fitMode === "fill"
      ? "fill"
      : fitMode === "stretch"
        ? "stretch"
        : fitMode === "original"
          ? "none"
          : "fit";

  const defaultConform: ClipConform | undefined =
    isVisual && !isSticker
      ? {
          mode: conformMode,
          sourceWidth: asset.width || 0,
          sourceHeight: asset.height || 0,
          userScale: 1,
          userOffsetX: 0,
          userOffsetY: 0,
        }
      : undefined;

  return {
    id: generateId("clip"),
    kind,
    trackId,
    mediaId: asset.id,
    name: asset.name,
    startTime,
    duration,
    trimIn: 0,
    trimOut: duration,
    x,
    y,
    width: clipWidth,
    height: clipHeight,
    opacity: 1,
    rotation: 0,
    aspectRatioLocked: true, // Lock aspect ratio by default for video/images
    sourceAspectRatio,
    fitMode: fitMode as Clip["fitMode"],
    conform: defaultConform,
    // Structural invariant: baseWidth/baseHeight are set once at creation for all
    // visual clips (video, image, sticker). Audio clips never carry these fields.
    // They serve as the immutable denominator for scalePercent in the property panel.
    ...(asset.type !== "audio" && {
      baseWidth: clipWidth,
      baseHeight: clipHeight,
    }),
    ...(asset.type !== "audio" && {
      stickerFormat: asset.stickerFormat,
      stickerAnimationPath: asset.stickerAnimationPath,
      stickerSourceId: asset.stickerSourceId,
      stickerRef: asset.stickerRef,
      ...(isSticker && { stickerImagePath: asset.path }),
    }),
    ...(asset.type === "audio" && { audioPath: audioPath || asset.path }), // Always populate audioPath for audio clips (falls back to asset.path so waveform works even when mediaAsset lookup fails) // Always populate audioPath for audio clips (falls back to asset.path so waveform works even when mediaAsset lookup fails)
    ...((asset.type === "audio" || asset.type === "video") && {
      audio: normalizeClipAudioProperties({ kind, audioPath, volume: 1 }),
    }),
  } as any;
};

export function createAudioClip(params: {
  id?: string;
  name?: string;
  trackId: string;
  mediaId?: string;
  audioPath?: string;
  path?: string;
  startTime: number;
  duration: number;
  volume?: number;
  origin?: "standalone" | "recorded" | "compound";
}): Clip {
  const finalAudioPath = params.audioPath || params.path;
  return {
    id: params.id || generateId("clip"),
    kind: "audio",
    name: params.name || "Audio Track",
    trackId: params.trackId,
    mediaId: params.mediaId || "voiceover-audio",
    audioPath: finalAudioPath,
    startTime: params.startTime,
    duration: params.duration,
    trimIn: 0,
    trimOut: params.duration,
    volume: params.volume ?? 1,
    audio: normalizeClipAudioProperties({
      kind: "audio",
      audioPath: finalAudioPath,
      volume: params.volume ?? 1,
      audio: params.origin ? { origin: params.origin } : undefined,
    }),
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: 0,
    opacity: 1,
  };
}

/**
 * Capability predicate: determines if a clip supports 2D spatial visual animations,
 * keyframes (position, size, rotation, opacity), and motion behavior presets.
 *
 * Encompasses Video, Image, Text, TextTemplate, Sticker, Compound, and AnimatedOverlay.
 * Explicitly excludes audio clips and full-frame adjustment filters.
 */
export function supportsVisualAnimation(
  clip: Clip | null | undefined,
  asset?: MediaAsset | null,
): boolean {
  if (!clip) return false;
  if (
    clip.kind === "audio" ||
    (asset && asset.type === "audio") ||
    Boolean((clip as any).audioPath)
  ) {
    return false;
  }
  if (
    clip.kind === "filter" ||
    clip.kind === "video-effect" ||
    clip.kind === "body-effect"
  ) {
    return false;
  }
  return (
    clip.kind === "video" ||
    clip.kind === "image" ||
    clip.kind === "text" ||
    clip.kind === "text-template" ||
    clip.kind === "sticker" ||
    clip.kind === "compound" ||
    clip.kind === "animated-overlay" ||
    "text" in clip ||
    asset?.type === "video" ||
    asset?.type === "image"
  );
}
