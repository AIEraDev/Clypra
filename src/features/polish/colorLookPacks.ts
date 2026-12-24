/**
 * colorLookPacks.ts
 *
 * Phase 3 / C2: Built-in, offline-safe Colour Preset / LUT Packs.
 *
 * Each recipe writes deterministic values into the existing `clip.adjustments`
 * schema (matching VideoAdjustTab slider ranges: -100..100, or 0..100 for
 * sharpen/fade/vignette) so native GPU preview, canvas fallback, and export
 * share one code path.
 */

export type ColorLookCategory = "cinematic" | "film" | "moody" | "editorial";

export type ColorLookFilter = "all" | ColorLookCategory;

export interface ColorLookPreset {
  id: string;
  category: ColorLookCategory;
  /** Deterministic adjustment values at 100% intensity. */
  adjustments: Record<string, number>;
  /** CSS gradient swatch used strictly as a lightweight card preview. */
  swatch: string;
}

export const COLOR_LOOK_CATEGORIES: readonly ColorLookFilter[] = [
  "all",
  "cinematic",
  "film",
  "moody",
  "editorial",
];

/** Managed numeric keys written/reset by built-in colour look packs. */
export const COLOR_LOOK_ADJUSTMENT_KEYS = [
  "temperature",
  "tint",
  "saturation",
  "exposure",
  "contrast",
  "highlights",
  "shadows",
  "whites",
  "blacks",
  "brilliance",
  "sharpen",
  "clarity",
  "fade",
  "vignette",
] as const;

export const COLOR_LOOK_PACKS: readonly ColorLookPreset[] = [
  // Cinematic
  {
    id: "cinematic-warm",
    category: "cinematic",
    adjustments: {
      temperature: 18,
      tint: 4,
      contrast: 22,
      highlights: -15,
      shadows: 10,
      blacks: -12,
      saturation: 6,
      vignette: 22,
    },
    swatch: "linear-gradient(135deg, #2b1d14 0%, #c87a3e 55%, #f5cfa0 100%)",
  },
  {
    id: "teal-and-orange",
    category: "cinematic",
    adjustments: {
      temperature: 14,
      tint: -8,
      contrast: 28,
      highlights: -10,
      shadows: -14,
      saturation: 14,
      clarity: 16,
      vignette: 18,
    },
    swatch: "linear-gradient(135deg, #0d3b4c 0%, #1c6e7d 48%, #e07a3f 100%)",
  },
  {
    id: "blockbuster-contrast",
    category: "cinematic",
    adjustments: {
      temperature: -6,
      contrast: 36,
      highlights: -20,
      shadows: -18,
      blacks: -22,
      clarity: 24,
      sharpen: 15,
      vignette: 28,
    },
    swatch: "linear-gradient(135deg, #101820 0%, #374a5a 55%, #d6dee5 100%)",
  },
  // Film
  {
    id: "golden-film",
    category: "film",
    adjustments: {
      temperature: 26,
      tint: 6,
      exposure: 6,
      contrast: 10,
      saturation: -6,
      fade: 20,
      vignette: 14,
    },
    swatch: "linear-gradient(135deg, #4b3822 0%, #b58d46 55%, #f2e2b6 100%)",
  },
  {
    id: "faded-matte",
    category: "film",
    adjustments: {
      contrast: -12,
      highlights: -14,
      shadows: 18,
      blacks: 16,
      saturation: -18,
      fade: 34,
    },
    swatch: "linear-gradient(135deg, #3c3f41 0%, #7d8184 55%, #c9ccd0 100%)",
  },
  {
    id: "vintage-kodak",
    category: "film",
    adjustments: {
      temperature: 16,
      tint: 10,
      contrast: 18,
      highlights: -12,
      shadows: 8,
      saturation: -8,
      fade: 16,
      vignette: 20,
    },
    swatch: "linear-gradient(135deg, #3c221d 0%, #b06745 52%, #e8d2a6 100%)",
  },
  // Moody
  {
    id: "deep-noir",
    category: "moody",
    adjustments: {
      saturation: -100,
      contrast: 38,
      highlights: -10,
      shadows: -16,
      blacks: -24,
      clarity: 22,
      vignette: 32,
    },
    swatch: "linear-gradient(135deg, #09090b 0%, #3f3f46 52%, #e4e4e7 100%)",
  },
  {
    id: "midnight-blue",
    category: "moody",
    adjustments: {
      temperature: -28,
      tint: 4,
      exposure: -10,
      contrast: 24,
      shadows: -14,
      saturation: -14,
      vignette: 30,
    },
    swatch: "linear-gradient(135deg, #0b132b 0%, #1c2541 55%, #5bc0be 100%)",
  },
  {
    id: "muted-urban",
    category: "moody",
    adjustments: {
      temperature: -8,
      contrast: 16,
      highlights: -18,
      shadows: 6,
      saturation: -28,
      clarity: 20,
      fade: 12,
    },
    swatch: "linear-gradient(135deg, #1f2933 0%, #52606d 55%, #cbd2d9 100%)",
  },
  // Editorial
  {
    id: "clean-daylight",
    category: "editorial",
    adjustments: {
      temperature: 4,
      exposure: 10,
      contrast: 8,
      highlights: -10,
      shadows: 14,
      whites: 8,
      clarity: 10,
      sharpen: 12,
    },
    swatch: "linear-gradient(135deg, #5c768d 0%, #adc4d4 55%, #f5f7f9 100%)",
  },
  {
    id: "crisp-portrait",
    category: "editorial",
    adjustments: {
      temperature: 8,
      tint: 3,
      exposure: 6,
      contrast: 12,
      highlights: -12,
      shadows: 12,
      brilliance: 10,
      sharpen: 14,
      vignette: 10,
    },
    swatch: "linear-gradient(135deg, #5a3c32 0%, #c69a82 55%, #f7e9df 100%)",
  },
  {
    id: "soft-pastel",
    category: "editorial",
    adjustments: {
      temperature: 6,
      tint: 8,
      exposure: 12,
      contrast: -10,
      highlights: -8,
      shadows: 16,
      saturation: -16,
      fade: 14,
    },
    swatch: "linear-gradient(135deg, #8ea8c3 0%, #d4b2d8 52%, #f7e1d7 100%)",
  },
];

