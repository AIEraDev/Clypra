import fs from "node:fs";
import path from "node:path";
import { loadSubjectMatteManifest } from "./validate-subject-matte-manifest.mjs";

const METRICS = [
  "softIou",
  "thresholdedIou",
  "boundaryFScore",
  "edgeBandAlphaError",
  "falseForegroundFraction",
  "falseBackgroundFraction",
  "latencyMs",
];

const finite = (value) => typeof value === "number" && Number.isFinite(value);

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function worst10Percent(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.1))];
}

function mean(values) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function numericValues(values) {
  return values.filter(finite);
}

function summarize(rows) {
  const summary = { frameCount: rows.length };
  for (const metric of METRICS) {
    const values = numericValues(rows.map((row) => row[metric]));
    summary[metric === "softIou" ? "medianSoftIou" : `median${metric[0].toUpperCase()}${metric.slice(1)}`] = median(values);
  }
  summary.worst10PercentSoftIou = worst10Percent(numericValues(rows.map((row) => row.softIou)));
  return summary;
}

function validateReport(report, modelIds, clipIds) {
  if (!report || typeof report !== "object" || !Array.isArray(report.frameResults)) {
    throw new Error("Accuracy report must contain frameResults");
  }
  const allowedModels = new Set(modelIds);
  const allowedClips = new Set(clipIds);
  for (const [index, row] of report.frameResults.entries()) {
    if (!allowedModels.has(row.model)) throw new Error(`Report frame ${index} references an unknown model`);
    if (!allowedClips.has(row.clipId)) throw new Error(`Report frame ${index} references an unknown clip`);
    if (row.split !== "development" && row.split !== "holdout") throw new Error(`Report frame ${index} has an invalid split`);
    for (const metric of METRICS) {
      if (row[metric] !== null && !finite(row[metric])) throw new Error(`Report frame ${index}.${metric} must be finite or null`);
    }
  }
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function seedFromManifest(manifest) {
  const source = `${manifest.manifestId}:${manifest.appCommit}`;
  let hash = 2166136261;
  for (const character of source) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function percentile(values, probability) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(probability * sorted.length)));
  return sorted[index];
}

function bootstrapClipDelta(rows, candidate, opponent, split, seed, confidenceLevel, iterations = 2000) {
  const byClip = new Map();
  for (const row of rows) {
    if ((split !== "all" && row.split !== split) || row.metric !== "softIou") continue;
    if (!byClip.has(row.clipId)) byClip.set(row.clipId, new Map());
    const byModel = byClip.get(row.clipId);
    if (!byModel.has(row.model)) byModel.set(row.model, []);
    if (finite(row.value)) byModel.get(row.model).push(row.value);
  }
  const paired = [...byClip.values()]
    .map((values) => [median(values.get(candidate) ?? []), median(values.get(opponent) ?? [])])
    .filter(([candidateValue, opponentValue]) => finite(candidateValue) && finite(opponentValue))
    .map(([candidateValue, opponentValue]) => candidateValue - opponentValue);
  if (paired.length === 0) return { clipCount: 0, delta: null, lower: null, upper: null };
  const random = seededRandom(seed);
  const samples = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let total = 0;
    for (let index = 0; index < paired.length; index += 1) {
      total += paired[Math.floor(random() * paired.length)];
    }
    samples.push(total / paired.length);
  }
  const alpha = 1 - confidenceLevel;
  return {
    clipCount: paired.length,
    delta: mean(paired),
    lower: percentile(samples, alpha / 2),
    upper: percentile(samples, 1 - alpha / 2),
  };
}

function perClipModelMetrics(frameResults) {
  const grouped = new Map();
  for (const row of frameResults) {
    if (!grouped.has(row.clipId)) grouped.set(row.clipId, { clipId: row.clipId, split: row.split, referenceTier: row.referenceTier, models: {} });
    const clip = grouped.get(row.clipId);
    if (!clip.models[row.model]) clip.models[row.model] = [];
    clip.models[row.model].push(row);
  }
  return [...grouped.values()].map((clip) => ({
    ...clip,
    models: Object.fromEntries(Object.entries(clip.models).map(([model, rows]) => [model, {
      frameCount: rows.length,
      medianSoftIou: median(numericValues(rows.map((row) => row.softIou))),
      medianFalseForegroundFraction: median(numericValues(rows.map((row) => row.falseForegroundFraction))),
      medianFalseBackgroundFraction: median(numericValues(rows.map((row) => row.falseBackgroundFraction))),
    }])),
  }));
}

