/**
 * shapeLayer.ts
 *
 * Phase 4 / D1 — Pure, deterministic vector Shape builder & SVG/RGBA rasterizer.
 *
 * Security invariants:
 * - Strict color allowlist (hex / rgb / rgba / "none") — never injects raw strings.
 * - Strict numeric clamping for dimensions, strokeWidth, cornerRadius, and sides.
 * - Strict pathData character allowlist (SVG path commands + numbers only).
 */

import type { Clip, ShapeSpec } from "@/types";
import { DEFAULT_SHAPE_SPEC } from "@/types/motionGraphics";

const SAFE_COLOR_RE =
  /^(none|transparent|#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
const SAFE_PATH_DATA_RE = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]*$/;

export function sanitizeShapeColor(color: string | undefined, fallback: string): string {
  const trimmed = (color ?? "").trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

export function sanitizeSvgPathData(pathData: string | undefined): string {
  const trimmed = (pathData ?? "").trim();
  if (!trimmed || !SAFE_PATH_DATA_RE.test(trimmed)) return "";
  return trimmed;
}

export function buildPolygonPoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  sides: number,
): string {
  const safeSides = Math.max(3, Math.min(12, Math.round(sides)));
  const pts: string[] = [];
  for (let i = 0; i < safeSides; i++) {
    const angle = (Math.PI * 2 * i) / safeSides - Math.PI / 2;
    const x = Math.round((cx + rx * Math.cos(angle)) * 100) / 100;
    const y = Math.round((cy + ry * Math.sin(angle)) * 100) / 100;
    pts.push(`${x},${y}`);
  }
  return pts.join(" ");
}

/**
 * Generates deterministic, sanitized SVG markup for a `ShapeSpec` so both
 * Tier 2 `NativeRasterBridge` and export render identical geometry.
 */
