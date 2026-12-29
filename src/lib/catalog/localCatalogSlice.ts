/**
 * Local built-in filter presets and Catalog v2 vertical-slice entries.
 *
 * - The 15 local filter presets match `src/core/render/filterIR.ts` and remain
 *   visible in release builds for local validation before remote publishing.
 * - The v2 slice entries (`fx-pixelate`, `bfx-body-glow`, `tr-cross-dissolve`)
 *   keep their real `status` (`"draft"`) so `isCatalogItemVisibleInEditor()`
 *   strictly hides them in release builds and reveals them only in dev builds
 *   behind `Settings -> Experimental -> Show unvalidated catalog effects (dev)`.
 */

import type { FilterAsset } from "@/features/filters/types";
import type { TransitionAsset } from "@/features/transitions/types";
import type { EffectPreset, EffectRenderer } from "@/features/video-effects/types";
import fxPixelateEntry from "./v2/entries/fx-pixelate.json";
import bfxBodyGlowEntry from "./v2/entries/bfx-body-glow.json";
import trCrossDissolveEntry from "./v2/entries/tr-cross-dissolve.json";
import localFiltersConformance from "./v2/cards/local-filters-conformance-v1.json";

export type LocalFilterValidationStatus = "local-validated" | "draft";

export interface LocalFilterPresetAsset extends FilterAsset {
  status: LocalFilterValidationStatus;
  validated: boolean;
  published: boolean;
}

interface LocalFilterConformanceEntry {
  id: string;
  colourLadderPassed?: boolean;
  neutralVsBaselineMax?: number;
  clampLowVsNeutralMax?: number;
  clampHighVsOneMax?: number;
  activeVsBaselineMax?: number;
  passed?: boolean;
}

const LOCAL_FILTER_CARD_MAP = new Map<string, LocalFilterConformanceEntry>(
  (localFiltersConformance.filters as LocalFilterConformanceEntry[]).map(
    (entry) => [entry.id, entry],
  ),
);

/**
 * Derive validation status from the committed real-WGPU conformance report
 * (`src/lib/catalog/v2/cards/local-filters-conformance-v1.json`).
 * Any preset missing from the report or failing any check becomes `"draft"`
 * (hidden in release builds, visible only under `showUnvalidatedCatalogItems`).
 */
export function deriveLocalFilterStatus(
  id: string,
  cardMap: ReadonlyMap<string, LocalFilterConformanceEntry> = LOCAL_FILTER_CARD_MAP,
): { status: LocalFilterValidationStatus; validated: boolean; published: boolean } {
  const entry = cardMap.get(id);
  const ok = Boolean(
    entry &&
      entry.passed === true &&
      entry.colourLadderPassed === true &&
      typeof entry.neutralVsBaselineMax === "number" &&
      entry.neutralVsBaselineMax <= 1 &&
      typeof entry.clampLowVsNeutralMax === "number" &&
      entry.clampLowVsNeutralMax <= 1 &&
      typeof entry.clampHighVsOneMax === "number" &&
      entry.clampHighVsOneMax <= 1 &&
      typeof entry.activeVsBaselineMax === "number" &&
      entry.activeVsBaselineMax > 0,
  );
  return {
    status: ok ? "local-validated" : "draft",
    validated: ok,
    published: ok,
  };
}

export const LOCAL_FILTER_CONFORMANCE_REPORT_DATE =
  localFiltersConformance.validatedAt;

export const LOCAL_FILTER_CATEGORIES = [
  { id: "cinematic", name: "Cinematic" },
  { id: "vintage", name: "Vintage" },
  { id: "bw", name: "B&W" },
  { id: "vivid", name: "Vivid" },
  { id: "warm", name: "Warm" },
  { id: "cool", name: "Cool" },
  { id: "moody", name: "Moody" },
] as const;

const RAW_LOCAL_FILTER_PRESETS: Array<
  Omit<LocalFilterPresetAsset, "status" | "validated" | "published">
> = [
  {
    id: "filter-cinematic-teal",
    name: "Cinematic Teal",
    type: "filter",
    category: "cinematic",
    description: "Balanced contrast with a subtle teal film shift",
    thumbnail: "",
  },
  {
    id: "filter-bleach",
    name: "Bleach Bypass",
    type: "filter",
    category: "cinematic",
    description: "High contrast with desaturated silver tones",
    thumbnail: "",
  },
  {
    id: "filter-crisp",
    name: "Crisp",
    type: "filter",
    category: "cinematic",
    description: "Clean contrast and saturation lift",
    thumbnail: "",
  },
  {
    id: "filter-sepia",
    name: "Sepia",
    type: "filter",
    category: "vintage",
    description: "Classic warm monochrome sepia tone",
    thumbnail: "",
  },
  {
    id: "filter-retro",
    name: "Retro",
    type: "filter",
    category: "vintage",
    description: "Faded vintage film warmth and lifted color",
    thumbnail: "",
  },
  {
    id: "filter-aged",
    name: "Aged Film",
    type: "filter",
    category: "vintage",
    description: "Muted aged sepia with gentle warm shift",
    thumbnail: "",
  },
  {
    id: "filter-bw-classic",
    name: "B&W Classic",
    type: "filter",
    category: "bw",
    description: "Timeless grayscale rendering",
    thumbnail: "",
  },
  {
    id: "filter-high-contrast",
    name: "High Contrast B&W",
    type: "filter",
    category: "bw",
    description: "Punchy monochrome with deeper contrast",
    thumbnail: "",
  },
  {
    id: "filter-soft-bw",
    name: "Soft B&W",
    type: "filter",
    category: "bw",
    description: "Gentle low-contrast black and white",
    thumbnail: "",
  },
  {
    id: "filter-vivid",
    name: "Vivid",
    type: "filter",
    category: "vivid",
    description: "Bold saturation and contrast boost",
    thumbnail: "",
  },
  {
    id: "filter-warm",
    name: "Warm Glow",
    type: "filter",
    category: "warm",
    description: "Golden warmth with soft hue shift",
    thumbnail: "",
  },
  {
    id: "filter-cool",
    name: "Cool",
    type: "filter",
    category: "cool",
    description: "Crisp cool temperature shift",
    thumbnail: "",
  },
  {
    id: "filter-cool-blue",
    name: "Cool Blue",
    type: "filter",
    category: "cool",
    description: "Cool blue cast with light contrast lift",
    thumbnail: "",
  },
  {
    id: "filter-moody",
    name: "Moody",
    type: "filter",
    category: "moody",
    description: "Desaturated shadows with heightened contrast",
    thumbnail: "",
  },
  {
    id: "filter-purple-haze",
    name: "Purple Haze",
    type: "filter",
    category: "moody",
    description: "Stylized magenta-purple tint",
    thumbnail: "",
  },
];

