import { describe, it, expect, vi, beforeEach } from "vitest";
import { evaluateTimelineScene } from "../evaluator";
import type { Project, TextClip, Track } from "@/types";

const mocks = vi.hoisted(() => ({
  register: vi.fn().mockResolvedValue(undefined),
  rasterizeText: vi.fn(),
  textKey: vi.fn(() => "blur-keyframe-static-key"),
}));

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
  registerNativeImageAsset: vi.fn().mockResolvedValue(undefined),
  registerNativeRasterAsset: mocks.register,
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

import { NativeRasterBridge } from "@/core/render/nativeRasterBridge";

const project: Project = {
  id: "blur-kf-project",
  name: "Blur Keyframe Project",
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
];

const baseTextClip: TextClip = {
  id: "clip-text-blur",
  kind: "text",
  trackId: "track-text",
  mediaId: "",
  startTime: 0,
  duration: 3.0,
  trimIn: 0,
  trimOut: 3.0,
  x: 660,
  y: 440,
  width: 600,
  height: 120,
  opacity: 1,
  rotation: 0,
  text: "Cinematic Blur",
  fontSize: 56,
  fontFamily: "Inter",
  color: "#ffffff",
  align: "center",
  valign: "middle",
  lineHeight: 1.2,
  paddingX: 16,
  paddingY: 16,
};

describe("Task 4: Clip-level blur keyframes on TextClip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rasterizeText.mockResolvedValue({
      assetId: "native-text:blur-keyframe-static-key",
      rgba: new Uint8ClampedArray(600 * 120 * 4),
      width: 600,
      height: 120,
      x: 660,
      y: 440,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      blendMode: "normal",
    });
  });

  it("leaves legacy clips without blur unchanged (blur === undefined)", () => {
    const scene = evaluateTimelineScene(1.0, [baseTextClip], tracks, [], project, []);
    const layer = scene.visualLayers[0] as any;
    expect(layer.layerType).toBe("text");
    expect(layer.blur).toBeUndefined();
  });

  it("evaluates visualKeyframes.blur across blur-in, sharp hold, and blur-out", () => {
    const clipWithBlur: TextClip = {
      ...baseTextClip,
      visualKeyframes: {
        blur: [
          { id: "k0", time: 0.0, value: 16, easing: "linear" },
          { id: "k1", time: 1.0, value: 0, easing: "linear" },
          { id: "k2", time: 2.0, value: 0, easing: "linear" },
          { id: "k3", time: 3.0, value: 16, easing: "linear" },
        ],
      },
    };

    const atStart = evaluateTimelineScene(0.0, [clipWithBlur], tracks, [], project, []);
    const atMidIn = evaluateTimelineScene(0.5, [clipWithBlur], tracks, [], project, []);
    const atHold = evaluateTimelineScene(1.5, [clipWithBlur], tracks, [], project, []);
    const atMidOut = evaluateTimelineScene(2.5, [clipWithBlur], tracks, [], project, []);

    expect((atStart.visualLayers[0] as any).blur).toBeCloseTo(16, 4);
    expect((atMidIn.visualLayers[0] as any).blur).toBeCloseTo(8, 4);
    expect((atHold.visualLayers[0] as any).blur).toBeUndefined();
    expect((atMidOut.visualLayers[0] as any).blur).toBeCloseTo(8, 4);
  });

  it("forwards evaluated blur to NativeRasterBridge colorGrade without re-rasterizing text", async () => {
    const clipWithBlur: TextClip = {
      ...baseTextClip,
      visualKeyframes: {
        blur: [
          { id: "k0", time: 0.0, value: 12, easing: "linear" },
          { id: "k1", time: 1.5, value: 4, easing: "linear" },
          { id: "k2", time: 2.5, value: 0, easing: "linear" },
        ],
      },
    };

    const bridge = new NativeRasterBridge();

    const s0 = evaluateTimelineScene(0.0, [clipWithBlur], tracks, [], project, []);
    const r0 = await bridge.rasterize(s0, { frameKey: 0 });
    expect(r0[0].colorGrade?.blurStrength).toBe(1);
    expect(r0[0].colorGrade?.blurRadius).toBeCloseTo(12, 4);

    const s1 = evaluateTimelineScene(1.5, [clipWithBlur], tracks, [], project, []);
    const r1 = await bridge.rasterize(s1, { frameKey: 1 });
    expect(r1[0].colorGrade?.blurStrength).toBe(1);
    expect(r1[0].colorGrade?.blurRadius).toBeCloseTo(4, 4);

    const s2 = evaluateTimelineScene(2.8, [clipWithBlur], tracks, [], project, []);
    const r2 = await bridge.rasterize(s2, { frameKey: 2 });
    expect(r2[0].colorGrade).toBeUndefined();

    // Text texture rasterized only once across all 3 blur keyframes!
    expect(mocks.rasterizeText).toHaveBeenCalledTimes(1);
    bridge.dispose();
  });
});