export function buildShapeSvg(
  spec: ShapeSpec,
  width: number,
  height: number,
): string {
  const w = Math.max(1, Math.min(8192, Math.round(width)));
  const h = Math.max(1, Math.min(8192, Math.round(height)));
  const strokeWidth = Math.max(0, Math.min(128, Number(spec.strokeWidth) || 0));
  const fill = sanitizeShapeColor(spec.fill, DEFAULT_SHAPE_SPEC.fill);
  const stroke =
    strokeWidth > 0 ? sanitizeShapeColor(spec.stroke, "none") : "none";
  const pad = strokeWidth / 2;
  const innerW = Math.max(1, w - strokeWidth);
  const innerH = Math.max(1, h - strokeWidth);

  let geometry = "";
  switch (spec.primitive) {
    case "rect": {
      const maxRadius = Math.min(innerW, innerH) / 2;
      const r = Math.max(0, Math.min(maxRadius, Number(spec.cornerRadius) || 0));
      geometry = `<rect x="${pad}" y="${pad}" width="${innerW}" height="${innerH}" rx="${r}" ry="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
      break;
    }
    case "ellipse": {
      const cx = w / 2;
      const cy = h / 2;
      const rx = innerW / 2;
      const ry = innerH / 2;
      geometry = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
      break;
    }
    case "polygon": {
      const pts = buildPolygonPoints(w / 2, h / 2, innerW / 2, innerH / 2, spec.sides ?? 6);
      geometry = `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
      break;
    }
    case "path": {
      const d = sanitizeSvgPathData(spec.pathData);
      if (!d) {
        geometry = "";
      } else {
        geometry = `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />`;
      }
      break;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${geometry}</svg>`;
}

/** Stable content hash of everything that affects rasterized shape pixels. */
export function hashShapeSpec(spec: ShapeSpec): string {
  const key = JSON.stringify([
    spec.primitive,
    sanitizeShapeColor(spec.fill, DEFAULT_SHAPE_SPEC.fill),
    sanitizeShapeColor(spec.stroke, "none"),
    Math.max(0, Math.min(128, Number(spec.strokeWidth) || 0)),
    Number(spec.cornerRadius) || 0,
    Math.max(3, Math.min(12, Math.round(spec.sides ?? 6))),
    sanitizeSvgPathData(spec.pathData),
  ]);
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

/**
 * Draws a `ShapeSpec` into a `width` x `height` box at the canvas origin using
 * synchronous Canvas 2D primitives. This single function backs BOTH the native
 * raster bridge upload and the browser canvas fallback, so geometry is
 * identical across preview, fallback, and export.
 */
export function renderShapeToCanvas(
  ctx: CanvasRenderingContext2D,
  spec: ShapeSpec,
  width: number,
  height: number,
  opacity = 1,
): void {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  if (opacity <= 0) return;
  const strokeWidth = Math.max(0, Math.min(128, Number(spec.strokeWidth) || 0));
  const fill = sanitizeShapeColor(spec.fill, DEFAULT_SHAPE_SPEC.fill);
  const stroke = strokeWidth > 0 ? sanitizeShapeColor(spec.stroke, "none") : "none";
  const pad = strokeWidth / 2;
  const innerW = Math.max(1, w - strokeWidth);
  const innerH = Math.max(1, h - strokeWidth);

  ctx.save();
  ctx.globalAlpha *= Math.max(0, Math.min(1, opacity));
  ctx.beginPath();
  let path2d: Path2D | null = null;

  switch (spec.primitive) {
    case "rect":
      traceRoundedRect(ctx, pad, pad, innerW, innerH, Number(spec.cornerRadius) || 0);
      break;
    case "ellipse":
      ctx.ellipse(w / 2, h / 2, innerW / 2, innerH / 2, 0, 0, Math.PI * 2);
      break;
    case "polygon": {
      const sides = Math.max(3, Math.min(12, Math.round(spec.sides ?? 6)));
      for (let i = 0; i < sides; i++) {
        const angle = (Math.PI * 2 * i) / sides - Math.PI / 2;
        const px = w / 2 + (innerW / 2) * Math.cos(angle);
        const py = h / 2 + (innerH / 2) * Math.sin(angle);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    case "path": {
      const d = sanitizeSvgPathData(spec.pathData);
      if (!d || typeof Path2D === "undefined") {
        ctx.restore();
        return;
      }
      path2d = new Path2D(d);
      break;
    }
  }

  if (fill !== "none" && fill !== "transparent") {
    ctx.fillStyle = fill;
    if (path2d) ctx.fill(path2d);
    else ctx.fill();
  }
  if (stroke !== "none" && stroke !== "transparent" && strokeWidth > 0) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.lineJoin = "round";
    if (path2d) ctx.stroke(path2d);
    else ctx.stroke();
  }
  ctx.restore();
}

/** Paint a shape layer with clip transform (position, rotation about center, opacity). */
export function renderShapeLayerToCanvas(
  ctx: CanvasRenderingContext2D,
  spec: ShapeSpec,
  x: number,
  y: number,
  width: number,
  height: number,
  rotationDeg = 0,
  opacity = 1,
): void {
  if (width <= 0 || height <= 0 || opacity <= 0) return;
  ctx.save();
  ctx.translate(x + width / 2, y + height / 2);
  if (rotationDeg) ctx.rotate((rotationDeg * Math.PI) / 180);
  ctx.translate(-width / 2, -height / 2);
  renderShapeToCanvas(ctx, spec, width, height, opacity);
  ctx.restore();
}

/**
 * Construct a valid timeline `Clip` carrying a `ShapeSpec`.
 * Shapes travel the existing vector `"drawing"` layer pipeline (no new layer
 * type), so every native/fallback/export special-case for drawings applies.
 */
export function buildShapeClip(options: {
  id: string;
  trackId: string;
  startTime: number;
  duration?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  shapeSpec?: Partial<ShapeSpec>;
}): Clip {
  const spec: ShapeSpec = {
    ...DEFAULT_SHAPE_SPEC,
    ...options.shapeSpec,
    version: 1,
  };
  return {
    id: options.id,
    kind: "drawing",
    trackId: options.trackId,
    mediaId: `shape:${options.id}`,
    drawingStrokes: [],
    name: `Shape (${spec.primitive})`,
    startTime: Math.max(0, options.startTime),
    duration: Math.max(0.1, options.duration ?? 5),
    trimIn: 0,
    trimOut: Math.max(0.1, options.duration ?? 5),
    x: options.x ?? 660,
    y: options.y ?? 340,
    width: options.width ?? 600,
    height: options.height ?? 400,
    opacity: 1,
    rotation: 0,
    shapeSpec: spec,
  } as Clip;
}
