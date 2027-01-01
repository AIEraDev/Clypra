import { describe, it, expect, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://localhost/${path}`,
  invoke: vi.fn(),
}));

import { evaluateTimelineScene } from "../evaluator";
import {
  buildNativeVideoProjectRequest,
  resolveEffectiveTextBackdrop,
} from "@/components/editor/preview/nativeVideoPreview";
import type { Clip, MediaAsset, Project, TextClip, Track } from "@/types";

const project: Project = {
  id: "backdrop-test-project",
  name: "Backdrop Test Project",
  createdAt: Date.now(),
  updatedAt: Date.now(),
  aspectRatio: "16:9",
  canvasWidth: 1920,
  canvasHeight: 1080,
  frameRate: 30,
  duration: 10,
};

const tracks: Track[] = [
  {
    id: "track-text",
    type: "text",
    name: "Text",
    muted: false,
    locked: false,
    visible: true,
    height: 56,
  },
  {
    id: "track-video",
    type: "video",
    name: "Video",
    muted: false,
    locked: false,
    visible: true,
    height: 56,
  },
];

const assets: MediaAsset[] = [
  {
    id: "asset-video-1",
    name: "interview.mp4",
    type: "video",
    path: "/tmp/interview.mp4",
    duration: 10,
    width: 1920,
    height: 1080,
    frameRate: 30,
    size: 1024,
  } as MediaAsset,
];

const videoClip: Clip = {
  id: "clip-video-1",
  kind: "video",
  trackId: "track-video",
  mediaId: "asset-video-1",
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
};

const makeTextClip = (id: string, overrides: Partial<TextClip> = {}): TextClip => ({
  id,
  kind: "text",
  trackId: "track-text",
  mediaId: "",
  startTime: 0,
  duration: 5,
  trimIn: 0,
  trimOut: 5,
  x: 560,
  y: 440,
  width: 800,
  height: 120,
  opacity: 1,
  rotation: 0,
  text: "Interview Quote",
  fontSize: 48,
  fontFamily: "Inter",
  color: "#ffffff",
  align: "center",
  valign: "middle",
  lineHeight: 1.2,
  paddingX: 16,
  paddingY: 16,
  ...overrides,
});

describe("Task 5: Full-frame video backdrop (dim & blur) behind text", () => {
  it("leaves legacy scenes without backdrop unchanged", () => {
    const scene = evaluateTimelineScene(
      1.0,
      [videoClip, makeTextClip("t1")],
      tracks,
      assets,
      project, [],
    );
    const textLayers = scene.visualLayers.filter((l) => l.layerType === "text");
    expect(resolveEffectiveTextBackdrop(textLayers as any)).toBeNull();
  });

  it("uses strongest-wins stacking when multiple text layers have backdrops", () => {
    const t1 = makeTextClip("t1", { backdrop: { dim: 0.35, blur: 6, scope: "full-frame" } });
    const t2 = makeTextClip("t2", { backdrop: { dim: 0.65, blur: 14, scope: "full-frame" } });
    const scene = evaluateTimelineScene(1.0, [videoClip, t1, t2], tracks, assets, project, []);
    const textLayers = scene.visualLayers.filter((l) => l.layerType === "text") as any[];

    const effective = resolveEffectiveTextBackdrop(textLayers);
    expect(effective).not.toBeNull();
    expect(effective!.dim).toBeCloseTo(0.65, 5);
    expect(effective!.blur).toBeCloseTo(14, 5);
  });

  it("applies backdrop blur to video below text and injects full-frame dim scrim before text rasters", () => {
    const t1 = makeTextClip("t1", { backdrop: { dim: 0.45, blur: 10, scope: "full-frame" } });
    const scene = evaluateTimelineScene(1.0, [videoClip, t1], tracks, assets, project, []);

    const request = buildNativeVideoProjectRequest(scene, [
      {
        layerId: "t1",
        assetId: "native-text:t1",
        width: 800,
        height: 120,
        x: 560,
        y: 440,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        blendMode: "normal",
        isText: true,
      },
    ]);

    expect(request).not.toBeNull();
    // Video layer behind text gets backdrop blur
    expect(request!.layers[0].colorGrade?.blurStrength).toBe(1);
    expect(request!.layers[0].colorGrade?.blurRadius).toBeCloseTo(10, 5);

    // Dim scrim is injected immediately before the text raster layer
    const rasters = request!.rasterLayers!;
    expect(rasters.length).toBe(2);
    expect(rasters[0].assetId).toBe("native-backdrop:dim");
    expect(Array.isArray(rasters[0].rgba)).toBe(true);
    expect(rasters[0].rgba).toEqual([0, 0, 0, 255]);
    expect(rasters[0].opacity).toBeCloseTo(0.45, 5);
    expect(rasters[0].displayWidth).toBe(1920);
    expect(rasters[0].displayHeight).toBe(1080);
    expect(rasters[1].isText).toBe(true);
    expect(rasters[1].colorGrade).toBeUndefined();
  });
});
