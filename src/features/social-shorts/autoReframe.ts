/**
 * autoReframe.ts
 *
 * Release 9a: Auto-reframe a 16:9 clip to 9:16, 1:1, or 4:5 following the
 * speaker's face detections, with manual pan override, outputting standard
 * Clip.visualKeyframes (x, y, width, height) so preview and export match.
 */

import type { Clip } from "@/types";

export type ReframeAspectRatio = "9:16" | "1:1" | "4:5";

export interface SubjectDetectionSample {
  /** Clip-local time in seconds. */
  time: number;
  /** Normalized subject center X in [0, 1] on the source frame. */
  centerX: number;
  /** Normalized subject center Y in [0, 1] on the source frame. */
  centerY: number;
}

export interface AutoReframeOptions {
  targetAspect: ReframeAspectRatio;
  targetCanvasWidth: number;
  targetCanvasHeight: number;
  /** Subject/face detections over time (falls back to center 0.5, 0.42 if empty). */
  detections?: readonly SubjectDetectionSample[];
  /** Manual horizontal pan override in [-0.5, 0.5] (0 = auto). */
  manualOffsetX?: number;
  /** Manual vertical pan override in [-0.5, 0.5] (0 = auto). */
  manualOffsetY?: number;
}

export function getTargetDimensionsForAspect(
  aspect: ReframeAspectRatio,
): { width: number; height: number } {
  switch (aspect) {
    case "9:16":
      return { width: 1080, height: 1920 };
    case "1:1":
      return { width: 1080, height: 1080 };
    case "4:5":
      return { width: 1080, height: 1350 };
  }
}

/**
 * Compute pan & scale keyframes to reframe a source clip onto a target vertical/square
 * canvas while keeping the speaker centered (with optional manual override).
 */
export function buildAutoReframeKeyframes(
  clip: Pick<Clip, "width" | "height" | "duration" | "visualKeyframes">,
  options: AutoReframeOptions,
): NonNullable<Clip["visualKeyframes"]> {
  const srcW = Math.max(1, clip.width || 1920);
  const srcH = Math.max(1, clip.height || 1080);
  const dstW = options.targetCanvasWidth;
  const dstH = options.targetCanvasHeight;

  // Cover-scale so the source fills the target canvas with zero black bars
  const coverScale = Math.max(dstW / srcW, dstH / srcH);
  const scaledW = Math.round(srcW * coverScale * 100) / 100;
  const scaledH = Math.round(srcH * coverScale * 100) / 100;

  const minX = dstW - scaledW;
  const minY = dstH - scaledH;
  const offsetX = Math.max(-0.5, Math.min(0.5, options.manualOffsetX ?? 0));
  const offsetY = Math.max(-0.5, Math.min(0.5, options.manualOffsetY ?? 0));

  const samples: SubjectDetectionSample[] =
    options.detections && options.detections.length > 0
      ? [...options.detections].sort((a, b) => a.time - b.time)
      : [{ time: 0, centerX: 0.5, centerY: 0.42 }];

  const ts = Date.now();
  const xKfs = samples.map((s, i) => {
    const targetCx = Math.max(0, Math.min(1, s.centerX + offsetX));
    const rawX = dstW / 2 - targetCx * scaledW;
    const clampedX = Math.round(Math.max(minX, Math.min(0, rawX)) * 100) / 100;
    return {
      id: `kf-reframe-x-${i}-${ts}`,
      time: Math.max(0, s.time),
      value: clampedX,
      easing: "ease-in-out" as const,
    };
  });

  const yKfs = samples.map((s, i) => {
    const targetCy = Math.max(0, Math.min(1, s.centerY + offsetY));
    const rawY = dstH / 2 - targetCy * scaledH;
    const clampedY = Math.round(Math.max(minY, Math.min(0, rawY)) * 100) / 100;
    return {
      id: `kf-reframe-y-${i}-${ts}`,
      time: Math.max(0, s.time),
      value: clampedY,
      easing: "ease-in-out" as const,
    };
  });

  return {
    ...(clip.visualKeyframes || {}),
    x: xKfs,
    y: yKfs,
    width: [{ id: `kf-reframe-w-0-${ts}`, time: 0, value: scaledW, easing: "linear" }],
    height: [{ id: `kf-reframe-h-0-${ts}`, time: 0, value: scaledH, easing: "linear" }],
  };
}
