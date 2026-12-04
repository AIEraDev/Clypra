import { describe, expect, it } from "vitest";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import { buildDragPreviewRequest } from "../dragPreviewDemand";

const request = {
  contractVersion: 1,
  requestId: "frame-1",
  frameTime: { frameIndex: 0, ticks: 0, timescale: 1_000_000 },
  project: {
    schemaVersion: 1,
    projectRevision: "project:1",
    frameRate: 30,
    canvasWidth: 1920,
    canvasHeight: 1080,
    clearColor: [0, 0, 0, 1] as [number, number, number, number],
    videoLayers: [],
    rasterLayers: [
      {
        layerId: "title",
        assetId: "native-text:title:asset",
        rgba: undefined,
        width: 320,
        height: 80,
        displayWidth: 320,
        displayHeight: 80,
        x: 400,
        y: 260,
        rotation: 0,
        opacity: 1,
        zIndex: 2,
        blendMode: "normal",
        isText: true,
      },
    ],
    textLayers: [],
  },
  outputWidth: 1920,
  outputHeight: 1080,
  quality: "full" as const,
  colorPolicy: {
    version: 1,
    workingSpace: "linear-rec709",
    outputFormat: "rgba8Srgb",
    toneMapHdrToSdr: true,
    displayProfile: "srgb-reference",
  },
  renderGraphVersion: 1,
} satisfies NativeFrameRequest;