export const LOCAL_FILTER_PRESETS: LocalFilterPresetAsset[] =
  RAW_LOCAL_FILTER_PRESETS.map((preset) => ({
    ...preset,
    ...deriveLocalFilterStatus(preset.id),
  }));

export function getLocalFilterPresetsForCategory(
  category: string,
): LocalFilterPresetAsset[] {
  const normalized = category.trim().toLowerCase();
  return LOCAL_FILTER_PRESETS.filter((preset) => preset.category === normalized);
}

export interface LocalV2VideoEffectItem {
  id: string;
  name: string;
  renderer: string;
  category: string;
  description: string;
  defaultParams: Record<string, number | boolean | string>;
  parameterSchema: Record<string, never>;
  tags: string[];
  status: string;
}

export const LOCAL_V2_VIDEO_EFFECTS: LocalV2VideoEffectItem[] = [
  {
    id: fxPixelateEntry.id,
    name: "Pixelate (v2)",
    renderer: fxPixelateEntry.renderer.id,
    category: fxPixelateEntry.category,
    description: "Resolution-independent pixel block stylization",
    defaultParams: Object.fromEntries(
      fxPixelateEntry.params.map((p) => [p.key, p.default]),
    ),
    parameterSchema: {},
    tags: ["v2", "pixelate", "stylize"],
    status: fxPixelateEntry.status,
  },
];

export function getLocalV2VideoEffectsForCategory(
  category: string,
): LocalV2VideoEffectItem[] {
  const normalized = category.trim().toLowerCase();
  return LOCAL_V2_VIDEO_EFFECTS.filter(
    (entry) => entry.category === normalized,
  );
}

export interface LocalV2BodyEffectPreset extends EffectPreset {
  status: string;
}

export const LOCAL_V2_BODY_EFFECTS: LocalV2BodyEffectPreset[] = [
  {
    id: bfxBodyGlowEntry.id,
    name: "Body Glow (v2)",
    type: "body-effect",
    category: "aura",
    description: "Silhouette glow around the subject (requires baked matte)",
    thumbnail: "",
    renderer: bfxBodyGlowEntry.renderer.id as EffectRenderer,
    params: Object.fromEntries(
      bfxBodyGlowEntry.params.map((p) => [p.key, p.default]),
    ),
    tags: ["v2", "body", "glow", "aura"],
    intensity: { min: 0, max: 100, default: 80, step: 5 },
    requirements: {
      minEngineVersion: "1.0.0",
      captureType: "silhouette_mask",
      maskCategory: "person",
    },
    compositing: {
      primitive: "MaskedGlow",
      layerZOrder: "behind-subject",
      blendMode: "screen",
    },
    status: bfxBodyGlowEntry.status,
  },
];

export function getLocalV2BodyEffectsForCategory(
  category: string,
): LocalV2BodyEffectPreset[] {
  const normalized = category.trim().toLowerCase();
  if (!normalized || normalized === "all") return [...LOCAL_V2_BODY_EFFECTS];
  return LOCAL_V2_BODY_EFFECTS.filter(
    (entry) => entry.category.toLowerCase() === normalized,
  );
}

export interface LocalV2TransitionAsset extends TransitionAsset {
  status: string;
}

export const LOCAL_V2_TRANSITIONS: LocalV2TransitionAsset[] = [
  {
    id: trCrossDissolveEntry.id,
    name: "Cross Dissolve (v2)",
    type: "transition",
    category: trCrossDissolveEntry.category,
    description: "Linear-light cross dissolve transition",
    thumbnail: "",
    preview: "",
    renderer: trCrossDissolveEntry.renderer.id,
    easing: trCrossDissolveEntry.easing,
    duration: {
      min: 0.1,
      max: 5.0,
      default: trCrossDissolveEntry.defaultDurationSeconds,
      step: 0.05,
    },
    tags: ["v2", "dissolve"],
    status: trCrossDissolveEntry.status,
  },
];

export function getLocalV2TransitionsForCategory(
  category: string,
): LocalV2TransitionAsset[] {
  const normalized = category.trim().toLowerCase();
  return LOCAL_V2_TRANSITIONS.filter((entry) => entry.category === normalized);
}
