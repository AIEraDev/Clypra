/**
 * shotMatching.ts
 *
 * Release 11d: One-step shot matching — copy one clip's colour look
 * (adjustments, colour wheels, LUT, HSL) onto another clip cleanly without
 * disturbing geometry, timing, or audio.
 */

export interface ColorLookSnapshot {
  adjustments?: Record<string, number>;
  colorWheels?: Record<string, unknown>;
  lut?: Record<string, unknown>;
  hsl?: Record<string, unknown>;
}

/**
 * Extract the colour grading fields from a source clip.
 */
export function extractColorLook(
  sourceClip: Record<string, any>,
): ColorLookSnapshot {
  const look: ColorLookSnapshot = {};
  if (sourceClip.adjustments && typeof sourceClip.adjustments === "object") {
    look.adjustments = { ...sourceClip.adjustments };
  }
  if (sourceClip.colorWheels && typeof sourceClip.colorWheels === "object") {
    look.colorWheels = JSON.parse(JSON.stringify(sourceClip.colorWheels));
  }
  if (sourceClip.lut && typeof sourceClip.lut === "object") {
    look.lut = JSON.parse(JSON.stringify(sourceClip.lut));
  }
  if (sourceClip.hsl && typeof sourceClip.hsl === "object") {
    look.hsl = JSON.parse(JSON.stringify(sourceClip.hsl));
  }
  return look;
}

/**
 * Build a clip patch that copies `look` onto a target clip with optional
 * `strength` in [0, 1] (default 1.0 = exact match).
 */
export function buildShotMatchPatch(
  look: ColorLookSnapshot,
  strength = 1.0,
): ColorLookSnapshot {
  const k = Math.max(0, Math.min(1, strength));
  const patch: ColorLookSnapshot = {};

  if (look.adjustments) {
    const scaled: Record<string, number> = {};
    for (const [key, val] of Object.entries(look.adjustments)) {
      scaled[key] = typeof val === "number" ? Math.round(val * k * 1000) / 1000 : val;
    }
    patch.adjustments = scaled;
  }
  if (look.colorWheels) {
    patch.colorWheels = JSON.parse(JSON.stringify(look.colorWheels));
  }
  if (look.lut) {
    patch.lut = JSON.parse(JSON.stringify(look.lut));
  }
  if (look.hsl) {
    patch.hsl = JSON.parse(JSON.stringify(look.hsl));
  }
  return patch;
}
