import test from "node:test";
import assert from "node:assert/strict";
import { analyzeSubjectMatteReport, calibrateEmptyFrameRule } from "./analyze-subject-matte-report.mjs";

const hash = (character) => character.repeat(64).slice(0, 64);

function makeManifest() {
  return {
    schemaVersion: 1,
    manifestId: "analysis-test",
    appCommit: hash("a").slice(0, 40),
    decisionRule: {
      primaryMetric: "medianIoU",
      boundaryTolerancePx: 2,
      edgeBandWidthFractionOfShortSide: 0.01,
      maxWorst10PercentDrop: 0.05,
      minimumWinningCategories: 1,
      confidenceLevel: 0.95,
    },
    models: [{ id: "mediapipe" }, { id: "modnet" }],
    runConfig: { minimumClips: 1 },
    clips: ["a", "b", "c", "d", "e"].map((id, index) => ({
      id,
      categories: [index === 4 ? "hair" : "green-screen"],
      referenceTier: "keyed",
    })),
  };
}

function makeReport() {
  const frameResults = [];
  for (const [index, clipId] of ["a", "b", "c", "d", "e"].entries()) {
    const mediapipe = index === 4 ? 0.7 : 0.8;
    const modnet = index === 4 ? 0.9 : 0.7;
    for (const [model, softIou] of [["mediapipe", mediapipe], ["modnet", modnet]]) {
      frameResults.push({
        clipId,
        split: clipId === "e" ? "holdout" : "development",
        referenceTier: "keyed",
        categories: [clipId === "e" ? "hair" : "green-screen"],
        model,
        softIou,
        thresholdedIou: softIou,
        boundaryFScore: softIou,
        edgeBandAlphaError: 1 - softIou,
        falseForegroundFraction: 1 - softIou,
        falseBackgroundFraction: 1 - softIou,
        latencyMs: 10,
      });
    }
  }
  return { frameResults };
}

test("summarizes development and holdout metrics by category", () => {
  const analysis = analyzeSubjectMatteReport(makeManifest(), makeReport(), { bootstrapIterations: 50 });
  assert.equal(analysis.overall.development.mediapipe.medianSoftIou, 0.8);
  assert.equal(analysis.overall.holdout.modnet.medianSoftIou, 0.9);
  assert.equal(analysis.categories.find((item) => item.category === "hair" && item.split === "holdout").models.modnet.medianSoftIou, 0.9);
  assert.equal(analysis.bootstrapIterations, 50);
});

test("uses a deterministic clip bootstrap and refuses an unsupported winner", () => {
  const manifest = makeManifest();
  manifest.decisionRule.minimumWinningCategories = 2;
  const first = analyzeSubjectMatteReport(manifest, makeReport(), { bootstrapIterations: 100 });
  const second = analyzeSubjectMatteReport(manifest, makeReport(), { bootstrapIterations: 100 });
  assert.deepEqual(first.recommendation, second.recommendation);
  assert.equal(first.recommendation.status, "provisional-leader");
  assert.equal(first.recommendation.autoEligible, false);
  assert.equal(first.recommendation.comparisons[0].bootstrap.clipCount, 1);
});

test("rejects report rows that are not pinned to the manifest", () => {
  const report = makeReport();
  report.frameResults[0].model = "unknown";
  assert.throws(() => analyzeSubjectMatteReport(makeManifest(), report), /unknown model/);
});

