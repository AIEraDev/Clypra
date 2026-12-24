/**
 * motionGraphics.ts
 *
 * Phase 4 — Motion Graphics data contracts (Gate D / Option A).
 * All fields added to `Clip` are strictly optional so existing v1.9.x
 * projects load, play, and export identically with zero migration.
 */

export type ShapePrimitive = "rect" | "ellipse" | "polygon" | "path";

export interface ShapeSpec {
  version: 1;
  primitive: ShapePrimitive;
  /** Fill color (hex `#rrggbb` / `#rrggbbaa`, `rgba(...)`, or `"none"`). */
  fill: string;
  /** Stroke color (hex `#rrggbb` / `#rrggbbaa`, `rgba(...)`, or `"none"`). */
  stroke: string;
  /** Stroke width in canvas pixels (clamped to [0, 128]). */
  strokeWidth: number;
  /** Corner radius in canvas pixels for `"rect"` (clamped to [0, min(w,h)/2]). */
  cornerRadius?: number;
  /** Number of sides for `"polygon"` (clamped to [3, 12]). */
  sides?: number;
  /** SVG path `d` attribute string for `"path"` primitive. */
  pathData?: string;
}

export const DEFAULT_SHAPE_SPEC: ShapeSpec = {
  version: 1,
  primitive: "rect",
  fill: "#5ab8d4",
  stroke: "#ffffff",
  strokeWidth: 0,
  cornerRadius: 16,
  sides: 6,
};
