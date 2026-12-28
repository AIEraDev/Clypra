import fs from "node:fs";
import path from "node:path";

const SCHEMA_VERSION = 1;
const SHA256 = /^[0-9a-f]{64}$/;
const ID = /^[a-z0-9][a-z0-9._-]*$/;
const CATEGORIES = new Set([
  "green-screen", "hair", "motion-blur", "hands", "loose-clothing",
  "glasses", "similar-colour-background", "low-light", "backlight",
  "two-people", "small-subject", "fast-movement", "partial-occlusion",
  "background", "no-person",
]);

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function required(value, keys, location, errors) {
  for (const key of keys) {
    if (!Object.hasOwn(value, key)) errors.push(location + "." + key + " is required");
  }
}

function string(value, location, errors) {
  if (typeof value !== "string" || value.length === 0) errors.push(location + " must be a non-empty string");
}

function integer(value, location, errors, min, max) {
  if (!Number.isInteger(value) || (min !== undefined && value < min) || (max !== undefined && value > max)) {
    errors.push(location + " must be an integer");
  }
}

function number(value, location, errors, min, max, exclusiveMin) {
  if (
    typeof value !== "number" || !Number.isFinite(value) ||
    (min !== undefined && value < min) ||
    (exclusiveMin !== undefined && value <= exclusiveMin) ||
    (max !== undefined && value > max)
  ) errors.push(location + " must be a finite number in the permitted range");
}

function sha256(value, location, errors) {
  if (typeof value !== "string" || !SHA256.test(value)) errors.push(location + " must be a lowercase SHA-256 hex digest");
}

function license(value, location, errors) {
  if (!isRecord(value)) {
    errors.push(location + " must be an object");
    return;
  }
  required(value, ["spdxId", "sourceUrl", "auditStatus"], location, errors);
  string(value.spdxId, location + ".spdxId", errors);
  string(value.sourceUrl, location + ".sourceUrl", errors);
  if (!["verified", "needs-review", "evaluation-only"].includes(value.auditStatus)) errors.push(location + ".auditStatus is invalid");
}

function model(value, index, errors) {
  const location = "models[" + index + "]";
  if (!isRecord(value)) {
    errors.push(location + " must be an object");
    return;
  }
  required(value, ["id", "displayName", "version", "checkpointSha256", "runtime", "inputWidth", "inputHeight", "preprocessing", "shipPolicy", "license"], location, errors);
  string(value.id, location + ".id", errors);
  if (typeof value.id === "string" && !ID.test(value.id)) errors.push(location + ".id is invalid");
  string(value.displayName, location + ".displayName", errors);
  string(value.version, location + ".version", errors);
  sha256(value.checkpointSha256, location + ".checkpointSha256", errors);
  if (!["onnxruntime", "coreml", "mediapipe", "other"].includes(value.runtime)) errors.push(location + ".runtime is invalid");
  integer(value.inputWidth, location + ".inputWidth", errors, 16, 4096);
  integer(value.inputHeight, location + ".inputHeight", errors, 16, 4096);
  string(value.preprocessing, location + ".preprocessing", errors);
  if (!["candidate", "offline-only", "approved-for-shipping"].includes(value.shipPolicy)) errors.push(location + ".shipPolicy is invalid");
  license(value.license, location + ".license", errors);
}

function referenceProvider(value, index, errors) {
  const location = "referenceProviders[" + index + "]";
  if (!isRecord(value)) {
    errors.push(location + " must be an object");
    return;
  }
  required(value, ["id", "displayName", "version", "checkpointSha256", "runtime", "purpose", "shipPolicy", "license"], location, errors);
  string(value.id, location + ".id", errors);
  if (typeof value.id === "string" && !ID.test(value.id)) errors.push(location + ".id is invalid");
  string(value.displayName, location + ".displayName", errors);
  string(value.version, location + ".version", errors);
  sha256(value.checkpointSha256, location + ".checkpointSha256", errors);
  if (!["python", "onnxruntime", "coreml", "other"].includes(value.runtime)) errors.push(location + ".runtime is invalid");
  if (value.purpose !== "reference-drafting") errors.push(location + ".purpose must be reference-drafting");
  if (value.shipPolicy !== "offline-only") errors.push(location + ".shipPolicy must be offline-only");
  license(value.license, location + ".license", errors);
}

