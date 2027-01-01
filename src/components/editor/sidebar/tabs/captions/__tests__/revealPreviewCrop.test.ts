import { describe, expect, it } from "vitest";
import { opaquePixelBounds, stableRevealCrop } from "../revealPreviewCrop";

function canvasWithRect(width: number, height: number, rect: { x: number; y: number; w: number; h: number }) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return data;
}

describe("reveal preview crop", () => {
  it("finds the tight opaque bounds of the settled phrase", () => {
    const data = canvasWithRect(200, 100, { x: 40, y: 70, w: 120, h: 20 });
    expect(opaquePixelBounds(data, 200, 100)).toEqual({ left: 40, top: 70, right: 160, bottom: 90 });
    expect(opaquePixelBounds(new Uint8ClampedArray(200 * 100 * 4), 200, 100)).toBeNull();
  });

  it("crops to the phrase at 3:2 with a stable margin and never exceeds the source", () => {
    const crop = stableRevealCrop(1920, 1080, { left: 660, top: 820, right: 1260, bottom: 900 }, 1.5);
    expect(crop.width / crop.height).toBeCloseTo(1.5, 2);
    const centerX = crop.x + crop.width / 2;
    const centerY = crop.y + crop.height / 2;
    expect(centerX).toBeCloseTo(960, 1);
    // Near the bottom safe margin the crop clamps to the frame instead of overflowing.
    expect(crop.y).toBe(600);
    expect(centerY).toBeCloseTo(840, 1);
    expect(crop.x).toBeGreaterThanOrEqual(0);
    expect(crop.y).toBeGreaterThanOrEqual(0);
    expect(crop.x + crop.width).toBeLessThanOrEqual(1920);
    expect(crop.y + crop.height).toBeLessThanOrEqual(1080);
    // Phrase plus margin fits inside the crop with headroom.
    expect(crop.width).toBeGreaterThanOrEqual(600 * 1.2);
  });

  it("falls back to a centered 3:2 crop and clamps near edges", () => {
    const fallback = stableRevealCrop(1080, 720, null, 1.5);
    expect(fallback).toEqual({ x: 0, y: 0, width: 1080, height: 720 });
    const edge = stableRevealCrop(1080, 720, { left: 0, top: 0, right: 120, bottom: 40 }, 1.5);
    expect(edge.x).toBe(0);
    expect(edge.y).toBe(0);
    expect(edge.width / edge.height).toBeCloseTo(1.5, 2);
  });
});
