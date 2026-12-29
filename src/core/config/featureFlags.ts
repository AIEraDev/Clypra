import { useSettingsStore } from "@/store/settingsStore";

/**
 * Runtime Feature Flag Keys (Release 7 Gate).
 *
 * Risky motion features (speed ramping, reverse playback/shuttle) can be
 * disabled at runtime via Settings or build-time via VITE_CLYPRA_FF_* env vars.
 */
export type FeatureFlagKey =
  | "speedRamping"
  | "reversePlayback"
  | "subjectMatteModels"
  | "showUnvalidatedCatalogItems";

export interface FeatureFlagDefinition {
  key: FeatureFlagKey;
  envVar:
    | "VITE_CLYPRA_FF_SPEED_RAMPING"
    | "VITE_CLYPRA_FF_REVERSE_PLAYBACK"
    | "VITE_CLYPRA_FF_SUBJECT_MATTE_MODELS"
    | "VITE_CLYPRA_FF_SHOW_UNVALIDATED_CATALOG";
  defaultEnabled: boolean;
  labelKey: string;
  descriptionKey: string;
}

export const FEATURE_FLAGS: Record<FeatureFlagKey, FeatureFlagDefinition> = {
  speedRamping: {
    key: "speedRamping",
    envVar: "VITE_CLYPRA_FF_SPEED_RAMPING",
    defaultEnabled: true,
    labelKey: "settings.editor.flags.speedRamping",
    descriptionKey: "settings.editor.flags.speedRampingDesc",
  },
  reversePlayback: {
    key: "reversePlayback",
    envVar: "VITE_CLYPRA_FF_REVERSE_PLAYBACK",
    defaultEnabled: true,
    labelKey: "settings.editor.flags.reversePlayback",
    descriptionKey: "settings.editor.flags.reversePlaybackDesc",
  },
  subjectMatteModels: {
    key: "subjectMatteModels",
    envVar: "VITE_CLYPRA_FF_SUBJECT_MATTE_MODELS",
    defaultEnabled: false,
    labelKey: "settings.editor.flags.subjectMatteModels",
    descriptionKey: "settings.editor.flags.subjectMatteModelsDesc",
  },
  showUnvalidatedCatalogItems: {
    key: "showUnvalidatedCatalogItems",
    envVar: "VITE_CLYPRA_FF_SHOW_UNVALIDATED_CATALOG",
    defaultEnabled: false,
    labelKey: "settings.editor.flags.showUnvalidatedCatalogItems",
    descriptionKey: "settings.editor.flags.showUnvalidatedCatalogItemsDesc",
  },
};

function readEnvFlagOverride(
  envVar: FeatureFlagDefinition["envVar"],
): boolean | null {
  try {
    const env =
      typeof import.meta !== "undefined"
        ? ((import.meta as { env?: Record<string, string | undefined> }).env ??
          {})
        : {};
    const raw = env[envVar];
    if (raw === "0" || raw === "false") return false;
    if (raw === "1" || raw === "true") return true;
  } catch {
    // Ignore env read errors outside Vite
  }
  return null;
}

/**
 * Resolves whether a feature flag is currently enabled.
 * Priority: explicit VITE_CLYPRA_FF_* env override > user setting > defaultEnabled.
 */
export function resolveFeatureFlag(
  key: FeatureFlagKey,
  userOverrides?: Partial<Record<FeatureFlagKey, boolean>>,
): boolean {
  const def = FEATURE_FLAGS[key];
  const envOverride = readEnvFlagOverride(def.envVar);
  if (envOverride !== null) return envOverride;
  const userValue = userOverrides?.[key];
  if (typeof userValue === "boolean") return userValue;
  return def.defaultEnabled;
}

/** Non-React helper to query a feature flag synchronously. */
export function isFeatureEnabled(key: FeatureFlagKey): boolean {
  return resolveFeatureFlag(key, useSettingsStore.getState().experimentalFlags);
}

/** React hook that subscribes to changes in the underlying experimentalFlags setting. */
export function useFeatureFlag(key: FeatureFlagKey): boolean {
  const userOverrides = useSettingsStore((s) => s.experimentalFlags);
  return resolveFeatureFlag(key, userOverrides);
}