function frame(value, clip, clipIndex, frameIndex, errors) {
  const location = "clips[" + clipIndex + "].frames[" + frameIndex + "]";
  if (!isRecord(value)) {
    errors.push(location + " must be an object");
    return;
  }
  required(value, ["timestampUs"], location, errors);
  integer(value.timestampUs, location + ".timestampUs", errors, 0);
  if (value.calibrationExcluded !== undefined && typeof value.calibrationExcluded !== "boolean") errors.push(location + ".calibrationExcluded must be boolean");
  if (value.decodedFrame !== undefined) {
    const decoded = value.decodedFrame;
    if (!isRecord(decoded)) {
      errors.push(location + ".decodedFrame must be an object");
    } else {
      required(decoded, ["frameIndex", "path", "sha256", "width", "height"], location + ".decodedFrame", errors);
      integer(decoded.frameIndex, location + ".decodedFrame.frameIndex", errors, 0);
      string(decoded.path, location + ".decodedFrame.path", errors);
      sha256(decoded.sha256, location + ".decodedFrame.sha256", errors);
      integer(decoded.width, location + ".decodedFrame.width", errors, 16, 16384);
      integer(decoded.height, location + ".decodedFrame.height", errors, 16, 16384);
      if (decoded.width !== undefined && decoded.width !== clip.width) {
        errors.push(location + ".decodedFrame.width must match the evaluation clip width");
      }
      if (decoded.height !== undefined && decoded.height !== clip.height) {
        errors.push(location + ".decodedFrame.height must match the evaluation clip height");
      }
    }
  }
  if (value.reference === undefined && (clip.referenceTier === "keyed" || clip.referenceTier === "hand-made") && clip.referenceStatus !== "reference-limited") {
    errors.push(location + ".reference is required for authoritative reference tiers");
    return;
  }
  if (value.reference === undefined) return;
  if (!isRecord(value.reference)) {
    errors.push(location + ".reference must be an object");
    return;
  }
  const reference = value.reference;
  required(reference, ["path", "sha256", "width", "height", "format", "owner", "license"], location + ".reference", errors);
  string(reference.path, location + ".reference.path", errors);
  sha256(reference.sha256, location + ".reference.sha256", errors);
  integer(reference.width, location + ".reference.width", errors, 16, 16384);
  integer(reference.height, location + ".reference.height", errors, 16, 16384);
  if (reference.format !== "png-alpha-8bit") errors.push(location + ".reference.format must be png-alpha-8bit");
  string(reference.owner, location + ".reference.owner", errors);
  string(reference.license, location + ".reference.license", errors);
  if (reference.width !== clip.width || reference.height !== clip.height) errors.push(location + ".reference dimensions must match the source clip");
}

