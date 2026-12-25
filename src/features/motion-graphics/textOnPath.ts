/**
 * textOnPath.ts
 *
 * Phase 4 / D5 — Arc-length parameterized glyph placement along a cubic Bezier
 * path. Outputs deterministic `(x, y, angleDeg)` per character so Tier 2
 * rasterization, preview, and export match identically.
 */

import type { MotionPathPoint } from "@/types/motionGraphics";
import {
  evaluateCubicBezier,
  evaluateCubicBezierTangent,
} from "./motionPath";

export interface TextOnPathSpec {
  version: 1;
  p0: MotionPathPoint;
  c1: MotionPathPoint;
  c2: MotionPathPoint;
  p1: MotionPathPoint;
  /** Offset along path in pixels from start. */
  startOffset?: number;
  /** Flip glyph orientation 180° to sit on the opposite side of the curve. */
  flip?: boolean;
}

export interface GlyphPlacement {
  char: string;
  x: number;
  y: number;
  angleDeg: number;
}

interface ArcSample {
  t: number;
  s: number;
  x: number;
  y: number;
  angleDeg: number;
}

function buildArcTable(spec: TextOnPathSpec, steps = 128): ArcSample[] {
  const table: ArcSample[] = [];
  let accum = 0;
  let prevX = spec.p0.x;
  let prevY = spec.p0.y;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const pt = evaluateCubicBezier(spec.p0, spec.c1, spec.c2, spec.p1, t);
    const tan = evaluateCubicBezierTangent(spec.p0, spec.c1, spec.c2, spec.p1, t);
    if (i > 0) {
      accum += Math.hypot(pt.x - prevX, pt.y - prevY);
    }
    const baseAngle = (Math.atan2(tan.y, tan.x) * 180) / Math.PI;
    table.push({
      t,
      s: accum,
      x: pt.x,
      y: pt.y,
      angleDeg: spec.flip ? baseAngle + 180 : baseAngle,
    });
    prevX = pt.x;
    prevY = pt.y;
  }
  return table;
}

/**
 * Compute per-character `(x, y, angleDeg)` placements along a cubic Bezier curve.
 */
export function layoutTextOnPath(
  text: string,
  glyphWidths: readonly number[],
  spec: TextOnPathSpec,
): GlyphPlacement[] {
  if (!text) return [];
  const table = buildArcTable(spec);
  const totalLen = table[table.length - 1]?.s ?? 0;
  if (totalLen <= 0.001) return [];

  let cursor = Math.max(0, spec.startOffset ?? 0);
  const placements: GlyphPlacement[] = [];
  const chars = Array.from(text);

  for (let i = 0; i < chars.length; i++) {
    const w = Math.max(0, glyphWidths[i] ?? 16);
    const targetS = Math.min(totalLen, cursor + w * 0.5);
    const sample =
      table.find((entry) => entry.s >= targetS) ?? table[table.length - 1];
    placements.push({
      char: chars[i],
      x: Math.round(sample.x * 100) / 100,
      y: Math.round(sample.y * 100) / 100,
      angleDeg: Math.round(sample.angleDeg * 100) / 100,
    });
    cursor += w;
  }

  return placements;
}
