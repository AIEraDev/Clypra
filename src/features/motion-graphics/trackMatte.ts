/**
 * trackMatte.ts
 *
 * Phase 4 / D4 — Shared Track Matte math (alpha, alpha-inverted, luma,
 * luma-inverted) for preview fallback, Tier 2 RGBA compositing, and parity
 * testing against Rust/WGSL matte bindings.
 */

import type { TrackMatteMode } from "@/types/motionGraphics";

/**
 * Compute matte mask coverage `[0, 1]` from a source RGBA pixel (0..255).
 */
export function evaluateTrackMatteCoverage(
  r: number,
  g: number,
  b: number,
  a: number,
  mode: TrackMatteMode,
): number {
  const alpha = Math.max(0, Math.min(1, a / 255));
  const luma = Math.max(
    0,
    Math.min(1, (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255),
  );
  switch (mode) {
    case "alpha":
      return alpha;
    case "alpha-inverted":
      return 1 - alpha;
    case "luma":
      return luma * alpha;
    case "luma-inverted":
      return 1 - luma * alpha;
  }
}

/**
 * Apply a matte RGBA buffer onto a target RGBA buffer in place (matching
 * dimensions required).
 */
export function applyTrackMatteToRgba(
  target: Uint8ClampedArray,
  matte: Uint8ClampedArray,
  mode: TrackMatteMode,
): void {
  const len = Math.min(target.length, matte.length);
  for (let i = 0; i + 3 < len; i += 4) {
    const coverage = evaluateTrackMatteCoverage(
      matte[i],
      matte[i + 1],
      matte[i + 2],
      matte[i + 3],
      mode,
    );
    target[i + 3] = Math.round(target[i + 3] * coverage);
  }
}
