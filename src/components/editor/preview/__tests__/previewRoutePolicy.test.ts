import { describe, expect, it } from "vitest";
import {
  choosePreviewRoute,
  getPreviewPlatformCapabilities,
} from "../previewRoutePolicy";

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
});
