/**
 * motionTracking.ts
 *
 * Release 9d: Real keyframe-based motion tracking for text and graphics.
 * Converts tracked target trajectory samples (face or object center over time)
 * into smoothed Clip.visualKeyframes (x, y) with optional offset so a text
 * label stays locked onto the tracked subject in both preview and export.
 */

import type { Clip } from "@/types";

export interface TrackPointSample {
  /** Clip-local time in seconds. */
  time: number;
  /** Target center X in canvas pixels. */
  x: number;
  /** Target center Y in canvas pixels. */
  y: number;
}

export interface MotionTrackOptions {
  /** Horizontal offset from target center in canvas pixels (default 0). */
  offsetX?: number;
  /** Vertical offset from target center in canvas pixels (e.g. -80 above face). */
  offsetY?: number;
  /** Exponential smoothing factor in [0, 0.9] (0 = raw, 0.35 = smooth). */
  smoothing?: number;
}

/**
 * Build real (x, y) visualKeyframes for a text/graphic clip to follow a tracked
 * face or object trajectory.
 */
export function buildMotionTrackKeyframes(
  clip: Pick<Clip, "width" | "height" | "visualKeyframes">,
  samples: readonly TrackPointSample[],
  options: MotionTrackOptions = {},
): NonNullable<Clip["visualKeyframes"]> {
  if (samples.length === 0) {
    return { ...(clip.visualKeyframes || {}) };
  }

  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;
  const alpha = 1 - Math.max(0, Math.min(0.9, options.smoothing ?? 0.3));
  const halfW = (clip.width || 0) / 2;
  const halfH = (clip.height || 0) / 2;

  const sorted = [...samples].sort((a, b) => a.time - b.time);
  const ts = Date.now();

  let smoothX = sorted[0].x;
  let smoothY = sorted[0].y;

  const xKfs = [];
  const yKfs = [];

  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    if (i > 0) {
      smoothX = smoothX + (s.x - smoothX) * alpha;
      smoothY = smoothY + (s.y - smoothY) * alpha;
    }
    xKfs.push({
      id: `kf-track-x-${i}-${ts}`,
      time: Math.max(0, s.time),
      value: Math.round((smoothX + offsetX - halfW) * 100) / 100,
      easing: "linear" as const,
    });
    yKfs.push({
      id: `kf-track-y-${i}-${ts}`,
      time: Math.max(0, s.time),
      value: Math.round((smoothY + offsetY - halfH) * 100) / 100,
      easing: "linear" as const,
    });
  }

  return {
    ...(clip.visualKeyframes || {}),
    x: xKfs,
    y: yKfs,
  };
}
