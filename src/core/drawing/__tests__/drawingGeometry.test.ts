import { describe, it, expect, vi } from "vitest";
import {
  denormalizePoint,
  doesEraserHitStroke,
  eraseStrokesAtPoint,
  fitDrawingStrokesToBounds,
  hashDrawingStrokes,
  mapFramePointToClipLocal,
  normalizePointerPoint,
  renderDrawingStrokesToCanvas,
  resolveStrokePixelWidth,
} from "../drawingGeometry";
import type { DrawingStroke } from "@/types/drawing";

function makeMockCtx() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
}

describe("drawingGeometry", () => {
  it("normalizes and denormalizes pointer coordinates relative to frame bounds", () => {
    const pt = normalizePointerPoint(150, 75, {
      left: 50,
      top: 25,
      width: 200,
      height: 100,
    });
    expect(pt).toEqual({ x: 0.5, y: 0.5 });

    // Clamps outside frame
    expect(
      normalizePointerPoint(10, 500, { left: 50, top: 25, width: 200, height: 100 }),
    ).toEqual({ x: 0, y: 1 });

    expect(denormalizePoint(pt, 1280, 720)).toEqual({ x: 640, y: 360 });
    expect(denormalizePoint(pt, 3840, 2160)).toEqual({ x: 1920, y: 1080 });
  });

  it("scales stroke width proportionally across 720p, 1080p, and 4K", () => {
    const ratio = 0.01;
    expect(resolveStrokePixelWidth(ratio, 1280, 720)).toBeCloseTo(7.2, 4);
    expect(resolveStrokePixelWidth(ratio, 1920, 1080)).toBeCloseTo(10.8, 4);
    expect(resolveStrokePixelWidth(ratio, 3840, 2160)).toBeCloseTo(21.6, 4);
  });

  it("renders single-point taps and multi-point smooth strokes through the same geometry", () => {
    const tapStroke: DrawingStroke = {
      id: "s1",
      color: "#ff3b30",
      sizeRatio: 0.01,
      points: [{ x: 0.25, y: 0.5 }],
    };
    const pathStroke: DrawingStroke = {
      id: "s2",
      color: "#34c759",
      sizeRatio: 0.01,
      points: [
        { x: 0.1, y: 0.1 },
        { x: 0.5, y: 0.5 },
        { x: 0.9, y: 0.2 },
      ],
    };

    const ctx720 = makeMockCtx();
    renderDrawingStrokesToCanvas(ctx720, [tapStroke, pathStroke], 1280, 720);
    expect(ctx720.arc).toHaveBeenCalledWith(320, 360, 3.6, 0, Math.PI * 2);
    expect(ctx720.quadraticCurveTo).toHaveBeenCalledTimes(1);

    const ctx4k = makeMockCtx();
    renderDrawingStrokesToCanvas(ctx4k, [tapStroke, pathStroke], 3840, 2160);
    expect(ctx4k.arc).toHaveBeenCalledWith(960, 1080, 10.8, 0, Math.PI * 2);
    expect(ctx4k.quadraticCurveTo).toHaveBeenCalledTimes(1);
  });

  it("erases only strokes intersected by the eraser point", () => {
    const strokes: DrawingStroke[] = [
      {
        id: "hit",
        color: "#ff3b30",
        sizeRatio: 0.01,
        points: [
          { x: 0.1, y: 0.5 },
          { x: 0.5, y: 0.5 },
        ],
      },
      {
        id: "miss",
        color: "#007aff",
        sizeRatio: 0.01,
        points: [
          { x: 0.8, y: 0.8 },
          { x: 0.9, y: 0.9 },
        ],
      },
    ];

    expect(doesEraserHitStroke(strokes[0], { x: 0.3, y: 0.51 }, 0.025)).toBe(true);
    expect(doesEraserHitStroke(strokes[1], { x: 0.3, y: 0.51 }, 0.025)).toBe(false);

    const remaining = eraseStrokesAtPoint(strokes, { x: 0.3, y: 0.51 }, 0.025);
    expect(remaining.map((s) => s.id)).toEqual(["miss"]);
  });

  it("produces distinct hashes when stroke geometry changes", () => {
    const base: DrawingStroke[] = [
      {
        id: "s1",
        color: "#ff3b30",
        sizeRatio: 0.01,
        points: [{ x: 0.2, y: 0.2 }],
      },
    ];
    const moved: DrawingStroke[] = [
      {
        id: "s1",
        color: "#ff3b30",
        sizeRatio: 0.01,
        points: [{ x: 0.3, y: 0.2 }],
      },
    ];
    expect(hashDrawingStrokes(base)).not.toBe(hashDrawingStrokes(moved));
  });

  it("fits strokes into a tight bounding box and maps frame points back to local clip coords", () => {
    const frameStroke: DrawingStroke = {
      id: "s1",
      color: "#ff3b30",
      sizeRatio: 0.01,
      points: [
        { x: 0.25, y: 0.25 },
        { x: 0.5, y: 0.5 },
      ],
    };
    const fitted = fitDrawingStrokesToBounds([], null, [frameStroke], 1000, 1000);
    expect(fitted.bounds.x).toBeGreaterThan(200);
    expect(fitted.bounds.y).toBeGreaterThan(200);
    expect(fitted.bounds.width).toBeLessThan(300);
    expect(fitted.bounds.height).toBeLessThan(300);
    expect(fitted.strokes).toHaveLength(1);

    const mapped = mapFramePointToClipLocal(
      { x: 0.25, y: 0.25 },
      1000,
      1000,
      { ...fitted.bounds, rotation: 0 },
    );
    expect(mapped.point.x).toBeGreaterThanOrEqual(0);
    expect(mapped.point.x).toBeLessThanOrEqual(1);
    expect(mapped.point.y).toBeGreaterThanOrEqual(0);
    expect(mapped.point.y).toBeLessThanOrEqual(1);
  });

  it("keeps eraser hit-testing circular in pixel space on extreme aspect-ratio drawing boxes", () => {
    // 800x40 box (aspect = 20). A dot at x=0.50 (400px) and an eraser at x=0.52 (416px):
    // 16px apart horizontally, while hitRadius = (0.05 + 0.10)/2 * 40px = 3px.
    // Without aspect correction, dx=0.02 <= 0.075 would falsely erase the stroke!
    const dotStroke: DrawingStroke = {
      id: "dot-1",
      color: "#ffffff",
      sizeRatio: 0.05,
      points: [{ x: 0.5, y: 0.5 }],
    };

    const remainingWide = eraseStrokesAtPoint(
      [dotStroke],
      { x: 0.52, y: 0.5 },
      0.1,
      800 / 40,
    );
    expect(remainingWide).toHaveLength(1);

    // Clicking directly on the dot (within 3px) still erases it cleanly
    const erased = eraseStrokesAtPoint(
      [dotStroke],
      { x: 0.502, y: 0.5 },
      0.1,
      800 / 40,
    );
    expect(erased).toHaveLength(0);
  });
});
