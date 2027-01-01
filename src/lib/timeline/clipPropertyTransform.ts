/**
 * clipPropertyTransform.ts
 *
 * Pure utility for building undoable clip property transforms.
 *
 * These functions are intentionally free of React, stores, and side-effects
 * so they can be called from hooks, commands, and tests alike.
 */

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
