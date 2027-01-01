import { describe, it, expect } from "vitest";
import { evaluateTimelineScene } from "../evaluator";
import type { Clip, MediaAsset, Project, Track } from "@/types";
import type { EvaluatedMediaLayer } from "../types";

const PROJECT: Project = {
  id: "proj-adj",
  name: "Adjustment Test",
  canvasWidth: 1920,
  canvasHeight: 1080,
  frameRate: 30,
  aspectRatio: "16:9",
  createdAt: 0,
  updatedAt: 0,
} as Project;

const ASSETS: MediaAsset[] = [
  {
    id: "m1",
    name: "clip1.mp4",
    type: "video",
    path: "https://example.com/clip1.mp4",
    duration: 10,
    width: 1920,
    height: 1080,
  } as MediaAsset,
  {
    id: "m2",
    name: "clip2.mp4",
    type: "video",
    path: "https://example.com/clip2.mp4",
    duration: 10,
    width: 1920,
    height: 1080,
  } as MediaAsset,
];

const TRACKS: Track[] = [
  { id: "v-top", name: "V3", type: "video", height: 60, visible: true, muted: false, locked: false },
  { id: "v-adj", name: "Adj", type: "adjustment", height: 30, visible: true, muted: false, locked: false },
  { id: "v-bot", name: "V1", type: "video", height: 60, visible: true, muted: false, locked: false },
];

describe("Adjustment Layer evaluation (Release 7)", () => {
  it("applies color adjustments and effects only to visual media clips below it", () => {
    const clips: Clip[] = [
      {
        id: "bottom-clip",
        trackId: "v-bot",
        mediaId: "m1",
        kind: "video",
        startTime: 0,
        duration: 5,
        trimIn: 0,
        trimOut: 5,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        opacity: 1,
        rotation: 0,
        adjustments: { exposure: 10 } as any,
      },
      {
        id: "adj-clip",
        trackId: "v-adj",
        mediaId: "",
        kind: "adjustment",
        role: "effect",
        startTime: 0,
        duration: 5,
        trimIn: 0,
        trimOut: 5,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        opacity: 0.5,
        rotation: 0,
        adjustments: { exposure: 20, contrast: 40 } as any,
        effects: [
          {
            id: "fx-1",
            effectId: "vignette",
            name: "Vignette",
            enabled: true,
            intensity: 0.8,
            params: {},
          } as any,
        ],
      },
      {
        id: "top-clip",
        trackId: "v-top",
        mediaId: "m2",
        kind: "video",
        startTime: 0,
        duration: 5,
        trimIn: 0,
        trimOut: 5,
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
        opacity: 1,
        rotation: 0,
        adjustments: { exposure: 5 } as any,
      },
    ];

    const scene = evaluateTimelineScene(1.0, clips, TRACKS, ASSETS, PROJECT, []);

    // Adjustment clip does not emit its own layer; only bottom-clip and top-clip appear.
    expect(scene.visualLayers.length).toBe(2);
    const bottomLayer = scene.visualLayers.find(
      (l) => l.clipId === "bottom-clip",
    ) as EvaluatedMediaLayer;
    const topLayer = scene.visualLayers.find(
      (l) => l.clipId === "top-clip",
    ) as EvaluatedMediaLayer;

    // Bottom clip gets +20 * 0.5 = +10 exposure (total 20) and +40 * 0.5 = 20 contrast
    expect((bottomLayer.adjustments as any).exposure).toBeCloseTo(20, 4);
    expect((bottomLayer.adjustments as any).contrast).toBeCloseTo(20, 4);
    expect(bottomLayer.effects?.some((e) => e.effectId === "vignette")).toBe(true);
    expect(
      bottomLayer.effects?.find((e) => e.effectId === "vignette")?.intensity,
    ).toBeCloseTo(0.4, 4);

    // Top clip (above adjustment layer) is untouched
    expect((topLayer.adjustments as any).exposure).toBeCloseTo(5, 4);
    expect(topLayer.effects?.length ?? 0).toBe(0);
  });
});
