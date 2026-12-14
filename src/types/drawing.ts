/**
 * Vector drawing types (Release 4: Draw on video and images).
 *
 * Points and brush sizes are stored normalized relative to the frame so
 * strokes stay razor-sharp at 720p, 1080p, 4K, or any preview zoom.
 */

export interface DrawingPoint {
  /** Normalized X coordinate relative to the frame [0..1] */
  x: number;
  /** Normalized Y coordinate relative to the frame [0..1] */
  y: number;
}

export type DrawingToolMode = "pencil" | "eraser";

export interface DrawingStroke {
  id: string;
  /** CSS hex color (e.g. "#ff3b30") */
  color: string;
  /**
   * Brush diameter as a fraction of `Math.min(frameWidth, frameHeight)`.
   * Example: 0.008 ≈ 8.6px at 1080p, 5.8px at 720p, 17.3px at 4K.
   */
  sizeRatio: number;
  /** Ordered vector points in normalized frame coordinates [0..1] */
  points: DrawingPoint[];
}

export const DEFAULT_DRAWING_COLORS = [
  "#ff3b30",
  "#ff9500",
  "#ffcc00",
  "#34c759",
  "#00c7be",
  "#007aff",
  "#af52de",
  "#ffffff",
  "#000000",
] as const;

export const DEFAULT_DRAWING_COLOR = "#ff3b30";
export const DEFAULT_DRAWING_SIZE_RATIO = 0.008;
export const DEFAULT_ERASER_SIZE_RATIO = 0.025;
export const DEFAULT_DRAWING_DURATION_SECONDS = 5;
