import { describe, it, expect } from "vitest";
import {
  buildPolygonPoints,
  buildShapeClip,
  buildShapeSvg,
  hashShapeSpec,
  renderShapeToCanvas,
  sanitizeShapeColor,
  sanitizeSvgPathData,
} from "../shapeLayer";
import { DEFAULT_SHAPE_SPEC } from "@/types/motionGraphics";

describe("D1 Shapes (shapeLayer)", () => {
  it("generates valid SVG markup for rect, ellipse, polygon, and path primitives", () => {
    const rectSvg = buildShapeSvg({ ...DEFAULT_SHAPE_SPEC, primitive: "rect", cornerRadius: 20 }, 400, 200);
    expect(rectSvg).toContain("<rect ");
    expect(rectSvg).toContain('rx="20"');

    const ellipseSvg = buildShapeSvg({ ...DEFAULT_SHAPE_SPEC, primitive: "ellipse" }, 300, 200);
    expect(ellipseSvg).toContain("<ellipse ");
    expect(ellipseSvg).toContain('cx="150" cy="100"');

    const polySvg = buildShapeSvg({ ...DEFAULT_SHAPE_SPEC, primitive: "polygon", sides: 5 }, 200, 200);
    expect(polySvg).toContain("<polygon ");

    const pathSvg = buildShapeSvg(
      { ...DEFAULT_SHAPE_SPEC, primitive: "path", pathData: "M 0 0 L 100 0 L 50 100 Z" },
      100,
      100,
    );
    expect(pathSvg).toContain('<path d="M 0 0 L 100 0 L 50 100 Z"');
  });

  it("sanitizes unsafe colors and pathData to prevent SVG injection", () => {
    expect(sanitizeShapeColor("javascript:alert(1)", "#000000")).toBe("#000000");
    expect(sanitizeShapeColor('#fff" onload="evil()', "#123456")).toBe("#123456");
    expect(sanitizeShapeColor("rgba(255, 100, 0, 0.5)", "#000")).toBe("rgba(255, 100, 0, 0.5)");

    expect(sanitizeSvgPathData('M0 0"/><script>alert(1)</script>')).toBe("");
    expect(sanitizeSvgPathData("M 10 10 L 90 90")).toBe("M 10 10 L 90 90");
  });

  it("clamps polygon sides between 3 and 12", () => {
    expect(buildPolygonPoints(50, 50, 40, 40, 1).split(" ")).toHaveLength(3);
    expect(buildPolygonPoints(50, 50, 40, 40, 99).split(" ")).toHaveLength(12);
  });

  it("builds a valid Shape Clip carrying shapeSpec on the drawing layer pipeline", () => {
    const clip = buildShapeClip({
      id: "shape-1",
      trackId: "track-overlay",
      startTime: 2,
      duration: 4,
      shapeSpec: { primitive: "ellipse", fill: "#ff5500" },
    });
    expect(clip.id).toBe("shape-1");
    expect(clip.kind).toBe("drawing");
    expect(clip.drawingStrokes).toEqual([]);
    expect(clip.mediaId).toBe("shape:shape-1");
    expect(clip.shapeSpec).toMatchObject({
      version: 1,
      primitive: "ellipse",
      fill: "#ff5500",
    });
  });

  it("hashShapeSpec changes only when pixel-affecting fields change", () => {
    const a = hashShapeSpec({ ...DEFAULT_SHAPE_SPEC });
    const same = hashShapeSpec({ ...DEFAULT_SHAPE_SPEC });
    const diffFill = hashShapeSpec({ ...DEFAULT_SHAPE_SPEC, fill: "#00ff00" });
    const unsafeFill = hashShapeSpec({ ...DEFAULT_SHAPE_SPEC, fill: "javascript:x" });
    const fallbackFill = hashShapeSpec({ ...DEFAULT_SHAPE_SPEC, fill: DEFAULT_SHAPE_SPEC.fill });
    expect(a).toBe(same);
    expect(a).not.toBe(diffFill);
    // Unsafe colors sanitize to the same pixels as the default fill.
    expect(unsafeFill).toBe(fallbackFill);
  });

  it("renderShapeToCanvas issues deterministic fill/stroke calls per primitive", () => {
    const calls: string[] = [];
    const ctx = {
      save: () => calls.push("save"),
      restore: () => calls.push("restore"),
      beginPath: () => calls.push("beginPath"),
      moveTo: () => calls.push("moveTo"),
      lineTo: () => calls.push("lineTo"),
      arcTo: () => calls.push("arcTo"),
      closePath: () => calls.push("closePath"),
      ellipse: () => calls.push("ellipse"),
      fill: () => calls.push("fill"),
      stroke: () => calls.push("stroke"),
      globalAlpha: 1,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 0,
      lineJoin: "",
    } as unknown as CanvasRenderingContext2D;

    renderShapeToCanvas(ctx, { ...DEFAULT_SHAPE_SPEC, primitive: "rect", strokeWidth: 4 }, 100, 80);
    expect(calls).toContain("arcTo");
    expect(calls).toContain("fill");
    expect(calls).toContain("stroke");

    calls.length = 0;
    renderShapeToCanvas(ctx, { ...DEFAULT_SHAPE_SPEC, primitive: "ellipse" }, 100, 80);
    expect(calls).toContain("ellipse");
    expect(calls).not.toContain("stroke"); // strokeWidth 0 => no stroke

    calls.length = 0;
    renderShapeToCanvas(ctx, { ...DEFAULT_SHAPE_SPEC, primitive: "polygon", sides: 5 }, 100, 80);
    expect(calls.filter((c) => c === "lineTo")).toHaveLength(4);

    calls.length = 0;
    renderShapeToCanvas(ctx, { ...DEFAULT_SHAPE_SPEC }, 100, 80, 0);
    expect(calls).toHaveLength(0); // opacity 0 draws nothing
  });
});
