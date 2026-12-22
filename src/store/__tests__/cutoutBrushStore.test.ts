import { describe, expect, it } from "vitest";
import {
  applyCustomMaskStrokesToRgba,
  hashCustomMaskStrokes,
  type CutoutBrushStroke,
} from "../cutoutBrushStore";

describe("cutoutBrushStore mask refinement helpers", () => {
  it("paints add and erase strokes onto a cloned RGBA mask without mutating the base buffer", () => {
    const width = 20;
    const height = 20;
    const base = new Uint8ClampedArray(width * height * 4);
    // Initialize center pixel (10,10) as opaque subject (255) and (2,2) as background (0)
    const centerIdx = (10 * width + 10) * 4 + 3;
    const cornerIdx = (2 * width + 2) * 4 + 3;
    base[centerIdx] = 255;
    base[cornerIdx] = 0;

    const strokes: CutoutBrushStroke[] = [
      { mode: "erase", smart: false, radius: 0.15, points: [{ x: 0.5, y: 0.5 }] },
      { mode: "add", smart: true, radius: 0.15, points: [{ x: 0.1, y: 0.1 }] },
    ];

    const refined = applyCustomMaskStrokesToRgba(base, width, height, strokes);

    // Base buffer remains untouched (cache-safe)
    expect(base[centerIdx]).toBe(255);
    expect(base[cornerIdx]).toBe(0);

    // Refined buffer reflects erased center and added corner
    expect(refined[centerIdx]).toBe(0);
    expect(refined[cornerIdx]).toBe(255);
  });

  it("produces deterministic, order-sensitive hashes for custom stroke lists", () => {
    const s1: CutoutBrushStroke = {
      mode: "erase",
      smart: true,
      radius: 0.05,
      points: [
        { x: 0.2, y: 0.3 },
        { x: 0.4, y: 0.3 },
      ],
    };
    const s2: CutoutBrushStroke = {
      mode: "add",
      smart: false,
      radius: 0.05,
      points: [{ x: 0.7, y: 0.7 }],
    };

    expect(hashCustomMaskStrokes([])).toBe("");
    expect(hashCustomMaskStrokes([s1])).toBe(hashCustomMaskStrokes([s1]));
    expect(hashCustomMaskStrokes([s1])).not.toBe(hashCustomMaskStrokes([s1, s2]));
  });
});
