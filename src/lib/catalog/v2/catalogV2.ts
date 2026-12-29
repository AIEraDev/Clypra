/**
 * Catalog v2 entry schema validator & admission rule checker (clypra-only Stage 1).
 *
 * Enforces `docs/release-specifications/22-catalog-v2-design.md`:
 * - Strict param validation: unknown keys are rejected (and throw in dev).
 * - Projects reference `{ id, version }` (immutable published versions).
 * - Admission rule: `status: "published"` requires a complete, hashed
 *   reliability card with golden-frame human approval and kind-specific checks.
 */

export type CatalogKindV2 = "filter" | "transition" | "video-effect" | "body-effect";
export type CatalogStatusV2 = "draft" | "local-validated" | "published";
export type MatteNeedV2 = "none" | "silhouette" | "edge";
export type PreviewFallbackV2 = "baked-only" | "live-worker";
export type ParamUnitV2 = "none" | "px" | "deg" | "seconds" | "ratio" | "percent" | "color-hex" | "count";
export type ParamScalingV2 = "none" | "resolution-width" | "resolution-height" | "resolution-min" | "duration";

export interface CatalogParamSpecV2 {
  key: string;
  type: "number" | "boolean" | "string" | "enum";
  default: number | boolean | string;
  min?: number;
  max?: number;
  step?: number;
  pattern?: string;
  values?: string[];
  unit: ParamUnitV2;
  scaling: ParamScalingV2;
  neutralValue?: number | boolean | string | null;
}

export interface CatalogDeterminismSpecV2 {
  deterministic: boolean;
  seeded: boolean;
  seedParamKey?: string;
  requiresPreviousFrame: boolean;
}

export interface CatalogConformanceRefV2 {
  caseId: string;
  cardSha256: string | null;
  appCommit: string | null;
  validatedAt: string | null;
}

export interface CatalogEntryV2 {
  schemaVersion: 2;
  id: string;
  kind: CatalogKindV2;
  version: number;
  status: CatalogStatusV2;
  category: string;
  displayNameKey: string;
  renderer: {
    id: string;
    engineMinVersion: string;
  };
  defaultDurationSeconds?: number;
  easing?: string;
  blendSpace?: "linear-light" | "srgb";
  /** For body-effect entries, defaults to "baked-only" in release builds. */
  previewFallback?: PreviewFallbackV2;
  params: CatalogParamSpecV2[];
  determinism: CatalogDeterminismSpecV2;
  matteNeed: MatteNeedV2;
  conformance: CatalogConformanceRefV2;
}

export interface ReliabilityCardV2 {
  schemaVersion: 2;
  entryId: string;
  entryVersion: number;
  kind: CatalogKindV2;
  appCommit: string;
  validatedAt: string;
  contract: {
    passed: boolean;
    unknownParamsRejected: boolean;
    neutralParamVerified: boolean;
  };
  seekIndependence: { passed: boolean; maxAbsDiff: number };
  resolutionFpsIndependence: {
    passed: boolean;
    resolutions: string[];
    frameRates: number[];
  };
  performance: {
    passed: boolean;
    meanFrameMs: number;
    budgetFrameMs: number;
    stackedPlaybackDroppedFrames: number;
  };
  goldenFrames: {
    paths: string[];
    humanApproval: {
      approved: boolean;
      reviewer: string | null;
      approvedAt: string | null;
    };
  };
  transitionChecks?: {
    passed: boolean;
    endpointStartMatchesOutgoing: boolean;
    endpointEndMatchesIncoming: boolean;
    noFlashMidpoint: boolean;
    mismatchedAspectPassed: boolean;
    reversePassed: boolean;
  };
  matteChecks?: {
    passed: boolean;
    bakedExportEffectPresent: boolean;
    unbakedExportBlocked: boolean;
    edgeCoordsVerified: boolean;
    noRemoteUrls: boolean;
  };
  compositorStage: { passed: boolean; p999MaxAbsError: number; psnrDb: number | "inf" };
  encodeStage?: {
    passed: boolean;
    /** Absolute PSNR (informational only; no longer gates admission). */
    psnrDb?: number;
    /** Baseline (no-effect) encoded PSNR on the same content (dB). */
    baselinePsnrDb?: number;
    /** Maximum allowed drop below baselinePsnrDb (default 1.0 dB). */
    maxDropFromBaselineDb?: number;
    /** Legacy constant offset (informational only). */
    maxConstOffset?: number;
    /** Per-cell max absolute RGB bias on neutral greys (encode stage only, <= 1/255). */
    greysMaxAbsBias?: number;
    /** Per-cell max absolute RGB bias on saturated primaries (encode stage only, <= 4/255). */
    saturatedMaxAbsBias?: number;
  };
  failureClass?: "effect" | "export-pipeline" | "harness";
  passed: boolean;
}

