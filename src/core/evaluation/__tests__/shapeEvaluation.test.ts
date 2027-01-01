import { describe, it, expect } from "vitest";
import { evaluateTimelineScene } from "../evaluator";
import { buildShapeClip } from "@/features/motion-graphics/shapeLayer";
import type { Project, Track } from "@/types";
import type { EvaluatedDrawingLayer } from "../types";

const PROJECT = {
  id: "proj-shape",
  name: "Shape Test",
  canvasWidth: 1920,
  canvasHeight: 1080,
  frameRate: 30,
  aspectRatio: "16:9",
  createdAt: 0,
  updatedAt: 0,
} as Project;

const TRACKS: Track[] = [
  { id: "t-shape", name: "Overlay", type: "sticker", height: 60, visible: true, muted: false, locked: false } as Track,
];

describe("D1 Shapes evaluation", () => {
  it("emits a drawing layer carrying shapeSpec (and no strokes) for an active shape clip", () => {
    const clip = buildShapeClip({
      id: "shape-a",
      trackId: "t-shape",
      startTime: 1,
      duration: 3,
      x: 100,
      y: 50,
      width: 400,
      height: 300,
      shapeSpec: { primitive: "ellipse", fill: "#ff0000" },
    });
    const scene = evaluateTimelineScene(2, [clip], TRACKS, [], PROJECT, []);
    const layer = scene.visualLayers.find(
      (l): l is EvaluatedDrawingLayer => l.layerType === "drawing",
    );
    expect(layer).toBeDefined();
    expect(layer!.strokes).toHaveLength(0);
    expect(layer!.shapeSpec).toMatchObject({ primitive: "ellipse", fill: "#ff0000" });
    expect(layer!.x).toBe(100);
    expect(layer!.width).toBe(400);
  });

  it("emits no layer outside the shape clip's time range", () => {
    const clip = buildShapeClip({ id: "shape-b", trackId: "t-shape", startTime: 1, duration: 1 });
    const scene = evaluateTimelineScene(5, [clip], TRACKS, [], PROJECT, []);
    expect(scene.visualLayers.filter((l) => l.layerType === "drawing")).toHaveLength(0);
  });

  it("a plain drawing clip is unaffected (no shapeSpec key)", () => {
    const scene = evaluateTimelineScene(
      1,
      [
        {
          id: "draw-1",
          trackId: "t-shape",
          mediaId: "drawing:1",
          kind: "drawing",
          startTime: 0,
          duration: 3,
          trimIn: 0,
          trimOut: 3,
          x: 0,
          y: 0,
          width: 1920,
          height: 1080,
          opacity: 1,
          rotation: 0,
          drawingStrokes: [
            { id: "s1", color: "#fff", width: 4, opacity: 1, points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.5 }] },
          ],
        } as any,
      ],
      TRACKS,
      [],
      PROJECT, [],
    );
    const layer = scene.visualLayers.find(
      (l): l is EvaluatedDrawingLayer => l.layerType === "drawing",
    );
    expect(layer).toBeDefined();
    expect(layer!.strokes).toHaveLength(1);
    expect("shapeSpec" in layer!).toBe(false);
  });
});
