/**
 * kineticCaptions.ts
 *
 * Release 12k (12 original kinetic caption styles), 12l (readability rules &
 * reduce-motion mode), and 12m (60-second @ 30fps caption evaluation performance).
 * Built directly on the Release 8 text engine (WordTimingConfig, TextRunStyle,
 * safe-margin placement).
 */

import type { WordTimingConfig } from "@/types";
import { computeSafeMarginBounds } from "@/lib/text/readablePlacement";

export type KineticTechnique =
  | "word-pop-in"
  | "moving-highlight"
  | "key-word-hit"
  | "line-motion"
  | "beat-pulse"
  | "impact-frame"
  | "exit-motion"
  | "accent-pop";

export interface KineticCaptionStyle {
  id: string;
  name: string;
  category: string;
  techniques: readonly KineticTechnique[];
  fontFamily: string;
  fontLicense: string;
  inMotion: string;
  activeWordMotion: string;
  outMotion: string;
  wordTiming: WordTimingConfig;
  highlightColor?: string;
  accentEmoji?: string;
  /** Light & dark video readability verified (12c). */
  readableOnLightAndDark: boolean;
  /** Minimum engine capability version required (12j). */
  capabilityVersion: string;
}

export interface ReadabilityValidationResult {
  readable: boolean;
  warnings: string[];
}

export const READABILITY_LIMITS = {
  maxMovingWordsPerSecond: 4.5,
  maxKeyWordsPerLine: 2,
  safeMarginRatio: 0.08,
} as const;

/**
 * 12 original kinetic caption styles (Release 12k), each with explicit
 * inMotion, activeWordMotion, outMotion, open font license, and Release 8
 * WordTimingConfig.
 */
