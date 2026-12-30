/**
 * Shared app version compatibility gating helper.
 *
 * Evaluates optional version constraints on features, remote catalog items,
 * and project/artifact schemas against the running app version (and platform).
 * Fail-safe by design: missing or unparseable constraints never block usage
 * of offline or legacy local content.
 */

import { getAppVersionSync } from "./appVersion";

export type ClypraPlatform = "desktop" | "ios" | "android" | "web";

export type CompatibilityFallback =
  | "hide"
  | "lock-with-update"
  | "degrade"
  | "block";

export type CompatibilityReason =
  | "app-too-old"
  | "app-too-new"
  | "schema-too-new"
  | "renderer-too-new";

export type PlatformVersionSpec =
  | string
  | Partial<Record<ClypraPlatform, string>>;

export interface VersionConstraint {
  minAppVersion?: PlatformVersionSpec;
  maxAppVersion?: PlatformVersionSpec;
  minSchemaVersion?: number;
  minRendererVersion?: string;
  fallback?: CompatibilityFallback;
}

export type CompatibilityResult =
  | { compatible: true }
  | {
      compatible: false;
      reason: CompatibilityReason;
      requiredVersion: string;
      currentVersion: string;
      action: "update" | "none";
      fallback: CompatibilityFallback;
    };

export interface VersionGatedFeatureDefinition extends VersionConstraint {
  featureId: string;
  labelKey?: string;
}

/**
 * Declarative registry for features whose runtime support starts at (or ends
 * at) a specific app release. Keep entries additive and platform-scoped so
 * desktop, iOS, and Android can roll out independently.
 */
export const VERSION_GATED_FEATURES: Record<
  string,
  VersionGatedFeatureDefinition
> = {
  subjectMatteModels: {
    featureId: "subjectMatteModels",
    minAppVersion: { desktop: "1.9.5" },
    fallback: "lock-with-update",
  },
};

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
}

const SEMVER_RE =
  /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Parse a SemVer 2.0-like version string (accepts optional leading `v`,
 * missing minor/patch, pre-release identifiers, and ignores build metadata).
 * Returns null for invalid strings.
 */
export function parseSemver(raw: string | null | undefined): ParsedSemver | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = SEMVER_RE.exec(trimmed);
  if (!match) return null;
  const major = Number.parseInt(match[1], 10);
  const minor = match[2] !== undefined ? Number.parseInt(match[2], 10) : 0;
  const patch = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;
  if (
    !Number.isFinite(major) ||
    !Number.isFinite(minor) ||
    !Number.isFinite(patch)
  ) {
    return null;
  }
  const prerelease = match[4]
    ? match[4].split(".").map((id) => (/^\d+$/.test(id) ? Number.parseInt(id, 10) : id))
    : [];
  return { major, minor, patch, prerelease };
}

/**
 * Compare two SemVer strings:
 * - returns `-1` if `a < b`
 * - returns `0` if `a === b`
 * - returns `1` if `a > b`
 * - returns `null` if either version cannot be parsed
 *
 * Pre-release precedence follows SemVer 2.0 (`1.9.5-rc.1 < 1.9.5`).
 */
export function compareSemver(
  a: string | null | undefined,
  b: string | null | undefined,
): -1 | 0 | 1 | null {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = typeof ai === "number";
    const bNum = typeof bi === "number";
    if (aNum && bNum) return ai < bi ? -1 : 1;
    if (aNum !== bNum) return aNum ? -1 : 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
}

/** Returns true when `required` is strictly newer than `current`. */
export function isVersionNewer(
  required: string | null | undefined,
  current: string | null | undefined,
): boolean {
  return compareSemver(required, current) === 1;
}

/** Resolve a scalar or per-platform version string for the given platform. */
export function resolveConstraintForPlatform(
  spec: PlatformVersionSpec | undefined,
  platform: ClypraPlatform,
): string | undefined {
  if (!spec) return undefined;
  if (typeof spec === "string") return spec;
  return spec[platform];
}

export interface CompatibilityCheckOptions {
  currentAppVersion?: string;
  platform?: ClypraPlatform;
  currentSchemaVersion?: number;
  currentRendererVersion?: string;
}

/**
 * Evaluate a `VersionConstraint` against the running app version, schema
 * version, and renderer version.
 */
