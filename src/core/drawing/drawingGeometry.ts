/**
 * Shared vector drawing geometry (Release 4).
 *
 * Single source of truth for stroke scaling, smooth path construction,
 * canvas rendering (used identically in live preview and export at 720p,
 * 1080p, and 4K), and vector eraser hit-testing.
 */

import type { DrawingPoint, DrawingStroke } from "@/types/drawing";

/** Clamp a normalized coordinate to [0..1]. */
export function clampNormalized(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/** Convert a client pointer position inside a frame rect to normalized [0..1] coords. */
export function normalizePointerPoint(
  clientX: number,
  clientY: number,
  rect: Pick<DOMRect, "left" | "top" | "width" | "height">,
): DrawingPoint {
  const safeW = rect.width > 0 ? rect.width : 1;
  const safeH = rect.height > 0 ? rect.height : 1;
  return {
    x: clampNormalized((clientX - rect.left) / safeW),
    y: clampNormalized((clientY - rect.top) / safeH),
  };
}

/** Compute pixel stroke width for a target frame dimension. */
export function resolveStrokePixelWidth(
  sizeRatio: number,
  frameWidth: number,
  frameHeight: number,
): number {
  const minDim = Math.max(1, Math.min(frameWidth, frameHeight));
  const safeRatio = Number.isFinite(sizeRatio) && sizeRatio > 0 ? sizeRatio : 0.004;
  return Math.max(1, safeRatio * minDim);
}

/** Map a normalized point to pixel coordinates in a target frame. */
export function denormalizePoint(
  point: DrawingPoint,
  frameWidth: number,
  frameHeight: number,
): { x: number; y: number } {
  return {
    x: clampNormalized(point.x) * frameWidth,
    y: clampNormalized(point.y) * frameHeight,
  };
}

/**
 * Trace and paint a single vector stroke onto a 2D canvas context.
 * Uses quadratic midpoint smoothing so strokes stay smooth and sharp
 * across 720p, 1080p, 4K, and any preview size.
 */
export function drawVectorStroke(
  ctx: CanvasRenderingContext2D,
  stroke: DrawingStroke,
  frameWidth: number,
  frameHeight: number,
): void {
  if (!stroke.points || stroke.points.length === 0) return;

  const lineWidth = resolveStrokePixelWidth(
    stroke.sizeRatio,
    frameWidth,
    frameHeight,
  );

  ctx.save();
  ctx.fillStyle = stroke.color;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (stroke.points.length === 1) {
    const p = denormalizePoint(stroke.points[0], frameWidth, frameHeight);
    ctx.beginPath();
    ctx.arc(p.x, p.y, lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const p0 = denormalizePoint(stroke.points[0], frameWidth, frameHeight);
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);

  if (stroke.points.length === 2) {
    const p1 = denormalizePoint(stroke.points[1], frameWidth, frameHeight);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  for (let i = 1; i < stroke.points.length - 1; i++) {
    const curr = denormalizePoint(stroke.points[i], frameWidth, frameHeight);
    const next = denormalizePoint(stroke.points[i + 1], frameWidth, frameHeight);
    const midX = (curr.x + next.x) / 2;
    const midY = (curr.y + next.y) / 2;
    ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
  }

  const last = denormalizePoint(
    stroke.points[stroke.points.length - 1],
    frameWidth,
    frameHeight,
  );
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

/**
 * Render an ordered list of vector strokes onto a 2D canvas context
 * at `(frameWidth, frameHeight)`. Shared by preview and export.
 */
export function renderDrawingStrokesToCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: readonly DrawingStroke[],
  frameWidth: number,
  frameHeight: number,
  opacity = 1,
): void {
  if (!strokes.length || frameWidth <= 0 || frameHeight <= 0) return;

  ctx.save();
  if (opacity < 1) {
    ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  }
  for (const stroke of strokes) {
    drawVectorStroke(ctx, stroke, frameWidth, frameHeight);
  }
  ctx.restore();
}

/**
 * Render a positioned & rotated drawing layer onto a 2D canvas context.
 */
export function renderDrawingLayerToCanvas(
  ctx: CanvasRenderingContext2D,
  strokes: readonly DrawingStroke[],
  x: number,
  y: number,
  width: number,
  height: number,
  rotationDeg = 0,
  opacity = 1,
): void {
  if (!strokes.length || width <= 0 || height <= 0 || opacity <= 0) return;
  ctx.save();
  const cx = x + width / 2;
  const cy = y + height / 2;
  ctx.translate(cx, cy);
  if (rotationDeg) {
    ctx.rotate((rotationDeg * Math.PI) / 180);
  }
  ctx.translate(-width / 2, -height / 2);
  renderDrawingStrokesToCanvas(ctx, strokes, width, height, opacity);
  ctx.restore();
}

export interface DrawingBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_DRAWING_BOX_PX = 24;

/**
 * Combine existing box-normalized strokes with newly drawn frame-normalized
 * strokes, compute a tight bounding box in canvas pixels, and re-normalize
 * all strokes into `[0..1]` of the new bounding box so the drawing clip is
 * tightly selectable, draggable, and resizable.
 */
export function fitDrawingStrokesToBounds(
  existingStrokes: readonly DrawingStroke[],
  existingBounds: DrawingBounds | null,
  incomingFrameStrokes: readonly DrawingStroke[],
  canvasWidth: number,
  canvasHeight: number,
): { bounds: DrawingBounds; strokes: DrawingStroke[] } {
  const safeCanvasW = Math.max(1, canvasWidth);
  const safeCanvasH = Math.max(1, canvasHeight);

  interface PixelStroke {
    id: string;
    color: string;
    pixelSize: number;
    points: Array<{ x: number; y: number }>;
  }

  const pixelStrokes: PixelStroke[] = [];
  const pushConverted = (
    src: readonly DrawingStroke[],
    box: DrawingBounds,
  ) => {
    const minDim = Math.max(1, Math.min(box.width, box.height));
    for (const s of src) {
      if (!s.points.length) continue;
      pixelStrokes.push({
        id: s.id,
        color: s.color,
        pixelSize: Math.max(1, s.sizeRatio * minDim),
        points: s.points.map((pt) => ({
          x: box.x + clampNormalized(pt.x) * box.width,
          y: box.y + clampNormalized(pt.y) * box.height,
        })),
      });
    }
  };

  if (existingBounds && existingStrokes.length > 0) {
    pushConverted(existingStrokes, existingBounds);
  }
  if (incomingFrameStrokes.length > 0) {
    pushConverted(incomingFrameStrokes, {
      x: 0,
      y: 0,
      width: safeCanvasW,
      height: safeCanvasH,
    });
  }

  if (pixelStrokes.length === 0) {
    return {
      bounds: existingBounds ?? {
        x: 0,
        y: 0,
        width: safeCanvasW,
        height: safeCanvasH,
      },
      strokes: [],
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of pixelStrokes) {
    const pad = s.pixelSize / 2 + 4;
    for (const pt of s.points) {
      if (pt.x - pad < minX) minX = pt.x - pad;
      if (pt.y - pad < minY) minY = pt.y - pad;
      if (pt.x + pad > maxX) maxX = pt.x + pad;
      if (pt.y + pad > maxY) maxY = pt.y + pad;
    }
  }

  // Enforce a minimum clickable box size while staying inside the canvas
  if (maxX - minX < MIN_DRAWING_BOX_PX) {
    const cx = (minX + maxX) / 2;
    minX = cx - MIN_DRAWING_BOX_PX / 2;
    maxX = cx + MIN_DRAWING_BOX_PX / 2;
  }
  if (maxY - minY < MIN_DRAWING_BOX_PX) {
    const cy = (minY + maxY) / 2;
    minY = cy - MIN_DRAWING_BOX_PX / 2;
    maxY = cy + MIN_DRAWING_BOX_PX / 2;
  }

  minX = Math.max(0, minX);
  minY = Math.max(0, minY);
  maxX = Math.min(safeCanvasW, maxX);
  maxY = Math.min(safeCanvasH, maxY);

  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const minDim = Math.max(1, Math.min(width, height));

  const strokes: DrawingStroke[] = pixelStrokes.map((s) => ({
    id: s.id,
    color: s.color,
    sizeRatio: s.pixelSize / minDim,
    points: s.points.map((pt) => ({
      x: clampNormalized((pt.x - minX) / width),
      y: clampNormalized((pt.y - minY) / height),
    })),
  }));

  return {
    bounds: { x: minX, y: minY, width, height },
    strokes,
  };
}

/**
 * Map a frame-normalized pointer point `[0..1]` into a drawing clip's local
 * `[0..1]` coordinates (accounting for clip position, size, and rotation).
 */
export function mapFramePointToClipLocal(
  framePoint: DrawingPoint,
  canvasWidth: number,
  canvasHeight: number,
  bounds: DrawingBounds & { rotation?: number },
): { point: DrawingPoint; sizeScale: number } {
  const px = clampNormalized(framePoint.x) * canvasWidth;
  const py = clampNormalized(framePoint.y) * canvasHeight;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  let dx = px - cx;
  let dy = py - cy;
  const rot = bounds.rotation ?? 0;
  if (rot) {
    const rad = (-rot * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    dx = rx;
    dy = ry;
  }
  const safeW = Math.max(1, bounds.width);
  const safeH = Math.max(1, bounds.height);
  const localX = (dx + safeW / 2) / safeW;
  const localY = (dy + safeH / 2) / safeH;
  const frameMin = Math.max(1, Math.min(canvasWidth, canvasHeight));
  const boxMin = Math.max(1, Math.min(safeW, safeH));
  return {
    point: { x: localX, y: localY },
    sizeScale: frameMin / boxMin,
  };
}

/** Minimum squared distance from point `p` to segment `a–b` in aspect-corrected `minDim` space. */
function distanceToSegmentSq(
  p: DrawingPoint,
  a: DrawingPoint,
  b: DrawingPoint,
  scaleX = 1,
  scaleY = 1,
): number {
  const px0 = p.x * scaleX;
  const py0 = p.y * scaleY;
  const ax = a.x * scaleX;
  const ay = a.y * scaleY;
  const bx = b.x * scaleX;
  const by = b.y * scaleY;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    const px = px0 - ax;
    const py = py0 - ay;
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((px0 - ax) * dx + (py0 - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const px = px0 - projX;
  const py = py0 - projY;
  return px * px + py * py;
}

/**
 * Return true if `point` (with eraser radius `eraserSizeRatio / 2`) intersects
 * any segment or dot of `stroke`.
 *
 * Pass `boxAspectRatio` (`width / height`) so hit-testing remains circular in
 * pixel space even on wide or tall drawing bounding boxes.
 */
export function doesEraserHitStroke(
  stroke: DrawingStroke,
  point: DrawingPoint,
  eraserSizeRatio: number,
  boxAspectRatio = 1,
): boolean {
  if (!stroke.points.length) return false;
  const safeAspect =
    Number.isFinite(boxAspectRatio) && boxAspectRatio > 0 ? boxAspectRatio : 1;
  const scaleX = safeAspect >= 1 ? safeAspect : 1;
  const scaleY = safeAspect >= 1 ? 1 : 1 / safeAspect;

  const hitRadius = (stroke.sizeRatio + eraserSizeRatio) / 2;
  const hitRadiusSq = hitRadius * hitRadius;

  if (stroke.points.length === 1) {
    return (
      distanceToSegmentSq(point, stroke.points[0], stroke.points[0], scaleX, scaleY) <=
      hitRadiusSq
    );
  }

  for (let i = 0; i < stroke.points.length - 1; i++) {
    if (
      distanceToSegmentSq(
        point,
        stroke.points[i],
        stroke.points[i + 1],
        scaleX,
        scaleY,
      ) <= hitRadiusSq
    ) {
      return true;
    }
  }
  return false;
}

/** Remove any strokes intersected by the eraser at `point`. */
export function eraseStrokesAtPoint(
  strokes: readonly DrawingStroke[],
  point: DrawingPoint,
  eraserSizeRatio: number,
  boxAspectRatio = 1,
): DrawingStroke[] {
  return strokes.filter(
    (stroke) => !doesEraserHitStroke(stroke, point, eraserSizeRatio, boxAspectRatio),
  );
}

/** Stable hash for caching rasterized drawing layers. */
export function hashDrawingStrokes(strokes: readonly DrawingStroke[]): string {
  if (!strokes.length) return "empty";
  let h = 2166136261;
  const mix = (str: string) => {
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
  };
  for (const s of strokes) {
    mix(s.id);
    mix(s.color);
    mix(s.sizeRatio.toFixed(5));
    for (const pt of s.points) {
      mix(pt.x.toFixed(4));
      mix(pt.y.toFixed(4));
    }
  }
  return (h >>> 0).toString(36);
}