function authoritativeClipIds(manifest) {
  return new Set(manifest.clips
    .filter((clip) => (clip.referenceTier === "keyed" || clip.referenceTier === "hand-made") && clip.referenceStatus !== "reference-limited")
    .map((clip) => clip.id));
}

function clipMetricRows(frameResults, metric) {
  return frameResults.map((row) => ({
    clipId: row.clipId,
    model: row.model,
    split: row.split,
    metric,
    value: row[metric],
  }));
}

function categoryComparison(frameResults, categories, models, split) {
  return categories.map((category) => {
    const result = { category, split, models: {} };
    for (const model of models) {
      const rows = frameResults.filter(
        (row) => row.model === model && row.split === split && row.categories.includes(category),
      );
      result.models[model] = {
        frameCount: rows.length,
        medianSoftIou: median(numericValues(rows.map((row) => row.softIou))),
        worst10PercentSoftIou: worst10Percent(numericValues(rows.map((row) => row.softIou))),
        medianBoundaryFScore: median(numericValues(rows.map((row) => row.boundaryFScore))),
        medianEdgeBandAlphaError: median(numericValues(rows.map((row) => row.edgeBandAlphaError))),
      };
    }
    return result;
  });
}

function decideRecommendation(manifest, frameResults, models, categoryResults, bootstrapIterations) {
  const eligibleClipIds = authoritativeClipIds(manifest);
  const eligibleRows = frameResults.filter((row) => eligibleClipIds.has(row.clipId));
  const holdoutRows = eligibleRows.filter((row) => row.split === "holdout");
  const referenceClipCount = new Set(eligibleRows.filter((row) => finite(row.softIou)).map((row) => row.clipId)).size;
  const holdoutClipCount = new Set(holdoutRows.filter((row) => finite(row.softIou)).map((row) => row.clipId)).size;
  if (holdoutClipCount === 0) {
    return {
      status: "inconclusive",
      reason: "No reference clips in this tier's holdout",
      comparisons: [],
    };
  }
  const overall = models.map((model) => ({
    model,
    medianSoftIou: median(numericValues(holdoutRows.filter((row) => row.model === model).map((row) => row.softIou))),
    worst10PercentSoftIou: worst10Percent(numericValues(holdoutRows.filter((row) => row.model === model).map((row) => row.softIou))),
  }));
  const ranked = [...overall].sort((a, b) => (b.medianSoftIou ?? -Infinity) - (a.medianSoftIou ?? -Infinity));
  const candidate = ranked[0];
  if (!candidate || candidate.medianSoftIou === null) {
    return { status: "inconclusive", reason: "No model has holdout results", comparisons: [] };
  }
  const comparisons = ranked.slice(1).map((opponent, index) => {
    const bootstrap = bootstrapClipDelta(
      clipMetricRows(frameResults, "softIou"),
      candidate.model,
      opponent.model,
      "holdout",
      seedFromManifest(manifest) + index,
      manifest.decisionRule.confidenceLevel,
      bootstrapIterations,
    );
    const categoryWins = categoryResults.filter((result) => {
      const candidateScore = result.models[candidate.model]?.medianSoftIou;
      const opponentScore = result.models[opponent.model]?.medianSoftIou;
      return finite(candidateScore) && finite(opponentScore) && candidateScore > opponentScore;
    }).length;
    const worstCaseAllowed =
      opponent.worst10PercentSoftIou === null ||
      candidate.worst10PercentSoftIou >= opponent.worst10PercentSoftIou - manifest.decisionRule.maxWorst10PercentDrop;
    const passes =
      candidate.medianSoftIou > (opponent.medianSoftIou ?? -Infinity) &&
      bootstrap.lower !== null && bootstrap.lower > 0 &&
      categoryWins >= manifest.decisionRule.minimumWinningCategories &&
      worstCaseAllowed;
    return {
      candidate: candidate.model,
      opponent: opponent.model,
      categoryWins,
      candidateMedianSoftIou: candidate.medianSoftIou,
      opponentMedianSoftIou: opponent.medianSoftIou,
      candidateWorst10PercentSoftIou: candidate.worst10PercentSoftIou,
      opponentWorst10PercentSoftIou: opponent.worst10PercentSoftIou,
      worstCaseAllowed,
      bootstrap,
      passes,
    };
  });
  const allClipComparisons = ranked.slice(1).map((opponent, index) => ({
    candidate: candidate.model,
    opponent: opponent.model,
    bootstrap: bootstrapClipDelta(
      clipMetricRows(eligibleRows, "softIou"),
      candidate.model,
      opponent.model,
      "all",
      seedFromManifest(manifest) + 1000 + index,
      manifest.decisionRule.confidenceLevel,
      bootstrapIterations,
    ),
  }));
  const winner = holdoutClipCount >= 2 && comparisons.every((comparison) => comparison.passes) ? candidate.model : null;
  const provisionalLeader = holdoutClipCount < 2 ? candidate.model : null;
  return {
    status: winner ? "winner" : provisionalLeader ? "provisional-leader" : "tie",
    model: winner ?? provisionalLeader,
    autoEligible: Boolean(winner),
    reason: winner
      ? "Passed the manifest decision rule on holdout clips"
      : provisionalLeader
        ? `Provisional leader only: ${referenceClipCount} eligible reference clips remain after reference-limited exclusions, and the holdout contains one clip so its bootstrap interval is degenerate`
        : "Paired bootstrap interval does not exclude zero; models are tied",
    comparisons,
    allClipComparisons,
  };
}