test("does not recommend from a tier with no keyed holdout clips", () => {
  const manifest = makeManifest();
  manifest.runConfig.minimumClips = 5;
  manifest.clips[4].referenceTier = "provisional";
  const report = makeReport();
  for (const row of report.frameResults.filter((item) => item.clipId === "e")) row.referenceTier = "provisional";
  const analysis = analyzeSubjectMatteReport(manifest, report, { bootstrapIterations: 50 });
  assert.equal(analysis.recommendation.status, "inconclusive");
  assert.match(analysis.recommendation.reason, /No reference clips in this tier's holdout/);
});

test("flags a human-preference disagreement without changing the keyed recommendation", () => {
  const analysis = analyzeSubjectMatteReport(makeManifest(), makeReport(), {
    humanPreference: { winner: "mediapipe", referenceTier: "human-preference" },
  });
  assert.equal(analysis.recommendation.model, "modnet");
  assert.equal(analysis.humanPreferenceDisagreement, true);
});

test("reports per-clip model splits and pairwise model IoU", () => {
  const report = makeReport();
  report.modelPairwiseClipResults = [{
    clipId: "e",
    split: "holdout",
    referenceTier: "keyed",
    modelA: "mediapipe",
    modelB: "modnet",
    medianIou: 0.73,
    frameIous: [{ timestampUs: 1000, iou: 0.73 }],
  }];
  const analysis = analyzeSubjectMatteReport(makeManifest(), report, { bootstrapIterations: 50 });
  const clip = analysis.clipModelMetrics.find((item) => item.clipId === "e");
  assert.ok(Math.abs(clip.models.mediapipe.medianFalseForegroundFraction - 0.3) < 1e-12);
  assert.equal(analysis.modelPairwiseIoU[0].medianIou, 0.73);
});

test("flags low-quality clips without excluding them", () => {
  const report = makeReport();
  for (const row of report.frameResults.filter((item) => item.clipId === "e")) {
    row.softIou = 0.4;
  }
  const analysis = analyzeSubjectMatteReport(makeManifest(), report, { bootstrapIterations: 50 });
  assert.deepEqual(analysis.lowBestModelMedianClips, [{ clipId: "e", split: "holdout", bestMedianSoftIou: 0.4 }]);
});

test("returns tie when paired bootstrap does not exclude zero", () => {
  const report = makeReport();
  const manifest = makeManifest();
  manifest.clips[3].split = "holdout";
  for (const row of report.frameResults.filter((item) => item.clipId === "d")) row.split = "holdout";
  for (const row of report.frameResults.filter((item) => item.clipId === "e")) row.softIou = 0.8;
  const analysis = analyzeSubjectMatteReport(manifest, report, { bootstrapIterations: 50 });
  assert.equal(analysis.recommendation.status, "tie");
  assert.equal(analysis.recommendation.model, null);
});

test("calibrates the empty-frame threshold from person and person-free distributions", () => {
  const manifest = makeManifest();
  manifest.clips[0].fixtureRole = "person";
  manifest.clips[0].frames = [{ timestampUs: 1 }, { timestampUs: 2 }, { timestampUs: 3 }];
  manifest.clips[1].fixtureRole = "no-person";
  manifest.clips[1].frames = [{ timestampUs: 1 }, { timestampUs: 2 }, { timestampUs: 3 }];
  const report = {
    frameResults: [
      ...[0.4, 0.5, 0.6].map((value, index) => ({ model: "mediapipe", clipId: "a", timestampUs: index + 1, confidentForegroundAreaFraction: value })),
      ...[0.01, 0.02, 0.03].map((value, index) => ({ model: "mediapipe", clipId: "b", timestampUs: index + 1, confidentForegroundAreaFraction: value })),
      ...[0.3, 0.4, 0.5].map((value, index) => ({ model: "modnet", clipId: "a", timestampUs: index + 1, confidentForegroundAreaFraction: value })),
      ...[0.02, 0.03, 0.04].map((value, index) => ({ model: "modnet", clipId: "b", timestampUs: index + 1, confidentForegroundAreaFraction: value })),
    ],
  };
  const result = calibrateEmptyFrameRule(manifest, report);
  assert.equal(result.status, "calibrated");
  assert.ok(Math.abs(result.threshold - 0.17) < 1e-12);
  assert.ok(Math.abs(result.margin - 0.26) < 1e-12);
  assert.ok(Math.abs(result.byModel.mediapipe.threshold - 0.215) < 1e-12);
  assert.ok(Math.abs(result.byModel.modnet.threshold - 0.17) < 1e-12);
});

test("excludes calibration frames and requests persistence when distributions overlap", () => {
  const manifest = makeManifest();
  manifest.clips[0].fixtureRole = "person";
  manifest.clips[0].frames = [{ timestampUs: 1 }, { timestampUs: 2 }];
  manifest.clips[1].fixtureRole = "background";
  manifest.clips[1].frames = [{ timestampUs: 1, calibrationExcluded: true }, { timestampUs: 2 }];
  const result = calibrateEmptyFrameRule(manifest, {
    frameResults: [
      { model: "mediapipe", clipId: "a", timestampUs: 1, confidentForegroundAreaFraction: 0.1 },
      { model: "mediapipe", clipId: "a", timestampUs: 2, confidentForegroundAreaFraction: 0.2 },
      { model: "mediapipe", clipId: "b", timestampUs: 1, confidentForegroundAreaFraction: 0.01 },
      { model: "mediapipe", clipId: "b", timestampUs: 2, confidentForegroundAreaFraction: 0.2 },
    ],
  });
  assert.equal(result.status, "needs-persistence-connected-component-test");
  assert.equal(result.personFree.count, 1);
  assert.equal(result.overlap, true);
});

test("reports false-positive area for registered no-person fixtures per model", () => {
  const manifest = makeManifest();
  manifest.clips[0].fixtureRole = "no-person";
  manifest.clips[0].categories = ["background"];
  const report = makeReport();
  for (const row of report.frameResults.filter((item) => item.clipId === "a")) {
    row.confidentForegroundAreaFraction = row.model === "mediapipe" ? 0.01 : 0.03;
  }
  const analysis = analyzeSubjectMatteReport(manifest, report, { bootstrapIterations: 20 });
  assert.equal(analysis.noPersonFalsePositive.fixtureCount, 1);
  assert.equal(analysis.noPersonFalsePositive.byModel.mediapipe.medianFalsePositiveAreaFraction, 0.01);
  assert.equal(analysis.noPersonFalsePositive.byModel.modnet.worstFalsePositiveAreaFraction, 0.03);
});
