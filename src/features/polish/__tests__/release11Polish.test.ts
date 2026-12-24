import { describe, it, expect } from "vitest";
import {
  VOICE_CLEANUP_PRESETS,
  buildVoiceCleanupFilterGraph,
} from "../voiceCleanup";
import { extractColorLook, buildShotMatchPatch } from "../shotMatching";

describe("Release 11: Colour and sound polish (11c & 11d)", () => {
  it("11c: builds deterministic voice clean-up filter graphs and returns empty when disabled", () => {
    const disabled = buildVoiceCleanupFilterGraph({
      enabled: false,
      noiseReduction: 0.5,
      deEsser: 0.4,
      eqLowDb: 2,
      eqMidDb: 1,
      eqHighDb: 1,
    });
    expect(disabled).toBe("");

    const podcast = buildVoiceCleanupFilterGraph(VOICE_CLEANUP_PRESETS[0].config);
    expect(podcast).toContain("highpass=f=80");
    expect(podcast).toContain("afftdn=");
    expect(podcast).toContain("equalizer=f=6500");
    expect(podcast).toContain("equalizer=f=120");
  });

  it("11d: copies colour look from source clip to target clip without mutating non-colour fields", () => {
    const source = {
      id: "clip-a",
      x: 100,
      duration: 5,
      adjustments: { exposure: 0.4, contrast: 0.2, saturation: 0.1 },
      lut: { id: "kodak-2383", intensity: 0.8 },
    };

    const look = extractColorLook(source);
    const exactPatch = buildShotMatchPatch(look, 1.0);
    expect(exactPatch.adjustments).toEqual(source.adjustments);
    expect(exactPatch.lut).toEqual(source.lut);
    expect((exactPatch as any).x).toBeUndefined();

    const halfPatch = buildShotMatchPatch(look, 0.5);
    expect(halfPatch.adjustments?.exposure).toBe(0.2);
  });

  it("C5: preserves active colorGrade LUT fields, scales lutIntensity, and keeps non-numeric adjustments intact", () => {
    const source = {
      id: "clip-graded",
      x: 50,
      adjustments: {
        exposure: 0.6,
        lut: { protectSkinTone: true },
        hslChannels: { red: { hue: 10, saturation: 20, brightness: 0 } },
      },
      colorGrade: {
        lutId: "lut-cinematic",
        hasLut: 1,
        lutIntensity: 0.8,
        lutSize: 33,
        unrelatedField: "ignore-me",
      },
    };

    const look = extractColorLook(source);
    expect(look.colorGrade).toEqual({
      lutId: "lut-cinematic",
      hasLut: 1,
      lutIntensity: 0.8,
      lutSize: 33,
    });

    const patch = buildShotMatchPatch(look, 0.5, {
      lift: 0.1,
      lutId: "lut-old",
      hasLut: 1,
      lutIntensity: 1,
    });
    expect(patch.adjustments).toEqual({
      exposure: 0.3,
      lut: { protectSkinTone: true },
      hslChannels: { red: { hue: 10, saturation: 20, brightness: 0 } },
    });
    expect(patch.colorGrade).toEqual({
      lift: 0.1,
      lutId: "lut-cinematic",
      hasLut: 1,
      lutIntensity: 0.4,
      lutSize: 33,
    });
  });
});
