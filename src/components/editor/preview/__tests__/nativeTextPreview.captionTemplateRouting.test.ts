import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptionCue } from "@clypra-studio/engine";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";

const workerMocks = vi.hoisted(() => ({
  instances: 0,
  rasterize: vi.fn(async () => ({
    assetId: "native-text:template",
    rgba: new Uint8ClampedArray(16),
    width: 2,
    height: 2,
    x: 0,
    y: 0,
    rotation: 0,
    opacity: 1,
    zIndex: 0,
    blendMode: "normal",
    isText: true as const,
  })),
  rasterizeCaption: vi.fn(async () => ({
    assetId: "native-caption:caption-worker",
    rgba: new Uint8ClampedArray(16),
    width: 2,
    height: 2,
    x: 0,
    y: 0,
    rotation: 0,
    opacity: 1,
    zIndex: 0,
    blendMode: "normal",
    isText: true as const,
  })),
}));

vi.mock("@/core/render/templateRasterizerWorkerClient", () => ({
  TemplateRasterizerWorkerClient: class {
    constructor() {
      workerMocks.instances += 1;
    }

    rasterize = workerMocks.rasterize;
    rasterizeCaption = workerMocks.rasterizeCaption;
    dispose = vi.fn();
  },
}));

vi.mock("@/components/editor/preview/nativeStickerPreview", () => ({
  getNativeAnimatedStickerRenderer: vi.fn(),
}));

vi.mock("@clypra-studio/engine", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@clypra-studio/engine")>();
  return {
    ...actual,
    renderCaptionToCanvas: vi.fn(() => ({
      bounds: { x: 0, y: 0, width: 2, height: 2 },
    })),
  };
});

import {
  _resetTemplateWorkerClient,
  rasterizeTextLayerForNative,
} from "../nativeTextPreview";

const captionCue: CaptionCue = {
  id: "cue-1",
  words: [{ id: "word-1", text: "Hello", startMs: 0, endMs: 300 }],
  text: "Hello",
  startMs: 0,
  endMs: 300,
};

function makeCaptionLayer(
  overrides: Partial<EvaluatedTextLayer> = {},
): EvaluatedTextLayer {
  return {
    layerId: "caption-1",
    clipId: "caption-1",
    role: "text",
    clipKind: "text",
    zIndex: 1,
    trackIndex: 0,
    layerType: "text",
    x: 0,
    y: 0,
    width: 640,
    height: 120,
    rotation: 0,
    opacity: 1,
    inTransition: false,
    blendMode: "normal",
    text: "Hello",
    fontSize: 32,
    color: "#ffffff",
    fontWeight: 700,
    fontStyle: "normal",
    textAlign: "center",
    verticalAlign: "middle",
    lineHeight: 1.2,
    letterSpacing: 0,
    textRole: "caption",
    captionCue,
    ...overrides,
    fontFamily: overrides.fontFamily ?? "",
  };
}

describe("caption raster routing", () => {
  beforeEach(() => {
    _resetTemplateWorkerClient();
    workerMocks.instances = 0;
    workerMocks.rasterize.mockClear();
    workerMocks.rasterizeCaption.mockClear();
    vi.stubGlobal("OffscreenCanvas", undefined);
    const context = {
      clearRect: vi.fn(),
      setTransform: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      measureText: vi.fn(() => ({ width: 100 })),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(16) })),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
      context as never,
    );
  });

  afterEach(() => {
    _resetTemplateWorkerClient();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("routes a caption with legacy template metadata through the caption worker", async () => {
    // The first call starts the module's lazy worker-client initialization.
    await rasterizeTextLayerForNative(makeCaptionLayer(), {
      phase: "visible-playback",
    });
    await vi.waitFor(() => expect(workerMocks.instances).toBe(1));
    workerMocks.rasterize.mockClear();
    workerMocks.rasterizeCaption.mockClear();

    const asset = await rasterizeTextLayerForNative(
      makeCaptionLayer({ templateId: "fire-orange", templateSnapshot: undefined }),
      { phase: "visible-playback" },
    );

    expect(asset.assetId).toBe("native-caption:caption-worker");
    expect(workerMocks.rasterizeCaption).toHaveBeenCalledTimes(1);
    expect(workerMocks.rasterize).not.toHaveBeenCalled();
  });

  it("centers the main-thread caption raster inside the selection layout", async () => {
    await rasterizeTextLayerForNative(makeCaptionLayer(), {
      phase: "visible-playback",
    });
    await vi.waitFor(() => expect(workerMocks.instances).toBe(1));
    workerMocks.rasterizeCaption.mockRejectedValueOnce(
      new Error("worker unavailable"),
    );

    await rasterizeTextLayerForNative(makeCaptionLayer(), {
      phase: "visible-playback",
    });

    const engine = await import("@clypra-studio/engine");
    expect(engine.renderCaptionToCanvas).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ positionYRatio: 0.5 }),
    );
  });
});
