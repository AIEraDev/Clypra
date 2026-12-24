import { describe, it, expect } from "vitest";
import {
  buildPolygonPoints,
  buildShapeClip,
  buildShapeSvg,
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

  it("builds a valid Shape Clip carrying shapeSpec", () => {
    const clip = buildShapeClip({
      id: "shape-1",
      trackId: "track-overlay",
      startTime: 2,
      duration: 4,
      shapeSpec: { primitive: "ellipse", fill: "#ff5500" },
    });
    expect(clip.id).toBe("shape-1");
    expect(clip.mediaId).toBe("shape:shape-1");
    expect(clip.shapeSpec).toMatchObject({
      version: 1,
      primitive: "ellipse",
      fill: "#ff5500",
    });
  });
});
