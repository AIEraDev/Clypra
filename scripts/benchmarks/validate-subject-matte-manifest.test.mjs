import test from "node:test";
import assert from "node:assert/strict";
import { validateSubjectMatteManifest } from "./validate-subject-matte-manifest.mjs";

const hash = (character) => character.repeat(64).slice(0, 64);

function makeManifest() {
  const models = ["mediapipe", "modnet"].map((id, index) => ({
    id,
    displayName: id,
    version: "v1",
    checkpointSha256: hash(index === 0 ? "a" : "b"),
    runtime: "onnxruntime",
    inputWidth: 256,
    inputHeight: 256,
    preprocessing: "fixed",
    shipPolicy: "candidate",
    license: { spdxId: "Apache-2.0", sourceUrl: "https://example.com/license", auditStatus: "verified" },
  }));
  const clips = Array.from({ length: 5 }, (_, index) => ({
    id: "clip-" + index,
    split: index === 4 ? "holdout" : "development",
    referenceTier: "keyed",
    sourceSha256: hash(String(index)),
    source: { path: "private://clip-" + index + ".mp4", owner: "private-owner", license: "private-permission" },
    width: 512,
    height: 288,
    durationUs: 10000000,
    fps: 30,
    categories: ["green-screen"],
    frames: [1000000, 5000000, 9000000].map((timestampUs, frameIndex) => ({
      timestampUs,
      reference: {
        path: "private://clip-" + index + "/" + timestampUs + ".png",
        sha256: hash("abcdef"[(index + frameIndex + 5) % 6]),
        width: 512,
        height: 288,
        format: "png-alpha-8bit",
        owner: "private-owner",
        license: "private-permission",
      },
    })),
  }));
  return {
    schemaVersion: 1,
    manifestId: "subject-matte-test",
    appCommit: "0123456789abcdef0123456789abcdef01234567",
    decisionRule: { primaryMetric: "medianIoU", boundaryTolerancePx: 2, edgeBandWidthFractionOfShortSide: 0.01, maxWorst10PercentDrop: 0.05, minimumWinningCategories: 3, confidenceLevel: 0.95 },
    runConfig: { sameDecodedFrames: true, candidateArtifactsTemporary: true, deleteCandidatesAfterRun: true, sampleWarmupFrames: 3, evaluationWidth: 512, evaluationHeight: 288, bootstrapUnit: "clip" },
    models,
    clips,
  };
}

test("accepts a reproducible manifest with a holdout split", () => {
  assert.deepEqual(validateSubjectMatteManifest(makeManifest()), []);
});

test("accepts pinned pipeline controls and rejects non-serial performance settings", () => {
  const manifest = makeManifest();
  manifest.runConfig = {
    ...manifest.runConfig,
    minimumClips: 5,
    historyRegressionThreshold: 0.05,
    triageWorstFrames: 10,
    accuracyParallelism: 2,
    performanceSerial: true,
  };
  assert.deepEqual(validateSubjectMatteManifest(manifest), []);
  manifest.runConfig.performanceSerial = false;
  assert.match(validateSubjectMatteManifest(manifest).join("\n"), /performanceSerial must be true/);
});

test("allows provisional clips to omit reference masks", () => {
  const manifest = makeManifest();
  manifest.clips.forEach((clip) => {
    clip.referenceTier = "provisional";
    clip.frames.forEach((item) => { delete item.reference; });
  });
  assert.deepEqual(validateSubjectMatteManifest(manifest), []);
  manifest.clips[0].referenceTier = "keyed";
  assert.match(validateSubjectMatteManifest(manifest).join("\n"), /reference is required for authoritative/);
});

test("accepts SAM2-style reference drafting metadata without making it a benchmark model", () => {
  const manifest = makeManifest();
  manifest.referenceProviders = [{
    id: "sam2",
    displayName: "SAM 2",
    version: "v1",
    checkpointSha256: hash("c"),
    runtime: "python",
    purpose: "reference-drafting",
    shipPolicy: "offline-only",
    license: { spdxId: "Apache-2.0", sourceUrl: "https://github.com/facebookresearch/sam2", auditStatus: "evaluation-only" },
  }];
  assert.deepEqual(validateSubjectMatteManifest(manifest), []);
  assert.equal(manifest.models.some((model) => model.id === "sam2"), false);
});

test("rejects a manifest without the required holdout proportion", () => {
  const manifest = makeManifest();
  manifest.clips[4].split = "development";
  assert.match(validateSubjectMatteManifest(manifest).join("\n"), /roughly 25% of clips as holdout/);
});

test("rejects mutable execution settings", () => {
  const manifest = makeManifest();
  manifest.runConfig.sameDecodedFrames = false;
  manifest.runConfig.deleteCandidatesAfterRun = false;
  const errors = validateSubjectMatteManifest(manifest).join("\n");
  assert.match(errors, /sameDecodedFrames must be true/);
  assert.match(errors, /deleteCandidatesAfterRun must be true/);
});

test("rejects mismatched reference dimensions and duplicate timestamps", () => {
  const manifest = makeManifest();
  manifest.clips[0].frames[1].timestampUs = manifest.clips[0].frames[0].timestampUs;
  manifest.clips[0].frames[0].reference.width = 256;
  const errors = validateSubjectMatteManifest(manifest).join("\n");
  assert.match(errors, /timestamps must be unique/);
  assert.match(errors, /reference dimensions must match the source clip/);
});

test("rejects an unpinned checkpoint", () => {
  const manifest = makeManifest();
  manifest.models[0].checkpointSha256 = "not-pinned";
  assert.match(validateSubjectMatteManifest(manifest).join("\n"), /checkpointSha256 must be a lowercase SHA-256 hex digest/);
});