describe("drag preview native demand", () => {
  it("updates only compositor geometry while preserving the raster asset", () => {
    const next = buildDragPreviewRequest(
      request,
      "title",
      { x: 400, y: 260, width: 320, height: 80, rotation: 0 },
      {
        x: 500,
        y: 300,
        width: 640,
        height: 160,
        rotation: 12,
      },
      "drag-1",
      7,
    );

    expect(next).not.toBeNull();
    expect(next?.requestId).toBe("drag-1");
    expect(next?.mode).toBe("frameStep");
    expect(next?.isScrubbing).toBe(false);
    expect(next?.project.rasterLayers).toEqual([
      expect.objectContaining({
        layerId: "title",
        assetId: "native-text:title:asset",
        width: 320,
        height: 80,
        x: 500,
        y: 300,
        displayWidth: 640,
        displayHeight: 160,
        rotation: 12,
      }),
    ]);
  });

  it("keeps a rotated text raster aligned to the resized layout pivot", () => {
    const rotatedRequest = {
      ...request,
      project: {
        ...request.project,
        rasterLayers: [{
          ...request.project.rasterLayers[0],
          // The draw quad is already rotated 90 degrees around the layout
          // pivot (200,150). Its unrotated center is 20x10 from that pivot.
          x: 140,
          y: 150,
          displayWidth: 100,
          displayHeight: 40,
          rotation: 90,
        }],
      },
    } satisfies NativeFrameRequest;

    const next = buildDragPreviewRequest(
      rotatedRequest,
      "title",
      { x: 100, y: 100, width: 200, height: 100, rotation: 90 },
      { x: 100, y: 100, width: 300, height: 150, rotation: 90 },
      "drag-rotated",
      9,
    );

    expect(next?.project.rasterLayers?.[0]).toEqual(expect.objectContaining({
      x: 160,
      y: 175,
      displayWidth: 150,
      displayHeight: 60,
      rotation: 90,
    }));
  });

  it("does not use the compact path for non-raster resize", () => {
    const sdfRequest = {
      ...request,
      project: { ...request.project, rasterLayers: [], textLayers: [{
        layerId: "title",
        text: "Title",
        fontId: "Inter",
        fontSize: 48,
        fontWeight: "400",
        fontStyle: "normal",
        letterSpacing: 0,
        lineHeight: 1.2,
        color: [1, 1, 1, 1] as [number, number, number, number],
        textAlign: "center",
        verticalAlign: "middle",
        x: 400,
        y: 260,
        boxWidth: 320,
        boxHeight: 80,
        rotation: 0,
        opacity: 1,
        zIndex: 2,
        blendMode: "normal",
      }] },
    } satisfies NativeFrameRequest;

    expect(buildDragPreviewRequest(
      sdfRequest,
      "title",
      { x: 400, y: 260, width: 320, height: 80, rotation: 0 },
      { x: 400, y: 260, width: 640, height: 160, rotation: 0 },
      "drag-2",
      8,
    )).toBeNull();
  });
});

  it("keeps the native selection raster visible and maps it to live geometry", () => {
    const withSelectionOverlay = {
      ...request,
      project: {
        ...request.project,
        rasterLayers: [
          ...request.project.rasterLayers,
          {
            layerId: "native-editor-overlay",
            assetId: "native-editor-overlay:old",
            width: 1920,
            height: 1080,
            displayWidth: 1920,
            displayHeight: 1080,
            x: 0,
            y: 0,
            rotation: 0,
            opacity: 1,
            zIndex: 10000,
            blendMode: "normal",
          },
        ],
      },
    } satisfies NativeFrameRequest;

    const next = buildDragPreviewRequest(
      withSelectionOverlay,
      "title",
      { x: 400, y: 260, width: 320, height: 80, rotation: 0 },
      { x: 500, y: 300, width: 640, height: 160, rotation: 0 },
      "drag-selection-overlay",
      10,
    );

    expect(next?.project.rasterLayers).toEqual([
      expect.objectContaining({
        layerId: "title",
        x: 500,
        y: 300,
        displayWidth: 640,
        displayHeight: 160,
      }),
      expect.objectContaining({
        layerId: "native-editor-overlay",
        assetId: "native-editor-overlay:old",
        x: -300,
        y: -220,
        displayWidth: 3840,
        displayHeight: 2160,
        rotation: 0,
      }),
    ]);
  });

  it("emits pinned vertical and horizontal snap guide quads during drag when activeGuides is present and clears when absent", () => {
    const snapped = buildDragPreviewRequest(
      request,
      "title",
      { x: 400, y: 260, width: 320, height: 80, rotation: 0 },
      { x: 500, y: 500, width: 320, height: 80, rotation: 0 },
      "drag-with-guides",
      11,
      {
        activeGuides: {
          snappedX: true,
          snappedY: true,
          snappedLeft: true,
          snappedRight: false,
          snappedTop: false,
          snappedBottom: false,
          snapGuideX: 300,
          snapGuideY: 540,
        },
        guidePixelReady: true,
        previewScale: 0.5,
      },
    );

    const guides = (snapped?.project.rasterLayers ?? []).filter((layer) =>
      layer.layerId?.startsWith("native-editor-guide-"),
    );
    expect(guides).toHaveLength(2);
    expect(guides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          assetId: "native-editor-guide-pixel",
          y: 0,
          displayHeight: 1080,
          zIndex: 10001,
        }),
        expect.objectContaining({
          assetId: "native-editor-guide-pixel",
          x: 0,
          displayWidth: 1920,
          zIndex: 10001,
        }),
      ]),
    );
    const vGuide = guides.find((g) => g.displayHeight === 1080)!;
    const hGuide = guides.find((g) => g.displayWidth === 1920)!;
    expect(vGuide.x + (vGuide.displayWidth ?? 0) / 2).toBeCloseTo(300, 1);
    expect(hGuide.y + (hGuide.displayHeight ?? 0) / 2).toBeCloseTo(540, 1);

    const unsnapped = buildDragPreviewRequest(
      snapped!,
      "title",
      { x: 400, y: 260, width: 320, height: 80, rotation: 0 },
      { x: 520, y: 520, width: 320, height: 80, rotation: 0 },
      "drag-without-guides",
      12,
      { activeGuides: null, guidePixelReady: true, previewScale: 0.5 },
    );
    expect(
      (unsnapped?.project.rasterLayers ?? []).filter((layer) =>
        layer.layerId?.startsWith("native-editor-guide-"),
      ),
    ).toHaveLength(0);
  });
