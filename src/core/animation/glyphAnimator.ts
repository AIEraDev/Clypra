/**
 * glyphAnimator.ts
 *
 * Per-glyph animation evaluation engine for Clypra Editor.
 *
 * Ports the core math from clypra-studio's `animationEvaluator.ts` so the
 * editor rasterizer can produce character-staggered text animations with full
 * parity to Studio's AnimationPreviewStage:
 *   • Per-glyph stagger (character / word / line)
 *   • Individual rotation/scale/skewX/blur/tracking transforms
 *   • All easing curves (linear, easeOut, easeOutBack, easeOutBounce, etc.)
 *
 * This module is intentionally dependency-free (no React, no Zustand) so it
 * can be safely imported inside the OffscreenCanvas Worker.
 */

import type { RemoteTextAnimationPreset } from "@/features/text-animations/animationCatalog";
import { getCurveEvaluator } from "./curvePresets";
import { evaluateSpringProgress, SPRING_PRESETS, type SpringConfig } from "./springPhysics";

// ── Re-export Studio-compatible transform shape ────────────────────────────

export interface EvaluatedGlyphTransform {
  opacity: number;
  scaleX: number;
  scaleY: number;
  translateX: number;
  translateY: number;
  rotation: number;
  skewX: number;
  blur: number;
  tracking: number;
}

export const DEFAULT_GLYPH_TRANSFORM: EvaluatedGlyphTransform = {
  opacity: 1,
  scaleX: 1,
  scaleY: 1,
  translateX: 0,
  translateY: 0,
  rotation: 0,
  skewX: 0,
  blur: 0,
  tracking: 0,
};

// ── Easing ─────────────────────────────────────────────────────────────────

type EasingName =
  | "linear"
  | "easeIn"
  | "easeInQuad"
  | "easeOut"
  | "easeOutQuad"
  | "easeInOut"
  | "easeInCubic"
  | "easeOutCubic"
  | "easeInBack"
  | "easeOutBack"
  | "easeOutBounce"
  | "easeOutElastic"
  | string;

export function evaluateGlyphEasing(
  curve: EasingName | { type: string } | undefined,
  t: number,
  spring?: SpringConfig,
): number {
  const p = Math.max(0, Math.min(1, t));
  const curveName = typeof curve === "string" ? curve : curve?.type;
  if (!curveName || curveName === "linear") return p;

  if (curveName === "easeOutElastic") {
    if (p === 0) return 0;
    if (p === 1) return 1;
    const c4 = (2 * Math.PI) / 3;
    return Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * c4) + 1;
  }

  if (curveName === "spring") {
    return evaluateSpringProgress(p, spring ?? SPRING_PRESETS.snappy);
  }

  return getCurveEvaluator(curveName, undefined, spring)(p);
}

// ── Track Value Evaluation ─────────────────────────────────────────────────

interface TrackKeyframe {
  progress: number;
  value: number;
  easing?: EasingName | { type: string };
  spring?: SpringConfig;
}

export function evaluateGlyphTrackValue(
  keyframes: TrackKeyframe[],
  progress: number,
): number {
  if (!keyframes || keyframes.length === 0) return 0;
  if (keyframes.length === 1) return keyframes[0].value;

  const p = Math.max(0, Math.min(1, progress));

  // Before first keyframe
  if (p <= keyframes[0].progress) return keyframes[0].value;
  // After last keyframe
  if (p >= keyframes[keyframes.length - 1].progress) {
    return keyframes[keyframes.length - 1].value;
  }

  for (let i = 0; i < keyframes.length - 1; i++) {
    const k0 = keyframes[i];
    const k1 = keyframes[i + 1];
    if (p >= k0.progress && p <= k1.progress) {
      const segSpan = k1.progress - k0.progress;
      if (segSpan <= 0) return k1.value;
      const segProgress = (p - k0.progress) / segSpan;
      const easedProgress = evaluateGlyphEasing(k0.easing, segProgress, k0.spring);
      return k0.value + easedProgress * (k1.value - k0.value);
    }
  }

  return keyframes[keyframes.length - 1].value;
}

// ── Stagger Calculation ────────────────────────────────────────────────────

interface StaggerConfig {
  unit: "character" | "word" | "line" | "none";
  overlap: number;
  order: string;
  randomSeed?: number;
}

const DEFAULT_GLYPH_STAGGER_SEED = 42;

