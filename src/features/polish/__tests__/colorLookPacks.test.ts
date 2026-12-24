import { describe, expect, it } from "vitest";
import {
  COLOR_LOOK_PACKS,
  applyColorLookPack,
  clearColorLookPack,
  getActiveColorLookId,
} from "../colorLookPacks";

describe("Phase 3 / C2 — colorLookPacks", () => {
  it("applies a cinematic preset scaled by intensity while preserving lut and hslChannels", () => {
    const base = {
      lut: { protectSkinTone: true },
      hslChannels: { red: { hue: 8, saturation: 12, brightness: 0 } },
    };
    const tealOrange = COLOR_LOOK_PACKS.find((p) => p.id === "teal-and-orange")!;

    const full = applyColorLookPack(base, tealOrange, 1);
    expect(full.colorLookId).toBe("teal-and-orange");
    expect(full.colorLookIntensity).toBe(1);
    expect(full.contrast).toBe(tealOrange.adjustments.contrast);
    expect(full.lut).toEqual({ protectSkinTone: true });
    expect(full.hslChannels).toEqual(base.hslChannels);
    expect(getActiveColorLookId(full)).toBe("teal-and-orange");

    const half = applyColorLookPack(full, tealOrange, 0.5);
    expect(half.contrast).toBe(tealOrange.adjustments.contrast * 0.5);
    expect(half.colorLookIntensity).toBe(0.5);

    const cleared = clearColorLookPack(half);
    expect(cleared.contrast).toBeUndefined();
    expect(getActiveColorLookId(cleared)).toBe("");
    expect(cleared.lut).toEqual({ protectSkinTone: true });
    expect(cleared.hslChannels).toEqual(base.hslChannels);
  });
});
