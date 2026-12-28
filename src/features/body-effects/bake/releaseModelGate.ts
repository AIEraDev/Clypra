/**
 * Release gate for subject-matte / body-effect model & runtime artifacts.
 *
 * Enforces the Phase 1 conformance invariant (§3.1 & §3.2 of
 * `docs/release-specifications/20-effects-conformance-template.md`):
 * - No remote model, runtime script, or WASM URLs in release builds.
 * - No GPL/copyleft or unknown-license artifacts.
 * - Only reviewed, supported native model descriptors may pass release checks.
 */

import {
  SUBJECT_MATTE_MODELS,
  type SubjectMatteModelDescriptor,
} from "./subjectMatteModels";

export interface ReleaseArtifactCandidate {
  modelId: string;
  license?: string;
  supportedNow?: boolean;
  modelUrl?: string;
  runtimeScriptUrl?: string;
  wasmBaseUrl?: string;
  checkpointSha256?: string;
}

export interface ReleaseModelGateViolation {
  code:
    | "remote-model-url"
    | "remote-runtime-url"
    | "remote-wasm-url"
    | "disallowed-license"
    | "unreviewed-model"
    | "unsupported-model"
    | "invalid-checkpoint-hash";
  field: string;
  detail: string;
}

export interface ReleaseModelGateResult {
  allowed: boolean;
  violations: ReleaseModelGateViolation[];
}

const ALLOWED_LICENSES = new Set(["Apache-2.0", "MIT", "BSD-2-Clause", "BSD-3-Clause"]);

function isRemoteUrl(value: string | undefined): boolean {
  if (!value) return false;
  return /^(https?:|\/\/)/i.test(value.trim());
}

function isDisallowedLicense(license: string | undefined): boolean {
  if (!license) return true;
  const normalized = license.trim();
  if (/^gpl|^agpl|^lgpl|^unknown$/i.test(normalized)) return true;
  return !ALLOWED_LICENSES.has(normalized);
}

export function validateReleaseModelArtifact(
  candidate: ReleaseArtifactCandidate,
  registry: readonly SubjectMatteModelDescriptor[] = SUBJECT_MATTE_MODELS,
): ReleaseModelGateResult {
  const violations: ReleaseModelGateViolation[] = [];

  if (isRemoteUrl(candidate.modelUrl)) {
    violations.push({
      code: "remote-model-url",
      field: "modelUrl",
      detail: `Remote model URL rejected in release build: ${candidate.modelUrl}`,
    });
  }
  if (isRemoteUrl(candidate.runtimeScriptUrl)) {
    violations.push({
      code: "remote-runtime-url",
      field: "runtimeScriptUrl",
      detail: `Remote runtime script URL rejected in release build: ${candidate.runtimeScriptUrl}`,
    });
  }
  if (isRemoteUrl(candidate.wasmBaseUrl)) {
    violations.push({
      code: "remote-wasm-url",
      field: "wasmBaseUrl",
      detail: `Remote WASM base URL rejected in release build: ${candidate.wasmBaseUrl}`,
    });
  }

  const descriptor = registry.find((entry) => entry.id === candidate.modelId);
  if (!descriptor) {
    violations.push({
      code: "unreviewed-model",
      field: "modelId",
      detail: `Model "${candidate.modelId}" is not present in the reviewed registry.`,
    });
  } else {
    const effectiveLicense = candidate.license ?? descriptor.license;
    if (isDisallowedLicense(effectiveLicense)) {
      violations.push({
        code: "disallowed-license",
        field: "license",
        detail: `Model "${candidate.modelId}" has disallowed or unknown license "${effectiveLicense}".`,
      });
    }
    if ((candidate.supportedNow ?? descriptor.supportedNow) !== true) {
      violations.push({
        code: "unsupported-model",
        field: "supportedNow",
        detail: `Model "${candidate.modelId}" is not approved for release execution.`,
      });
    }
  }

  if (
    candidate.checkpointSha256 !== undefined &&
    !/^[0-9a-f]{64}$/i.test(candidate.checkpointSha256.trim())
  ) {
    violations.push({
      code: "invalid-checkpoint-hash",
      field: "checkpointSha256",
      detail: "checkpointSha256 must be a 64-character hex SHA-256 digest.",
    });
  }

  return {
    allowed: violations.length === 0,
    violations,
  };
}
