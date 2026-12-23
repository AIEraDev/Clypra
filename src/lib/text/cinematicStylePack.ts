/**
 * cinematicStylePack.ts
 *
 * Release 8f: Six original cinematic text style presets combining 8a (focus/blur
 * + backdrop), 8b (mixed-style sans-plus-serif runs), 8c (word-timed states &
 * stacked lines), and 8d (safe-margin placement).
 *
 * Structured as serializable template definitions so Release 6a can generate
 * and save compatible presets.
 */

import type {
  TextBackdropConfig,
  TextClip,
  TextRunStyle,
  WordTimingConfig,
} from "@/types";
import { buildWordEmphasisRuns, extractWordSpans } from "./mixedStylePresets";
import { WORD_TIMING_PRESETS } from "@/core/render/wordTimedText";
import { computeReadablePlacement, type PlacementZone } from "./readablePlacement";

export interface CinematicStylePreset {
  id: string;
  name: string;
  tagline: string;
  /** Base typography */
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: "normal" | "italic";
  color: string;
  lineHeight: number;
  /** Optional 8a backdrop */
  backdrop?: TextBackdropConfig;
  /** Optional 8b emphasis style applied to the key word */
  emphasisStyle?: TextRunStyle;
  /** Optional 8c word timing config */
  wordTiming?: WordTimingConfig;
  /** Declarative behavior contract for this pack's motion structure. */
  behavior?: CinematicStylePackBehavior;
  /** Template catalog entry for multi-node cinematic compositions. */
  templateId?: string;
  /** Preferred 8d safe-margin placement zone */
  placementZone: PlacementZone;
}

/**
 * Extensible pack behavior registry. New pack structures add a new discriminant
 * here instead of branching on a style-pack ID inside renderers.
 */
export type CinematicStylePackBehavior =
  | { kind: "word-timing"; config: Omit<WordTimingConfig, "enabled"> };

const findWordTiming = (id: string): WordTimingConfig =>
  WORD_TIMING_PRESETS.find((p) => p.id === id)?.config ?? WORD_TIMING_PRESETS[0].config;

export const CINEMATIC_STYLE_PACK: readonly CinematicStylePreset[] = [
  {
    id: "interview-pull-quote",
    name: "Interview Pull-Quote",
    tagline: "Sans + italic serif emphasis with soft dark scrim",
    fontFamily: "Inter",
    fontSize: 54,
    fontWeight: 500,
    fontStyle: "normal",
    color: "#F8FAFC",
    lineHeight: 1.25,
    backdrop: { scope: "full-frame", dim: 0.35, blur: 6 },
    emphasisStyle: {
      fontFamily: "Playfair Display",
      fontStyle: "italic",
      fontWeight: 600,
      fontSizeScale: 1.24,
      color: "#FFFFFF",
    },
    placementZone: "center-safe",
  },
  {
    id: "editorial-focus",
    name: "Editorial Focus",
    tagline: "Word-by-word reveal with soft video blur behind",
    fontFamily: "Inter",
    fontSize: 50,
    fontWeight: 600,
    fontStyle: "normal",
    color: "#FFFFFF",
    lineHeight: 1.22,
    backdrop: { scope: "full-frame", dim: 0.3, blur: 8 },
    wordTiming: findWordTiming("reveal-fade-past"),
    placementZone: "center-safe",
  },
  {
    id: "stacked-story",
    name: "Stacked Story",
    tagline: "Short lines where earlier lines shrink, fade, and blur",
    fontFamily: "Inter",
    fontSize: 48,
    fontWeight: 600,
    fontStyle: "normal",
    color: "#F1F5F9",
    lineHeight: 1.3,
    backdrop: { scope: "full-frame", dim: 0.28, blur: 4 },
    wordTiming: findWordTiming("stacked-focus"),
    placementZone: "center-safe",
  },
  {
    id: "bold-statement",
    name: "Bold Statement",
    tagline: "Heavy gold key word on a high-contrast lower third",
    fontFamily: "Inter",
    fontSize: 52,
    fontWeight: 500,
    fontStyle: "normal",
    color: "#FFFFFF",
    lineHeight: 1.2,
    backdrop: { scope: "full-frame", dim: 0.45, blur: 4 },
    emphasisStyle: {
      fontWeight: 900,
      fontSizeScale: 1.22,
      textTransform: "uppercase",
      color: "#FACC15",
    },
    placementZone: "lower-third",
  },
  {
    id: "soft-cinema",
    name: "Soft Cinema",
    tagline: "Upcoming words stay blurred until spoken in warm ivory",
    fontFamily: "Georgia",
    fontSize: 50,
    fontWeight: 400,
    fontStyle: "italic",
    color: "#FEF9C3",
    lineHeight: 1.28,
    backdrop: { scope: "full-frame", dim: 0.32, blur: 10 },
    wordTiming: findWordTiming("soft-focus-trail"),
    placementZone: "center-safe",
  },
  {
    id: "crown-of-thorns",
    name: "Crown of Thorns",
    tagline: "Editable stacked title template with a sequential red accent",
    fontFamily: "Inter",
    fontSize: 64,
    fontWeight: 800,
    fontStyle: "normal",
    color: "#FFFFFF",
    lineHeight: 1.08,
    templateId: "crown-of-thorns",
    placementZone: "center-safe",
  },
  {
    id: "beside-speaker",
    name: "Beside Speaker",
    tagline: "Left-aligned beside the face with crisp word highlight",
    fontFamily: "Inter",
    fontSize: 46,
    fontWeight: 500,
    fontStyle: "normal",
    color: "#FFFFFF",
    lineHeight: 1.24,
    backdrop: { scope: "full-frame", dim: 0.25 },
    wordTiming: findWordTiming("editorial-karaoke"),
    placementZone: "left-of-face",
  },
];

/**
 * Apply a Release 8f cinematic style preset to a TextClip, returning the
 * fields to merge into the clip.
 */
export function applyCinematicStylePreset(
  preset: CinematicStylePreset,
  clip: Pick<TextClip, "text" | "width" | "height">,
  canvasWidth = 1920,
  canvasHeight = 1080,
): Partial<TextClip> {
  const spans = extractWordSpans(clip.text || "");
  const keyWordIndex = spans.length > 0 ? Math.floor(spans.length / 2) : -1;

  const textRuns =
    preset.emphasisStyle && keyWordIndex >= 0
      ? buildWordEmphasisRuns(clip.text || "", [keyWordIndex], preset.emphasisStyle)
      : undefined;

  const placement = computeReadablePlacement(
    { width: clip.width || 600, height: clip.height || 140 },
    canvasWidth,
    canvasHeight,
    { zone: preset.placementZone },
  );

  const behavior = preset.behavior;
  const wordTiming =
    behavior?.kind === "word-timing"
      ? { ...behavior.config, enabled: true }
      : !behavior && preset.wordTiming
        ? { ...preset.wordTiming, enabled: true }
        : undefined;
  return {
    cinematicStylePackId: preset.id,
    cinematicMotion: {
      speed: 1,
      easing: "ease-out",
      wordTransitionDuration: 0.08,
    },
    fontFamily: preset.fontFamily,
    fontSize: preset.fontSize,
    fontWeight: preset.fontWeight,
    fontStyle: preset.fontStyle,
    color: preset.color,
    lineHeight: preset.lineHeight,
    align: placement.align,
    x: placement.x,
    y: placement.y,
    backdrop: preset.backdrop ? { ...preset.backdrop } : undefined,
    textRuns,
    wordTiming,
  };
}
