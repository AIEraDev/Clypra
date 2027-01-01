import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvaluatedScene } from "@/core/evaluation/types";
import { createIntroPopV1Template, solveKineticChoreography, KINETIC_TICKS_PER_SECOND } from "@clypra-studio/engine";
import { buildNativeImageAssetId } from "@/core/render/nativeRasterAssetIds";

const mocks = vi.hoisted(() => ({
  register: vi.fn().mockResolvedValue(undefined),
  registerImage: vi.fn().mockResolvedValue(undefined),
  invoke: vi.fn(),
  rasterizeText: vi.fn(),
  textKey: vi.fn(() => "caption-key"),
}));

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
  registerNativeImageAsset: mocks.registerImage,
  registerNativeRasterAsset: mocks.register,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}));

vi.mock("@/components/editor/preview/nativeTextPreview", () => ({
  buildNativeTextRasterKey: mocks.textKey,
  rasterizeTextLayerForNative: mocks.rasterizeText,
}));

vi.mock("@/components/editor/preview/nativeStickerPreview", () => ({
  NativeAnimatedStickerRenderer: class {
    render = vi.fn().mockResolvedValue(null);
    dispose = vi.fn();
  },
}));

import { NativeRasterBridge } from "../nativeRasterBridge";

describe("NativeRasterBridge", () => {
  beforeEach(() => {
    mocks.register.mockClear();
    mocks.registerImage.mockReset();
    mocks.registerImage.mockResolvedValue(undefined);
    mocks.invoke.mockReset();
    mocks.rasterizeText.mockReset();
    mocks.textKey.mockClear();
  });

  it("registers text layers as Studio-engine rasters for native composition", async () => {
    // Layer logical (unscaled base) dims equal texture dims: scale=1, displayWidth=texW
    // x = layer.x + (layerW - displayW)/2 = 10 + (1 - 1)/2 = 10
    const scene = {
      visualLayers: [{ layerType: "text", layerId: "title", x: 10, y: 20, width: 1, height: 1 }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    mocks.rasterizeText.mockResolvedValue({
      assetId: "native-text:title:hash",
      rgba: [255, 255, 255, 255],
      width: 1,
      height: 1,
      x: 10,
      y: 20,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      blendMode: "normal",
      isText: true,
    });
    const bridge = new NativeRasterBridge();

    const rasters = await bridge.rasterize(scene, { frameKey: 0 });
    expect(rasters).toEqual([{
      assetId: "native-text:title:hash",
      width: 1,
      height: 1,
      displayWidth: 1,
      displayHeight: 1,
      x: 10,
      y: 20,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      blendMode: "normal",
      isText: true,
    }]);
    expect(mocks.register).toHaveBeenCalledWith(expect.objectContaining({
      assetId: "native-text:title:hash",
      rgba: [255, 255, 255, 255],
    }));
    bridge.dispose();
  });

  it("keeps a caption attached to its clip when the user moves the clip", async () => {
    mocks.rasterizeText.mockResolvedValue({
      assetId: "native-caption:caption-layout:hash",
      rgba: [255, 255, 255, 255],
      width: 80,
      height: 30,
      x: 150,
      y: 350,
      rotation: 0,
      opacity: 1,
      zIndex: 1,
      blendMode: "normal",
      isText: true,
      positionMode: "absolute",
      bleedX: 50,
      bleedY: 150,
    });
    const scene = {
      visualLayers: [{
        layerType: "text",
        layerId: "caption-layout",
        clipId: "caption-layout",
        clipKind: "text",
        textRole: "caption",
        captionCue: {
          id: "cue-1",
          words: [{ id: "word-1", text: "Hello", startMs: 0, endMs: 300 }],
          text: "Hello",
          startMs: 0,
          endMs: 300,
        },
        templateId: "fire-orange",
        text: "Hello",
        x: 100,
        y: 200,
        width: 300,
        height: 80,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        blendMode: "normal",
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    const bridge = new NativeRasterBridge();

    await bridge.rasterize(scene, {
      frameKey: 0,
      phase: "visible-playback",
      nonBlockingText: true,
    });
    await vi.waitFor(() => expect(mocks.register).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));

    const reused = await bridge.rasterize(scene, {
      frameKey: 1,
      phase: "visible-playback",
      nonBlockingText: true,
    });
    expect(reused[0]).toMatchObject({
      x: 150,
      y: 350,
      displayWidth: 80,
      displayHeight: 30,
    });

    const movedScene = {
      ...scene,
      visualLayers: [{
        ...scene.visualLayers[0],
        x: 140,
        y: 240,
      }],
    } as unknown as EvaluatedScene;
    const moved = await bridge.rasterize(movedScene, {
      frameKey: 2,
      phase: "visible-playback",
      nonBlockingText: true,
    });
    expect(moved[0]).toMatchObject({
      x: 190,
      y: 390,
      displayWidth: 80,
      displayHeight: 30,
    });
    expect(mocks.rasterizeText).toHaveBeenCalledTimes(1);
    bridge.dispose();
  });

  it.each([true, false])("rasterizes retained kinetic caption beats with dev flag %s", async (flag) => {
    (globalThis as any).__CLYPRA_KINETIC_V1 = flag;
    const artifact = createIntroPopV1Template();
    const plan = solveKineticChoreography(artifact.document.choreography!, {
      text: "User supplied kinetic copy",
      targetDurationTicks: 5 * KINETIC_TICKS_PER_SECOND,
      canvasWidth: 1920,
      canvasHeight: 1080,
      fps: 30,
    }, { templateId: artifact.metadata.id });
    mocks.rasterizeText.mockImplementation(async (layer: any) => ({
      assetId: `native-text:${layer.layerId}`,
      rgba: [255, 255, 255, 255],
      width: 64,
      height: 32,
      x: 0,
      y: 0,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      blendMode: "normal",
      isText: true,
    }));
    const bridge = new NativeRasterBridge();
    const retained = await bridge.rasterize({
      visualLayers: [{
        layerType: "text", layerId: "kinetic", clipKind: "text-template", textRole: "caption",
        text: "User supplied kinetic copy", width: 500, height: 100,
        x: 0, y: 0, opacity: 1, zIndex: 1, time: 8.2, clipStartTime: 8,
        captionCue: { id: "original", text: "Original caption", words: [], startMs: 0, endMs: 5000 },
        templateSnapshot: artifact, templateControlValues: {}, resolvedChoreography: plan,
      }],
      metadata: { canvasWidth: 1080, canvasHeight: 1920 },
    } as unknown as EvaluatedScene, { frameKey: 0 });
    expect(retained.length).toBeGreaterThan(0);
    expect(retained.some((snapshot) => snapshot.layerId?.startsWith("kinetic:"))).toBe(flag);
    if (flag) {
      expect(bridge.getTextVisualSnapshot("kinetic")).toMatchObject({
        selectionBoundsTight: true,
      });
      expect(bridge.getTextVisualSnapshot("kinetic")?.displayWidth).toBeGreaterThan(0);
    }
    expect(mocks.rasterizeText).toHaveBeenCalled();
    for (const [layer] of mocks.rasterizeText.mock.calls) {
      if (flag) {
        expect(layer.clipKind).toBe("text");
        expect(layer.templateSnapshot).toBeUndefined();
        expect(layer.captionCue).toBeUndefined();
        expect(layer.captionPreset).toBeUndefined();
        expect(layer.fontSize).toBe(Math.max(12, Math.round(plan.beats[0].style.fontSizeFractionOfHeight * 1920)));
        expect(layer.text).not.toContain("STOP SCROLLING");
      } else {
        expect(layer.clipKind).toBe("text-template");
        expect(layer.captionCue?.id).toBe("original");
      }
    }
    bridge.dispose();
    delete (globalThis as any).__CLYPRA_KINETIC_V1;
  });

  it("registers the authoritative baked matte as a native mask", async () => {
    mocks.invoke.mockResolvedValueOnce({
      timestampUs: 500000,
      width: 2,
      height: 1,
      r8Data: [255, 128],
    });
    const scene = {
      visualLayers: [{
        layerType: "media",
        layerId: "video-1:subject-cutout",
        clipId: "video-1",
        mediaId: "asset-1",
        mediaType: "video",
        sourcePath: "/Users/test/video.mp4",
        sourceTime: 0.5,
        width: 1920,
        height: 1080,
        x: 0,
        y: 0,
        rotation: 0,
        opacity: 1,
        zIndex: 10,
        blendMode: "normal",
        effects: [{
          effectId: "fx-body-cutout-video-1",
          renderer: "body_cutout",
          intensity: 1,
          parameters: {
            matteSourceClipId: "video-1",
            matteArtifact: { status: "ready", clipHash: "matte-hash" },
          },
        }],
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    const bridge = new NativeRasterBridge();

    const rasters = await bridge.rasterize(scene, {
      frameKey: 15,
      phase: "export",
      requireSubjectMattes: true,
    });

    expect(mocks.invoke).toHaveBeenCalledWith("clymatte_read_frame", expect.objectContaining({
      clipId: "video-1",
      clipHash: "matte-hash",
      timestampUs: 500000,
    }));
    expect(rasters).toContainEqual(expect.objectContaining({
      assetId: "video-1:subject-cutout_fx-body-cutout-video-1:matte:matte-hash:500000",
      width: 2,
      height: 1,
      isMask: true,
    }));
    const registeredMask = mocks.register.mock.calls[0]?.[0] as {
      isMask?: boolean;
      rgba?: Uint8ClampedArray;
    };
    expect(registeredMask.isMask).toBe(true);
    expect(Array.from(registeredMask.rgba ?? [])).toEqual([
      255, 255, 255, 255, 255, 255, 255, 128,
    ]);
    bridge.dispose();
  });

  it("resolves .clymatte for body_glow in export and blocks unbaked or uncovered ranges", async () => {
    mocks.invoke.mockResolvedValue({
      width: 2,
      height: 1,
      timestampUs: 500000,
      r8Data: new Uint8Array([255, 180]),
    });
    const bakedScene = {
      visualLayers: [{
        layerType: "media",
        layerId: "video-glow",
        clipId: "video-glow",
        mediaType: "video",
        sourceTime: 0.5,
        width: 1920,
        height: 1080,
        x: 0,
        y: 0,
        rotation: 0,
        opacity: 1,
        zIndex: 0,
        blendMode: "normal",
        effects: [{
          effectId: "fx-body-glow-video-glow",
          renderer: "body_glow",
          intensity: 0.8,
          parameters: {
            matteSourceClipId: "video-glow",
            matteArtifact: { status: "ready", clipHash: "glow-hash", startUs: 0, endUs: 2_000_000 },
          },
        }],
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;

    const bridge = new NativeRasterBridge();
    const rasters = await bridge.rasterize(bakedScene, {
      frameKey: 15,
      phase: "export",
      requireSubjectMattes: true,
    });
    expect(rasters).toContainEqual(expect.objectContaining({
      assetId: "video-glow_fx-body-glow-video-glow:matte:glow-hash:500000",
      isMask: true,
    }));

    const unbakedScene = {
      visualLayers: [{
        ...(bakedScene.visualLayers[0] as object),
        effects: [{
          effectId: "fx-body-glow-video-glow",
          renderer: "body_glow",
          intensity: 0.8,
          parameters: {},
        }],
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    await expect(bridge.rasterize(unbakedScene, {
      frameKey: 15,
      phase: "export",
      requireSubjectMattes: true,
    })).rejects.toThrow(/requires a baked subject matte/i);

    const uncoveredScene = {
      visualLayers: [{
        ...(bakedScene.visualLayers[0] as object),
        sourceTime: 3.0,
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    await expect(bridge.rasterize(uncoveredScene, {
      frameKey: 90,
      phase: "export",
      requireSubjectMattes: true,
    })).rejects.toThrow(/does not cover/i);
    bridge.dispose();
  });


  it("registers still images through the native-owned alpha raster cache", async () => {
    const scene = {
      visualLayers: [{
        layerType: "media",
        layerId: "logo",
        mediaType: "image",
        sourcePath: "/Users/test/logo.png",
        width: 2,
        height: 2,
        x: 12,
        y: 24,
        rotation: 0,
        opacity: 1,
        zIndex: 4,
        blendMode: "normal",
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    const bridge = new NativeRasterBridge();

    const rasters = await bridge.rasterize(scene, { frameKey: 0 });
    const movedRasters = await bridge.rasterize({
      ...scene,
      visualLayers: [{ ...(scene.visualLayers[0] as object), x: 80, y: 96 }],
    } as unknown as EvaluatedScene, { frameKey: 1 });

    expect(mocks.registerImage).toHaveBeenCalledWith({
      assetId: buildNativeImageAssetId("/Users/test/logo.png", 2, 2),
      sourcePath: "/Users/test/logo.png",
      width: 2,
      height: 2,
    });
    expect(mocks.registerImage).toHaveBeenCalledTimes(1);
    expect(rasters).toEqual([{
      assetId: buildNativeImageAssetId("/Users/test/logo.png", 2, 2),
      width: 2,
      height: 2,
      x: 12,
      y: 24,
      rotation: 0,
      opacity: 1,
      zIndex: 4,
      blendMode: "normal",
      isText: false,
    }]);
    expect(movedRasters[0]).toMatchObject({ x: 80, y: 96 });
    expect(mocks.register).not.toHaveBeenCalledWith(expect.objectContaining({ rgba: expect.anything() }));
    await expect(bridge.reregister(rasters)).resolves.toBe(true);
    expect(mocks.registerImage).toHaveBeenCalledTimes(2);
    bridge.dispose();
  });

  it("keeps the source texture stable while transform placement changes", async () => {
    const scene = {
      visualLayers: [{
        layerType: "media",
        layerId: "logo",
        mediaType: "image",
        sourcePath: "/Users/test/logo.png",
        sourceWidth: 1920,
        sourceHeight: 1080,
        width: 640,
        height: 360,
        x: 12,
        y: 24,
        rotation: 0,
        opacity: 1,
        zIndex: 4,
        blendMode: "normal",
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    const bridge = new NativeRasterBridge();

    const first = await bridge.rasterize(scene, { frameKey: 0 });
    const resized = await bridge.rasterize({
      ...scene,
      visualLayers: [{ ...(scene.visualLayers[0] as object), width: 320, height: 180 }],
    } as unknown as EvaluatedScene, { frameKey: 1 });

    expect(mocks.registerImage).toHaveBeenCalledTimes(1);
    expect(mocks.registerImage).toHaveBeenCalledWith({
      assetId: buildNativeImageAssetId("/Users/test/logo.png", 1920, 1080),
      sourcePath: "/Users/test/logo.png",
      width: 1920,
      height: 1080,
    });
    expect(first[0]).toMatchObject({ width: 1920, height: 1080, displayWidth: 640, displayHeight: 360 });
    expect(resized[0]).toMatchObject({ width: 1920, height: 1080, displayWidth: 320, displayHeight: 180 });
    bridge.dispose();
  });

  it("keeps animated playback text preparation latest-only", async () => {
    let resolveFirst!: (asset: object) => void;
    let resolveLatest!: (asset: object) => void;
    const first = new Promise<object>((resolve) => { resolveFirst = resolve; });
    const latest = new Promise<object>((resolve) => { resolveLatest = resolve; });
    mocks.textKey.mockImplementation((layer?: { time?: number }) => `caption-${layer?.time}`);
    mocks.rasterizeText
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(latest);
    const scene = {
      visualLayers: [{ layerType: "text", layerId: "title", time: 0 }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    const bridge = new NativeRasterBridge();

    await bridge.rasterize(scene, { frameKey: 0, phase: "visible-playback", nonBlockingText: true });
    await bridge.rasterize({
      ...scene,
      visualLayers: [{ ...(scene.visualLayers[0] as object), time: 1 }],
    } as unknown as EvaluatedScene, { frameKey: 1, phase: "visible-playback", nonBlockingText: true });
    await bridge.rasterize({
      ...scene,
      visualLayers: [{ ...(scene.visualLayers[0] as object), time: 2 }],
    } as unknown as EvaluatedScene, { frameKey: 2, phase: "visible-playback", nonBlockingText: true });

    expect(mocks.rasterizeText).toHaveBeenCalledTimes(1);
    resolveFirst({
      assetId: "native-text:title:0", rgba: [255, 255, 255, 255], width: 1, height: 1,
      x: 0, y: 0, rotation: 0, opacity: 1, zIndex: 0, blendMode: "normal", isText: true,
    });
    // Playback preparation intentionally leaves a small cooldown after an
    // expensive worker job, so it cannot monopolize an integrated GPU.
    await new Promise((resolve) => setTimeout(resolve, 120));

    expect(mocks.rasterizeText).toHaveBeenCalledTimes(2);
    expect((mocks.rasterizeText.mock.calls[1]?.[0] as { time?: number }).time).toBe(2);
    resolveLatest({
      assetId: "native-text:title:2", rgba: [255, 255, 255, 255], width: 1, height: 1,
      x: 0, y: 0, rotation: 0, opacity: 1, zIndex: 0, blendMode: "normal", isText: true,
    });
    bridge.dispose();
  });

  it("keeps timeline text prefetch on the non-blocking playback path", async () => {
    let resolveRaster!: (asset: object) => void;
    mocks.rasterizeText.mockReturnValue(
      new Promise<object>((resolve) => {
        resolveRaster = resolve;
      }),
    );
    const scene = {
      visualLayers: [{ layerType: "text", layerId: "upcoming-title" }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    const bridge = new NativeRasterBridge();

    await bridge.prewarmTextAssets(scene, "text-prefetch");
    expect(mocks.rasterizeText).toHaveBeenCalledTimes(1);

    resolveRaster({
      assetId: "native-text:upcoming-title:hash",
      rgba: [255, 255, 255, 255],
      width: 1,
      height: 1,
      x: 0,
      y: 0,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      blendMode: "normal",
      isText: true,
    });
    bridge.dispose();
  });

  it("updates text placement during non-blocking playback without freezing at pause coordinates", async () => {
    // Layer logical dims (unscaled base): width=280, height=70
    // Texture dims include bleed: texW = 280 + 2*10 = 300, texH = 70 + 2*5 = 80
    // Scale=1 (no animation), so displayWidth=300, displayHeight=80
    // x = layer.x + (layerW - displayW)/2 = layer.x + (280 - 300)/2 = layer.x - 10 (= layer.x - bleedX)
    const scene = {
      visualLayers: [{
        layerType: "text",
        layerId: "synced-title",
        text: "Sync me",
        x: 100,
        y: 200,
        width: 280,
        height: 70,
        rotation: 0,
        opacity: 1,
        zIndex: 5,
        blendMode: "normal",
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;

    mocks.rasterizeText.mockResolvedValue({
      assetId: "native-text:synced-title:v1",
      rgba: [255, 255, 255, 255],
      width: 300,
      height: 80,
      x: 100,
      y: 200,
      rotation: 0,
      opacity: 1,
      zIndex: 5,
      blendMode: "normal",
      isText: true,
      bleedX: 10,
      bleedY: 5,
      positionMode: "centered",
    });

    const bridge = new NativeRasterBridge();

    // 1. First render at pause (blocking mode): rasterizes text and stores snapshot
    const pauseRasters = await bridge.rasterize(scene, { frameKey: 0, phase: "interactive-preview", nonBlockingText: false });
    expect(pauseRasters).toHaveLength(1);
    expect(pauseRasters[0]).toMatchObject({
      assetId: "native-text:synced-title:v1",
      x: 90, // 100 + (280 - 300)/2 = 100 - 10 = 90 (same as old layer.x - bleedX)
      y: 195, // 200 + (70 - 80)/2 = 200 - 5 = 195
      opacity: 1,
      zIndex: 5,
    });

    // 2. Playback starts (non-blocking mode): text moves across timeline frames
    const playingSceneFrame1 = {
      ...scene,
      visualLayers: [{
        ...(scene.visualLayers[0] as object),
        x: 150,
        y: 250,
        opacity: 0.8,
        rotation: 15,
      }],
    } as unknown as EvaluatedScene;

    const playbackRasters1 = await bridge.rasterize(playingSceneFrame1, {
      frameKey: 1,
      phase: "visible-playback",
      nonBlockingText: true,
    });

    expect(playbackRasters1).toHaveLength(1);
    expect(playbackRasters1[0]).toMatchObject({
      assetId: "native-text:synced-title:v1",
      x: 140, // 150 + (280 - 300)/2 = 150 - 10 = 140 (live position updated!)
      y: 245, // 250 + (70 - 80)/2 = 250 - 5 = 245 (live position updated!)
      opacity: 0.8,
      rotation: 15,
      zIndex: 5,
    });

    // 3. Playback advances further
    const playingSceneFrame2 = {
      ...scene,
      visualLayers: [{
        ...(scene.visualLayers[0] as object),
        x: 200,
        y: 300,
        opacity: 0.5,
      }],
    } as unknown as EvaluatedScene;

    const playbackRasters2 = await bridge.rasterize(playingSceneFrame2, {
      frameKey: 2,
      phase: "visible-playback",
      nonBlockingText: true,
    });

    expect(playbackRasters2[0]).toMatchObject({
      x: 190, // 200 + (280 - 300)/2 = 200 - 10 = 190
      y: 295, // 300 + (70 - 80)/2 = 300 - 5 = 295
      opacity: 0.5,
    });

    bridge.dispose();
  });


  it("handles absolute position mode during non-blocking playback", async () => {
    const scene = {
      visualLayers: [{
        layerType: "text",
        layerId: "abs-title",
        text: "Absolute text",
        x: 50,
        y: 60,
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;

    mocks.rasterizeText.mockResolvedValue({
      assetId: "native-text:abs-title:v1",
      rgba: [255, 255, 255, 255],
      width: 200,
      height: 50,
      x: 50,
      y: 60,
      rotation: 0,
      opacity: 1,
      zIndex: 1,
      blendMode: "normal",
      isText: true,
      bleedX: 15,
      bleedY: 15,
      positionMode: "absolute",
    });

    const bridge = new NativeRasterBridge();

    // Initial render at pause
    const initialRasters = await bridge.rasterize(scene, { frameKey: 0 });
    expect(initialRasters[0].x).toBe(50); // no bleed subtraction in absolute mode

    // Non-blocking playback render
    const playbackRasters = await bridge.rasterize(scene, {
      frameKey: 1,
      phase: "visible-playback",
      nonBlockingText: true,
    });
    expect(playbackRasters[0].x).toBe(50);

    bridge.dispose();
  });

  it("updates plain text position in absolute mode when moved instead of locking to previous coordinates", async () => {
    const scene = {
      visualLayers: [{
        layerType: "text",
        layerId: "plain-text-moved",
        text: "Moving plain text",
        x: 100,
        y: 120,
        width: 300,
        height: 60,
      }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;

    mocks.rasterizeText.mockResolvedValue({
      assetId: "native-text:plain-text-moved:v1",
      rgba: [255, 255, 255, 255],
      width: 300,
      height: 60,
      x: 100,
      y: 120,
      rotation: 0,
      opacity: 1,
      zIndex: 1,
      blendMode: "normal",
      isText: true,
      bleedX: 5,
      bleedY: 3,
      positionMode: "absolute",
      expandedPointText: true,
    });

    const bridge = new NativeRasterBridge();

    // 1. Initial render at pause
    const initialRasters = await bridge.rasterize(scene, { frameKey: 0, phase: "interactive-preview" });
    expect(initialRasters[0].x).toBe(105); // 100 + bleedX(5)
    expect(initialRasters[0].y).toBe(123); // 120 + bleedY(3)

    // 2. User moves plain text to new position (x: 250, y: 350)
    const movedScene = {
      ...scene,
      visualLayers: [{
        ...(scene.visualLayers[0] as object),
        x: 250,
        y: 350,
      }],
    } as unknown as EvaluatedScene;

    const movedRasters = await bridge.rasterize(movedScene, {
      frameKey: 1,
      phase: "interactive-preview",
      nonBlockingText: false,
    });

    // Must follow new layer.x (250 + 5 = 255) and layer.y (350 + 3 = 353), NOT stay at 105 / 123!
    expect(movedRasters[0].x).toBe(255);
    expect(movedRasters[0].y).toBe(353);

    // 3. Playback / non-blocking move
    const playbackMovedScene = {
      ...scene,
      visualLayers: [{
        ...(scene.visualLayers[0] as object),
        x: 400,
        y: 500,
      }],
    } as unknown as EvaluatedScene;

    const playbackMovedRasters = await bridge.rasterize(playbackMovedScene, {
      frameKey: 2,
      phase: "visible-playback",
      nonBlockingText: true,
    });

    expect(playbackMovedRasters[0].x).toBe(405);
    expect(playbackMovedRasters[0].y).toBe(503);

    bridge.dispose();
  });

  it("evict() purges cached assets and layer snapshots so subsequent frames re-rasterize", async () => {
    const scene = {
      visualLayers: [{ layerType: "text", layerId: "title", x: 10, y: 20, width: 1, height: 1 }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    mocks.rasterizeText.mockResolvedValue({
      assetId: "native-text:title:hash-1",
      rgba: [255, 255, 255, 255],
      width: 1,
      height: 1,
      x: 10,
      y: 20,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      blendMode: "normal",
      isText: true,
    });
    const bridge = new NativeRasterBridge();

    const rasters = await bridge.rasterize(scene, { frameKey: 0 });
    expect(rasters[0].assetId).toBe("native-text:title:hash-1");
    expect(bridge.getTextSnapshot("title")).toBeDefined();

    // Evict the asset
    bridge.evict(["native-text:title:hash-1"]);
    expect(bridge.getTextSnapshot("title")).toBeUndefined();

    bridge.dispose();
  });

  it("reregister() re-registers text assets and recovers from textCache", async () => {
    const scene = {
      visualLayers: [{ layerType: "text", layerId: "title", x: 10, y: 20, width: 1, height: 1 }],
      metadata: { canvasWidth: 1920, canvasHeight: 1080 },
    } as unknown as EvaluatedScene;
    mocks.rasterizeText.mockResolvedValue({
      assetId: "native-text:title:hash-2",
      rgba: [255, 255, 255, 255],
      width: 1,
      height: 1,
      x: 10,
      y: 20,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      blendMode: "normal",
      isText: true,
    });
    const bridge = new NativeRasterBridge();

    const rasters = await bridge.rasterize(scene, { frameKey: 0 });
    expect(mocks.register).toHaveBeenCalledTimes(1);

    // Call reregister
    const success = await bridge.reregister(rasters);
    expect(success).toBe(true);
    bridge.dispose();
  });

  it("CLY-BUG-005: reregister() re-registers sticker assets even after fast-path empty-rgba register", async () => {
    const bridge = new NativeRasterBridge();

    // 1. Initial register with full pixels
    const initialStickerAsset = {
      assetId: "sticker:star:frame0",
      rgba: [255, 200, 0, 255],
      width: 100,
      height: 100,
      x: 10,
      y: 20,
      rotation: 0,
      opacity: 1,
      zIndex: 1,
      blendMode: "normal",
      isText: false,
    };
    await (bridge as any).register(initialStickerAsset);
    expect(mocks.register).toHaveBeenCalledTimes(1);

    // 2. Next frame hits cache fast-path with empty rgba
    const fastPathAsset = {
      ...initialStickerAsset,
      rgba: [],
    };
    await (bridge as any).register(fastPathAsset);

    // 3. GPU device recovery calls reregister
    const references = [
      {
        assetId: "sticker:star:frame0",
        width: 100,
        height: 100,
        x: 10,
        y: 20,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        blendMode: "normal",
      },
    ];

    const success = await bridge.reregister(references as any);
    expect(success).toBe(true);
    // mocks.register must be called again with the preserved non-empty RGBA buffer
    expect(mocks.register).toHaveBeenCalledTimes(2);
    expect(mocks.register.mock.calls[1][0].rgba).toEqual([255, 200, 0, 255]);

    bridge.dispose();
  });

  it("keeps baked matte cache valid across frameKey increments and reuses last matte in non-blocking mode", async () => {
    const makeScene = (sourceTime: number) =>
      ({
        visualLayers: [
          {
            layerType: "media",
            layerId: "video-cache:subject-cutout",
            clipId: "video-cache",
            mediaId: "asset-cache",
            mediaType: "video",
            sourcePath: "/Users/test/video.mp4",
            sourceTime,
            width: 1920,
            height: 1080,
            x: 0,
            y: 0,
            rotation: 0,
            opacity: 1,
            zIndex: 10,
            blendMode: "normal",
            effects: [
              {
                effectId: "fx-body-cutout-video-cache",
                renderer: "body_cutout",
                intensity: 1,
                parameters: {
                  matteSourceClipId: "video-cache",
                  matteArtifact: { status: "ready", clipHash: "stable-hash" },
                },
              },
            ],
          },
        ],
        metadata: { canvasWidth: 1920, canvasHeight: 1080 },
      }) as unknown as EvaluatedScene;

    mocks.invoke.mockResolvedValueOnce({
      timestampUs: 500000,
      width: 2,
      height: 1,
      r8Data: [255, 128],
    });

    const bridge = new NativeRasterBridge();
    const first = await bridge.rasterize(makeScene(0.5), { frameKey: 10 });
    expect(first).toHaveLength(1);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.register).toHaveBeenCalledTimes(1);

    // Same timestamp with a new frameKey must hit cache without IPC or re-upload.
    const second = await bridge.rasterize(makeScene(0.5), { frameKey: 99 });
    expect(second).toHaveLength(1);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.register).toHaveBeenCalledTimes(1);

    // Cold timestamp in non-blocking playback mode must return immediately
    // with the last valid matte rather than stalling on IPC.
    let resolveCold!: (value: unknown) => void;
    mocks.invoke.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCold = resolve;
      }),
    );
    const nonBlockingResult = await bridge.rasterize(makeScene(0.6), {
      frameKey: 100,
      nonBlockingSubjectMattes: true,
    });
    expect(nonBlockingResult).toHaveLength(1);
    expect(nonBlockingResult[0]?.assetId).toBe(first[0]?.assetId);

    resolveCold({ timestampUs: 600000, width: 2, height: 1, r8Data: [200, 100] });
    await Promise.resolve();
    bridge.dispose();
  });

  it("forward-prefetches the next 3 baked matte frames during visible playback", async () => {
    const makeScene = (sourceTime: number) =>
      ({
        visualLayers: [
          {
            layerType: "media",
            layerId: "video-pf:subject-cutout",
            clipId: "video-pf",
            mediaId: "asset-pf",
            mediaType: "video",
            sourcePath: "/Users/test/video.mp4",
            sourceTime,
            width: 1920,
            height: 1080,
            x: 0,
            y: 0,
            rotation: 0,
            opacity: 1,
            zIndex: 10,
            blendMode: "normal",
            effects: [
              {
                effectId: "fx-body-cutout-video-pf",
                renderer: "body_cutout",
                intensity: 1,
                parameters: {
                  matteSourceClipId: "video-pf",
                  matteArtifact: { status: "ready", clipHash: "pf-hash" },
                },
              },
            ],
          },
        ],
        metadata: { canvasWidth: 1920, canvasHeight: 1080, frameRate: 30 },
      }) as unknown as EvaluatedScene;

    mocks.invoke.mockImplementation(async (_cmd: string, args: { timestampUs: number }) => ({
      timestampUs: args.timestampUs,
      width: 2,
      height: 1,
      r8Data: [255, 128],
    }));

    const bridge = new NativeRasterBridge();
    await bridge.rasterize(makeScene(1.0), {
      frameKey: 30,
      phase: "visible-playback",
      nonBlockingSubjectMattes: true,
    });
    // Wait for background prefetch promises to settle
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Current frame (1.0s) + 3 prefetched frames (1.0333s, 1.0667s, 1.1s)
    const invokedTimestamps = mocks.invoke.mock.calls.map((c) => c[1].timestampUs);
    expect(invokedTimestamps).toContain(1_000_000);
    expect(invokedTimestamps).toContain(1_033_333);
    expect(invokedTimestamps).toContain(1_066_667);
    expect(invokedTimestamps).toContain(1_100_000);

    // Advancing to frame +1 must hit the exact prefetched GPU snapshot immediately
    const callsBefore = mocks.invoke.mock.calls.length;
    const nextResult = await bridge.rasterize(makeScene(1.0 + 1 / 30), {
      frameKey: 31,
      phase: "visible-playback",
      nonBlockingSubjectMattes: true,
    });
    expect(nextResult).toHaveLength(1);
    expect(nextResult[0]?.assetId).toContain(":matte:pf-hash:1033333");
    // Only the new tail frame (+3 from 31 = 34) is prefetched — frame 31 itself did not re-IPC.
    const newCalls = mocks.invoke.mock.calls.slice(callsBefore).map((c) => c[1].timestampUs);
    expect(newCalls).not.toContain(1_033_333);
    bridge.dispose();
  });
});
