import { describe, it, expect } from "vitest";
import { buildNativePlaybackRenderGraphKey } from "../nativePlaybackSnapshot";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";

function makeRequest(colorGrade?: Record<string, unknown>): NativeFrameRequest {
  return {
    contractVersion: 2,
    requestId: "req-1",
    frameTime: { frameIndex: 0, ticks: 0, timescale: 30 },
    outputWidth: 1280,
    outputHeight: 720,
    quality: "full",
    colorPolicy: {
      version: 1,
      workingSpace: "linear-rec709",
      outputFormat: "rgba8Srgb",
      toneMapHdrToSdr: true,
      displayProfile: "srgb-reference",
    },
    renderGraphVersion: 1,
    project: {
      schemaVersion: 1,
      projectRevision: "rev-1",
      frameRate: 30,
      canvasWidth: 1920,
      canvasHeight: 1080,
      clearColor: [0, 0, 0, 1],
      videoLayers: [
        {
          layerId: "clip-1",
          assetId: "asset-1",
          videoPath: "/tmp/video.mp4",
          sourceTime: { frameIndex: 0, ticks: 0, timescale: 30 },
          x: 0,
          y: 0,
          width: 1920,
          height: 1080,
          rotation: 0,
          opacity: 1,
          zIndex: 0,
          blendMode: "normal",
          ...(colorGrade ? { colorGrade: colorGrade as any } : {}),
        },
      ],
      rasterLayers: [],
      textLayers: [],
      effectLayers: [],
      effectPacks: [],
    },
  };
}

describe("buildNativePlaybackRenderGraphKey (Release 7)", () => {
  it("changes key when an adjustment layer enters or exits a video layer", () => {
    const keyWithoutAdj = buildNativePlaybackRenderGraphKey(makeRequest(undefined));
    const keyWithAdj = buildNativePlaybackRenderGraphKey(
      makeRequest({ exposure: 1.5, contrast: 1.2 }),
    );
    const keyAfterAdjEnds = buildNativePlaybackRenderGraphKey(makeRequest(undefined));

    expect(keyWithAdj).not.toBe(keyWithoutAdj);
    expect(keyAfterAdjEnds).toBe(keyWithoutAdj);
  });
});
