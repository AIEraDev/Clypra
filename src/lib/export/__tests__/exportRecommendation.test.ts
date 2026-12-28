import { describe, expect, it } from "vitest";
import {
  computeMaxSourceShortSide,
  evaluateDesktopExportQuality,
  getResolutionTier,
} from "../exportRecommendation";

describe("exportRecommendation", () => {
  it("classifies short-side resolutions consistently for portrait and landscape", () => {
    expect(getResolutionTier(720)).toBe("720p");
    expect(getResolutionTier(1080)).toBe("1080p");
    expect(getResolutionTier(2160)).toBe("4K");
  });

  it("ignores audio assets and uses the highest visual short-side", () => {
    expect(
      computeMaxSourceShortSide([
        { type: "audio", width: 4000, height: 4000 },
        { type: "video", width: 1080, height: 1920 },
        { type: "image", width: 1280, height: 720 },
      ]),
    ).toBe(1080);
  });

  it("warns when exporting 1080p source to 4K", () => {
    const res = evaluateDesktopExportQuality(1080, 3840, 2160);
    expect(res.sourceTier).toBe("1080p");
    expect(res.targetTier).toBe("4K");
    expect(res.isUpscale).toBe(true);
    expect(res.isBestMatch).toBe(false);
    expect(res.recommendedTier).toBe("1080p");
  });

  it("marks matching source and target tier as best match", () => {
    const res = evaluateDesktopExportQuality(1080, 1920, 1080);
    expect(res.isUpscale).toBe(false);
    expect(res.isBestMatch).toBe(true);
    expect(res.recommendedTier).toBe("1080p");
  });

  it("returns no warning when source dimensions are unknown", () => {
    const res = evaluateDesktopExportQuality(0, 3840, 2160);
    expect(res.sourceTier).toBeNull();
    expect(res.isUpscale).toBe(false);
    expect(res.isBestMatch).toBe(false);
  });
});