const ID_PREFIX: Record<CatalogKindV2, string> = {
  filter: "flt-",
  transition: "tr-",
  "video-effect": "fx-",
  "body-effect": "bfx-",
};

const VALID_CATEGORIES: Record<CatalogKindV2, ReadonlySet<string>> = {
  filter: new Set(["cinematic", "vintage", "bw", "vivid", "warm", "cool", "moody", "portrait"]),
  transition: new Set(["dissolve", "wipe", "slide", "optical", "geometric", "motion"]),
  "video-effect": new Set(["light", "film", "optical", "distortion", "stylize", "retro", "essentials"]),
  "body-effect": new Set(["outline", "glow", "particles", "cutout"]),
};

const HEX64_RE = /^[0-9a-f]{64}$/i;
const SHA40_RE = /^[0-9a-f]{40}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Strictly validate and sanitize params against a CatalogEntryV2. */
export function validateEntryParamsV2(
  entry: CatalogEntryV2,
  supplied: Record<string, unknown>,
  options: { isDev?: boolean } = {},
): { valid: boolean; params: Record<string, number | boolean | string>; errors: string[] } {
  const errors: string[] = [];
  const specs = new Map(entry.params.map((p) => [p.key, p]));

  for (const key of Object.keys(supplied)) {
    if (!specs.has(key)) {
      errors.push(`Unknown param "${key}" for ${entry.id}@v${entry.version}`);
    }
  }
  if (errors.length > 0 && options.isDev) {
    throw new Error(errors.join("; "));
  }

  const out: Record<string, number | boolean | string> = {};
  for (const spec of entry.params) {
    const raw = supplied[spec.key] !== undefined ? supplied[spec.key] : spec.default;
    if (spec.type === "number") {
      if (typeof raw !== "number" || !Number.isFinite(raw)) {
        errors.push(`Param "${spec.key}" must be a finite number`);
        continue;
      }
      if (spec.min !== undefined && raw < spec.min) {
        errors.push(`Param "${spec.key}" (${raw}) is below min ${spec.min}`);
        continue;
      }
      if (spec.max !== undefined && raw > spec.max) {
        errors.push(`Param "${spec.key}" (${raw}) exceeds max ${spec.max}`);
        continue;
      }
      out[spec.key] = raw;
    } else if (spec.type === "boolean") {
      if (typeof raw !== "boolean") {
        errors.push(`Param "${spec.key}" must be boolean`);
        continue;
      }
      out[spec.key] = raw;
    } else if (spec.type === "enum") {
      if (typeof raw !== "string" || !spec.values?.includes(raw)) {
        errors.push(`Param "${spec.key}" must be one of: ${(spec.values ?? []).join(", ")}`);
        continue;
      }
      out[spec.key] = raw;
    } else {
      if (typeof raw !== "string") {
        errors.push(`Param "${spec.key}" must be string`);
        continue;
      }
      if (spec.pattern && !new RegExp(spec.pattern).test(raw)) {
        errors.push(`Param "${spec.key}" does not match ${spec.pattern}`);
        continue;
      }
      out[spec.key] = raw;
    }
  }

  return { valid: errors.length === 0, params: out, errors };
}

/** Validate entry schema structure (independent of reliability card). */
export function validateCatalogEntryV2(entry: CatalogEntryV2): string[] {
  const errors: string[] = [];
  if (entry.schemaVersion !== 2) errors.push("schemaVersion must be 2");
  if (!entry.id.startsWith(ID_PREFIX[entry.kind])) {
    errors.push(`id "${entry.id}" must start with "${ID_PREFIX[entry.kind]}"`);
  }
  if (!Number.isInteger(entry.version) || entry.version < 1) {
    errors.push("version must be an integer >= 1");
  }
  if (!VALID_CATEGORIES[entry.kind].has(entry.category)) {
    errors.push(`category "${entry.category}" is invalid for kind "${entry.kind}"`);
  }
  if (entry.kind === "body-effect" && entry.matteNeed === "none") {
    errors.push("body-effect entries must declare matteNeed silhouette or edge");
  }
  if (entry.kind === "body-effect" && entry.previewFallback === "live-worker") {
    // Allowed only as a dev-only hint; release builds enforce baked-only.
  }
  if (entry.kind !== "body-effect" && entry.matteNeed !== "none") {
    errors.push(`kind "${entry.kind}" must declare matteNeed "none"`);
  }
  return errors;
}

/** Resolve the effective preview fallback for a body-effect entry (baked-only in release). */
export function resolveBodyEffectPreviewFallbackV2(
  entry: Pick<CatalogEntryV2, "kind" | "previewFallback">,
  isRelease: boolean = Boolean(import.meta.env?.PROD),
): PreviewFallbackV2 {
  if (entry.kind !== "body-effect") return "baked-only";
  if (isRelease) return "baked-only";
  return entry.previewFallback ?? "baked-only";
}

