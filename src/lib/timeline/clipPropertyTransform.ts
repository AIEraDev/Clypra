/**
 * clipPropertyTransform.ts
 *
 * Pure utilities for building undoable clip property transforms and
 * deriving clip type display metadata from clip/asset data.
 *
 * These functions are intentionally free of React, stores, and side-effects
 * so they can be called from hooks, commands, and tests alike.
 */

import React from "react";
import { Sparkles, FileText } from "lucide-react";
import {
  TrackVideoIcon,
  TrackAudioIcon,
  TrackImageIcon,
  TrackStickerIcon,
} from "@/components/ui/icons";
import { resolveTextClipStyleUpdate } from "@/lib/text/textClip";
import type { Clip, TextClip } from "@/types";

// ---------------------------------------------------------------------------
// buildClipPropertyTransform
// ---------------------------------------------------------------------------

/**
 * Derives the old/new transform pairs needed to construct a
 * `TransformClipCommand` for any clip type.
 *
 * - Trims automatically extend/recalculate `duration`, respecting the clip's
 *   current playback speed so a 2× clip stays 2× after a trim.
 * - Text clip style updates are resolved through the canvas-aware text layout
 *   system.
 * - Deep-cloneable fields (`adjustments`, `stickerSettings`, `motion`,
 *   `visualKeyframes`) are JSON-deep-cloned so undo state is isolated.
 */
export function buildClipPropertyTransform(
  clip: Clip,
  updates: Record<string, unknown>,
  canvasWidth: number,
  canvasHeight: number,
): {
  oldTransform: Record<string, unknown>;
  newTransform: Record<string, unknown>;
} {
  let newTransform = { ...updates };

  if ("trimIn" in newTransform || "trimOut" in newTransform) {
    const nextTrimIn =
      typeof newTransform.trimIn === "number" &&
      Number.isFinite(newTransform.trimIn)
        ? newTransform.trimIn
        : clip.trimIn;
    const nextTrimOut =
      typeof newTransform.trimOut === "number" &&
      Number.isFinite(newTransform.trimOut)
        ? newTransform.trimOut
        : clip.trimOut;
    const sourceDuration = Math.max(0, nextTrimOut - nextTrimIn);
    // Respect the clip's current playback speed so trimming a 2× clip keeps
    // the correct timeline footprint: timeline duration = source / speed.
    const effectiveSpeed: number = (() => {
      const m = clip.playbackMapping;
      if (!m)
        return typeof clip.speed === "number" && clip.speed > 0
          ? clip.speed
          : 1;
      if (m.kind === "normal" || m.kind === "reverse")
        return Math.max(0.001, m.speed);
      // freeze / speed_ramp: duration doesn't change from trim in a simple way;
      // fall back to 1 so duration = sourceDuration (safe default).
      return 1;
    })();
    newTransform = {
      ...newTransform,
      duration: sourceDuration / effectiveSpeed,
    };
  }

  if ("text" in clip) {
    newTransform = resolveTextClipStyleUpdate(
      clip as TextClip,
      newTransform as Partial<TextClip>,
      canvasWidth,
      canvasHeight,
    ) as Record<string, unknown>;
  }

  const oldTransform: Record<string, unknown> = {};
  for (const key of Object.keys(newTransform)) {
    oldTransform[key] = (clip as unknown as Record<string, unknown>)[key];
  }

  if ("adjustments" in newTransform) {
    oldTransform.adjustments = clip.adjustments
      ? JSON.parse(JSON.stringify(clip.adjustments))
      : undefined;
    newTransform.adjustments = newTransform.adjustments
      ? JSON.parse(JSON.stringify(newTransform.adjustments))
      : undefined;
  }

  if ("stickerSettings" in newTransform) {
    oldTransform.stickerSettings = clip.stickerSettings
      ? JSON.parse(JSON.stringify(clip.stickerSettings))
      : undefined;
    newTransform.stickerSettings = newTransform.stickerSettings
      ? JSON.parse(JSON.stringify(newTransform.stickerSettings))
      : undefined;
  }

  if ("motion" in newTransform) {
    oldTransform.motion = clip.motion
      ? JSON.parse(JSON.stringify(clip.motion))
      : undefined;
    newTransform.motion = newTransform.motion
      ? JSON.parse(JSON.stringify(newTransform.motion))
      : undefined;
  }

  if ("visualKeyframes" in newTransform) {
    oldTransform.visualKeyframes = clip.visualKeyframes
      ? JSON.parse(JSON.stringify(clip.visualKeyframes))
      : undefined;
    newTransform.visualKeyframes = newTransform.visualKeyframes
      ? JSON.parse(JSON.stringify(newTransform.visualKeyframes))
      : undefined;
  }

  return { oldTransform, newTransform };
}

// ---------------------------------------------------------------------------
// getClipTypeInfo
// ---------------------------------------------------------------------------

export interface ClipTypeInfo {
  icon: React.ComponentType<{ className?: string }>;
  /** Raw label string — not an i18n key */
  label: string;
  color: string;
}

/**
 * Returns the display icon, label, and Tailwind color class for a clip based
 * on its asset type, clip kind, and whether it is a text or sticker layer.
 *
 * Used by the Properties Panel header and collapsed rail.
 */
export function getClipTypeInfo(
  assetType: string | undefined,
  clipKind: Clip["kind"] | undefined,
  isText: boolean,
  isSticker?: boolean,
): ClipTypeInfo {
  if (isText)
    return { icon: FileText, label: "Text", color: "text-purple-400" };
  if (isSticker)
    return { icon: TrackStickerIcon, label: "Sticker", color: "text-pink-400" };
  if (clipKind === "filter")
    return { icon: Sparkles, label: "Filter", color: "text-violet-400" };
  if (clipKind === "video-effect")
    return { icon: Sparkles, label: "Video Effect", color: "text-violet-400" };
  if (clipKind === "body-effect")
    return { icon: Sparkles, label: "Body Effect", color: "text-violet-400" };
  if (clipKind === "animated-overlay")
    return {
      icon: Sparkles,
      label: "Animated Overlay",
      color: "text-violet-400",
    };

  const effectiveType = assetType || clipKind;

  switch (effectiveType) {
    case "video":
      return { icon: TrackVideoIcon, label: "Video", color: "text-blue-400" };
    case "audio":
      return { icon: TrackAudioIcon, label: "Audio", color: "text-green-400" };
    case "image":
      return { icon: TrackImageIcon, label: "Image", color: "text-amber-400" };
    default:
      return { icon: TrackVideoIcon, label: "Clip", color: "text-text-muted" };
  }
}
