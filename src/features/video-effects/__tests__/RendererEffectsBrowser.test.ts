import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { NATIVE_SUPPORTED_EFFECT_RENDERERS } from "../components/RendererEffectsBrowser";
import { VIDEO_EFFECT_CATEGORIES } from "../components/EffectsPanel";
import { clampVideoEffectParams, VIDEO_EFFECT_PARAM_BOUNDS } from "../paramBounds";

const vendoredSchemaPath = path.resolve(
  __dirname,
  "../schema/video-effect-manifest.v1.json",
);
const vendoredSchema = JSON.parse(fs.readFileSync(vendoredSchemaPath, "utf8")) as {
  properties: {
    category: { enum: string[] };
    renderer: { enum: string[] };
  };
  "x-rendererParamBounds": Record<string, Record<string, unknown>>;
};

describe("RendererEffectsBrowser native renderer gating", () => {
  it("keeps browser renderer list identical to vendored manifest schema", () => {
    const browserList = [...NATIVE_SUPPORTED_EFFECT_RENDERERS].sort();
    const schemaList = [...vendoredSchema.properties.renderer.enum].sort();

    expect(browserList).toEqual(schemaList);
    expect(browserList).toEqual([
      "chromatic_aberration",
      "film_grain",
      "glitch",
      "glow",
      "light_leak",
      "pixelate",
      "rgb_split",
      "vignette",
    ]);
  });

  it("keeps editor paramBounds identical to vendored manifest schema", () => {
    expect(VIDEO_EFFECT_PARAM_BOUNDS).toEqual(vendoredSchema["x-rendererParamBounds"]);
  });

  it("matches sibling clypra-packages and clypra-api schemas when sibling checkouts exist", () => {
    const siblingPackagesSchema = path.resolve(
      __dirname,
      "../../../../../clypra-packages/packages/clypra-generator/schemas/video-effect-manifest.v1.json",
    );
    if (fs.existsSync(siblingPackagesSchema)) {
      const pkgSchema = JSON.parse(fs.readFileSync(siblingPackagesSchema, "utf8"));
      expect(vendoredSchema).toEqual(pkgSchema);
    }

    const siblingApiSchema = path.resolve(
      __dirname,
      "../../../../../clypra-api/src/shared/schema/video-effect-manifest.v1.json",
    );
    if (fs.existsSync(siblingApiSchema)) {
      const apiSchema = JSON.parse(fs.readFileSync(siblingApiSchema, "utf8"));
      expect(vendoredSchema).toEqual(apiSchema);
    }
  });

  it("excludes TS-composed and photosensitive renderers such as vhs, crt, scanlines, strobe, flash, and flicker", () => {
    for (const excluded of ["vhs", "crt", "scanlines", "strobe", "flash", "flicker"]) {
      expect(NATIVE_SUPPORTED_EFFECT_RENDERERS.has(excluded)).toBe(false);
    }
  });

  it("clamps out-of-range, NaN, and invalid parameters on load", () => {
    expect(
      clampVideoEffectParams("glitch", {
        glitchIntensity: 1e9,
        sliceCount: 0,
        colorShift: Number.NaN,
      }),
    ).toEqual({
      glitchIntensity: 60,
      sliceCount: 1,
      colorShift: 0,
    });
    expect(
      clampVideoEffectParams("light_leak", { leakIntensity: 2, leakColor: "bad" }),
    ).toEqual({
      leakIntensity: 1,
    });
  });

  it("exposes all 5 canonical categories in EffectsPanel with i18n keys in all 9 locales", () => {
    const panelIds = VIDEO_EFFECT_CATEGORIES.map((c) => c.id);
    expect(panelIds).toEqual(vendoredSchema.properties.category.enum);

    const locales = ["en", "de", "es", "fr", "ja", "ko", "ru", "zh-CN", "zh-TW"];
    for (const loc of locales) {
      const catPath = path.resolve(__dirname, `../../../i18n/catalogs/${loc}.json`);
      const catalog = JSON.parse(fs.readFileSync(catPath, "utf8")) as Record<string, string>;
      for (const cat of VIDEO_EFFECT_CATEGORIES) {
        expect(typeof catalog[cat.labelKey]).toBe("string");
        expect(catalog[cat.labelKey].trim().length).toBeGreaterThan(0);
      }
    }
  });
});
