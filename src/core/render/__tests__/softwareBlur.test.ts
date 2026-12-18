import { describe, it, expect } from "vitest";
import { applySoftwareBlurRGBA, quantizeBlurRadius } from "../softwareBlur";

describe("softwareBlur (Task 3: Deterministic per-glyph blur)", () => {
  it("quantizes blur radius to 0.5px steps and clamps [0, 64]", () => {
    expect(quantizeBlurRadius(-5)).toBe(0);
    expect(quantizeBlurRadius(0)).toBe(0);
    expect(quantizeBlurRadius(2.24)).toBe(2);
    expect(quantizeBlurRadius(2.26)).toBe(2.5);
    expect(quantizeBlurRadius(999)).toBe(64);
  });

  it("preserves white RGB without dark transparent-edge fringes (premultiplied alpha)", () => {
    const w = 32;
    const h = 32;
    const data = new Uint8ClampedArray(w * h * 4);

    // Draw a solid white 12x12 square in the center on transparent black [0,0,0,0]
    for (let y = 10; y < 22; y++) {
      for (let x = 10; x < 22; x++) {
        const idx = (y * w + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = 255;
      }
    }

    applySoftwareBlurRGBA(data, w, h, 4);

    // Every visible pixel in the halo must retain white RGB (~255), never darkened
    let haloPixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 20) {
        haloPixels++;
        expect(data[i]).toBeGreaterThanOrEqual(245);
        expect(data[i + 1]).toBeGreaterThanOrEqual(245);
        expect(data[i + 2]).toBeGreaterThanOrEqual(245);
      }
    }
    expect(haloPixels).toBeGreaterThan(144);
  });

  it("is deterministic across repeated invocations (preview/export parity)", () => {
    const w = 40;
    const h = 24;
    const makeBuf = () => {
      const buf = new Uint8ClampedArray(w * h * 4);
      for (let y = 8; y < 16; y++) {
        for (let x = 12; x < 28; x++) {
          const i = (y * w + x) * 4;
          buf[i] = 220;
          buf[i + 1] = 140;
          buf[i + 2] = 60;
          buf[i + 3] = 255;
        }
      }
      return buf;
    };

    const a = makeBuf();
    const b = makeBuf();
    applySoftwareBlurRGBA(a, w, h, 6);
    applySoftwareBlurRGBA(b, w, h, 6);

    let totalDiff = 0;
    for (let i = 0; i < a.length; i++) {
      totalDiff += Math.abs(a[i] - b[i]);
    }
    const avgDiff = totalDiff / a.length;
    expect(avgDiff).toBeLessThan(2);
    expect(avgDiff).toBe(0);
  });
});
