/**
 * drawingCels.ts
 *
 * Phase 4 / D6 — Frame-indexed cel storage & onion-skin helper for
 * frame-by-frame drawing overlays, keyed by integer `frameIndex` (Invariant 1).
 */

import type { DrawingStroke } from "@/types/drawing";

export type DrawingCelMap = Record<number, DrawingStroke[]>;

export interface OnionSkinFrames {
  previous: DrawingStroke[];
  current: DrawingStroke[];
  next: DrawingStroke[];
}

export function setCelStrokes(
  cels: DrawingCelMap,
  frameIndex: number,
  strokes: DrawingStroke[],
): DrawingCelMap {
  const safeFrame = Math.max(0, Math.round(frameIndex));
  if (strokes.length === 0) {
    const { [safeFrame]: _removed, ...rest } = cels;
    void _removed;
    return rest;
  }
  return { ...cels, [safeFrame]: strokes };
}

export function getOnionSkinFrames(
  cels: DrawingCelMap,
  frameIndex: number,
): OnionSkinFrames {
  const f = Math.max(0, Math.round(frameIndex));
  return {
    previous: cels[f - 1] ?? [],
    current: cels[f] ?? [],
    next: cels[f + 1] ?? [],
  };
}