export function checkVersionCompatibility(
  constraint: VersionConstraint | null | undefined,
  options: CompatibilityCheckOptions = {},
): CompatibilityResult {
  if (!constraint) return { compatible: true };
  const platform: ClypraPlatform = options.platform ?? "desktop";
  const currentAppVersion = options.currentAppVersion ?? getAppVersionSync();
  const fallback: CompatibilityFallback =
    constraint.fallback ?? "lock-with-update";

  const minApp = resolveConstraintForPlatform(constraint.minAppVersion, platform);
  if (minApp && isVersionNewer(minApp, currentAppVersion)) {
    return {
      compatible: false,
      reason: "app-too-old",
      requiredVersion: minApp,
      currentVersion: currentAppVersion,
      action: "update",
      fallback,
    };
  }

  const maxApp = resolveConstraintForPlatform(constraint.maxAppVersion, platform);
  if (maxApp && compareSemver(currentAppVersion, maxApp) === 1) {
    return {
      compatible: false,
      reason: "app-too-new",
      requiredVersion: maxApp,
      currentVersion: currentAppVersion,
      action: "none",
      fallback,
    };
  }

  if (
    typeof constraint.minSchemaVersion === "number" &&
    typeof options.currentSchemaVersion === "number" &&
    constraint.minSchemaVersion > options.currentSchemaVersion
  ) {
    return {
      compatible: false,
      reason: "schema-too-new",
      requiredVersion: String(constraint.minSchemaVersion),
      currentVersion: String(options.currentSchemaVersion),
      action: "update",
      fallback,
    };
  }

  if (
    constraint.minRendererVersion &&
    options.currentRendererVersion &&
    isVersionNewer(constraint.minRendererVersion, options.currentRendererVersion)
  ) {
    return {
      compatible: false,
      reason: "renderer-too-new",
      requiredVersion: constraint.minRendererVersion,
      currentVersion: options.currentRendererVersion,
      action: "update",
      fallback,
    };
  }

  return { compatible: true };
}

/**
 * Extract a normalized `VersionConstraint` from any API catalog item or
 * manifest carrying `compatibility`, top-level `minAppVersion`, or
 * `revision.rendererVersion`.
 */
export function extractItemVersionConstraint(
  item: unknown,
): VersionConstraint | null {
  if (!item || typeof item !== "object") return null;
  const record = item as Record<string, unknown>;
  const nested =
    record.compatibility && typeof record.compatibility === "object"
      ? (record.compatibility as VersionConstraint)
      : undefined;
  const revision =
    record.revision && typeof record.revision === "object"
      ? (record.revision as Record<string, unknown>)
      : undefined;

  const minAppVersion =
    nested?.minAppVersion ??
    (typeof record.minAppVersion === "string" ||
    (record.minAppVersion && typeof record.minAppVersion === "object")
      ? (record.minAppVersion as PlatformVersionSpec)
      : undefined);
  const maxAppVersion = nested?.maxAppVersion;
  const minSchemaVersion =
    typeof nested?.minSchemaVersion === "number"
      ? nested.minSchemaVersion
      : typeof record.minSchemaVersion === "number"
        ? record.minSchemaVersion
        : undefined;
  const minRendererVersion =
    typeof nested?.minRendererVersion === "string"
      ? nested.minRendererVersion
      : typeof revision?.rendererVersion === "string"
        ? revision.rendererVersion
        : undefined;
  const fallback = nested?.fallback;

  if (
    !minAppVersion &&
    !maxAppVersion &&
    minSchemaVersion === undefined &&
    !minRendererVersion
  ) {
    return null;
  }

  return {
    ...(minAppVersion ? { minAppVersion } : {}),
    ...(maxAppVersion ? { maxAppVersion } : {}),
    ...(minSchemaVersion !== undefined ? { minSchemaVersion } : {}),
    ...(minRendererVersion ? { minRendererVersion } : {}),
    ...(fallback ? { fallback } : {}),
  };
}

/** Check whether a registered version-gated feature is supported on this build. */
export function checkFeatureCompatibility(
  featureId: string,
  options: CompatibilityCheckOptions = {},
): CompatibilityResult {
  const def = VERSION_GATED_FEATURES[featureId];
  if (!def) return { compatible: true };
  return checkVersionCompatibility(def, options);
}
