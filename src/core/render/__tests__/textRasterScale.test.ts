import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EvaluatedScene, EvaluatedTextLayer } from "@/core/evaluation/types";

const mockedRasterizeTemplate = vi.fn();
const mockedRasterizeEffect = vi.fn();
const mockedRasterizeMain = vi.fn();

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
  registerNativeImageAsset: vi.fn(async () => {}),
  registerNativeRasterAsset: vi.fn(async () => {}),
  unregisterNativeRasterAsset: vi.fn(async () => {}),
}));

vi.mock("@/core/render/templateRasterizerWorkerClient", () => ({
  TemplateRasterizerWorkerClient: class {
    rasterize = mockedRasterizeTemplate;
    rasterizeEffect = mockedRasterizeEffect;
    rasterizeCaption = vi.fn();
    dispose = vi.fn();
  },
}));

vi.mock("@/components/editor/preview/nativeTextPreview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/editor/preview/nativeTextPreview")>();
  return {
    ...actual,
    rasterizeTextLayerForNative: (...args: unknown[]) => mockedRasterizeMain(...args),
  };
});

import { NativeRasterBridge } from "../nativeRasterBridge";

function makeScene(layer: Partial<EvaluatedTextLayer>): EvaluatedScene {
  const baseLayer: EvaluatedTextLayer = {
    layerId: "text-1",
    clipId: "text-1",
    role: "text",
    clipKind: "text-template",
    zIndex: 1,
    layerType: "text",
    time: 0.5,
    clipStartTime: 0,
    clipDuration: 3,
    x: 200,
    y: 100,
    width: 600,
    height: 150,
    baseWidth: 600,
    baseHeight: 150,
    rotation: 0,
    opacity: 1,
    inTransition: false,
    blendMode: "normal",
    text: "HELLO 4K",
    fontFamily: "Inter Variable",
    fontSize: 72,
    color: "#FFFFFF",
    fontWeight: 700,
    fontStyle: "normal",
    textAlign: "center",
    verticalAlign: "middle",
    lineHeight: 1.2,
    letterSpacing: 0,
    templateId: "test-template",
    ...layer,
  };
  return {
    time: 0.5,
    metadata: {
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: 3,
    } as any,
    visualLayers: [baseLayer],
    audioLayers: [],
    transitions: [],
  } as EvaluatedScene;
}

describe("F1 4K text/template rasterScale forwarding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedRasterizeTemplate.mockImplementation(async (layer, key, _phase, scale = 1) => ({
      layerId: layer.layerId,
      assetId: `asset:${key}`,
      rgba: new Uint8ClampedArray(4),
      width: Math.round(layer.width * scale),
      height: Math.round(layer.height * scale),
      x: layer.x,
      y: layer.y,
      rotation: 0,
      opacity: 1,
      zIndex: layer.zIndex,
      blendMode: "normal",
      isText: true,
      positionMode: "absolute",
      bleedX: 0,
      bleedY: 0,
    }));
    mockedRasterizeMain.mockImplementation(async (layer, opts = {}) => {
      const scale = opts.rasterScale ?? 1;
      return {
        layerId: layer.layerId,
        assetId: `main:${scale}`,
        rgba: new Uint8ClampedArray(4),
        width: Math.round(layer.width * scale),
        height: Math.round(layer.height * scale),
        x: layer.x,
        y: layer.y,
        rotation: 0,
        opacity: 1,
        zIndex: layer.zIndex,
        blendMode: "normal",
        isText: true,
        positionMode: "absolute",
        bleedX: 0,
        bleedY: 0,
      };
    });
  });

  it("forwards rasterScale=2 for text-template, isolates cache keys, and preserves 1080p display bounds", async () => {
    const bridge = new NativeRasterBridge();
    const scene = makeScene({});

    const [snap1x] = await bridge.rasterize(scene, { frameKey: 15, phase: "interactive-preview" });
    const [snap2x] = await bridge.rasterize(scene, { frameKey: 15, phase: "export", rasterScale: 2 });

    expect(mockedRasterizeTemplate).toHaveBeenCalledTimes(2);
    const key1x = mockedRasterizeTemplate.mock.calls[0][1] as string;
    const key2x = mockedRasterizeTemplate.mock.calls[1][1] as string;
    expect(mockedRasterizeTemplate.mock.calls[0][3]).toBe(1);
    expect(mockedRasterizeTemplate.mock.calls[1][3]).toBe(2);
    expect(key2x).toBe(`${key1x}:rs=2.000`);

    // Texture resolution doubles, compositor display dimensions stay in 1080p canvas units.
    expect(snap1x.width).toBe(600);
    expect(snap1x.height).toBe(150);
    expect(snap2x.width).toBe(1200);
    expect(snap2x.height).toBe(300);
    expect(snap2x.displayWidth).toBe(600);
    expect(snap2x.displayHeight).toBe(150);
  });

  it("forwards rasterScale=2 for plain text main-thread rasterization", async () => {
    const bridge = new NativeRasterBridge();
    const scene = makeScene({ clipKind: "text", templateId: undefined });

    const [snap2x] = await bridge.rasterize(scene, { frameKey: 15, phase: "export", rasterScale: 2 });
    expect(mockedRasterizeMain).toHaveBeenCalledTimes(1);
    expect(mockedRasterizeMain.mock.calls[0][1]).toMatchObject({ phase: "export", rasterScale: 2 });
    expect(snap2x.width).toBe(1200);
    expect(snap2x.height).toBe(300);
    expect(snap2x.displayWidth).toBe(600);
    expect(snap2x.displayHeight).toBe(150);
  });

  it("divides non-zero bleed raster dimensions by rasterScale so cropped templates do not double in size", async () => {
    mockedRasterizeTemplate.mockImplementationOnce(async (layer, key, _phase, scale = 1) => ({
      layerId: layer.layerId,
      assetId: `asset:${key}`,
      rgba: new Uint8ClampedArray(4),
      width: Math.round(520 * scale),
      height: Math.round(140 * scale),
      x: layer.x + 12,
      y: layer.y + 8,
      rotation: 0,
      opacity: 1,
      zIndex: layer.zIndex,
      blendMode: "normal",
      isText: true,
      positionMode: "absolute",
      bleedX: 12,
      bleedY: 8,
    }));
    const bridge = new NativeRasterBridge();
    const scene = makeScene({});

    const [snap2x] = await bridge.rasterize(scene, { frameKey: 15, phase: "export", rasterScale: 2 });
    expect(snap2x.width).toBe(1040);
    expect(snap2x.height).toBe(280);
    expect(snap2x.displayWidth).toBe(520);
    expect(snap2x.displayHeight).toBe(140);
    expect(snap2x.x).toBe(212);
    expect(snap2x.y).toBe(108);
  });
});
