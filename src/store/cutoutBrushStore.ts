import { create } from "zustand";

export type CutoutBrushTool =
  | "smart-brush"
  | "smart-eraser"
  | "manual-brush"
  | "manual-eraser";

export interface CutoutBrushPoint {
  /** Normalized horizontal coordinate in clip-local UV space [0..1]. */
  x: number;
  /** Normalized vertical coordinate in clip-local UV space [0..1]. */
  y: number;
}

export interface CutoutBrushStroke {
  mode: "add" | "erase";
  smart: boolean;
  /** Brush radius normalized to the shorter mask dimension (e.g. 0.01..0.15). */
  radius: number;
  points: CutoutBrushPoint[];
}

interface CutoutBrushState {
  activeClipId: string | null;
  tool: CutoutBrushTool | null;
  /** UI brush size slider value (1..100, default 20). */
  brushSize: number;
  pendingStrokes: CutoutBrushStroke[];
  setActiveTool: (clipId: string, tool: CutoutBrushTool | null) => void;
  setBrushSize: (size: number) => void;
  addPendingStroke: (stroke: CutoutBrushStroke) => void;
  clearPendingStrokes: () => void;
  deactivate: () => void;
}

export const DEFAULT_CUTOUT_BRUSH_SIZE = 20;

export function brushSizeToNormalizedRadius(brushSize: number): number {
  const clamped = Math.max(1, Math.min(100, Number(brushSize) || DEFAULT_CUTOUT_BRUSH_SIZE));
  // Maps slider 1..100 -> 0.008..0.14 of shorter canvas/mask dimension (size 20 -> ~0.033).
  return 0.008 + ((clamped - 1) / 99) * 0.132;
}

export const useCutoutBrushStore = create<CutoutBrushState>((set) => ({
  activeClipId: null,
  tool: null,
  brushSize: DEFAULT_CUTOUT_BRUSH_SIZE,
  pendingStrokes: [],
  setActiveTool: (clipId, tool) =>
    set((state) => ({
      activeClipId: tool ? clipId : null,
      tool,
      // Keep pending strokes if switching tools on the same clip; reset on clip switch.
      pendingStrokes:
        state.activeClipId === clipId ? state.pendingStrokes : [],
    })),
  setBrushSize: (size) =>
    set({ brushSize: Math.max(1, Math.min(100, Math.round(size))) }),
  addPendingStroke: (stroke) =>
    set((state) => ({
      pendingStrokes: [...state.pendingStrokes, stroke],
    })),
  clearPendingStrokes: () => set({ pendingStrokes: [] }),
  deactivate: () =>
    set({
      activeClipId: null,
      tool: null,
      pendingStrokes: [],
    }),
}));

/**
 * Deterministic short hash for a list of custom mask strokes so the body-mask
 * pipeline invalidates and re-registers the refined mask texture whenever
 * strokes are applied or reset.
 */
export function hashCustomMaskStrokes(
  strokes: readonly CutoutBrushStroke[] | undefined,
): string {
  if (!strokes || strokes.length === 0) return "";
  let hash = 2166136261;
  const mix = (n: number) => {
    hash ^= n & 0xff;
    hash = Math.imul(hash, 16777619);
  };
  for (const stroke of strokes) {
    mix(stroke.mode === "add" ? 1 : 2);
    mix(stroke.smart ? 3 : 4);
    mix(Math.round(stroke.radius * 1000));
    mix(stroke.points.length);
    for (const pt of stroke.points) {
      mix(Math.round(pt.x * 1000));
      mix(Math.round(pt.y * 1000));
    }
  }
  return (hash >>> 0).toString(36);
}

/**
 * Composites user brush/eraser refinement strokes onto a cloned RGBA mask
 * buffer (leaving the cached base segmentation mask untouched).
 *
 * - `mode: "add"` paints alpha = 255 (keep subject)
 * - `mode: "erase"` paints alpha = 0 (remove background)
 * - `smart: true` uses a soft feathered brush edge so strokes blend naturally
 *   into hair and clothing contours.
 */
export function applyCustomMaskStrokesToRgba(
  baseRgba: Uint8ClampedArray,
  width: number,
  height: number,
  strokes: readonly CutoutBrushStroke[],
): Uint8ClampedArray {
  if (width <= 0 || height <= 0 || strokes.length === 0) {
    return baseRgba;
  }
  const out = new Uint8ClampedArray(baseRgba);
  const shortDim = Math.max(1, Math.min(width, height));

  for (const stroke of strokes) {
    if (!stroke.points.length) continue;
    const radiusPx = Math.max(1.5, stroke.radius * shortDim);
    const radiusSq = radiusPx * radiusPx;
    const innerRadius = stroke.smart ? radiusPx * 0.55 : radiusPx * 0.85;
    const targetAlpha = stroke.mode === "add" ? 255 : 0;

    const stampDisk = (cx: number, cy: number) => {
      const minX = Math.max(0, Math.floor(cx - radiusPx));
      const maxX = Math.min(width - 1, Math.ceil(cx + radiusPx));
      const minY = Math.max(0, Math.floor(cy - radiusPx));
      const maxY = Math.min(height - 1, Math.ceil(cy + radiusPx));

      for (let y = minY; y <= maxY; y += 1) {
        const dy = y - cy;
        const dySq = dy * dy;
        const rowOffset = y * width;
        for (let x = minX; x <= maxX; x += 1) {
          const dx = x - cx;
          const distSq = dx * dx + dySq;
          if (distSq > radiusSq) continue;

          const dist = Math.sqrt(distSq);
          const falloff =
            dist <= innerRadius
              ? 1
              : Math.max(
                  0,
                  Math.min(1, (radiusPx - dist) / Math.max(0.001, radiusPx - innerRadius)),
                );
          const alphaIdx = (rowOffset + x) * 4 + 3;
          const prev = out[alphaIdx];
          out[alphaIdx] = Math.round(prev + (targetAlpha - prev) * falloff);
        }
      }
    };

    const pts = stroke.points;
    if (pts.length === 1) {
      stampDisk(pts[0].x * width, pts[0].y * height);
      continue;
    }

    const stepPx = Math.max(1, radiusPx * 0.35);
    for (let i = 0; i < pts.length - 1; i += 1) {
      const x0 = pts[i].x * width;
      const y0 = pts[i].y * height;
      const x1 = pts[i + 1].x * width;
      const y1 = pts[i + 1].y * height;
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(segLen / stepPx));
      for (let s = 0; s <= steps; s += 1) {
        const t = s / steps;
        stampDisk(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      }
    }
  }

  return out;
}
