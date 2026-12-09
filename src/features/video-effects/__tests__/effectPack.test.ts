import { describe, it, expect } from "vitest";
import {
  EFFECT_PACK_ENGINE_LEVEL,
  isPackSupported,
  clampPackParams,
  resolvePackParamLabel,
  type EffectPackManifestV1,
} from "../effectPack";
import { NATIVE_SUPPORTED_EFFECT_RENDERERS } from "../components/RendererEffectsBrowser";
import { analyzeNativeTimelineExport } from "@/lib/export/nativeTimelineExport";

const PILOT_MANIFEST: EffectPackManifestV1 = {
  schemaVersion: 1,
  id: "pixel-dissolve",
  name: "Pixel Dissolve",
  category: "stylize",
  kind: "pack",
  engineMin: 1,
  features: ["clip_local_time"],
  shaderRef: "video-effects/stylize/pixel-dissolve/shader.wgsl",
  shaderSha256: "a".repeat(64),
  durationBehaviour: "loop",
  params: [
    { id: "intensity", labelKey: "intensity", type: "float", min: 0, max: 1, default: 1, step: 0.01 },
    { id: "speed", labelKey: "speed", type: "float", min: 0, max: 2, default: 0.5, step: 0.05 },
    { id: "blockSize", labelKey: "blockSize", type: "int", min: 8, max: 64, default: 24, step: 1, unit: "px" },
  ],
  i18n: {
    en: { intensity: "Intensity", speed: "Speed", blockSize: "Block Size" },
  },
};

describe("effectPack (Phase B2)", () => {
  it("accepts supported engineMin and skips higher engineMin or unknown features", () => {
    expect(isPackSupported(PILOT_MANIFEST)).toBe(true);
    expect(isPackSupported({ engineMin: EFFECT_PACK_ENGINE_LEVEL + 1 })).toBe(false);
    expect(isPackSupported({ engineMin: 1, features: ["unknown_feature"] })).toBe(false);
  });

  it("clamps parameters strictly to manifest bounds including speed cap 0..2", () => {
    const clamped = clampPackParams(PILOT_MANIFEST, {
      intensity: 5,
      speed: 10,
      blockSize: 2.4,
    });
    expect(clamped).toEqual({ intensity: 1, speed: 2, blockSize: 8 });

    const defaults = clampPackParams(PILOT_MANIFEST, { speed: NaN });
    expect(defaults).toEqual({ intensity: 1, speed: 0.5, blockSize: 24 });
  });

  it("resolves localized param labels from manifest i18n", () => {
    expect(resolvePackParamLabel(PILOT_MANIFEST, PILOT_MANIFEST.params[1], "en-US")).toBe("Speed");
  });

  it("legacy/master filter safely ignores kind=pack (no renderer) and unknown kinds while keeping all 8 renderers", () => {
    const mixedApiResponse: any[] = [
      ...[...NATIVE_SUPPORTED_EFFECT_RENDERERS].map((r) => ({ id: r, renderer: r, name: r, category: "light" })),
      { ...PILOT_MANIFEST }, // kind: "pack", no renderer
      { id: "future-fx", kind: "unknown_future_kind", name: "Future" },
    ];
    const legacyVisible = mixedApiResponse.filter((e) => NATIVE_SUPPORTED_EFFECT_RENDERERS.has(e.renderer));
    expect(legacyVisible).toHaveLength(8);
  });

  it("routes pack video-effect clips to Path B (compositor) in analyzeNativeTimelineExport", () => {
    const analysis = analyzeNativeTimelineExport({
      tracks: [
        { id: "v1", type: "video", name: "V1", order: 0, muted: false, locked: false, visible: true },
        { id: "fx1", type: "video-effect", name: "FX1", order: 1, muted: false, locked: false, visible: true },
      ] as any,
      clips: [
        { id: "c1", trackId: "v1", mediaId: "m1", kind: "video", startTime: 0, duration: 5, trimStart: 0, trimEnd: 5 } as any,
        { id: "fx-c1", trackId: "fx1", mediaId: "pixel-dissolve", kind: "video-effect", startTime: 0, duration: 5, trimStart: 0, trimEnd: 5, packManifest: PILOT_MANIFEST } as any,
      ],
      assets: [{ id: "m1", type: "video", path: "/tmp/a.mp4", duration: 5, width: 1920, height: 1080 }] as any,
      transitions: [],
      project: {} as any,
      startTime: 0,
      endTime: 5,
      outputPath: "/tmp/out.mp4",
      width: 1920,
      height: 1080,
      frameRate: 30,
      codec: "h264",
      preset: "medium",
      crf: 18,
      pixelFormat: "yuv420p",
    });
    expect(analysis.eligible).toBe(false);
  });
});
