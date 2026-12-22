/**
 * readablePlacement.ts
 *
 * Release 8d: Readable placement helpers — safe margins, face-aware placement
 * (keeping text off the speaker's face), and automatic dim under text.
 */

import type { TextBackdropConfig } from "@/types";

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PlacementZone =
  | "lower-third"
  | "left-of-face"
  | "right-of-face"
  | "above-face"
  | "center-safe";

export const DEFAULT_SAFE_MARGIN_RATIO = 0.08;

export const AUTO_DIM_BACKDROP: TextBackdropConfig = {
  scope: "full-frame",
  dim: 0.35,
  blur: 6,
};

/**
 * Compute title-safe bounds inside a canvas.
 */
export function computeSafeMarginBounds(
  canvasWidth: number,
  canvasHeight: number,
  marginRatio = DEFAULT_SAFE_MARGIN_RATIO,
): RectBox {
  const ratio = Math.max(0, Math.min(0.25, marginRatio));
  const mx = Math.round(canvasWidth * ratio);
  const my = Math.round(canvasHeight * ratio);
  return {
    x: mx,
    y: my,
    width: Math.max(40, canvasWidth - mx * 2),
    height: Math.max(40, canvasHeight - my * 2),
  };
}

/**
 * Clamp a text rectangle inside the canvas safe margins.
 */
export function clampRectToSafeMargins(
  rect: RectBox,
  canvasWidth: number,
  canvasHeight: number,
  marginRatio = DEFAULT_SAFE_MARGIN_RATIO,
): RectBox {
  const safe = computeSafeMarginBounds(canvasWidth, canvasHeight, marginRatio);
  const width = Math.min(rect.width, safe.width);
  const height = Math.min(rect.height, safe.height);
  const x = Math.max(safe.x, Math.min(safe.x + safe.width - width, rect.x));
  const y = Math.max(safe.y, Math.min(safe.y + safe.height - height, rect.y));
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function rectsOverlapArea(a: RectBox, b: RectBox): number {
  const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ox * oy;
}

/**
 * Compute a readable placement inside safe margins, avoiding `faceBox` when provided.
 */
export function computeReadablePlacement(
  textSize: { width: number; height: number },
  canvasWidth: number,
  canvasHeight: number,
  options: {
    zone?: PlacementZone;
    faceBox?: RectBox;
    marginRatio?: number;
  } = {},
): { x: number; y: number; align: "left" | "center" | "right"; zone: PlacementZone } {
  const safe = computeSafeMarginBounds(
    canvasWidth,
    canvasHeight,
    options.marginRatio ?? DEFAULT_SAFE_MARGIN_RATIO,
  );
  const w = Math.min(textSize.width, safe.width);
  const h = Math.min(textSize.height, safe.height);
  const gap = Math.round(canvasWidth * 0.03);

  const zonePositions: Record<
    PlacementZone,
    { x: number; y: number; align: "left" | "center" | "right" }
  > = {
    "lower-third": {
      x: safe.x + (safe.width - w) / 2,
      y: safe.y + safe.height - h,
      align: "center",
    },
    "center-safe": {
      x: safe.x + (safe.width - w) / 2,
      y: safe.y + (safe.height - h) / 2,
      align: "center",
    },
    "left-of-face": {
      x: options.faceBox ? options.faceBox.x - w - gap : safe.x,
      y: options.faceBox
        ? options.faceBox.y + (options.faceBox.height - h) / 2
        : safe.y + (safe.height - h) / 2,
      align: "left",
    },
    "right-of-face": {
      x: options.faceBox
        ? options.faceBox.x + options.faceBox.width + gap
        : safe.x + safe.width - w,
      y: options.faceBox
        ? options.faceBox.y + (options.faceBox.height - h) / 2
        : safe.y + (safe.height - h) / 2,
      align: "right",
    },
    "above-face": {
      x: safe.x + (safe.width - w) / 2,
      y: options.faceBox ? options.faceBox.y - h - gap : safe.y,
      align: "center",
    },
  };

  // Explicit zone requested
  if (options.zone) {
    const pos = zonePositions[options.zone];
    const clamped = clampRectToSafeMargins(
      { x: pos.x, y: pos.y, width: w, height: h },
      canvasWidth,
      canvasHeight,
      options.marginRatio,
    );
    return { x: clamped.x, y: clamped.y, align: pos.align, zone: options.zone };
  }

  // Face-aware automatic zone selection: pick the candidate with least face overlap
  if (options.faceBox) {
    const candidates: PlacementZone[] = [
      "lower-third",
      "left-of-face",
      "right-of-face",
      "above-face",
    ];
    let bestZone: PlacementZone = "lower-third";
    let bestOverlap = Infinity;
    let bestRect = clampRectToSafeMargins(
      { ...zonePositions["lower-third"], width: w, height: h },
      canvasWidth,
      canvasHeight,
      options.marginRatio,
    );

    for (const z of candidates) {
      const clamped = clampRectToSafeMargins(
        { ...zonePositions[z], width: w, height: h },
        canvasWidth,
        canvasHeight,
        options.marginRatio,
      );
      const overlap = rectsOverlapArea(clamped, options.faceBox);
      if (overlap < bestOverlap) {
        bestOverlap = overlap;
        bestZone = z;
        bestRect = clamped;
        if (overlap === 0) break;
      }
    }

    return {
      x: bestRect.x,
      y: bestRect.y,
      align: zonePositions[bestZone].align,
      zone: bestZone,
    };
  }

  // Default: lower-third safe zone
  const clamped = clampRectToSafeMargins(
    { ...zonePositions["lower-third"], width: w, height: h },
    canvasWidth,
    canvasHeight,
    options.marginRatio,
  );
  return { x: clamped.x, y: clamped.y, align: "center", zone: "lower-third" };
}
