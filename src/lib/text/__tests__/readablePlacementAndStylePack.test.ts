import { describe, it, expect } from "vitest";
import {
  computeSafeMarginBounds,
  clampRectToSafeMargins,
  computeReadablePlacement,
} from "../readablePlacement";
import {
  CINEMATIC_STYLE_PACK,
  applyCinematicStylePreset,
} from "../cinematicStylePack";

describe("Release 8d: Readable placement", () => {
  it("computes 8% title-safe margins on 1920x1080", () => {
    const safe = computeSafeMarginBounds(1920, 1080);
    expect(safe.x).toBe(154);
    expect(safe.y).toBe(86);
    expect(safe.width).toBe(1612);
    expect(safe.height).toBe(908);
  });

  it("clamps off-screen text rectangles inside safe margins", () => {
    const clamped = clampRectToSafeMargins(
      { x: 10, y: 1020, width: 600, height: 120 },
      1920,
      1080,
    );
    expect(clamped.x).toBeGreaterThanOrEqual(154);
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(1080 - 86);
  });

  it("picks a non-overlapping zone when a face box occupies the lower third", () => {
    const faceBox = { x: 700, y: 780, width: 520, height: 260 };
    const placed = computeReadablePlacement(
      { width: 420, height: 120 },
      1920,
      1080,
      { faceBox },
    );
    expect(placed.zone).not.toBe("lower-third");
    expect(placed.x).toBeGreaterThanOrEqual(154);
  });
});

describe("Release 8f: Cinematic Style Pack", () => {
  it("ships distinct presets with valid placement and styling", () => {
    expect(CINEMATIC_STYLE_PACK).toHaveLength(7);
    const ids = new Set(CINEMATIC_STYLE_PACK.map((p) => p.id));
    expect(ids.size).toBe(7);

    for (const preset of CINEMATIC_STYLE_PACK) {
      const patch = applyCinematicStylePreset(
        preset,
        { text: "so this could be the nail?", width: 640, height: 140 },
        1920,
        1080,
      );
      expect(patch.fontFamily).toBeTruthy();
      expect(patch.fontSize).toBeGreaterThan(20);
      expect(patch.x).toBeGreaterThanOrEqual(154);
      expect(patch.y).toBeGreaterThanOrEqual(86);
    }
  });

  it("routes fixed multi-line Crown of Thorns composition through the template catalog", () => {
    const preset = CINEMATIC_STYLE_PACK.find(
      (candidate) => candidate.id === "crown-of-thorns",
    );
    expect(preset?.templateId).toBe("crown-of-thorns");
  });
});