function clip(value, index, errors) {
  const location = "clips[" + index + "]";
  if (!isRecord(value)) {
    errors.push(location + " must be an object");
    return;
  }
  required(value, ["id", "split", "referenceTier", "sourceSha256", "source", "width", "height", "durationUs", "fps", "categories", "frames"], location, errors);
  string(value.id, location + ".id", errors);
  if (typeof value.id === "string" && !ID.test(value.id)) errors.push(location + ".id is invalid");
  if (!["development", "holdout"].includes(value.split)) errors.push(location + ".split is invalid");
  if (!["provisional", "human-preference", "keyed", "hand-made"].includes(value.referenceTier)) errors.push(location + ".referenceTier is invalid");
  if (value.referenceStatus !== undefined && value.referenceStatus !== "reference-limited") errors.push(location + ".referenceStatus is invalid");
  if (value.referenceStatus === "reference-limited") string(value.referenceLimitReason, location + ".referenceLimitReason", errors);
  if (value.fixtureRole !== undefined && !["person", "background", "no-person"].includes(value.fixtureRole)) errors.push(location + ".fixtureRole is invalid");
  if (value.productionArtifacts !== undefined) {
    if (!isRecord(value.productionArtifacts)) errors.push(location + ".productionArtifacts must be an object keyed by model id");
    else for (const [modelId, artifactPath] of Object.entries(value.productionArtifacts)) {
      if (!ID.test(modelId)) errors.push(location + `.productionArtifacts.${modelId} has an invalid model id`);
      string(artifactPath, location + `.productionArtifacts.${modelId}`, errors);
    }
  }
  sha256(value.sourceSha256, location + ".sourceSha256", errors);
  if (!isRecord(value.source)) {
    errors.push(location + ".source must be an object");
  } else {
    required(value.source, ["path", "owner", "license"], location + ".source", errors);
    string(value.source.path, location + ".source.path", errors);
    string(value.source.owner, location + ".source.owner", errors);
    string(value.source.license, location + ".source.license", errors);
  }
  integer(value.width, location + ".width", errors, 16, 16384);
  integer(value.height, location + ".height", errors, 16, 16384);
  integer(value.durationUs, location + ".durationUs", errors, 1);
  number(value.fps, location + ".fps", errors, undefined, 240, 0);
  if (!Array.isArray(value.categories) || value.categories.length === 0) {
    errors.push(location + ".categories must contain at least one category");
  } else {
    if (new Set(value.categories).size !== value.categories.length) errors.push(location + ".categories must be unique");
    for (const category of value.categories) if (!CATEGORIES.has(category)) errors.push(location + ".categories contains an unknown category: " + category);
  }
  if (value.review !== undefined) {
    if (!isRecord(value.review)) errors.push(location + ".review must be an object");
    else {
      required(value.review, ["reason", "note"], location + ".review", errors);
      if (!["reference-hole", "model-miss", "footage-difficulty"].includes(value.review.reason)) {
        errors.push(location + ".review.reason is invalid");
      }
      string(value.review.note, location + ".review.note", errors);
    }
  }
  if (!Array.isArray(value.frames) || value.frames.length < 3) {
    errors.push(location + ".frames must contain at least three reference frames");
    return;
  }
  const timestamps = new Set();
  value.frames.forEach((item, frameIndex) => {
    frame(item, value, index, frameIndex, errors);
    if (timestamps.has(item?.timestampUs)) errors.push(location + ".frames timestamps must be unique");
    timestamps.add(item?.timestampUs);
    if (typeof item?.timestampUs === "number" && typeof value.durationUs === "number" && item.timestampUs >= value.durationUs) {
      errors.push(location + ".frames[" + frameIndex + "].timestampUs must be inside the clip");
    }
  });
}

