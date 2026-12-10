import { describe, expect, it, vi } from "vitest";
import type { Clip, MediaAsset, Project, Track } from "@/types";

const { mockRenderNativeFrame } = vi.hoisted(() => ({
  mockRenderNativeFrame: vi.fn(async (..._args: unknown[]) => new ArrayBuffer(640 * 360 * 4)),
}));

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://localhost/${path}`,
}));

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
  renderNativeFrame: (request: unknown) => mockRenderNativeFrame(request),
}));

vi.mock("@/core/render/nativeRasterBridge", () => ({
  NativeRasterBridge: class {
    async rasterize() {
      return [];
    }

    async rasterizeSmartOverlays() {
      return [];
    }

    dispose() {}
  },
}));

import { exportFrame } from "../exportFrame";

const project: Project = {
  id: "effect-pack-export",
  name: "Effect Pack Export",
  createdAt: 1,
  updatedAt: 1,
  aspectRatio: "16:9",
  canvasWidth: 640,
  canvasHeight: 360,
  frameRate: 30,
  duration: 5,
};

const tracks: Track[] = [
  {
    id: "video-track",
    type: "video",
    name: "Video",
    locked: false,
    muted: false,
    visible: true,
    height: 64,
  },
  {
    id: "effect-track",
    type: "video-effect",
    name: "Effect",
    locked: false,
    muted: false,
    visible: true,
    height: 64,
  },
];

const assets: MediaAsset[] = [
  {
    id: "video-asset",
    name: "video.mp4",
    type: "video",
    path: "/tmp/effect-pack-export.mp4",
    duration: 5,
    width: 640,
    height: 360,
    size: 1,
  },
];

const clips: Clip[] = [
  {
    id: "video-clip",
    trackId: "video-track",
    kind: "video",
    mediaId: "video-asset",
    name: "Video",
    startTime: 0,
    duration: 5,
    trimIn: 0,
    trimOut: 5,
    x: 0,
    y: 0,
    width: 640,
    height: 360,
    opacity: 1,
    rotation: 0,
  },
  {
    id: "pixel-dissolve-clip",
    trackId: "effect-track",
    kind: "video-effect",
    mediaId: "pixel-dissolve",
    name: "Pixel Dissolve",
    renderer: "pixel-dissolve",
    intensity: 1,
    params: { intensity: 1, speed: 0.5, blockSize: 24 },
    startTime: 0.5,
    duration: 2,
    trimIn: 0,
    trimOut: 2,
    x: 0,
    y: 0,
    width: 640,
    height: 360,
    opacity: 1,
    rotation: 0,
  } as Clip,
];

describe("effect-pack export request path", () => {
  it("passes the real versioned export request through with the active pack", async () => {
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
      if (tagName !== "canvas") return originalCreateElement(tagName);
      const imageData = { data: new Uint8ClampedArray(640 * 360 * 4) };
      return {
        width: 640,
        height: 360,
        getContext: () => ({
          createImageData: () => imageData,
          putImageData: () => undefined,
        }),
        toBlob: (callback: BlobCallback) => callback(new Blob([new Uint8Array([1])])),
      } as unknown as HTMLCanvasElement;
    });

    await exportFrame({
      time: 1,
      clips,
      tracks,
      assets,
      project,
      epoch: 7,
    });

    const request = mockRenderNativeFrame.mock.calls[0]?.[0] as unknown as {
      project: { effectPacks?: Array<{ id: string; layerId: string }> };
    };
    expect(request.project.effectPacks).toEqual([
      expect.objectContaining({ id: "pixel-dissolve", layerId: "video-clip" }),
    ]);
    vi.restoreAllMocks();
  });
});
