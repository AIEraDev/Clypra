export const EFFECT_PACK_ENGINE_LEVEL = 1;

export interface EffectPackParamSpec {
  id: string;
  labelKey: string;
  type: "float" | "int" | "bool" | "color";
  min?: number;
  max?: number;
  default: number | boolean | string;
  step?: number;
  unit?: string;
}

export interface EffectPackManifestV1 {
  schemaVersion: 1;
  id: string;
  name: string;
  category: string;
  kind: "pack";
  published?: boolean;
  engineMin: number;
  features?: string[];
  shaderRef: string;
  shaderSha256: string;
  durationBehaviour: "loop" | "once" | "clipLength";
  params: EffectPackParamSpec[];
  i18n?: Record<string, Record<string, string>>;
}

const SUPPORTED_FEATURES = new Set<string>(["clip_local_time"]);

/** Returns true if this app version satisfies engineMin and all declared features. */
export function isPackSupported(
  manifest: Pick<EffectPackManifestV1, "engineMin" | "features">,
): boolean {
  if (
    typeof manifest.engineMin !== "number" ||
    !Number.isFinite(manifest.engineMin) ||
    manifest.engineMin > EFFECT_PACK_ENGINE_LEVEL
  ) {
    return false;
  }
  if (Array.isArray(manifest.features)) {
    for (const feat of manifest.features) {
      if (!SUPPORTED_FEATURES.has(feat)) return false;
    }
  }
  return true;
}

/** Clamps and sanitizes pack parameters strictly from manifest.params min/max/default. */
export function clampPackParams(
  manifest: Pick<EffectPackManifestV1, "params">,
  rawParams?: Record<string, unknown>,
): Record<string, number | boolean | string> {
  const out: Record<string, number | boolean | string> = {};
  for (const spec of manifest.params) {
    const raw = rawParams?.[spec.id];
    if (spec.type === "float" || spec.type === "int") {
      const def = typeof spec.default === "number" ? spec.default : 0;
      let val = typeof raw === "number" && Number.isFinite(raw) ? raw : def;
      if (typeof spec.min === "number") val = Math.max(spec.min, val);
      if (typeof spec.max === "number") val = Math.min(spec.max, val);
      if (spec.type === "int") val = Math.round(val);
      out[spec.id] = val;
    } else if (spec.type === "bool") {
      out[spec.id] =
        typeof raw === "boolean"
          ? raw
          : typeof spec.default === "boolean"
            ? spec.default
            : false;
    } else {
      out[spec.id] =
        typeof raw === "string"
          ? raw
          : typeof spec.default === "string"
            ? spec.default
            : "#ffffff";
    }
  }
  return out;
}

/** Resolves localized parameter label from manifest.i18n with fallback to param id. */
export function resolvePackParamLabel(
  manifest: Pick<EffectPackManifestV1, "i18n">,
  spec: Pick<EffectPackParamSpec, "id" | "labelKey">,
  locale = "en",
): string {
  const base = locale.split("-")[0];
  return (
    manifest.i18n?.[locale]?.[spec.labelKey] ??
    manifest.i18n?.[base]?.[spec.labelKey] ??
    manifest.i18n?.en?.[spec.labelKey] ??
    spec.id
  );
}
