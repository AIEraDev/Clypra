import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { EvaluatedScene, EvaluatedTextLayer } from "@/core/evaluation/types";
import {
  buildCaptionVisibleLayersEvent,
  resolveDrawableTextSources,
  type TextRenderConsumer,
} from "../textRenderSourcePolicy";

const consumers: TextRenderConsumer[] = [
  "canvas-preview",
  "native-preview",
  "native-frame-request",
  "export",
  "thumbnail",
  "prefetch",
  "session-prewarm",
  "scope",
];

function groupedScene(): EvaluatedScene {
  const layer = {
    layerType: "text",
    layerId: "projection-cue-1",
    clipId: "projection-cue-1",
    textRole: "caption",
    captionGroupId: "group-1",
    captionCue: { id: "cue-1", text: "Hello", words: [], startMs: 0, endMs: 900 },
    text: "Hello",
    width: 400,
    height: 80,
    x: 340,
    y: 800,
    opacity: 1,
    zIndex: 4,
    resolvedChoreography: { beats: [{ beatId: "beat-1", startTicks: 0, endTicks: 900_000 }] },
  } as unknown as EvaluatedTextLayer;
  return {
    visualLayers: [layer, { ...layer, layerId: "duplicate-projection", clipId: "duplicate-projection" }],
    audioLayers: [],
    metadata: { time: 0.2, canvasWidth: 1080, canvasHeight: 1920 },
  } as unknown as EvaluatedScene;
}

describe("shared caption drawable source policy", () => {
  it.each(consumers)("routes a grouped cue to one drawn source for %s", (consumer) => {
    vi.stubGlobal("__CLYPRA_KINETIC_V1", true);
    const routes = resolveDrawableTextSources(groupedScene(), consumer);
    expect(routes).toHaveLength(1);
    expect(routes[0]).toMatchObject({ source: "kinetic-beat", draw: true, hitTestProxy: true });
    vi.unstubAllGlobals();
  });

  it("emits caption.visible_layers with a single source for each consumer", () => {
    vi.stubGlobal("__CLYPRA_KINETIC_V1", true);
    const scene = groupedScene();
    for (const consumer of consumers) {
      const event = buildCaptionVisibleLayersEvent(
        scene,
        resolveDrawableTextSources(scene, consumer),
        consumer,
      );
      expect(event).toMatchObject({
        consumer,
        layers: [{ source: "kinetic-beat", cueId: "cue-1", groupId: "group-1", beatId: "beat-1" }],
      });
    }
    vi.unstubAllGlobals();
  });

  it("keeps grouped cues flat when the kinetic flag is off", () => {
    vi.stubGlobal("__CLYPRA_KINETIC_V1", false);
    expect(resolveDrawableTextSources(groupedScene(), "canvas-preview")).toMatchObject([
      { source: "caption-flat", draw: true, hitTestProxy: false },
    ]);
    vi.unstubAllGlobals();
  });

  it("requires every drawable consumer to use the shared resolver", () => {
    const consumersByFile = [
      "src/components/editor/preview/nativeTextPreview.ts",
      "src/components/editor/preview/nativeVideoPreview.ts",
      "src/components/editor/preview/NativeProgramPreview.tsx",
      "src/core/render/nativeRasterBridge.ts",
      "src/core/runtime/ProjectSession.ts",
      "src/components/editor/preview/programLookaheadPrefetch.ts",
      "src/core/thumbnails/ProjectThumbnailService.ts",
    ];
    for (const file of consumersByFile) {
      const source = readFileSync(file, "utf8");
      expect(source, file).toMatch(file.includes("ProjectThumbnailService")
        ? /textRenderConsumer:\s*"thumbnail"/
        : /resolveDrawableTextSources/);
    }
  });
});
