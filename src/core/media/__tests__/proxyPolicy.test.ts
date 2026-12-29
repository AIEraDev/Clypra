import { describe, expect, it } from "vitest";
import type { MediaAsset } from "../../../types";
import {
  classifyProxyMediaCategory,
  getProxyPlatformProfile,
  proxyResolutionToHeight,
  shouldGenerateProxyForAsset,
} from "../proxyPolicy";

function makeVideo(overrides: Partial<MediaAsset>): MediaAsset {
  return {
    id: "v1",
    name: "clip.mp4",
    path: "/media/clip.mp4",
    type: "video",
    duration: 20,
    width: 1920,
    height: 1080,
    size: 1024,
    ...overrides,
  };
}

describe("proxyPolicy (OS-aware profiles & categorization)", () => {
  it("provides OS-tailored defaults (540p performance default; macOS 60s, Windows & Linux 45s)", () => {
    const mac = getProxyPlatformProfile("macos");
    const win = getProxyPlatformProfile("windows");
    const lin = getProxyPlatformProfile("linux");

    expect(mac.defaultResolution).toBe("540p");
    expect(mac.longClipDurationSecs).toBe(60);

    expect(win.defaultResolution).toBe("540p");
    expect(win.longClipDurationSecs).toBe(45);

    expect(lin.defaultResolution).toBe("540p");
    expect(lin.longClipDurationSecs).toBe(45);
  });

  it("maps 540p and 720p resolutions to exact pixel heights", () => {
    expect(proxyResolutionToHeight("540p")).toBe(540);
    expect(proxyResolutionToHeight("720p")).toBe(720);
  });

  it("classifies media into uhd_4k_plus, long_form, standard_hd, and non_video per OS threshold", () => {
    const mac = getProxyPlatformProfile("macos");
    const win = getProxyPlatformProfile("windows");

    expect(
      classifyProxyMediaCategory(makeVideo({ width: 3840, height: 2160, duration: 5 }), mac),
    ).toBe("uhd_4k_plus");
    expect(
      classifyProxyMediaCategory(makeVideo({ width: 2160, height: 3840, duration: 5 }), mac),
    ).toBe("uhd_4k_plus");
    // Portrait 1080x1920 has the exact same pixel count as landscape 1920x1080 -> NOT auto-proxied
    expect(
      classifyProxyMediaCategory(makeVideo({ width: 1080, height: 1920, duration: 5 }), mac),
    ).toBe("standard_hd");
    expect(
      shouldGenerateProxyForAsset(makeVideo({ width: 1080, height: 1920, duration: 5 }), "auto", mac),
    ).toBe(false);
    expect(
      shouldGenerateProxyForAsset(makeVideo({ width: 2160, height: 3840, duration: 5 }), "auto", mac),
    ).toBe(true);

    // 50s clip: standard_hd on macOS (60s threshold), long_form on Windows (45s threshold)
    const clip50s = makeVideo({ width: 1920, height: 1080, duration: 50 });
    expect(classifyProxyMediaCategory(clip50s, mac)).toBe("standard_hd");
    expect(classifyProxyMediaCategory(clip50s, win)).toBe("long_form");

    expect(
      classifyProxyMediaCategory(makeVideo({ type: "audio", duration: 300 }), mac),
    ).toBe("non_video");
    expect(
      classifyProxyMediaCategory(makeVideo({ path: "" }), mac),
    ).toBe("non_video");
  });

  it("enforces auto vs always policy eligibility cleanly", () => {
    const mac = getProxyPlatformProfile("macos");
    const shortHd = makeVideo({ width: 1920, height: 1080, duration: 15 });
    const clip4k = makeVideo({ width: 3840, height: 2160, duration: 10 });

    expect(shouldGenerateProxyForAsset(shortHd, "auto", mac)).toBe(false);
    expect(shouldGenerateProxyForAsset(shortHd, "always", mac)).toBe(true);
    expect(shouldGenerateProxyForAsset(clip4k, "auto", mac)).toBe(true);
    expect(
      shouldGenerateProxyForAsset(makeVideo({ type: "image" }), "always", mac),
    ).toBe(false);
  });
});
