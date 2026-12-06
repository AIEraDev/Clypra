import { describe, it, expect } from "vitest";
import { PRESET_CONFIGS, PRESET_ORDER } from "../exportPresets";

describe("Export Presets (720p, 1080p, 2K, 4K)", () => {
  it("includes 2K and 4K Fast/Quality presets and excludes WebM, GIF, and ProRes", () => {
    expect(PRESET_ORDER).toEqual([
      "720p-fast",
      "1080p-fast",
      "1080p-quality",
      "2k-fast",
      "2k-quality",
      "4k-fast",
      "4k-quality",
    ]);
    expect(PRESET_ORDER).not.toContain("gif-animated");
    expect(PRESET_ORDER).not.toContain("webm-vp9");
    expect(PRESET_ORDER).not.toContain("prores-422hq");
  });

  it("configures 2K Fast and 2K Quality presets with 2560x1440 resolution", () => {
    const fast = PRESET_CONFIGS["2k-fast"];
    const quality = PRESET_CONFIGS["2k-quality"];
    expect(fast.width).toBe(2560);
    expect(fast.height).toBe(1440);
    expect(fast.codecValue).toBe("h264");
    expect(quality.width).toBe(2560);
    expect(quality.height).toBe(1440);
    expect(quality.codecValue).toBe("h264");
  });

  it("configures 4K Fast (H.264) and 4K Quality (H.265) presets with 3840x2160 resolution", () => {
    const fast = PRESET_CONFIGS["4k-fast"];
    const quality = PRESET_CONFIGS["4k-quality"];
    expect(fast.width).toBe(3840);
    expect(fast.height).toBe(2160);
    expect(fast.codecValue).toBe("h264");
    expect(quality.width).toBe(3840);
    expect(quality.height).toBe(2160);
    expect(quality.codecValue).toBe("h265");
  });
});
