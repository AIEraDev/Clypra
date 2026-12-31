import type { Clip, ClipKind, MediaAsset } from "@/types";
import {
  AUDIO_TABS,
  IMAGE_TABS,
  TEXT_TABS,
  VIDEO_TABS,
} from "@/components/editor/properties/data";
import type { PropertyTabsType } from "@/components/editor/properties/types";

/**
 * Core property capabilities supported by a clip type across
 * inspector, preview, and export pipelines.
 */
export interface ClipCapabilities {
  transform: boolean;
  opacity: boolean;
  effects: boolean;
  animation: boolean;
  audio: boolean;
  masks: boolean;
  speed: boolean;
  adjust: boolean;
  text: boolean;
  duration: boolean;
}

export interface ClipCapabilityContext {
  /** Whether the underlying media asset has an embedded audio stream. */
  hasAudioTrack?: boolean;
  /** Caption clips currently expose only their text editing surface. */
  isCaption?: boolean;
}

/**
 * Canonical Clip Feature Matrix (Release 1).
 *
 * Every `ClipKind` maps explicitly to the properties it supports.
 * Inspector panels, tabs, and parity tests read from this single source of truth
 * so unsupported controls never render.
 */
export const CLIP_CAPABILITY_MATRIX: Record<ClipKind, ClipCapabilities> = {
  video: {
    transform: true,
    opacity: true,
    effects: true,
    animation: true,
    audio: true,
    masks: true,
    speed: true,
    adjust: true,
    text: false,
    duration: false,
  },
  image: {
    transform: true,
    opacity: true,
    effects: true,
    animation: true,
    audio: false,
    masks: true,
    speed: false,
    adjust: true,
    text: false,
    duration: true,
  },
  audio: {
    transform: false,
    opacity: false,
    effects: false,
    animation: false,
    audio: true,
    masks: false,
    speed: true,
    adjust: false,
    text: false,
    duration: false,
  },
  sticker: {
    transform: true,
    opacity: true,
    effects: false,
    animation: true,
    audio: false,
    masks: false,
    speed: false,
    adjust: false,
    text: false,
    duration: true,
  },
  text: {
    transform: true,
    opacity: true,
    effects: false,
    animation: true,
    audio: false,
    masks: false,
    speed: false,
    adjust: false,
    text: true,
    duration: true,
  },
  "text-template": {
    transform: true,
    opacity: true,
    effects: false,
    animation: true,
    audio: false,
    masks: false,
    speed: false,
    adjust: false,
    text: true,
    duration: true,
  },
  filter: {
    transform: false,
    opacity: false,
    effects: true,
    animation: false,
    audio: false,
    masks: false,
    speed: false,
    adjust: true,
    text: false,
    duration: true,
  },
  "video-effect": {
    transform: false,
    opacity: false,
    effects: true,
    animation: false,
    audio: false,
    masks: false,
    speed: false,
    adjust: false,
    text: false,
    duration: true,
  },
  "body-effect": {
    transform: false,
    opacity: false,
    effects: true,
    animation: false,
    audio: false,
    masks: false,
    speed: false,
    adjust: false,
    text: false,
    duration: true,
  },
  "animated-overlay": {
    transform: true,
    opacity: true,
    effects: false,
    animation: true,
    audio: false,
    masks: false,
    speed: false,
    adjust: false,
    text: false,
    duration: true,
  },
  "smart-overlay": {
    transform: true,
    opacity: true,
    effects: false,
    animation: true,
    audio: false,
    masks: false,
    speed: false,
    adjust: false,
    text: false,
    duration: true,
  },
  drawing: {
    transform: true,
    opacity: true,
    effects: false,
    animation: false,
    audio: false,
    masks: false,
    speed: false,
    adjust: false,
    text: false,
    duration: true,
  },
  adjustment: {
    transform: false,
    opacity: true,
    effects: true,
    animation: false,
    audio: false,
    masks: true,
    speed: false,
    adjust: true,
    text: false,
    duration: true,
  },
  compound: {
    transform: true,
    opacity: true,
    effects: true,
    animation: true,
    audio: true,
    masks: true,
    speed: true,
    adjust: true,
    text: false,
    duration: false,
  },
};

