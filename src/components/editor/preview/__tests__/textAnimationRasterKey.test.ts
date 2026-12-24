import { describe, expect, it } from "vitest";
import { buildNativeTextRasterKey } from "../nativeTextPreview";

function makeAnimatedTextLayer(motionInProgress: number) {
  return {
    layerId: "text-animation-key-layer",
    clipId: "text-animation-key-clip",
    layerType: "text",
    role: "text",
    zIndex: 0,
    inTransition: false,
    blendMode: "normal",
    text: "Frame accurate text",
    fontFamily: "Inter",
    fontSize: 48,
    fontWeight: "bold",
    fontStyle: "normal",
    color: "#ffffff",
    opacity: 1,
    x: 960,
    y: 540,
    width: 600,
    height: 120,
    rotation: 0,
    textAlign: "center",
    verticalAlign: "middle",
    motion: {
      inPreset: "anim-in-stagger",
      inDuration: 10,
    },
    motionInProgress,
  } as any;
}

function withPreset(layer: ReturnType<typeof makeAnimatedTextLayer>, inPreset: string) {
  return {
    ...layer,
    motion: {
      ...layer.motion,
      inPreset,
    },
  };
}

describe("native text animation raster identity", () => {
  it("keeps distinct animation progress values in distinct raster keys", () => {
    const frameA = buildNativeTextRasterKey(makeAnimatedTextLayer(0.333));
    const frameB = buildNativeTextRasterKey(makeAnimatedTextLayer(0.334));

    expect(frameA).not.toBe(frameB);
  });

  it("invalidates the raster when the selected animation preset changes", () => {
    const presetA = buildNativeTextRasterKey(
      withPreset(makeAnimatedTextLayer(0.5), "anim-in-soft-blur"),
    );
    const presetB = buildNativeTextRasterKey(
      withPreset(makeAnimatedTextLayer(0.5), "anim-in-slide-up"),
    );

    expect(presetA).not.toBe(presetB);
  });

  it("invalidates styled text when its published revision changes", () => {
    const revisionA = buildNativeTextRasterKey({
      ...makeAnimatedTextLayer(0.5),
      styleId: "editorial-blur",
      styleRevisionId: "rev-a",
      styleContentHash: "hash-a",
    });
    const revisionB = buildNativeTextRasterKey({
      ...makeAnimatedTextLayer(0.5),
      styleId: "editorial-blur",
      styleRevisionId: "rev-b",
      styleContentHash: "hash-b",
    });

    expect(revisionA).not.toBe(revisionB);
  });
});
