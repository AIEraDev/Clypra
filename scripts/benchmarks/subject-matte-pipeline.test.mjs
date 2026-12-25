import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  appendSubjectMatteHistory,
  completeSubjectMatteBenchmarkRun,
  compareSubjectMatteHistory,
  evaluateMinimumClips,
  readOrComputeCache,
  readSubjectMatteHistory,
  subjectMatteCacheKey,
} from "./subject-matte-pipeline.mjs";

test("cache keys are deterministic and content-specific", () => {
  const input = { stage: "candidate", clipHash: "clip-a", timestampUs: 10, modelCheckpointHash: "model-a", preprocessing: "fixed", runtime: "onnxruntime", width: 32, height: 18 };
  assert.equal(subjectMatteCacheKey(input), subjectMatteCacheKey({ ...input }));
  assert.notEqual(subjectMatteCacheKey(input), subjectMatteCacheKey({ ...input, timestampUs: 11 }));
});

test("cache hit returns identical bytes without recomputing", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clypra-matte-cache-"));
  let computations = 0;
  const request = { cacheDirectory: directory, key: "fixed-key", compute: () => { computations += 1; return Buffer.from("candidate-mask"); } };
  const first = readOrComputeCache(request);
  const second = readOrComputeCache(request);
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.equal(computations, 1);
  assert.deepEqual(first.value, second.value);
});

test("history comparison flags a deliberate model regression and checkpoint change", () => {
  const previous = { modelFingerprints: { modnet: "old" }, modelSummaries: [{ model: "modnet", medianSoftIou: 0.9, worst10PercentSoftIou: 0.8 }] };
  const current = { modelFingerprints: { modnet: "new" }, modelSummaries: [{ model: "modnet", medianSoftIou: 0.8, worst10PercentSoftIou: 0.7 }] };
  const result = compareSubjectMatteHistory({ current, previous, threshold: 0.05 });
  assert.equal(result.regressions.length, 2);
  assert.equal(result.versionChanges.length, 1);
});

test("history is append-only and minimum clips make a run inconclusive", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clypra-matte-history-"));
  const historyPath = path.join(directory, "history.jsonl");
  appendSubjectMatteHistory(historyPath, { runId: "one" });
  appendSubjectMatteHistory(historyPath, { runId: "two" });
  assert.deepEqual(readSubjectMatteHistory(historyPath).map((entry) => entry.runId), ["one", "two"]);
  const status = evaluateMinimumClips({ report: { frameResults: [{ clipId: "one" }] }, minimumClips: 5 });
  assert.equal(status.inconclusive, true);
  assert.match(status.reason, /inconclusive/);
});

test("complete run writes analysis, markdown, and an append-only synthetic history entry", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clypra-matte-run-"));
  const hash = (character) => character.repeat(64).slice(0, 64);
  const manifest = {
    schemaVersion: 1,
    manifestId: "pipeline-test",
    appCommit: hash("a").slice(0, 40),
    decisionRule: { primaryMetric: "medianIoU", boundaryTolerancePx: 2, edgeBandWidthFractionOfShortSide: 0.01, maxWorst10PercentDrop: 0.05, minimumWinningCategories: 1, confidenceLevel: 0.95 },
    runConfig: { sameDecodedFrames: true, candidateArtifactsTemporary: true, deleteCandidatesAfterRun: true, sampleWarmupFrames: 0, evaluationWidth: 32, evaluationHeight: 32, bootstrapUnit: "clip", minimumClips: 5 },
    models: ["mediapipe", "modnet"].map((id, index) => ({ id, displayName: id, version: "1", checkpointSha256: hash(String(index + 1)), runtime: "onnxruntime", inputWidth: 32, inputHeight: 32, preprocessing: "fixed", shipPolicy: "candidate", license: { spdxId: "MIT", sourceUrl: "https://example.com", auditStatus: "verified" } })),
    clips: Array.from({ length: 5 }, (_, index) => ({ id: `clip-${index}`, split: index === 4 ? "holdout" : "development", referenceTier: "keyed", sourceSha256: hash(String(index + 3)), source: { path: `private://clip-${index}.mp4`, owner: "private", license: "private" }, width: 32, height: 32, durationUs: 1000000, fps: 30, categories: ["green-screen"], frames: [100000, 200000, 300000].map((timestampUs) => ({ timestampUs, reference: { path: `private://clip-${index}/${timestampUs}.png`, sha256: hash(String(timestampUs)), width: 32, height: 32, format: "png-alpha-8bit", owner: "private", license: "private" } })) })),
  };
  const frameResults = manifest.clips.flatMap((clip) => manifest.models.flatMap((model) => clip.frames.map((frame) => ({ clipId: clip.id, split: clip.split, referenceTier: clip.referenceTier, categories: clip.categories, model: model.id, timestampUs: frame.timestampUs, softIou: model.id === "mediapipe" ? 0.9 : 0.8, thresholdedIou: 0.9, boundaryFScore: 0.9, edgeBandAlphaError: 0.1, falseForegroundFraction: 0.1, falseBackgroundFraction: 0.1, latencyMs: null, sanityFlags: [] }))));
  const report = { schemaVersion: 1, manifestId: manifest.manifestId, appCommit: manifest.appCommit, measuredAt: 123, frameResults, modelSummaries: manifest.models.map((model) => ({ model: model.id, medianSoftIou: model.id === "mediapipe" ? 0.9 : 0.8, worst10PercentSoftIou: model.id === "mediapipe" ? 0.9 : 0.8 })), contactSheetPaths: [], textBehindRenderPaths: [], pipelineVersion: "1", seed: 1, stageTimingsMs: { decode: 1, candidates: 2, triage: 0, total: 3 }, cacheHits: 0, cacheMisses: 30, minimumClips: 5, inconclusive: false };
  const manifestPath = path.join(directory, "manifest.json");
  const reportPath = path.join(directory, "report.json");
  const analysisPath = path.join(directory, "analysis.json");
  const markdownPath = path.join(directory, "report.md");
  const historyPath = path.join(directory, "history.jsonl");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  fs.writeFileSync(reportPath, JSON.stringify(report));
  const result = completeSubjectMatteBenchmarkRun({ manifestPath, reportPath, analysisPath, markdownPath, historyPath });
  assert.equal(result.minimumClips.inconclusive, false);
  assert.equal(result.historyComparison.baseline, true);
  assert.equal(readSubjectMatteHistory(historyPath).length, 1);
  assert.match(fs.readFileSync(markdownPath, "utf8"), /Stage timing/);
  assert.ok(fs.existsSync(analysisPath));
});