/**
 * Resolve the canonical `ClipKind` for a clip, falling back to asset metadata
 * or legacy clip properties when `clip.kind` is absent.
 */
export function resolveClipKind(
  clip: Clip | null | undefined,
  asset?: MediaAsset | null,
): ClipKind | undefined {
  if (!clip) return undefined;
  if (clip.kind) return clip.kind;

  if (clip.mediaId?.startsWith("sticker-")) return "sticker";
  if (clip.id?.startsWith("filter-clip-")) return "filter";
  if ("text" in clip && typeof (clip as { text?: unknown }).text === "string") {
    return "text";
  }
  if ((clip as { audioPath?: unknown }).audioPath) return "audio";

  if (asset?.type === "video") return "video";
  if (asset?.type === "image") return "image";
  if (asset?.type === "audio") return "audio";

  return undefined;
}

/**
 * Return the resolved `ClipCapabilities` for a `ClipKind`, applying
 * runtime context such as whether a video clip has an audio stream.
 */
export function getClipCapabilities(
  clipKind: ClipKind | undefined,
  context: ClipCapabilityContext = {},
): ClipCapabilities {
  if (!clipKind) {
    return {
      transform: false,
      opacity: false,
      effects: false,
      animation: false,
      audio: false,
      masks: false,
      speed: false,
      adjust: false,
      text: false,
      duration: false,
    };
  }

  const base = CLIP_CAPABILITY_MATRIX[clipKind];
  if (clipKind === "video" && context.hasAudioTrack === false) {
    return { ...base, audio: false };
  }
  return base;
}

/**
 * Return the ordered inspector tabs permitted for a `ClipKind`.
 */
export function getVisiblePropertyTabs(
  clipKind: ClipKind | undefined,
  context: ClipCapabilityContext = {},
): PropertyTabsType[] {
  if (!clipKind) return [];

  const caps = getClipCapabilities(clipKind, context);

  if (caps.text) {
    if (context.isCaption) return TEXT_TABS.filter((tab) => tab.id === "text");
    return TEXT_TABS;
  }
  if (clipKind === "audio") {
    return AUDIO_TABS;
  }
  if (clipKind === "video" || clipKind === "compound") {
    return VIDEO_TABS.filter((tab) => tab.id !== "audio" || caps.audio);
  }
  if (clipKind === "adjustment") {
    return VIDEO_TABS.filter((tab) => tab.id === "adjust");
  }
  if (
    clipKind === "image" ||
    clipKind === "sticker" ||
    clipKind === "animated-overlay" ||
    clipKind === "smart-overlay"
  ) {
    return IMAGE_TABS;
  }

  return [];
}

/**
 * Kinetic typography capability keys declared on v4+ templates and queried
 * across desktop (macOS/Windows/Linux) and mobile (iOS/Android) clients.
 * Extends the existing capabilityRegistry — never a parallel registry.
 */
export type KineticCapabilityKey =
  | "text.retainedLayers"
  | "text.gpuBlur"
  | "text.behindSubject.clymatte"
  | "text.springBezier"
  | "text.graphemeTracking"
  | "text.spans"
  | "text.wordTimingsCanonical";

export const KINETIC_MOBILE_MAX_BLUR_FRACTION_OF_WIDTH = 0.012 as const;

export function getClientKineticCapabilities(): Record<KineticCapabilityKey, boolean> & {
  maxBlurFractionOfWidth: number;
} {
  const hasSegmenter =
    typeof Intl !== "undefined" &&
    typeof (Intl as { Segmenter?: unknown }).Segmenter === "function";
  return {
    "text.retainedLayers": true,
    "text.gpuBlur": true,
    "text.behindSubject.clymatte": true,
    "text.springBezier": true,
    "text.graphemeTracking": hasSegmenter,
    "text.spans": true,
    "text.wordTimingsCanonical": true,
    maxBlurFractionOfWidth: KINETIC_MOBILE_MAX_BLUR_FRACTION_OF_WIDTH,
  };
}
