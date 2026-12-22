/**
 * filmLookPreset.ts
 *
 * Release 8l: One-click Film Look preset combining Clypra's existing
 * vignette, film grain, soft glow, and light camera shake renderers.
 */

export interface FilmLookEffect {
  id: string;
  effectId: string;
  name: string;
  renderer: string;
  enabled: boolean;
  intensity: number;
  params: Record<string, number | string | boolean>;
}

export const FILM_LOOK_EFFECT_PREFIX = "release-8l-film-look:";

export interface FilmLookOptions {
  /** Overall strength multiplier in [0.25, 1.5] (default 1.0). */
  intensity?: number;
}

/**
 * Build the 4-layer cinematic Film Look VideoEffect stack.
 */
export function buildFilmLookEffects(options: FilmLookOptions = {}): FilmLookEffect[] {
  const k = Math.max(0.25, Math.min(1.5, options.intensity ?? 1.0));
  return [
    {
      id: `${FILM_LOOK_EFFECT_PREFIX}vignette`,
      effectId: "vignette",
      name: "Film Vignette",
      renderer: "vignette",
      enabled: true,
      intensity: Math.min(1, 0.32 * k),
      params: { amount: Math.min(1, 0.32 * k), softness: 0.65 },
    },
    {
      id: `${FILM_LOOK_EFFECT_PREFIX}grain`,
      effectId: "film-grain",
      name: "35mm Film Grain",
      renderer: "film-grain",
      enabled: true,
      intensity: Math.min(1, 0.18 * k),
      params: { amount: Math.min(1, 0.18 * k), size: 1.2 },
    },
    {
      id: `${FILM_LOOK_EFFECT_PREFIX}glow`,
      effectId: "soft-glow",
      name: "Halation Soft Glow",
      renderer: "glow",
      enabled: true,
      intensity: Math.min(1, 0.2 * k),
      params: { radius: 12, threshold: 0.72, strength: Math.min(1, 0.2 * k) },
    },
    {
      id: `${FILM_LOOK_EFFECT_PREFIX}shake`,
      effectId: "handheld-shake",
      name: "Subtle Handheld Shake",
      renderer: "shake",
      enabled: true,
      intensity: Math.min(1, 0.12 * k),
      params: { amplitude: 2.5 * k, frequency: 0.65 },
    },
  ];
}

export function hasFilmLookApplied(clip: { videoEffects?: FilmLookEffect[] }): boolean {
  return Boolean(
    clip.videoEffects?.some((fx) => fx.id.startsWith(FILM_LOOK_EFFECT_PREFIX)),
  );
}

/**
 * Toggle the Release 8l Film Look preset on a clip's videoEffects array,
 * preserving any user-added effects.
 */
export function toggleFilmLookOnClip(
  clip: { videoEffects?: FilmLookEffect[] },
  options: FilmLookOptions = {},
): FilmLookEffect[] {
  const existing = clip.videoEffects || [];
  if (hasFilmLookApplied(clip)) {
    return existing.filter((fx) => !fx.id.startsWith(FILM_LOOK_EFFECT_PREFIX));
  }
  return [...existing, ...buildFilmLookEffects(options)];
}