function seededRandomUnit(index: number, seed: number): number {
  let t = (index + 1) * ((seed | 0) + 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Computes the local animation progress [0,1] for a single glyph given the
 * overall animation progress and stagger configuration.
 *
 * Matches clypra-studio's `calculateStaggerProgress` exactly so visual output
 * is identical between Studio preview and editor playback.
 */
export function calculateGlyphStaggerProgress(
  overallProgress: number,
  itemIndex: number,
  totalItems: number,
  stagger?: StaggerConfig,
): number {
  if (!stagger || stagger.unit === "none" || totalItems <= 1) {
    return overallProgress;
  }

  const { overlap = 0.5, order = "left-to-right" } = stagger;

  let seqIndex = itemIndex;
  if (order === "right-to-left") {
    seqIndex = totalItems - 1 - itemIndex;
  } else if (order === "center-out") {
    const center = (totalItems - 1) / 2;
    seqIndex = Math.abs(itemIndex - center);
  } else if (order === "alternating") {
    // Even indices lead, odd indices follow so neighboring words drift out of phase.
    const evenCount = Math.ceil(totalItems / 2);
    seqIndex = itemIndex % 2 === 0 ? Math.floor(itemIndex / 2) : evenCount + Math.floor(itemIndex / 2);
  } else if (order === "random") {
    const seed =
      typeof stagger.randomSeed === "number" && Number.isFinite(stagger.randomSeed)
        ? stagger.randomSeed
        : DEFAULT_GLYPH_STAGGER_SEED;
    seqIndex = seededRandomUnit(itemIndex, seed) * (totalItems - 1);
  }

  const clampedOverlap = Math.max(0, Math.min(0.98, overlap));
  const activeWindow = 1 / (1 + (totalItems - 1) * (1 - clampedOverlap));
  const stepDelay = activeWindow * (1 - clampedOverlap);
  const startTime = seqIndex * stepDelay;

  const localT = (overallProgress - startTime) / activeWindow;
  return Math.max(0, Math.min(1, localT));
}

// ── Composite Glyph Evaluation ─────────────────────────────────────────────

/**
 * Evaluates the full per-glyph transform for a given overall animation
 * progress, glyph index, and total glyph count.
 *
 * Mirrors clypra-studio's `evaluatePresetTransform`.
 */
export function evaluateGlyphTransform(
  preset: RemoteTextAnimationPreset,
  overallProgress: number,
  glyphIndex: number,
  totalGlyphs: number,
): EvaluatedGlyphTransform {
  if (!preset.tracks || !Array.isArray(preset.tracks)) {
    return { ...DEFAULT_GLYPH_TRANSFORM };
  }

  const glyphProgress = calculateGlyphStaggerProgress(
    overallProgress,
    glyphIndex,
    totalGlyphs,
    preset.stagger as StaggerConfig | undefined,
  );

  const result: EvaluatedGlyphTransform = { ...DEFAULT_GLYPH_TRANSFORM };

  for (const track of preset.tracks) {
    const val = evaluateGlyphTrackValue(
      track.keyframes as TrackKeyframe[],
      glyphProgress,
    );
    switch (track.property) {
      case "opacity":
        result.opacity = val;
        break;
      case "scale":
        result.scaleX = val;
        result.scaleY = val;
        break;
      case "scaleX":
        result.scaleX = val;
        break;
      case "scaleY":
        result.scaleY = val;
        break;
      case "translateX":
        result.translateX = val;
        break;
      case "translateY":
        result.translateY = val;
        break;
      case "rotation":
        result.rotation = val;
        break;
      case "skewX":
        result.skewX = val;
        break;
      case "blur":
        result.blur = val;
        break;
      case "tracking":
        result.tracking = val;
        break;
    }
  }

  return result;
}

// ── Predicate ──────────────────────────────────────────────────────────────

/**
 * Returns true if the preset requires per-glyph canvas rendering (i.e. it has
 * a stagger config with a non-"none" unit). These presets must NOT be compiled
 * into clip-level visualKeyframes — they are handled entirely by the rasterizer.
 */
export function isGlyphAnimatedPreset(preset: RemoteTextAnimationPreset): boolean {
  return Boolean(
    preset.stagger &&
      preset.stagger.unit !== "none" &&
      preset.tracks &&
      preset.tracks.length > 0,
  );
}
