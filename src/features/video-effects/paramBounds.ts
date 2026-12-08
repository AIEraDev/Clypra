export type VideoEffectParamBound =
  | { type: "number"; min: number; max: number }
  | { type: "string"; pattern: string };

export const VIDEO_EFFECT_PARAM_BOUNDS: Record<
  string,
  Record<string, VideoEffectParamBound>
> = {
  vignette: {
    intensity: { type: "number", min: 0, max: 1 },
    vignette: { type: "number", min: 0, max: 1 },
  },
  film_grain: {
    intensity: { type: "number", min: 0, max: 1 },
    grainIntensity: { type: "number", min: 0, max: 1 },
    grainSize: { type: "number", min: 0.1, max: 8 },
  },
  chromatic_aberration: {
    intensity: { type: "number", min: 0, max: 1 },
    amount: { type: "number", min: 0, max: 40 },
    angleDegrees: { type: "number", min: 0, max: 360 },
    edgeFeather: { type: "number", min: 0, max: 1 },
  },
  rgb_split: {
    intensity: { type: "number", min: 0, max: 1 },
    splitX: { type: "number", min: 0, max: 40 },
    splitY: { type: "number", min: 0, max: 40 },
  },
  glitch: {
    intensity: { type: "number", min: 0, max: 1 },
    glitchIntensity: { type: "number", min: 0, max: 60 },
    sliceCount: { type: "number", min: 1, max: 64 },
    colorShift: { type: "number", min: 0, max: 2 },
  },
  light_leak: {
    intensity: { type: "number", min: 0, max: 1 },
    leakIntensity: { type: "number", min: 0, max: 1 },
    angle: { type: "number", min: 0, max: 360 },
    leakColor: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
  },
  pixelate: {
    intensity: { type: "number", min: 0, max: 1 },
    pixelateSize: { type: "number", min: 1, max: 64 },
  },
  glow: {
    intensity: { type: "number", min: 0, max: 1 },
    glowAmount: { type: "number", min: 0, max: 64 },
    glowIntensity: { type: "number", min: 0, max: 1 },
    glowColor: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
  },
};

/**
 * Clamp and sanitize catalog video-effect parameters on load in the editor
 * so out-of-range, NaN, or wrong-typed values cannot reach the GPU compositor.
 */
export function clampVideoEffectParams(
  renderer: string,
  params: Record<string, unknown> | undefined,
): Record<string, number | string> {
  const bounds = VIDEO_EFFECT_PARAM_BOUNDS[renderer];
  if (!bounds || !params || typeof params !== "object") return {};
  const clamped: Record<string, number | string> = {};
  for (const [key, spec] of Object.entries(bounds)) {
    const raw = params[key];
    if (raw === undefined) continue;
    if (spec.type === "number") {
      if (typeof raw === "number" && Number.isFinite(raw)) {
        clamped[key] = Math.min(spec.max, Math.max(spec.min, raw));
      } else {
        clamped[key] = spec.min;
      }
    } else if (spec.type === "string") {
      if (typeof raw === "string" && new RegExp(spec.pattern).test(raw)) {
        clamped[key] = raw;
      }
    }
  }
  return clamped;
}