function distribution(values) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (sorted.length === 0) return { count: 0, min: null, p05: null, median: null, p95: null, max: null };
  const percentile = (fraction) => sorted[Math.min(sorted.length - 1, Math.ceil((sorted.length - 1) * fraction))];
  return { count: sorted.length, min: sorted[0], p05: percentile(0.05), median: percentile(0.5), p95: percentile(0.95), max: sorted[sorted.length - 1] };
}

export function calibrateEmptyFrameRule(manifest, report) {
  const clipById = new Map(manifest.clips.map((clip) => [clip.id, clip]));
  const personValues = [];
  const personFreeValues = [];
  const valuesByModel = new Map();
  for (const row of report.frameResults ?? []) {
    if (!Number.isFinite(row.confidentForegroundAreaFraction)) continue;
    const clip = clipById.get(row.clipId);
    const frame = clip?.frames?.find((item) => item.timestampUs === row.timestampUs);
    if (frame?.calibrationExcluded === true) continue;
    const role = clip?.fixtureRole ?? (clip?.categories?.includes("no-person") || clip?.categories?.includes("background") ? "no-person" : "person");
    if (!valuesByModel.has(row.model)) valuesByModel.set(row.model, { person: [], personFree: [] });
    const modelValues = valuesByModel.get(row.model);
    const target = role === "no-person" || role === "background" ? modelValues.personFree : modelValues.person;
    target.push(row.confidentForegroundAreaFraction);
    if (role === "no-person" || role === "background") personFreeValues.push(row.confidentForegroundAreaFraction);
    else personValues.push(row.confidentForegroundAreaFraction);
  }
  const person = distribution(personValues);
  const personFree = distribution(personFreeValues);
  const separable = person.count > 0 && personFree.count > 0 && personFree.max < person.min;
  const threshold = separable ? (personFree.max + person.min) / 2 : null;
  const byModel = Object.fromEntries([...valuesByModel.entries()].map(([model, values]) => {
    const modelPerson = distribution(values.person);
    const modelPersonFree = distribution(values.personFree);
    const modelSeparable = modelPerson.count > 0 && modelPersonFree.count > 0 && modelPersonFree.max < modelPerson.min;
    return [model, {
      person: modelPerson,
      personFree: modelPersonFree,
      threshold: modelSeparable ? (modelPersonFree.max + modelPerson.min) / 2 : null,
      margin: modelSeparable ? modelPerson.min - modelPersonFree.max : null,
      overlap: !modelSeparable,
    }];
  }));
  return {
    status: separable ? "calibrated" : "needs-persistence-connected-component-test",
    confidentAlphaThreshold: 128 / 255,
    emptyFrameRule: "foreground area fraction <= calibrated threshold",
    noPersonRule: "at least 95% of frames are empty",
    threshold,
    margin: separable ? person.min - personFree.max : null,
    person,
    personFree,
    byModel,
    overlap: !separable,
    reason: separable
      ? "Person and person-free foreground-area distributions are separated."
      : "Foreground-area distributions overlap or one fixture class is missing; persistence and connected-component checks are required before choosing a threshold.",
  };
}

