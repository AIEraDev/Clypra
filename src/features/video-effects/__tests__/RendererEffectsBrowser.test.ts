import { describe, it, expect } from "vitest";
import { NATIVE_SUPPORTED_EFFECT_RENDERERS } from "../components/RendererEffectsBrowser";

describe("RendererEffectsBrowser native renderer gating", () => {
  it("allows only the 4 native-supported effect renderers", () => {
    expect([...NATIVE_SUPPORTED_EFFECT_RENDERERS].sort()).toEqual([
      "chromatic_aberration",
      "film_grain",
      "rgb_split",
      "vignette",
    ]);
  });

  it("excludes unsupported renderers such as vhs, glitch, and scanlines", () => {
    expect(NATIVE_SUPPORTED_EFFECT_RENDERERS.has("vhs")).toBe(false);
    expect(NATIVE_SUPPORTED_EFFECT_RENDERERS.has("glitch")).toBe(false);
    expect(NATIVE_SUPPORTED_EFFECT_RENDERERS.has("scanlines")).toBe(false);
  });
});
