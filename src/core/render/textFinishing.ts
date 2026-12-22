/**
 * textFinishing.ts
 *
 * Release 8k: Pure evaluation helpers for clip-level text finishing effects:
 * - Reveal wipes (left-to-right, right-to-left, bottom-up)
 * - Draw-on underline progress
 * - Animated letter spacing (tracking)
 */

import type { TextFinishingConfig } from "@/types";

export interface EvaluatedTextFinishing {
  /** Normalized reveal wipe clip rect in [0, 1] canvas coordinates, or null when unclipped. */
  wipeClip: { x: number; y: number; width: number; height: number } | null;
  /** Animated letter spacing in px, or undefined when not active. */
  letterSpacing?: number;
  /** Draw-on underline progress in [0, 1], or undefined when not enabled. */
  underlineProgress?: number;
  underlineColor?: string;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

export function evaluateTextFinishing(
  config: TextFinishingConfig | undefined,
  localTime: number,
): EvaluatedTextFinishing {
  if (!config) {
    return { wipeClip: null };
  }

  const t = Math.max(0, localTime);

  // Reveal wipe
  let wipeClip: EvaluatedTextFinishing["wipeClip"] = null;
  if (config.revealWipe && config.revealWipe.duration > 0) {
    const p = easeOutCubic(t / config.revealWipe.duration);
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
    const p = easeOutCubic(t / config.animatedTracking.duration);
    letterSpacing =
      config.animatedTracking.from +
      (config.animatedTracking.to - config.animatedTracking.from) * p;
  }

  // Draw-on underline
  let underlineProgress: number | undefined;
  let underlineColor: string | undefined;
  if (config.underlineDrawOn?.enabled && config.underlineDrawOn.duration > 0) {
    underlineProgress = easeOutCubic(t / config.underlineDrawOn.duration);
    underlineColor = config.underlineDrawOn.color;
  }

  return {
    wipeClip,
    letterSpacing,
    underlineProgress,
    underlineColor,
  };
}
