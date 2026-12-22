import { describe, expect, it } from "vitest";
import type { EvaluatedScene } from "@/core/evaluation/types";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import { buildPreviewRenderAudit } from "../previewRenderAudit";

function sceneWithOverlappingText(): EvaluatedScene {
  return {
    visualLayers: [
      { layerId: "title-a", trackIndex: 1 },
      { layerId: "title-b", trackIndex: 0 },
    ],
  } as unknown as EvaluatedScene;
}

function nativeRequestWithTextLayers(): NativeFrameRequest {
  return {
    project: {
      textLayers: [{ layerId: "title-a" }, { layerId: "title-b" }],
    },
  } as unknown as NativeFrameRequest;
}

describe("previewRenderAudit", () => {
  it("records overlapping evaluator layers by track and detects a missing canvas layer", () => {
    const audit = buildPreviewRenderAudit({
      requestId: "preview-request-1",
      generation: 7,
      targetTime: 27,
      surface: "canvas",
      scene: sceneWithOverlappingText(),
      nativeRequest: nativeRequestWithTextLayers(),
      canvas: {
        submittedLayerIds: ["title-a"],
        cacheByLayerId: { "title-a": "hit", "title-b": "miss" },
      },
      nativeTextCache: { "title-a": "hit", "title-b": "queued" },
      presented: false,
      presentedTimestamp: null,
      skippedReason: null,
    });

    expect(audit.expectedLayerIds).toEqual(["title-a", "title-b"]);
    expect(audit.expectedLayerIdsByTrack).toEqual({
      "0": ["title-b"],
      "1": ["title-a"],
    });
    expect(audit.nativeSubmittedLayerIds).toEqual(["title-a", "title-b"]);
    expect(audit.mismatchLayerIds).toEqual(["title-b"]);
    expect(audit.rasterCacheByLayerId).toEqual({
      "title-a": "hit",
      "title-b": "miss",
    });
  });

  it("does not report a native mismatch when all evaluated layers were submitted", () => {
    const audit = buildPreviewRenderAudit({
      requestId: "preview-request-2",
      generation: 8,
      targetTime: 27,
      surface: "native",
      scene: sceneWithOverlappingText(),
      nativeRequest: nativeRequestWithTextLayers(),
      presented: true,
      presentedTimestamp: 1234,
      skippedReason: null,
    });

    expect(audit.mismatchLayerIds).toEqual([]);
    expect(audit.presented).toBe(true);
    expect(audit.presentedTimestamp).toBe(1234);
  });
});
