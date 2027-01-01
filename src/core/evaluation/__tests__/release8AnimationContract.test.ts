import { describe, expect, it } from "vitest";
import { buildNativeTextRasterKey } from "@/components/editor/preview/nativeTextPreview";
import { evaluateTimelineScene } from "../evaluator";
import { instantiateTextTemplateArtifact } from "@/features/text-templates/instantiateTemplate";
import { INTERVIEW_PULL_QUOTE_TEMPLATE } from "@/features/text-templates/templates/interviewPullQuote";
import type { Project, Track } from "@/types";

const project: Project = {
  id: "release8-animation-contract",
  name: "Release 8 Animation Contract",
  createdAt: 0,
  updatedAt: 0,
  aspectRatio: "16:9",
  canvasWidth: 1920,
  canvasHeight: 1080,
  frameRate: 30,
  duration: 10,
};

const tracks: Track[] = [
  {
    id: "track-release8-text",
    type: "text",
    name: "Release 8 Text",
    muted: false,
    locked: false,
    visible: true,
    height: 56,
  },
];

function evaluateAt(time: number) {
  const clip = instantiateTextTemplateArtifact(INTERVIEW_PULL_QUOTE_TEMPLATE, {
    trackId: tracks[0].id,
    startTime: 0,
  });

  return evaluateTimelineScene(time, [clip], tracks, [], project, []).visualLayers[0];
}

describe("Release 8 shared cinematic animation contract", () => {
  it("pins the template and preserves animated time across timeline states", () => {
    const initial = evaluateAt(0);
    const entrance = evaluateAt(0.45);
    const seeked = evaluateAt(1.25);
    const held = evaluateAt(2.5);

    for (const layer of [initial, entrance, seeked, held]) {
      const textLayer = layer?.layerType === "text" ? layer : undefined;
      expect(textLayer).toBeDefined();
      if (!textLayer) throw new Error("Expected an evaluated text layer");
      expect(textLayer.clipKind).toBe("text-template");
      expect(textLayer.templateId).toBe("interview-pull-quote");
      expect(textLayer.templateAnimated).toBe(true);
      expect(textLayer.templateSnapshot).toBeDefined();
      expect(textLayer.templateControlValues).toBeDefined();
    }

    expect((initial as any).time).toBe(0);
    expect((entrance as any).time).toBe(0.45);
    expect((seeked as any).time).toBe(1.25);
    expect((held as any).time).toBe(2.5);
  });

  it("keeps preview/export raster inputs time-dependent for animated templates", () => {
    const initial = evaluateAt(0);
    const entrance = evaluateAt(0.45);
    const held = evaluateAt(2.5);

    const initialKey = buildNativeTextRasterKey(initial as any);
    const entranceKey = buildNativeTextRasterKey(entrance as any);
    const heldKey = buildNativeTextRasterKey(held as any);

    expect(initialKey).not.toBe(entranceKey);
    expect(entranceKey).not.toBe(heldKey);
    expect(JSON.parse(initialKey).time).toBe(0);
    expect(JSON.parse(entranceKey).time).toBe(0.45);
    expect(JSON.parse(heldKey).time).toBe(2.5);
  });
});
