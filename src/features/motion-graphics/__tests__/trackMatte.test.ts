import { describe, it, expect } from "vitest";
import { applyTrackMatteToRgba, evaluateTrackMatteCoverage } from "../trackMatte";

describe("D4 Track Mattes (trackMatte.ts)", () => {
  it("computes alpha, alpha-inverted, luma, and luma-inverted coverage accurately", () => {
    expect(evaluateTrackMatteCoverage(255, 255, 255, 128, "alpha")).toBeCloseTo(128 / 255, 4);
    expect(evaluateTrackMatteCoverage(255, 255, 255, 255, "alpha-inverted")).toBeCloseTo(0, 4);
    expect(evaluateTrackMatteCoverage(255, 255, 255, 255, "luma")).toBeCloseTo(1, 4);
    expect(evaluateTrackMatteCoverage(0, 0, 0, 255, "luma")).toBeCloseTo(0, 4);
    expect(evaluateTrackMatteCoverage(255, 255, 255, 255, "luma-inverted")).toBeCloseTo(0, 4);
  });

  it("multiplies target alpha channel by matte coverage in place", () => {
    const target = new Uint8ClampedArray([
      255, 0, 0, 200,
      0, 255, 0, 200,
    ]);
    const matte = new Uint8ClampedArray([
      255, 255, 255, 255, // full opaque white
      0, 0, 0, 255,       // full opaque black
    ]);
    applyTrackMatteToRgba(target, matte, "luma");
    expect(target[3]).toBe(200);
    expect(target[7]).toBe(0);
  });
});