export const KINETIC_CAPTION_PACK: readonly KineticCaptionStyle[] = [
  {
    id: "kinetic-spring-pop",
    name: "Spring Pop",
    category: "podcast-interview",
    techniques: ["word-pop-in", "exit-motion"],
    fontFamily: "Inter",
    fontLicense: "SIL OFL 1.1",
    inMotion: "spring-pop-in",
    activeWordMotion: "scale-1.10-bold",
    outMotion: "blur-out",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-spring-pop",
      coming: { opacity: 0 },
      active: { opacity: 1, scale: 1.1, fontWeight: 800, color: "#FFFFFF" },
      past: { opacity: 0.72, scale: 1.0 },
      maxWordsPerLine: 4,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-sliding-pill",
    name: "Sliding Highlight",
    category: "tutorial-steps",
    techniques: ["moving-highlight", "word-pop-in"],
    fontFamily: "Inter",
    fontLicense: "SIL OFL 1.1",
    inMotion: "fade-up",
    activeWordMotion: "sliding-box-highlight",
    outMotion: "dissolve",
    highlightColor: "#0EA5E9",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-sliding-pill",
      coming: { opacity: 0.45 },
      active: { opacity: 1, scale: 1.05, fontWeight: 700, color: "#FFFFFF" },
      past: { opacity: 0.8 },
      maxWordsPerLine: 5,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-editorial-hit",
    name: "Editorial Key-Word Hit",
    category: "podcast-interview",
    techniques: ["key-word-hit", "exit-motion"],
    fontFamily: "Playfair Display",
    fontLicense: "SIL OFL 1.1",
    inMotion: "blur-in",
    activeWordMotion: "serif-italic-punch",
    outMotion: "blur-out",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-editorial-hit",
      coming: { opacity: 0.2, blur: 2 },
      active: { opacity: 1, scale: 1.22, fontWeight: 800, color: "#FACC15" },
      past: { opacity: 0.65 },
      maxWordsPerLine: 4,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-stacked-rise",
    name: "Stacked Rise",
    category: "podcast-interview",
    techniques: ["line-motion", "exit-motion"],
    fontFamily: "Inter",
    fontLicense: "SIL OFL 1.1",
    inMotion: "stagger-rise",
    activeWordMotion: "crisp-focus",
    outMotion: "shrink-blur-stack",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-stacked-rise",
      coming: { opacity: 0 },
      active: { opacity: 1, scale: 1.05, fontWeight: 700 },
      past: { opacity: 0.85 },
      maxWordsPerLine: 4,
      stackedLines: true,
      pastLineScale: 0.84,
      pastLineOpacity: 0.48,
      pastLineBlur: 2.5,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-beat-bounce",
    name: "Beat Pulse",
    category: "lyrics-karaoke",
    techniques: ["beat-pulse", "word-pop-in"],
    fontFamily: "Montserrat",
    fontLicense: "SIL OFL 1.1",
    inMotion: "beat-snap-in",
    activeWordMotion: "beat-scale-pulse",
    outMotion: "drop-fade",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-beat-bounce",
      coming: { opacity: 0.3 },
      active: { opacity: 1, scale: 1.14, fontWeight: 900, color: "#38BDF8" },
      past: { opacity: 0.75 },
      maxWordsPerLine: 4,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-impact-punch",
    name: "Impact Punch",
    category: "trailer-titles",
    techniques: ["impact-frame", "key-word-hit"],
    fontFamily: "Bebas Neue",
    fontLicense: "SIL OFL 1.1",
    inMotion: "slam-in",
    activeWordMotion: "shake-zoom-punch",
    outMotion: "blur-dissolve",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-impact-punch",
      coming: { opacity: 0 },
      active: { opacity: 1, scale: 1.18, fontWeight: 900, color: "#FDE047" },
      past: { opacity: 0.6 },
      maxWordsPerLine: 3,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-emoji-pop",
    name: "Accent Emoji Pop",
    category: "comedy-meme",
    techniques: ["accent-pop", "word-pop-in"],
    fontFamily: "Poppins",
    fontLicense: "SIL OFL 1.1",
    inMotion: "spring-bounce",
    activeWordMotion: "word-plus-emoji-pop",
    outMotion: "pop-out",
    accentEmoji: "🔥",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-emoji-pop",
      coming: { opacity: 0 },
      active: { opacity: 1, scale: 1.12, fontWeight: 800, color: "#F97316" },
      past: { opacity: 0.85 },
      maxWordsPerLine: 4,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-promo-flash",
    name: "Promo Highlight",
    category: "product-promo",
    techniques: ["moving-highlight", "key-word-hit"],
    fontFamily: "Inter",
    fontLicense: "SIL OFL 1.1",
    inMotion: "slide-left",
    activeWordMotion: "pill-highlight-pop",
    outMotion: "slide-fade",
    highlightColor: "#10B981",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-promo-flash",
      coming: { opacity: 0.4 },
      active: { opacity: 1, scale: 1.08, fontWeight: 800, color: "#FFFFFF" },
      past: { opacity: 0.8 },
      maxWordsPerLine: 4,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-sale-drop",
    name: "Sale Drop",
    category: "sale-discount",
    techniques: ["impact-frame", "exit-motion"],
    fontFamily: "Montserrat",
    fontLicense: "SIL OFL 1.1",
    inMotion: "drop-overshoot",
    activeWordMotion: "bold-red-hit",
    outMotion: "drop-out",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-sale-drop",
      coming: { opacity: 0 },
      active: { opacity: 1, scale: 1.16, fontWeight: 900, color: "#EF4444" },
      past: { opacity: 0.8 },
      maxWordsPerLine: 3,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-suspense-blur",
    name: "Suspense Blur",
    category: "horror-suspense",
    techniques: ["exit-motion", "line-motion"],
    fontFamily: "Georgia",
    fontLicense: "System / Open Fallback",
    inMotion: "slow-blur-in",
    activeWordMotion: "subtle-focus",
    outMotion: "deep-blur-out",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-suspense-blur",
      coming: { opacity: 0.15, blur: 4 },
      active: { opacity: 1, scale: 1.04, color: "#E2E8F0" },
      past: { opacity: 0.4, blur: 2 },
      maxWordsPerLine: 4,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-travel-glide",
    name: "Travel Glide",
    category: "travel",
    techniques: ["line-motion", "exit-motion"],
    fontFamily: "Raleway",
    fontLicense: "SIL OFL 1.1",
    inMotion: "glide-up",
    activeWordMotion: "tracking-open",
    outMotion: "soft-dissolve",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-travel-glide",
      coming: { opacity: 0.3 },
      active: { opacity: 1, scale: 1.06, fontWeight: 600, color: "#FEF08A" },
      past: { opacity: 0.75 },
      maxWordsPerLine: 5,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
  {
    id: "kinetic-edu-step",
    name: "Education Step",
    category: "education",
    techniques: ["moving-highlight", "word-pop-in"],
    fontFamily: "Open Sans",
    fontLicense: "SIL OFL 1.1",
    inMotion: "clean-fade-in",
    activeWordMotion: "underline-highlight",
    outMotion: "clean-fade-out",
    highlightColor: "#6366F1",
    wordTiming: {
      enabled: true,
      presetId: "kinetic-edu-step",
      coming: { opacity: 0.5 },
      active: { opacity: 1, scale: 1.04, fontWeight: 700, color: "#FFFFFF" },
      past: { opacity: 0.9 },
      maxWordsPerLine: 5,
    },
    readableOnLightAndDark: true,
    capabilityVersion: "8.0.0",
  },
];

/**
 * Release 12l: Reduce-motion transform — swaps movement/blur/scale for a
 * clean, readable plain highlight while keeping every caption legible.
 */
export function applyReduceMotionToCaptionStyle(
  style: KineticCaptionStyle,
  reduceMotion: boolean,
): KineticCaptionStyle {
  if (!reduceMotion) return style;
  return {
    ...style,
    inMotion: "none",
    activeWordMotion: "plain-highlight",
    outMotion: "none",
    wordTiming: {
      ...style.wordTiming,
      enabled: true,
      coming: { opacity: 0.65, scale: 1, blur: 0 },
      active: {
        opacity: 1,
        scale: 1,
        blur: 0,
        fontWeight: 700,
        color: style.wordTiming.active?.color ?? "#FACC15",
      },
      past: { opacity: 0.85, scale: 1, blur: 0 },
      stackedLines: false,
    },
  };
}

/**
 * Release 12l: Validate readability rules (words/sec, safe zone bounds, key word density).
 */
export function validateCaptionReadability(options: {
  wordCount: number;
  durationSeconds: number;
  captionRect: { x: number; y: number; width: number; height: number };
  canvasWidth: number;
  canvasHeight: number;
  keyWordsInLine?: number;
}): ReadabilityValidationResult {
  const warnings: string[] = [];
  const wordsPerSec =
    options.durationSeconds > 0 ? options.wordCount / options.durationSeconds : 0;

  if (wordsPerSec > READABILITY_LIMITS.maxMovingWordsPerSecond) {
    warnings.push(
      `Word rate (${wordsPerSec.toFixed(1)}/s) exceeds ${READABILITY_LIMITS.maxMovingWordsPerSecond}/s readability limit.`,
    );
  }

  const safe = computeSafeMarginBounds(
    options.canvasWidth,
    options.canvasHeight,
    READABILITY_LIMITS.safeMarginRatio,
  );
  const { x, y, width, height } = options.captionRect;
  if (
    x < safe.x ||
    y < safe.y ||
    x + width > safe.x + safe.width ||
    y + height > safe.y + safe.height
  ) {
    warnings.push("Caption extends outside the title-safe zone.");
  }

  if (
    options.keyWordsInLine !== undefined &&
    options.keyWordsInLine > READABILITY_LIMITS.maxKeyWordsPerLine
  ) {
    warnings.push("Too many key words emphasized on one line; pick sparingly.");
  }

  return { readable: warnings.length === 0, warnings };
}
