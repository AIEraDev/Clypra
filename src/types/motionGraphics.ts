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

export interface MotionPathPoint {
  x: number;
  y: number;
}

export interface MotionPathSegment {
  /** Segment start time relative to clip start (seconds). */
  startTime: number;
  /** Segment end time relative to clip start (seconds). */
  endTime: number;
  p0: MotionPathPoint;
  c1: MotionPathPoint;
  c2: MotionPathPoint;
  p1: MotionPathPoint;
}

export interface MotionPathSpec {
  version: 1;
  segments: MotionPathSegment[];
  /** When true, rotate clip to align with the path tangent. */
  orientToPath?: boolean;
}

export type TrackMatteMode =
  | "alpha"
  | "alpha-inverted"
  | "luma"
  | "luma-inverted";

export interface TrackMatteSpec {
  version: 1;
  /** Clip ID whose alpha or luminance acts as the matte mask. */
  sourceClipId: string;
  mode: TrackMatteMode;
}

export type ClipMaskShape = "none" | "rect" | "circle" | "split";

export interface ClipMaskConfig {
  shape: ClipMaskShape;
  /** Normalized mask radius/extent in [0.05, 1.0]. */
  size: number;
  /** Normalized edge softness in [0.0, 0.5]. */
  feather: number;
  /** When true, invert the mask (keep outside, cut inside). */
  invert?: boolean;
}


