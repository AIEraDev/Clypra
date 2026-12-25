import { describe, it, expect } from "vitest";
import { layoutTextOnPath } from "../textOnPath";

describe("D5 Text on Path (textOnPath.ts)", () => {
  it("places glyphs sequentially along a horizontal line with 0° rotation", () => {
    const result = layoutTextOnPath("ABC", [20, 20, 20], {
      version: 1,
      p0: { x: 0, y: 100 },
      c1: { x: 100, y: 100 },
      c2: { x: 200, y: 100 },
      p1: { x: 300, y: 100 },
      startOffset: 10,
    });
    expect(result).toHaveLength(3);
    expect(result[0].char).toBe("A");
    expect(result[0].x).toBeGreaterThan(10);
    expect(result[1].x).toBeGreaterThan(result[0].x);
    expect(result[2].x).toBeGreaterThan(result[1].x);
    expect(result[1].angleDeg).toBeCloseTo(0, 1);
  });

  it("flips glyph angles by 180° when flip=true", () => {
    const result = layoutTextOnPath("A", [20], {
      version: 1,
      p0: { x: 0, y: 0 },
      c1: { x: 50, y: 0 },
      c2: { x: 100, y: 0 },
      p1: { x: 150, y: 0 },
      flip: true,
    });
    expect(result[0].angleDeg).toBeCloseTo(180, 1);
  });
});
