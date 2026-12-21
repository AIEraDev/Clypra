import { describe, expect, it } from "vitest";
import { choosePreviewPresenter } from "../previewPresenterPolicy";

const available = {
  surfaceUsable: true,
  pausedNativeSurfaceEligible: true,
};

describe("choosePreviewPresenter", () => {
  it("keeps Windows playback on the native surface", () => {
    expect(
      choosePreviewPresenter({
        ...available,
        platform: "windows",
        isPlaying: true,
      }),
    ).toBe("native-surface");
  });

  it("switches Windows to the WebView canvas whenever playback is paused", () => {
    expect(
      choosePreviewPresenter({
        ...available,
        platform: "windows",
        isPlaying: false,
      }),
    ).toBe("dom-canvas");
  });

  it("uses the WebView canvas on macOS whenever playback is paused (unified Option A)", () => {
    expect(
      choosePreviewPresenter({
        ...available,
        platform: "macos",
        isPlaying: false,
      }),
    ).toBe("dom-canvas");
  });

  it("keeps macOS playback on the native surface", () => {
    expect(
      choosePreviewPresenter({
        ...available,
        platform: "macos",
        isPlaying: true,
      }),
    ).toBe("native-surface");
  });

  it("uses the canvas on macOS when the paused native path is ineligible", () => {
    expect(
      choosePreviewPresenter({
        ...available,
        platform: "macos",
        isPlaying: false,
        pausedNativeSurfaceEligible: false,
      }),
    ).toBe("dom-canvas");
  });

  it.each(["macos", "windows", "linux", "unknown"] as const)(
    "uses the canvas when the native surface is unavailable on %s",
    (platform) => {
      expect(
        choosePreviewPresenter({
          ...available,
          platform,
          isPlaying: true,
          surfaceUsable: false,
        }),
      ).toBe("dom-canvas");
    },
  );
});
