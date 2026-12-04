import { describe, expect, it } from "vitest";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";
import { _buildTextAlphaCacheKey } from "../textRasterizer";

describe("text alpha fallback cache identity", () => {
  const baseLayer = {
    layerId: "text-1",
    clipId: "clip-1",
    role: "text",
    clipKind: "text",
    zIndex: 0,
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
    styleId: "neon",
    styleVersion: 1,
    text: "Hello",
    fontFamily: "Inter",
    fontSize: 48,
    fontWeight: 400,
    fontStyle: "normal",
    textTransform: "none",
    textDecoration: "none",
    textRole: "title",
    letterSpacing: 0,
    lineHeight: 1.2,
    color: "#ffffff",
    textAlign: "center",
    verticalAlign: "middle",
  } satisfies EvaluatedTextLayer;

  it("changes when typography or style inputs change", () => {
    const baseKey = _buildTextAlphaCacheKey(baseLayer, 640, 120);

    expect(
      _buildTextAlphaCacheKey(
        { ...baseLayer, fontFamily: "Bebas Neue" },
        640,
        120,
      ),
    ).not.toBe(baseKey);
    expect(
      _buildTextAlphaCacheKey(
        { ...baseLayer, textTransform: "uppercase" },
        640,
        120,
      ),
    ).not.toBe(baseKey);
    expect(
      _buildTextAlphaCacheKey(
        { ...baseLayer, parameterOverrides: { strokeWidth: 8 } },
        640,
        120,
      ),
    ).not.toBe(baseKey);
  });
});
