/**
 * shotMatching.ts
 *
 * Release 11d / Phase 3 C5: One-step shot matching — copy one clip's colour
 * look (adjustments, colour wheels, active 3D LUT on colorGrade, legacy lut,
 * and HSL) onto another clip atomically without disturbing geometry, timing,
 * or audio.
 */

export interface ColorLookSnapshot {
  adjustments?: Record<string, unknown>;
  colorGrade?: Record<string, unknown>;
  colorWheels?: Record<string, unknown>;
  lut?: Record<string, unknown>;
  hsl?: Record<string, unknown>;
}

const COLOR_GRADE_LUT_KEYS = [
  "lutId",
  "lutPath",
  "hasLut",
  "lutIntensity",
  "lutSize",
] as const;

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Extract the colour grading fields from a source clip.
 */
export function extractColorLook(
  sourceClip: Record<string, any>,
): ColorLookSnapshot {
  const look: ColorLookSnapshot = {};
  if (sourceClip.adjustments && typeof sourceClip.adjustments === "object") {
    look.adjustments = deepClone(sourceClip.adjustments);
  }
  if (sourceClip.colorGrade && typeof sourceClip.colorGrade === "object") {
    const cg: Record<string, unknown> = {};
    for (const key of COLOR_GRADE_LUT_KEYS) {
      if (key in sourceClip.colorGrade && sourceClip.colorGrade[key] !== undefined) {
        cg[key] = sourceClip.colorGrade[key];
      }
    }
    if (Object.keys(cg).length > 0) {
      look.colorGrade = cg;
    }
  }
  if (sourceClip.colorWheels && typeof sourceClip.colorWheels === "object") {
    look.colorWheels = deepClone(sourceClip.colorWheels);
  }
  if (sourceClip.lut && typeof sourceClip.lut === "object") {
    look.lut = deepClone(sourceClip.lut);
  }
  if (sourceClip.hsl && typeof sourceClip.hsl === "object") {
    look.hsl = deepClone(sourceClip.hsl);
  }
  return look;
}

/**
 * Build a clip patch that copies `look` onto a target clip with optional
 * `strength` in [0, 1] (default 1.0 = exact match).
 *
 * When `targetColorGrade` is provided, copied LUT fields are merged onto it
 * so unrelated target `colorGrade` properties are preserved.
 */
export function buildShotMatchPatch(
  look: ColorLookSnapshot,
  strength = 1.0,
  targetColorGrade?: Record<string, unknown>,
): ColorLookSnapshot {
  const k = Math.max(0, Math.min(1, Number.isFinite(strength) ? strength : 1));
  const patch: ColorLookSnapshot = {};

  if (look.adjustments) {
    const scaled: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(look.adjustments)) {
      if (typeof val === "number" && Number.isFinite(val)) {
        scaled[key] = Math.round(val * k * 1000) / 1000;
      } else if (val && typeof val === "object") {
        scaled[key] = deepClone(val);
      } else {
        scaled[key] = val;
      }
    }
    patch.adjustments = scaled;
  }
  if (look.colorGrade) {
    const nextColorGrade: Record<string, unknown> = {
      ...(targetColorGrade ? deepClone(targetColorGrade) : {}),
      ...deepClone(look.colorGrade),
    };
    const rawIntensity = look.colorGrade.lutIntensity;
    if (typeof rawIntensity === "number" && Number.isFinite(rawIntensity)) {
      nextColorGrade.lutIntensity = Math.round(rawIntensity * k * 1000) / 1000;
    }
    patch.colorGrade = nextColorGrade;
  }
  if (look.colorWheels) {
    patch.colorWheels = deepClone(look.colorWheels);
  }
  if (look.lut) {
    patch.lut = deepClone(look.lut);
  }
  if (look.hsl) {
    patch.hsl = deepClone(look.hsl);
  }
  return patch;
}
