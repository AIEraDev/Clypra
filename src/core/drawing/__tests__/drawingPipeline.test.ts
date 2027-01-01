import { describe, it, expect } from "vitest";
import { evaluateTimelineScene } from "@/core/evaluation/evaluator";
import {
  CLIP_CAPABILITY_MATRIX,
  getClipCapabilities,
} from "@/core/capabilities/capabilityRegistry";
import { fromRustClip } from "@/types/serialization";
import {
  buildNativeFrameRequest,
  buildNativeVideoProjectRequest,
  getNativePreviewBlockers,
} from "@/components/editor/preview/nativeVideoPreview";
import { buildDragPreviewRequest } from "@/components/editor/preview/dragPreviewDemand";
import {
  getHitTestCandidates,
  resolveClipVisualBounds,
} from "@/lib/transform/transformUtils";
import type { DrawingClip, Track, VideoClip } from "@/types";

describe("drawing pipeline integration", () => {
  const track: Track = {
    id: "t-draw",
    type: "sticker",
    name: "Drawings",
    muted: false,
    locked: false,
    visible: true,
    volume: 1,
    height: 44,
  };

  const drawingClip: DrawingClip = {
    id: "draw-1",
    name: "Drawing",
    kind: "drawing",
    trackId: "t-draw",
    mediaId: "",
    startTime: 2,
    duration: 4,
    trimIn: 0,
    trimOut: 4,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    opacity: 0.9,
    rotation: 0,
    drawingStrokes: [
      {
        id: "st-1",
        color: "#ffcc00",
        sizeRatio: 0.01,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.8 },
        ],
      },
    ],
  };

  it("emits EvaluatedDrawingLayer only within [startTime, startTime + duration)", () => {
    const before = evaluateTimelineScene(1.5, [drawingClip], [track], [], null, []);
    expect(before.visualLayers.some((l) => l.layerType === "drawing")).toBe(false);

    const active = evaluateTimelineScene(3.5, [drawingClip], [track], [], null, []);
    const layer = active.visualLayers.find((l) => l.layerType === "drawing");
    expect(layer).toBeDefined();
    if (layer && layer.layerType === "drawing") {
      expect(layer.strokes).toHaveLength(1);
      expect(layer.opacity).toBeCloseTo(0.9, 4);
      expect(layer.width).toBe(1920);
      expect(layer.height).toBe(1080);
    }

    const after = evaluateTimelineScene(6.1, [drawingClip], [track], [], null, []);
    expect(after.visualLayers.some((l) => l.layerType === "drawing")).toBe(false);
  });

  it("forwards clip x, y, width, height, and rotation to EvaluatedDrawingLayer", () => {
    const movedClip: DrawingClip = {
      ...drawingClip,
      x: 240,
      y: 120,
      width: 480,
      height: 360,
      rotation: 25,
    };
    const active = evaluateTimelineScene(3.5, [movedClip], [track], [], null, []);
    const layer = active.visualLayers.find((l) => l.layerType === "drawing");
    expect(layer).toBeDefined();
    if (layer && layer.layerType === "drawing") {
      expect(layer.x).toBe(240);
      expect(layer.y).toBe(120);
      expect(layer.width).toBe(480);
      expect(layer.height).toBe(360);
      expect(layer.rotation).toBe(25);
    }
  });

  it("registers drawing in the clip feature matrix with transform enabled", () => {
    expect(CLIP_CAPABILITY_MATRIX.drawing).toEqual({
      transform: true,
      opacity: true,
      effects: false,
      animation: false,
      audio: false,
      masks: false,
      speed: false,
      adjust: false,
      text: false,
      duration: true,
    });
    expect(getClipCapabilities("drawing")).toEqual(CLIP_CAPABILITY_MATRIX.drawing);
  });

  it("preserves drawingStrokes across save/reopen serialization without audio model", () => {
    const tightClip: DrawingClip = {
      ...drawingClip,
      x: 380,
      y: 210,
      width: 400,
      height: 300,
    };
    const raw = JSON.parse(JSON.stringify(tightClip));
    const restored = fromRustClip(raw);
    expect(restored.kind).toBe("drawing");
    expect(restored.drawingStrokes).toEqual(tightClip.drawingStrokes);
    expect(restored.audio).toBeUndefined();
  });

  it("accepts drawing layers in native compositor contract when native-drawing raster asset is present", () => {
    const active = evaluateTimelineScene(3.5, [drawingClip], [track], [], null, []);
    const missingBlockers = getNativePreviewBlockers(active, []);
    expect(missingBlockers).not.toContain(
      "The scene contains a visual layer type without a native compositor contract.",
    );
    expect(missingBlockers.some((b) => b.includes("waiting for its native raster frame"))).toBe(true);

    const rasterAsset = {
      assetId: `native-drawing:${drawingClip.id}:1920x1080:hash1`,
      width: 1920,
      height: 1080,
      x: 0,
      y: 0,
      rotation: 0,
      opacity: 0.9,
      zIndex: 0,
      blendMode: "normal",
      isText: false,
    };

    expect(getNativePreviewBlockers(active, [rasterAsset])).toEqual([]);
    const request = buildNativeVideoProjectRequest(active, [rasterAsset]);
    expect(request).not.toBeNull();
  });

  it("wins preview hit-testing above main video when placed on an overlay track above main video", () => {
    const videoTrack: Track = {
      id: "t-video",
      type: "video",
      name: "Main Video",
      muted: false,
      locked: false,
      visible: true,
      volume: 1,
      height: 54,
    };
    const videoClip: VideoClip = {
      id: "vid-1",
      name: "Video",
      kind: "video",
      role: "primary",
      trackId: "t-video",
      mediaId: "m-1",
      startTime: 0,
      duration: 10,
      trimIn: 0,
      trimOut: 10,
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      opacity: 1,
      rotation: 0,
    };
    const topDrawing: DrawingClip = {
      ...drawingClip,
      role: "overlay",
      x: 400,
      y: 300,
      width: 200,
      height: 150,
    };
    const hits = getHitTestCandidates(
      [videoClip, topDrawing],
      [track, videoTrack],
      3.5,
      450,
      350,
      1920,
      1080,
    );
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0].id).toBe(topDrawing.id);
  });

  it("supports in-place drag and resize on native-drawing raster layers with layerId", () => {
    const movedClip: DrawingClip = {
      ...drawingClip,
      x: 100,
      y: 100,
      width: 200,
      height: 150,
    };
    const active = evaluateTimelineScene(3.5, [movedClip], [track], [], null, []);
    const rasterAsset = {
      layerId: movedClip.id,
      assetId: `native-drawing:${movedClip.id}:200x150:hash1`,
      width: 200,
      height: 150,
      x: 100,
      y: 100,
      rotation: 0,
      opacity: 0.9,
      zIndex: 0,
      blendMode: "normal",
      isText: false,
    };
    const frameRequest = buildNativeFrameRequest(
      active,
      "rev-1",
      105,
      30,
      1920,
      1080,
      [rasterAsset],
    );
    expect(frameRequest).not.toBeNull();

    const dragReq = buildDragPreviewRequest(
      frameRequest!,
      movedClip.id,
      { x: 100, y: 100, width: 200, height: 150, rotation: 0 },
      { x: 180, y: 160, width: 300, height: 225, rotation: 15 },
      "req-1:drag",
      2,
    );
    expect(dragReq).not.toBeNull();
    const updatedLayer = dragReq?.project.rasterLayers?.find(
      (l) => l.layerId === movedClip.id,
    );
    expect(updatedLayer?.x).toBe(180);
    expect(updatedLayer?.y).toBe(160);
    expect(updatedLayer?.displayWidth).toBe(300);
    expect(updatedLayer?.displayHeight).toBe(225);
    expect(updatedLayer?.rotation).toBe(15);
  });

  it("does not assign conform or expand drawing bounds to full canvas on save/reopen or visual bounds resolution", () => {
    const tightClip: DrawingClip = {
      ...drawingClip,
      x: 420,
      y: 260,
      width: 320,
      height: 180,
    };
    const raw = JSON.parse(JSON.stringify(tightClip));
    const restored = fromRustClip(raw);
    expect(restored.conform).toBeUndefined();
    expect(resolveClipVisualBounds(restored, 1920, 1080)).toEqual({
      x: 420,
      y: 260,
      width: 320,
      height: 180,
    });

    // Legacy full-frame drawing clip is also tightened on load
    const legacyRaw = JSON.parse(JSON.stringify(drawingClip));
    const legacyRestored = fromRustClip(legacyRaw);
    expect(legacyRestored.width).toBeLessThan(1920);
    expect(legacyRestored.height).toBeLessThan(1080);
  });
});
