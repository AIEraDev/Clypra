import { describe, it, expect } from "vitest";
import { sampleMotionPath } from "../motionPath";
import type { MotionPathSpec } from "@/types/motionGraphics";

const ARC: MotionPathSpec = {
  version: 1,
  orientToPath: true,
  segments: [
    {
      startTime: 0,
      endTime: 2,
      p0: { x: 0, y: 100 },
      c1: { x: 0, y: 0 },
      c2: { x: 200, y: 0 },
      p1: { x: 200, y: 100 },
    },
  ],
};

describe("D3 Motion Paths (motionPath.ts)", () => {
  it("returns null for empty or undefined specs", () => {
    expect(sampleMotionPath(undefined, 1)).toBeNull();
    expect(sampleMotionPath({ version: 1, segments: [] }, 1)).toBeNull();
  });

  it("samples endpoints and midpoint of a cubic Bezier arc", () => {
    const start = sampleMotionPath(ARC, 0)!;
    expect(start.x).toBeCloseTo(0, 2);
    expect(start.y).toBeCloseTo(100, 2);

    const mid = sampleMotionPath(ARC, 1)!;
    expect(mid.x).toBeCloseTo(100, 1);
    expect(mid.y).toBeCloseTo(25, 1);
    // At apex of symmetric arch, tangent is horizontal (0°)
    expect(mid.angleDeg).toBeCloseTo(0, 1);

    const end = sampleMotionPath(ARC, 5)!;
    expect(end.x).toBeCloseTo(200, 2);
    expect(end.y).toBeCloseTo(100, 2);
  });
});