function noPersonFalsePositiveSummary(manifest, frameResults) {
  const noPersonClipIds = new Set(manifest.clips
    .filter((clip) => clip.fixtureRole === "no-person" || clip.fixtureRole === "background" || clip.categories?.includes("no-person") || clip.categories?.includes("background"))
    .map((clip) => clip.id));
  const byModel = {};
  for (const row of frameResults) {
    if (!noPersonClipIds.has(row.clipId) || !Number.isFinite(row.confidentForegroundAreaFraction)) continue;
    if (!byModel[row.model]) byModel[row.model] = { frameCount: 0, medianFalsePositiveAreaFraction: null, worstFalsePositiveAreaFraction: null, perClip: {} };
    const summary = byModel[row.model];
    summary.frameCount += 1;
    if (!summary.perClip[row.clipId]) summary.perClip[row.clipId] = [];
    summary.perClip[row.clipId].push(row.confidentForegroundAreaFraction);
  }
  for (const summary of Object.values(byModel)) {
    const values = Object.values(summary.perClip).flat();
    summary.medianFalsePositiveAreaFraction = median(values);
    summary.worstFalsePositiveAreaFraction = values.length > 0 ? Math.max(...values) : null;
    summary.perClip = Object.fromEntries(Object.entries(summary.perClip).map(([clipId, valuesForClip]) => [clipId, {
      frameCount: valuesForClip.length,
      medianFalsePositiveAreaFraction: median(valuesForClip),
      worstFalsePositiveAreaFraction: Math.max(...valuesForClip),
    }]));
  }
  return { fixtureCount: noPersonClipIds.size, byModel };
}