export function validateSubjectMatteManifest(manifest) {
  const errors = [];
  if (!isRecord(manifest)) return ["manifest must be an object"];
  required(manifest, ["schemaVersion", "manifestId", "appCommit", "decisionRule", "runConfig", "models", "clips"], "manifest", errors);
  if (manifest.schemaVersion !== SCHEMA_VERSION) errors.push("manifest.schemaVersion must be 1");
  string(manifest.manifestId, "manifest.manifestId", errors);
  if (typeof manifest.manifestId === "string" && !ID.test(manifest.manifestId)) errors.push("manifest.manifestId is invalid");
  if (typeof manifest.appCommit !== "string" || !/^[0-9a-f]{40}$/.test(manifest.appCommit)) errors.push("manifest.appCommit must be a 40-character lowercase commit hash");

  const rule = manifest.decisionRule;
  if (!isRecord(rule)) errors.push("manifest.decisionRule must be an object");
  else {
    required(rule, ["primaryMetric", "boundaryTolerancePx", "edgeBandWidthFractionOfShortSide", "maxWorst10PercentDrop", "minimumWinningCategories", "confidenceLevel"], "manifest.decisionRule", errors);
    if (rule.primaryMetric !== "medianIoU") errors.push("manifest.decisionRule.primaryMetric must be medianIoU");
    integer(rule.boundaryTolerancePx, "manifest.decisionRule.boundaryTolerancePx", errors, 1, 32);
    number(rule.edgeBandWidthFractionOfShortSide, "manifest.decisionRule.edgeBandWidthFractionOfShortSide", errors, undefined, 0.25, 0);
    number(rule.maxWorst10PercentDrop, "manifest.decisionRule.maxWorst10PercentDrop", errors, 0, 1);
    integer(rule.minimumWinningCategories, "manifest.decisionRule.minimumWinningCategories", errors, 1);
    if (![0.9, 0.95, 0.99].includes(rule.confidenceLevel)) errors.push("manifest.decisionRule.confidenceLevel is invalid");
  }

  const config = manifest.runConfig;
  if (!isRecord(config)) errors.push("manifest.runConfig must be an object");
  else {
    required(config, ["sameDecodedFrames", "candidateArtifactsTemporary", "deleteCandidatesAfterRun", "sampleWarmupFrames", "evaluationWidth", "evaluationHeight", "bootstrapUnit"], "manifest.runConfig", errors);
    for (const key of ["sameDecodedFrames", "candidateArtifactsTemporary", "deleteCandidatesAfterRun"]) if (config[key] !== true) errors.push("manifest.runConfig." + key + " must be true");
    integer(config.sampleWarmupFrames, "manifest.runConfig.sampleWarmupFrames", errors, 0, 100);
    integer(config.evaluationWidth, "manifest.runConfig.evaluationWidth", errors, 16, 4096);
    integer(config.evaluationHeight, "manifest.runConfig.evaluationHeight", errors, 16, 4096);
    if (config.bootstrapUnit !== "clip") errors.push("manifest.runConfig.bootstrapUnit must be clip");
    if (config.minimumClips !== undefined) integer(config.minimumClips, "manifest.runConfig.minimumClips", errors, 5);
    if (config.historyRegressionThreshold !== undefined) number(config.historyRegressionThreshold, "manifest.runConfig.historyRegressionThreshold", errors, 0, 1);
    if (config.triageWorstFrames !== undefined) integer(config.triageWorstFrames, "manifest.runConfig.triageWorstFrames", errors, 1, 100);
    if (config.accuracyParallelism !== undefined) integer(config.accuracyParallelism, "manifest.runConfig.accuracyParallelism", errors, 1, 32);
    if (config.performanceSerial !== undefined && config.performanceSerial !== true) errors.push("manifest.runConfig.performanceSerial must be true");
  }

  if (!Array.isArray(manifest.models) || manifest.models.length < 2) errors.push("manifest.models must contain at least two models");
  else {
    const ids = new Set();
    manifest.models.forEach((item, index) => {
      model(item, index, errors);
      if (ids.has(item?.id)) errors.push("models ids must be unique: " + item?.id);
      ids.add(item?.id);
    });
  }

  if (manifest.referenceProviders !== undefined) {
    if (!Array.isArray(manifest.referenceProviders)) errors.push("manifest.referenceProviders must be an array");
    else {
      const ids = new Set();
      manifest.referenceProviders.forEach((item, index) => {
        referenceProvider(item, index, errors);
        if (ids.has(item?.id)) errors.push("referenceProviders ids must be unique: " + item?.id);
        ids.add(item?.id);
      });
    }
  }

  if (!Array.isArray(manifest.clips) || manifest.clips.length < 5) errors.push("manifest.clips must contain at least five clips");
  else {
    const ids = new Set();
    let holdoutCount = 0;
    manifest.clips.forEach((item, index) => {
      clip(item, index, errors);
      if (ids.has(item?.id)) errors.push("clips ids must be unique: " + item?.id);
      ids.add(item?.id);
      if (item?.split === "holdout") holdoutCount += 1;
    });
    const minimumHoldoutCount = Math.max(1, Math.floor(manifest.clips.length * 0.25));
    if (holdoutCount < minimumHoldoutCount) errors.push("manifest.clips must reserve roughly 25% of clips as holdout");
  }
  return errors;
}

export function loadSubjectMatteManifest(manifestPath) {
  const absolutePath = path.resolve(manifestPath);
  const manifest = JSON.parse(fs.readFileSync(absolutePath, "utf8"));
  const errors = validateSubjectMatteManifest(manifest);
  if (errors.length > 0) throw new Error("Invalid subject matte benchmark manifest " + absolutePath + ":\n- " + errors.join("\n- "));
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const manifestPath = process.argv[2];
  if (!manifestPath) {
    console.error("Usage: node scripts/benchmarks/validate-subject-matte-manifest.mjs <manifest.json>");
    process.exitCode = 1;
  } else {
    try {
      loadSubjectMatteManifest(manifestPath);
      console.log("✅ Subject matte benchmark manifest is valid: " + manifestPath);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
