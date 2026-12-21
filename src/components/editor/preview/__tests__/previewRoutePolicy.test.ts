import { describe, expect, it } from "vitest";
import {
  choosePreviewRoute,
  getPreviewPlatformCapabilities,
} from "../previewRoutePolicy";
import {
  clampReadbackRequest,
  resolvePausedCanvasRenderTarget,
} from "../programReadbackCanvas";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";

const baseInput = {
  isPlaying: false,
  nativeSurfaceUsable: true,
  nativeRequestAvailable: true,
  pausedNativeSurfaceEligible: true,
  overlayNeeded: true,
};

describe("choosePreviewRoute", () => {
  it("gives Windows paused editing one DOM-owned overlay", () => {
    const route = choosePreviewRoute({
      ...baseInput,
      platform: "windows",
      capabilities: getPreviewPlatformCapabilities("windows"),
    });

    expect(route).toEqual({
      presenter: "dom-canvas",
      sceneSource: "native-readback",
      overlayOwner: "dom",
      interactionOwner: "dom",
      nativeSurfaceVisible: false,
    });
  });

  it("keeps the DOM hit-test layer mounted before the first clip is selected", () => {
    const route = choosePreviewRoute({
      ...baseInput,
      platform: "windows",
      capabilities: getPreviewPlatformCapabilities("windows"),
      overlayNeeded: false,
    });

    expect(route.presenter).toBe("dom-canvas");
    expect(route.overlayOwner).toBe("dom");
    expect(route.interactionOwner).toBe("dom");
  });

  it("uses the shared DOM route for paused macOS editing", () => {
    const route = choosePreviewRoute({
      ...baseInput,
      platform: "macos",
      capabilities: getPreviewPlatformCapabilities("macos"),
    });

    expect(route).toEqual({
      presenter: "dom-canvas",
      sceneSource: "native-readback",
      overlayOwner: "dom",
      interactionOwner: "dom",
      nativeSurfaceVisible: false,
    });
  });

  it("keeps macOS playback on the native surface", () => {
    const route = choosePreviewRoute({
      ...baseInput,
      platform: "macos",
      capabilities: getPreviewPlatformCapabilities("macos"),
      isPlaying: true,
      overlayNeeded: false,
    });

    expect(route.presenter).toBe("native-surface");
    expect(route.sceneSource).toBe("native-surface");
    expect(route.overlayOwner).toBe("none");
    expect(route.interactionOwner).toBe("none");
  });

  it("keeps clean Windows playback native and renders no editor overlay", () => {
    const route = choosePreviewRoute({
      ...baseInput,
      platform: "windows",
      capabilities: getPreviewPlatformCapabilities("windows"),
      isPlaying: true,
      overlayNeeded: false,
    });

    expect(route.presenter).toBe("native-surface");
    expect(route.sceneSource).toBe("native-surface");
    expect(route.overlayOwner).toBe("none");
    expect(route.interactionOwner).toBe("none");
  });

  it("uses DOM rendering when native scene data is unavailable", () => {
    const route = choosePreviewRoute({
      ...baseInput,
      platform: "windows",
      capabilities: getPreviewPlatformCapabilities("windows"),
      nativeSurfaceUsable: false,
      nativeRequestAvailable: false,
    });

    expect(route.presenter).toBe("dom-canvas");
    expect(route.sceneSource).toBe("dom-render");
    expect(route.overlayOwner).toBe("dom");
  });

  it("uses the unified DOM paused route on Linux and unknown platforms too", () => {
    for (const platform of ["linux", "unknown"] as const) {
      const route = choosePreviewRoute({
        ...baseInput,
        platform,
        capabilities: getPreviewPlatformCapabilities(platform),
      });
      expect(route).toEqual({
        presenter: "dom-canvas",
        sceneSource: "native-readback",
        overlayOwner: "dom",
        interactionOwner: "dom",
        nativeSurfaceVisible: false,
      });
    }
  });
});

describe("high-resolution paused canvas readback sizing", () => {
  it("matches physical Retina pixels 1:1 on landscape viewports (no CSS resampling blur)", () => {
    const target = resolvePausedCanvasRenderTarget({
      canvasWidth: 1920,
      canvasHeight: 1080,
      displayWidth: 800,
      displayHeight: 450,
      devicePixelRatio: 2,
    });
    expect(target).toEqual({ width: 1600, height: 900, quality: "full" });
  });

  it("matches physical Retina pixels 1:1 on 9:16 portrait viewports without landscape truncation", () => {
    const target = resolvePausedCanvasRenderTarget({
      canvasWidth: 1080,
      canvasHeight: 1920,
      displayWidth: 360,
      displayHeight: 640,
      devicePixelRatio: 2,
    });
    expect(target).toEqual({ width: 720, height: 1280, quality: "full" });

    const clamped = clampReadbackRequest({
      outputWidth: 1080,
      outputHeight: 1920,
    } as NativeFrameRequest);
    expect(clamped.outputWidth).toBe(1080);
    expect(clamped.outputHeight).toBe(1920);
  });

  it("bounds 4K/zoomed viewports to crisp 2560x1440 for paused readback", () => {
    const target = resolvePausedCanvasRenderTarget({
      canvasWidth: 3840,
      canvasHeight: 2160,
      displayWidth: 1600,
      displayHeight: 900,
      devicePixelRatio: 2,
    });
    expect(target).toEqual({ width: 2560, height: 1440, quality: "full" });
  });
});