export function analyzeSubjectMatteReport(manifest, report, options = {}) {
  const models = manifest.models.map((model) => model.id);
  const clips = manifest.clips.map((clip) => clip.id);
  const referenceTiers = new Map(manifest.clips.map((clip) => [clip.id, clip.referenceTier]));
  validateReport(report, models, clips);
  for (const [index, row] of report.frameResults.entries()) {
    if (row.referenceTier !== referenceTiers.get(row.clipId)) {
      throw new Error(`Report frame ${index} reference tier does not match the manifest`);
    }
  }
  const categories = [...new Set(manifest.clips.flatMap((clip) => clip.categories))];
  const splits = ["development", "holdout"];
  const overall = Object.fromEntries(
    splits.map((split) => [split, Object.fromEntries(models.map((model) => [
      model,
      summarize(report.frameResults.filter((row) => row.model === model && row.split === split)),
    ]))]),
  );
  const categoryResults = splits.flatMap((split) => categoryComparison(report.frameResults, categories, models, split));
  const clipModelMetrics = perClipModelMetrics(
    report.frameResults.filter((row) => row.referenceTier === "keyed" || row.referenceTier === "hand-made"),
  ).map((clip) => {
    const manifestClip = manifest.clips.find((item) => item.id === clip.clipId);
    if (manifestClip?.referenceStatus !== "reference-limited") return clip;
    return {
      ...clip,
      referenceStatus: "reference-limited",
      referenceLimitReason: manifestClip.referenceLimitReason,
      models: Object.fromEntries(Object.keys(clip.models).map((model) => [model, {
        ...clip.models[model],
        medianSoftIou: null,
        medianFalseForegroundFraction: null,
        medianFalseBackgroundFraction: null,
      }])),
    };
  });
  const lowBestModelMedianClips = clipModelMetrics
    .map((clip) => ({
      ...clip,
      bestMedianSoftIou: Math.max(...Object.values(clip.models).map((model) => model.medianSoftIou ?? -Infinity)),
    }))
    .filter((clip) => finite(clip.bestMedianSoftIou) && clip.bestMedianSoftIou < 0.5)
    .map((clip) => ({ clipId: clip.clipId, split: clip.split, bestMedianSoftIou: clip.bestMedianSoftIou }));
  const manifestReviews = Object.fromEntries(
    manifest.clips
      .filter((clip) => clip.review)
      .map((clip) => [clip.id, clip.review]),
  );
  const bootstrapIterations = options.bootstrapIterations ?? 2000;
  const recommendationsByTier = Object.fromEntries(["provisional", "human-preference", "keyed", "hand-made"].map((tier) => {
    const tierRows = report.frameResults.filter((row) => row.referenceTier === tier);
    if (tier === "provisional" || tier === "human-preference") {
      return [tier, {
        status: "inconclusive",
        referenceTier: tier,
        model: null,
        reason: `${tier} references cannot select an Auto model`,
        comparisons: [],
      }];
    }
    const tierCategories = splits.flatMap((split) => categoryComparison(tierRows, categories, models, split))
      .filter((result) => result.split === "holdout");
    return [tier, {
      ...decideRecommendation(manifest, tierRows, models, tierCategories, bootstrapIterations),
      referenceTier: tier,
    }];
  }));
  const recommendation = recommendationsByTier["hand-made"].status === "winner"
    ? recommendationsByTier["hand-made"]
    : recommendationsByTier["keyed"].status === "winner"
      ? recommendationsByTier["keyed"]
      : recommendationsByTier["keyed"].status === "provisional-leader"
        ? recommendationsByTier["keyed"]
      : report.frameResults.some((row) => row.referenceTier === "hand-made")
        ? recommendationsByTier["hand-made"]
        : report.frameResults.some((row) => row.referenceTier === "keyed")
          ? recommendationsByTier["keyed"]
          : { status: "inconclusive", model: null, reason: "No authoritative reference tier passed the decision rule", comparisons: [] };
  const humanPreferenceWinner = options.humanPreference?.winner ?? null;
  const humanPreferenceDisagreement = Boolean(
    recommendation.model &&
      humanPreferenceWinner &&
      recommendation.model !== humanPreferenceWinner,
  );
  return {
    schemaVersion: 1,
    manifestId: manifest.manifestId,
    appCommit: manifest.appCommit,
    analyzedAt: Date.now(),
    bootstrapIterations,
    decisionRule: manifest.decisionRule,
    modelFingerprints: Object.fromEntries(
      manifest.models.map((model) => [model.id, model.checkpointSha256]),
    ),
    overall,
    categories: categoryResults,
    recommendation,
    recommendationsByTier,
    clipModelMetrics,
    modelPairwiseIoU: report.modelPairwiseClipResults ?? [],
    contiguousFlicker: report.contiguousFlicker ?? [],
    productionModelSummaries: report.productionModelSummaries ?? [],
    productionContiguousFlicker: report.productionContiguousFlicker ?? [],
    productionArtifact: {
      frameCount: report.productionArtifactFrameCount ?? 0,
      cacheHits: report.productionArtifactCacheHits ?? 0,
      cacheMisses: report.productionArtifactCacheMisses ?? 0,
      enabled: Array.isArray(report.productionModelSummaries) && report.productionModelSummaries.length > 0,
    },
    compositeTest: {
      status: (report.textBehindRenderPaths?.length ?? 0) === report.frameResults.length ? "generated" : "incomplete",
      renderCount: report.textBehindRenderPaths?.length ?? 0,
      expectedCount: report.frameResults.length,
      note: "Generated SVG text-behind composites are evidence; raster export parity remains a Gate 1 verification item.",
    },
    allClipPairedDifferences: recommendation.allClipComparisons ?? [],
    lowBestModelMedianClips,
    clipReviewReasons: manifestReviews,
    humanPreference: options.humanPreference ?? null,
    humanPreferenceDisagreement,
    emptyFrameCalibration: calibrateEmptyFrameRule(manifest, report),
    noPersonFalsePositive: noPersonFalsePositiveSummary(manifest, report.frameResults),
  };
}

export function loadAndAnalyzeSubjectMatteReport(manifestPath, reportPath, options = {}) {
  const manifest = loadSubjectMatteManifest(manifestPath);
  const report = JSON.parse(fs.readFileSync(path.resolve(reportPath), "utf8"));
  return analyzeSubjectMatteReport(manifest, report, options);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [manifestPath, reportPath, outputPath] = process.argv.slice(2);
  if (!manifestPath || !reportPath) {
    console.error("Usage: node scripts/benchmarks/analyze-subject-matte-report.mjs <manifest.json> <report.json> [analysis.json]");
    process.exitCode = 1;
  } else {
    try {
      const analysis = loadAndAnalyzeSubjectMatteReport(manifestPath, reportPath);
      if (outputPath) fs.writeFileSync(path.resolve(outputPath), JSON.stringify(analysis, null, 2) + "\n");
      console.log(JSON.stringify(analysis, null, 2));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