/**
 * Enforce the Catalog v2 admission rule: an entry may ONLY be published when
 * accompanied by a complete, passing reliability card with human golden-frame
 * approval.
 */
export function checkPublishAdmissionV2(
  entry: CatalogEntryV2,
  card: ReliabilityCardV2 | null | undefined,
): { allowed: boolean; violations: string[] } {
  const violations = validateCatalogEntryV2(entry);
  if (entry.status !== "published") {
    return { allowed: violations.length === 0, violations };
  }

  if (!card) {
    violations.push("Published entry requires a reliability card.");
    return { allowed: false, violations };
  }
  if (!entry.conformance.cardSha256 || !HEX64_RE.test(entry.conformance.cardSha256)) {
    violations.push("Published entry requires a 64-char hex conformance.cardSha256.");
  }
  if (!entry.conformance.appCommit || !SHA40_RE.test(entry.conformance.appCommit)) {
    violations.push("Published entry requires a 40-char hex conformance.appCommit.");
  }
  if (!entry.conformance.validatedAt || !ISO_DATE_RE.test(entry.conformance.validatedAt)) {
    violations.push("Published entry requires an ISO YYYY-MM-DD conformance.validatedAt.");
  }
  if (card.entryId !== entry.id || card.entryVersion !== entry.version) {
    violations.push("Reliability card entryId/entryVersion does not match entry.");
  }
  if (!card.passed) violations.push("Reliability card passed must be true.");
  if (!card.contract.passed || !card.contract.unknownParamsRejected || !card.contract.neutralParamVerified) {
    violations.push("Contract checks (incl. unknown param rejection & neutral param) must pass.");
  }
  if (!card.seekIndependence.passed) violations.push("Seek independence check must pass.");
  if (
    !card.resolutionFpsIndependence.passed ||
    !["720p", "1080p", "4K"].every((r) => card.resolutionFpsIndependence.resolutions.includes(r))
  ) {
    violations.push("Resolution/fps independence must pass across 720p, 1080p, and 4K.");
  }
  if (!card.performance.passed || card.performance.stackedPlaybackDroppedFrames > 0) {
    violations.push("Performance budget and stacked playback (0 dropped frames) must pass.");
  }
  if (
    card.goldenFrames.paths.length === 0 ||
    !card.goldenFrames.humanApproval.approved ||
    !card.goldenFrames.humanApproval.reviewer ||
    !card.goldenFrames.humanApproval.approvedAt
  ) {
    violations.push("Golden frames require recorded human approval (reviewer + date).");
  }
  if (entry.kind === "transition") {
    const tc = card.transitionChecks;
    if (
      !tc ||
      !tc.passed ||
      !tc.endpointStartMatchesOutgoing ||
      !tc.endpointEndMatchesIncoming ||
      !tc.noFlashMidpoint ||
      !tc.mismatchedAspectPassed ||
      !tc.reversePassed
    ) {
      violations.push("Transition card must pass endpoint, no-flash, aspect, and reverse checks.");
    }
  }
  if (entry.kind === "body-effect") {
    const mc = card.matteChecks;
    if (
      !mc ||
      !mc.passed ||
      !mc.bakedExportEffectPresent ||
      !mc.unbakedExportBlocked ||
      !mc.edgeCoordsVerified ||
      !mc.noRemoteUrls
    ) {
      violations.push(
        "Body-effect card must pass baked, unbaked-block, edge-coord, and no-remote-URLs checks.",
      );
    }
  }
  if (!card.compositorStage.passed || card.compositorStage.p999MaxAbsError > 8) {
    violations.push("Compositor stage must pass with p99.9 <= 8/255.");
  }
  if (card.encodeStage) {
    const es = card.encodeStage;
    const maxDrop = es.maxDropFromBaselineDb ?? 1.0;
    if (!es.passed) {
      violations.push("Encode stage passed must be true.");
    }
    if (
      es.greysMaxAbsBias !== undefined &&
      es.greysMaxAbsBias > 1
    ) {
      violations.push(
        `Encode stage grey bias (${es.greysMaxAbsBias}/255) exceeds +/-1/255 ceiling.`,
      );
    }
    if (
      es.saturatedMaxAbsBias !== undefined &&
      es.saturatedMaxAbsBias > 4
    ) {
      violations.push(
        `Encode stage saturated primary bias (${es.saturatedMaxAbsBias}/255) exceeds +/-4/255 ceiling.`,
      );
    }
    if (
      es.psnrDb !== undefined &&
      es.baselinePsnrDb !== undefined &&
      es.psnrDb < es.baselinePsnrDb - maxDrop
    ) {
      violations.push(
        `Encode stage PSNR (${es.psnrDb} dB) is more than ${maxDrop} dB below baseline (${es.baselinePsnrDb} dB).`,
      );
    }
  }

  return { allowed: violations.length === 0, violations };
}