/**
 * Apply a colour look preset onto `baseAdjustments` at `intensity` in [0, 1],
 * preserving non-look keys such as `lut` and `hslChannels`.
 */
export function applyColorLookPack(
  baseAdjustments: Record<string, any> | undefined,
  preset: ColorLookPreset,
  intensity = 1.0,
): Record<string, any> {
  const k = Math.max(0, Math.min(1, Number.isFinite(intensity) ? intensity : 1));
  const next: Record<string, any> = { ...(baseAdjustments ?? {}) };

  for (const key of COLOR_LOOK_ADJUSTMENT_KEYS) {
    delete next[key];
  }
  for (const [key, value] of Object.entries(preset.adjustments)) {
    next[key] = Math.round(value * k * 10) / 10;
  }
  next.colorLookId = preset.id;
  next.colorLookIntensity = Math.round(k * 1000) / 1000;
  return next;
}

/**
 * Reset managed colour look keys while preserving `lut` and `hslChannels`.
 */
export function clearColorLookPack(
  baseAdjustments: Record<string, any> | undefined,
): Record<string, any> {
  const next: Record<string, any> = { ...(baseAdjustments ?? {}) };
  for (const key of COLOR_LOOK_ADJUSTMENT_KEYS) {
    delete next[key];
  }
  delete next.colorLookId;
  delete next.colorLookIntensity;
  return next;
}

/**
 * Return the active built-in colour look id if recorded on `adjustments`.
 */
export function getActiveColorLookId(
  adjustments: Record<string, any> | undefined,
): string {
  const id = adjustments?.colorLookId;
  return typeof id === "string" && COLOR_LOOK_PACKS.some((p) => p.id === id)
    ? id
    : "";
}
