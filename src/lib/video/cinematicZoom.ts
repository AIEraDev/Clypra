/**
 * cinematicZoom.ts
 *
 * Release 8g (Slow Zoom) & Release 8i (Punch-In Cuts) shared zoom engine.
 * Built directly on Clip.visualKeyframes (x, y, width, height) so preview
 * and export match identically with zero extra renderer code.
 */

import type { Clip } from "@/types";
import type { KeyframeEasing } from "@/types/keyframes";

type VisualKeyframes = NonNullable<Clip["visualKeyframes"]>;

export interface FocusPoint {
  /** Horizontal focus in [0, 1] (0 = left, 0.5 = center, 1 = right). */
  fx: number;
  /** Vertical focus in [0, 1] (0 = top, 0.5 = center, 1 = bottom). */
  fy: number;
}

export interface SlowZoomOptions {
  direction: "push-in" | "pull-out";
  /** Zoom scale factor (> 1.0, e.g. 1.12 = 12% zoom). */
  scale?: number;
  easing?: KeyframeEasing;
  /** Normalized focus point to zoom toward (default center-upper 0.5, 0.42). */
  focusPoint?: FocusPoint;
}

export interface PunchInOptions {
  /** Zoom scale factor for punched-in clips (default 1.14). */
  scale?: number;
  /** Whether the first clip starts zoomed (default false: wide -> punch -> wide). */
  startZoomed?: boolean;
  focusPoint?: FocusPoint;
}

export const FOCUS_PRESETS: readonly { id: string; label: string; point: FocusPoint }[] = [
  { id: "center", label: "Center", point: { fx: 0.5, fy: 0.5 } },
  { id: "face-upper", label: "Face (Upper)", point: { fx: 0.5, fy: 0.38 } },
  { id: "left-third", label: "Left", point: { fx: 0.33, fy: 0.42 } },
  { id: "right-third", label: "Right", point: { fx: 0.67, fy: 0.42 } },
];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Compute zoomed (x, y, width, height) around a normalized focus point.
 */
export function computeZoomedRect(
  base: { x: number; y: number; width: number; height: number },
  scale: number,
  focus: FocusPoint = { fx: 0.5, fy: 0.5 },
): { x: number; y: number; width: number; height: number } {
  const s = Math.max(1.0, Math.min(3.0, scale));
  const fx = clamp01(focus.fx);
  const fy = clamp01(focus.fy);
  const width = Math.round(base.width * s * 100) / 100;
  const height = Math.round(base.height * s * 100) / 100;
  const x = Math.round((base.x - (width - base.width) * fx) * 100) / 100;
  const y = Math.round((base.y - (height - base.height) * fy) * 100) / 100;
  return { x, y, width, height };
}

/**
 * Derive a normalized focus point from a pixel face bounding box on a canvas.
 */
export function focusPointFromFaceBox(
  faceBox: { x: number; y: number; width: number; height: number },
  canvasWidth: number,
  canvasHeight: number,
): FocusPoint {
  const cx = faceBox.x + faceBox.width / 2;
  const cy = faceBox.y + faceBox.height / 2;
  return {
    fx: clamp01(canvasWidth > 0 ? cx / canvasWidth : 0.5),
    fy: clamp01(canvasHeight > 0 ? cy / canvasHeight : 0.42),
  };
}

/**
 * Release 8g: Build clip property keyframes (x, y, width, height) for a
 * smooth push-in or pull-out over the clip's duration.
 */
export function buildSlowZoomKeyframes(
  clip: Pick<Clip, "x" | "y" | "width" | "height" | "duration" | "visualKeyframes">,
  options: SlowZoomOptions,
): VisualKeyframes {
  const scale = options.scale ?? 1.12;
  const easing: KeyframeEasing = options.easing ?? "ease-in-out";
  const focus = options.focusPoint ?? { fx: 0.5, fy: 0.42 };
  const duration = Math.max(0.1, clip.duration || 1);

  const baseRect = {
    x: clip.x ?? 0,
    y: clip.y ?? 0,
    width: clip.width || 1920,
    height: clip.height || 1080,
  };
  const zoomedRect = computeZoomedRect(baseRect, scale, focus);

  const startRect = options.direction === "push-in" ? baseRect : zoomedRect;
  const endRect = options.direction === "push-in" ? zoomedRect : baseRect;

  const existing = clip.visualKeyframes || {};
  const ts = Date.now();

  return {
    ...existing,
    x: [
      { id: `kf-zoom-x-0-${ts}`, time: 0, value: startRect.x, easing },
      { id: `kf-zoom-x-1-${ts}`, time: duration, value: endRect.x, easing },
    ],
    y: [
      { id: `kf-zoom-y-0-${ts}`, time: 0, value: startRect.y, easing },
      { id: `kf-zoom-y-1-${ts}`, time: duration, value: endRect.y, easing },
    ],
    width: [
      { id: `kf-zoom-w-0-${ts}`, time: 0, value: startRect.width, easing },
      { id: `kf-zoom-w-1-${ts}`, time: duration, value: endRect.width, easing },
    ],
    height: [
      { id: `kf-zoom-h-0-${ts}`, time: 0, value: startRect.height, easing },
      { id: `kf-zoom-h-1-${ts}`, time: duration, value: endRect.height, easing },
    ],
  };
}

/**
 * Remove slow-zoom transform keyframes while keeping any other visual keyframes.
 */
export function clearSlowZoomKeyframes(
  visualKeyframes: VisualKeyframes | undefined,
): VisualKeyframes | undefined {
  if (!visualKeyframes) return undefined;
  const next = { ...visualKeyframes };
  delete next.x;
  delete next.y;
  delete next.width;
  delete next.height;
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Release 8i: Alternate wide and slightly punched-in framing across a sequence
 * of clips (sorted by startTime) to hide jump cuts, sharing the 8g zoom math.
 */
export function buildPunchInCutPatches(
  clips: readonly Pick<Clip, "id" | "startTime" | "x" | "y" | "width" | "height">[],
  options: PunchInOptions = {},
): Array<{ clipId: string; isPunchedIn: boolean; patch: { x: number; y: number; width: number; height: number } }> {
  const scale = options.scale ?? 1.14;
  const startZoomed = options.startZoomed ?? false;
  const focus = options.focusPoint ?? { fx: 0.5, fy: 0.42 };

  const sorted = [...clips].sort((a, b) => a.startTime - b.startTime);

  return sorted.map((clip, idx) => {
    const isPunchedIn = startZoomed ? idx % 2 === 0 : idx % 2 === 1;
    const baseRect = {
      x: clip.x ?? 0,
      y: clip.y ?? 0,
      width: clip.width || 1920,
      height: clip.height || 1080,
    };
    const patch = isPunchedIn
      ? computeZoomedRect(baseRect, scale, focus)
      : baseRect;
    return {
      clipId: clip.id,
      isPunchedIn,
      patch,
    };
  });
}
