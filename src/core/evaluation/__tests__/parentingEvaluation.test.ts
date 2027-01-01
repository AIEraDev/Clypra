import { describe, it, expect } from "vitest";
import { evaluateTimelineScene } from "../evaluator";
import { buildShapeClip } from "@/features/motion-graphics/shapeLayer";
import type { Project, Track } from "@/types";
import type { EvaluatedDrawingLayer } from "../types";

const PROJECT = {
  id: "proj-parent",
  name: "Parent Test",
  canvasWidth: 1920,
  canvasHeight: 1080,
  frameRate: 30,
  aspectRatio: "16:9",
  createdAt: 0,
  updatedAt: 0,
} as Project;

const TRACKS: Track[] = [
  { id: "t-overlay", name: "Overlay", type: "sticker", height: 60, visible: true, muted: false, locked: false } as Track,
];

describe("D2 Parenting evaluation", () => {
  it("resolves child clip world position, rotation, and opacity from its parent", () => {
    const parent = buildShapeClip({
      id: "parent-shape",
      trackId: "t-overlay",
      startTime: 0,
      duration: 5,
      x: 200,
      y: 100,
      width: 300,
      height: 200,
    });
    parent.rotation = 90;
    parent.opacity = 0.5;

    const child = buildShapeClip({
      id: "child-shape",
      trackId: "t-overlay",
      startTime: 0,
      duration: 5,
      x: 40,
      y: 0,
      width: 80,
      height: 80,
    });
    child.rotation = 15;
    child.opacity = 0.8;
    child.parentClipId = "parent-shape";

    const scene = evaluateTimelineScene(1, [parent, child], TRACKS, [], PROJECT, []);
    const evaluatedChild = scene.visualLayers.find(
      (l): l is EvaluatedDrawingLayer => l.clipId === "child-shape",
    );
    expect(evaluatedChild).toBeDefined();
    // (40, 0) rotated 90° => (0, 40), plus parent (200, 100) => (200, 140)
    expect(evaluatedChild!.x).toBeCloseTo(200, 2);
    expect(evaluatedChild!.y).toBeCloseTo(140, 2);
    expect(evaluatedChild!.rotation).toBeCloseTo(105, 2);
    expect(evaluatedChild!.opacity).toBeCloseTo(0.4, 2);
  });
});
