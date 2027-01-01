import { describe, it, expect } from "vitest";
import { evaluateTimelineScene } from "../evaluator";
import { buildShapeClip } from "@/features/motion-graphics/shapeLayer";
import type { Project, Track } from "@/types";
import type { EvaluatedDrawingLayer } from "../types";

const PROJECT = {
  id: "proj-path",
  name: "Motion Path Test",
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

describe("D3 Motion Path evaluation", () => {
  it("moves and orients a clip along its cubic Bezier path in EvaluatedScene", () => {
    const clip = buildShapeClip({
      id: "path-shape",
      trackId: "t-overlay",
      startTime: 1,
      duration: 4,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    clip.motionPath = {
      version: 1,
      orientToPath: true,
      segments: [
        {
          startTime: 0,
          endTime: 2,
          p0: { x: 0, y: 100 },
          c1: { x: 0, y: 0 },
          c2: { x: 200, y: 0 },
          p1: { x: 200, y: 100 },
        },
      ],
    };

    // timeline t=2 => clip-local t=1 (midpoint of arc)
    const scene = evaluateTimelineScene(2, [clip], TRACKS, [], PROJECT, []);
    const layer = scene.visualLayers.find(
      (l): l is EvaluatedDrawingLayer => l.clipId === "path-shape",
    );
    expect(layer).toBeDefined();
    expect(layer!.x).toBeCloseTo(100, 1);
    expect(layer!.y).toBeCloseTo(25, 1);
    expect(layer!.rotation).toBeCloseTo(0, 1);
  });
});
