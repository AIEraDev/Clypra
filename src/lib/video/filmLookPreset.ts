/**
 * filmLookPreset.ts
 *
 * Release 8l: One-click Film Look preset combining Clypra's existing
 * vignette, film grain, soft glow, and light camera shake renderers.
 * Writes standard `ClipEffect[]` into `clip.effects` so Rust live preview
 * and export render the exact same look.
 */

import type { Clip, ClipEffect } from "@/types";

export const FILM_LOOK_EFFECT_PREFIX = "release-8l-film-look:";

export interface FilmLookOptions {
  /** Overall strength multiplier in [0.25, 1.5] (default 1.0). */
  intensity?: number;
  duration?: number;
}

/**
 * Build the 4-layer cinematic Film Look ClipEffect stack for `clip.effects`.
 */
export function buildFilmLookEffects(options: FilmLookOptions = {}): ClipEffect[] {
  const k = Math.max(0.25, Math.min(1.5, options.intensity ?? 1.0));
  const duration = options.duration ?? 0;
  return [
    {
      id: `${FILM_LOOK_EFFECT_PREFIX}vignette`,
      effectId: "vignette",
      type: "effect",
      name: "Film Vignette",
      renderer: "vignette",
      startTime: 0,
      duration,
      intensity: Math.min(1, 0.32 * k),
      params: { amount: Math.min(1, 0.32 * k), softness: 0.65 },
    },
    {
      id: `${FILM_LOOK_EFFECT_PREFIX}grain`,
      effectId: "film-grain",
      type: "effect",
      name: "35mm Film Grain",
      renderer: "film-grain",
      startTime: 0,
      duration,
      intensity: Math.min(1, 0.18 * k),
      params: { amount: Math.min(1, 0.18 * k), size: 1.2 },
    },
    {
      id: `${FILM_LOOK_EFFECT_PREFIX}glow`,
      effectId: "soft-glow",
      type: "effect",
      name: "Halation Soft Glow",
      renderer: "glow",
      startTime: 0,
      duration,
      intensity: Math.min(1, 0.2 * k),
      params: { radius: 12, threshold: 0.72, strength: Math.min(1, 0.2 * k) },
    },
    {
      id: `${FILM_LOOK_EFFECT_PREFIX}shake`,
      effectId: "handheld-shake",
      type: "effect",
      name: "Subtle Handheld Shake",
      renderer: "shake",
      startTime: 0,
      duration,
      intensity: Math.min(1, 0.12 * k),
      params: { amplitude: 2.5 * k, frequency: 0.65 },
    },
  ];
}

export function hasFilmLookApplied(clip: Pick<Clip, "effects">): boolean {
  return Boolean(
    clip.effects?.some((fx) => fx.id.startsWith(FILM_LOOK_EFFECT_PREFIX)),
  );
}

/**
 * Toggle the Release 8l Film Look preset on `clip.effects`,
 * preserving any user-added effects.
 */
export function toggleFilmLookOnClip(
  clip: Pick<Clip, "effects" | "duration">,
  options: FilmLookOptions = {},
): ClipEffect[] {
  const existing = clip.effects || [];
  if (hasFilmLookApplied(clip)) {
    return existing.filter((fx) => !fx.id.startsWith(FILM_LOOK_EFFECT_PREFIX));
  }
  return [
    ...existing,
    ...buildFilmLookEffects({ ...options, duration: options.duration ?? clip.duration }),
  ];
}
