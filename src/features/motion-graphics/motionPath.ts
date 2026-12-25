/**
 * motionPath.ts
 *
 * Phase 4 / D3 — Cubic Bezier spatial motion-path sampler.
 *
 * Evaluated inside `evaluateTimelineScene()` before the D2 parenting pass so
 * native preview, browser fallback, and export share identical coordinates
 * and optional tangent rotation.
 */

import type { MotionPathPoint, MotionPathSpec } from "@/types/motionGraphics";

export interface MotionPathSample {
  x: number;
  y: number;
  /** Tangent angle in degrees (used when `orientToPath` is enabled). */
  angleDeg: number;
}

export function evaluateCubicBezier(
  p0: MotionPathPoint,
  c1: MotionPathPoint,
  c2: MotionPathPoint,
  p1: MotionPathPoint,
  t: number,
): MotionPathPoint {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * c1.x + 3 * u * tt * c2.x + ttt * p1.x,
    y: uuu * p0.y + 3 * uu * t * c1.y + 3 * u * tt * c2.y + ttt * p1.y,
  };
}

export function evaluateCubicBezierTangent(
  p0: MotionPathPoint,
  c1: MotionPathPoint,
  c2: MotionPathPoint,
  p1: MotionPathPoint,
  t: number,
): MotionPathPoint {
  const u = 1 - t;
  return {
    x:
      3 * u * u * (c1.x - p0.x) +
      6 * u * t * (c2.x - c1.x) +
      3 * t * t * (p1.x - c2.x),
    y:
      3 * u * u * (c1.y - p0.y) +
      6 * u * t * (c2.y - c1.y) +
      3 * t * t * (p1.y - c2.y),
  };
}

/**
 * Sample a `MotionPathSpec` at clip-local time `localTime` (seconds).
 * Returns `null` when the path has no segments.
 */
export function sampleMotionPath(
  spec: MotionPathSpec | undefined,
  localTime: number,
): MotionPathSample | null {
  if (!spec || spec.segments.length === 0) return null;
  const sorted = [...spec.segments].sort((a, b) => a.startTime - b.startTime);

  const first = sorted[0];
  if (localTime <= first.startTime) {
    const tan = evaluateCubicBezierTangent(first.p0, first.c1, first.c2, first.p1, 0);
    return {
      x: first.p0.x,
      y: first.p0.y,
      angleDeg: (Math.atan2(tan.y, tan.x) * 180) / Math.PI,
    };
  }

  const last = sorted[sorted.length - 1];
  if (localTime >= last.endTime) {
    const tan = evaluateCubicBezierTangent(last.p0, last.c1, last.c2, last.p1, 1);
    return {
      x: last.p1.x,
      y: last.p1.y,
      angleDeg: (Math.atan2(tan.y, tan.x) * 180) / Math.PI,
    };
  }

  const seg =
    sorted.find((s) => localTime >= s.startTime && localTime <= s.endTime) ??
    first;
  const span = Math.max(1e-6, seg.endTime - seg.startTime);
  const t = Math.max(0, Math.min(1, (localTime - seg.startTime) / span));
  const pt = evaluateCubicBezier(seg.p0, seg.c1, seg.c2, seg.p1, t);
  const tan = evaluateCubicBezierTangent(seg.p0, seg.c1, seg.c2, seg.p1, t);
  return {
    x: Math.round(pt.x * 100) / 100,
    y: Math.round(pt.y * 100) / 100,
    angleDeg: Math.round(((Math.atan2(tan.y, tan.x) * 180) / Math.PI) * 100) / 100,
  };
}
