/**
 * textFinishing.ts
 *
 * Release 8k: Pure evaluation helpers for clip-level text finishing effects:
 * - Reveal wipes (left-to-right, right-to-left, bottom-up)
 * - Draw-on underline progress
 * - Animated letter spacing (tracking)
 */

import type { CinematicMotionConfig, TextFinishingConfig } from "@/types";
import {
  applyCinematicEasing,
  resolveCinematicMotion,
  scaleCinematicDuration,
} from "@/lib/text/cinematicMotion";

export interface EvaluatedTextFinishing {
  /** Normalized reveal wipe clip rect in [0, 1] canvas coordinates, or null when unclipped. */
  wipeClip: { x: number; y: number; width: number; height: number } | null;
  /** Animated letter spacing in px, or undefined when not active. */
  letterSpacing?: number;
  /** Draw-on underline progress in [0, 1], or undefined when not enabled. */
  underlineProgress?: number;
  underlineColor?: string;
}

export function evaluateTextFinishing(
  config: TextFinishingConfig | undefined,
  localTime: number,
  cinematicMotion?: CinematicMotionConfig,
): EvaluatedTextFinishing {
  if (!config) {
    return { wipeClip: null };
  }

  const t = Math.max(0, localTime);
  const motion = resolveCinematicMotion(cinematicMotion);
  const ease = (progress: number) =>
    applyCinematicEasing(progress, motion.easing);

  // Reveal wipe
  let wipeClip: EvaluatedTextFinishing["wipeClip"] = null;
  if (config.revealWipe && config.revealWipe.duration > 0) {
    const duration = scaleCinematicDuration(config.revealWipe.duration, motion);
    const p = ease(t / duration);
    if (p < 1) {
      if (config.revealWipe.direction === "left-to-right") {
        wipeClip = { x: 0, y: 0, width: p, height: 1 };
      } else if (config.revealWipe.direction === "right-to-left") {
        wipeClip = { x: 1 - p, y: 0, width: p, height: 1 };
      } else {
        wipeClip = { x: 0, y: 1 - p, width: 1, height: p };
      }
    }
  }

  // Animated letter spacing
  let letterSpacing: number | undefined;
  if (config.animatedTracking && config.animatedTracking.duration > 0) {
    const duration = scaleCinematicDuration(config.animatedTracking.duration, motion);
    const p = ease(t / duration);
    letterSpacing =
      config.animatedTracking.from +
      (config.animatedTracking.to - config.animatedTracking.from) * p;
  }

  // Draw-on underline
  let underlineProgress: number | undefined;
  let underlineColor: string | undefined;
  if (config.underlineDrawOn?.enabled && config.underlineDrawOn.duration > 0) {
    const duration = scaleCinematicDuration(config.underlineDrawOn.duration, motion);
    underlineProgress = ease(t / duration);
    underlineColor = config.underlineDrawOn.color;
  }

  return {
    wipeClip,
    letterSpacing,
    underlineProgress,
    underlineColor,
  };
}
