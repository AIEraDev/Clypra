import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { analyzeSubjectMatteReport } from "./analyze-subject-matte-report.mjs";
import { loadSubjectMatteManifest } from "./validate-subject-matte-manifest.mjs";

export const SUBJECT_MATTE_PIPELINE_VERSION = "2";

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function subjectMatteCacheKey(input) {
  const payload = {
    pipelineVersion: SUBJECT_MATTE_PIPELINE_VERSION,
    stage: input.stage,
    clipHash: input.clipHash,
    timestampUs: input.timestampUs,
    modelCheckpointHash: input.modelCheckpointHash ?? null,
    preprocessing: input.preprocessing ?? null,
    runtime: input.runtime ?? null,
    width: input.width,
    height: input.height,
  };
  return crypto.createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

function cachePath(cacheDirectory, key) {
  return path.join(cacheDirectory, `${key}.bin`);
}

function atomicWrite(filePath, bytes) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporaryPath, bytes);
  fs.renameSync(temporaryPath, filePath);
}

export function readOrComputeCache({ cacheDirectory, key, compute }) {
  const filePath = cachePath(cacheDirectory, key);
  if (fs.existsSync(filePath)) {
    return { value: fs.readFileSync(filePath), cached: true, path: filePath };
  }
  const value = compute();
  if (!Buffer.isBuffer(value)) throw new Error("Subject matte cache values must be Buffers");
  atomicWrite(filePath, value);
  return { value, cached: false, path: filePath };
}

export function appendSubjectMatteHistory(historyPath, summary) {
  fs.mkdirSync(path.dirname(historyPath), { recursive: true });
  fs.appendFileSync(historyPath, `${JSON.stringify(summary)}\n`);
}

export function readSubjectMatteHistory(historyPath) {
  if (!fs.existsSync(historyPath)) return [];
  return fs.readFileSync(historyPath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`Invalid subject matte history line ${index + 1}: ${error.message}`);
      }
    });
}

export function compareSubjectMatteHistory({ current, previous, threshold = 0.05 }) {
  if (!previous) return { baseline: true, regressions: [], versionChanges: [] };
  const previousByModel = new Map((previous.modelSummaries ?? []).map((summary) => [summary.model, summary]));
  const regressions = [];
  for (const summary of current.modelSummaries ?? []) {
    const before = previousByModel.get(summary.model);
    if (!before) continue;
    for (const metric of ["medianSoftIou", "worst10PercentSoftIou"]) {
      const prior = before[metric];
      const now = summary[metric];
      if (Number.isFinite(prior) && Number.isFinite(now) && prior - now > threshold) {
        regressions.push({ model: summary.model, metric, previous: prior, current: now, drop: prior - now });
      }
    }
  }
  const previousFingerprints = previous.modelFingerprints ?? {};
  const currentFingerprints = current.modelFingerprints ?? {};
  const versionChanges = Object.keys({ ...previousFingerprints, ...currentFingerprints })
    .filter((model) => previousFingerprints[model] && currentFingerprints[model] && previousFingerprints[model] !== currentFingerprints[model])
    .map((model) => ({ model, previous: previousFingerprints[model], current: currentFingerprints[model] }));
  return { baseline: false, regressions, versionChanges };
}

export function evaluateMinimumClips({ report, minimumClips = 5 }) {
  const clipCount = new Set((report.frameResults ?? []).map((row) => row.clipId)).size;
  return {
    clipCount,
    minimumClips,
    inconclusive: clipCount < minimumClips,
    reason: clipCount < minimumClips ? `inconclusive: ${clipCount} clips measured; ${minimumClips} required` : null,
  };
}

export function renderSubjectMatteMarkdownReport({ report, analysis, cacheStats, stageTimings, historyComparison, minimumClips }) {
  const perClipLines = (analysis?.clipModelMetrics ?? []).flatMap((clip) => [
    `- ${clip.clipId} (${clip.split}, ${clip.referenceTier}${clip.referenceStatus ? `, ${clip.referenceStatus}` : ""})`,
    ...Object.entries(clip.models).map(([model, metrics]) =>
      `  - ${model}: median IoU ${metrics.medianSoftIou ?? "N/A"}; false foreground ${metrics.medianFalseForegroundFraction ?? "N/A"}; false background ${metrics.medianFalseBackgroundFraction ?? "N/A"}`),
  ]);
  const pairwiseLines = (analysis?.modelPairwiseIoU ?? []).map((pair) =>
    `- ${pair.clipId} (${pair.modelA} vs ${pair.modelB}): median model-vs-model IoU ${pair.medianIou ?? "N/A"}`);
  const reviewLines = Object.entries(analysis?.clipReviewReasons ?? {}).map(([clipId, review]) =>
    `- ${clipId}: ${review.reason} — ${review.note}`);
  const status = analysis?.recommendation?.status === "provisional-leader"
    ? "provisional leader"
    : minimumClips.inconclusive || report.inconclusive || analysis?.recommendation?.status === "inconclusive"
      ? "provisional, inconclusive"
      : "complete";
  const lines = [
    `# Subject matte benchmark: ${report.manifestId}`,
    "",
    `- Pipeline version: ${SUBJECT_MATTE_PIPELINE_VERSION}`,
    `- App commit: ${report.appCommit}`,
    `- Seed: ${report.seed ?? "N/A"}`,
    `- Reference tiers: keyed/hand-made metrics only; provisional and human-preference never select Auto.`,
    `- Status: ${status}`,
    "",
    "## Stage timing (ms)",
    ...Object.entries(stageTimings ?? {}).map(([stage, duration]) => `- ${stage}: ${duration}`),
    "",
    "## Cache",
    `- Hits: ${cacheStats?.hits ?? 0}`,
    `- Misses: ${cacheStats?.misses ?? 0}`,
    "",
    "## History",
    `- Baseline: ${historyComparison?.baseline ? "yes" : "no"}`,
    `- Regressions: ${historyComparison?.regressions?.length ?? 0}`,
    `- Version changes: ${historyComparison?.versionChanges?.length ?? 0}`,
    "",
    "## D2 saved decoded frames",
    `- Saved decoded frames: ${report.decodedFrames?.length ?? 0}`,
    `- Frame identity is pinned by decoded frame index and SHA-256 in the manifest: ${report.decodedFrames?.every((frame) => frame.path && frame.sha256) ? "yes" : "no"}`,
    "",
    "## Per-clip reference metrics",
    ...(perClipLines.length > 0 ? perClipLines : ["- N/A"]),
    "",
    "## Model-vs-model IoU",
    ...(pairwiseLines.length > 0 ? pairwiseLines : ["- N/A"]),
    "",
    "## Contiguous 48-frame flicker",
    ...(analysis?.contiguousFlicker ?? []).map((item) =>
      `- ${item.clipId} / ${item.model}: ${item.frameCount} saved frames; matte flicker ${item.medianFlicker ?? "N/A"}; text-edge flicker ${item.medianTextEdgeFlicker ?? "N/A"}`),
    ...(analysis?.contiguousFlicker?.length ? [] : ["- N/A"]),
    "",
    "## Production .clymatte round-trip",
    `- Status: ${analysis?.productionArtifact?.enabled ? "decoded and scored" : "not run"}; frames ${analysis?.productionArtifact?.frameCount ?? 0}; artifact cache hits ${analysis?.productionArtifact?.cacheHits ?? 0}; misses ${analysis?.productionArtifact?.cacheMisses ?? 0}.`,
    ...(analysis?.productionModelSummaries ?? []).map((summary) =>
      `- ${summary.model}: median IoU ${summary.medianSoftIou ?? "N/A"}; worst 10% IoU ${summary.worst10PercentSoftIou ?? "N/A"}; 48-frame flicker/text-edge values are listed below.`),
    ...(analysis?.productionContiguousFlicker ?? []).map((item) =>
      `- ${item.clipId} / ${item.model}: ${item.frameCount} decoded artifact frames; matte flicker ${item.medianFlicker ?? "N/A"}; text-edge flicker ${item.medianTextEdgeFlicker ?? "N/A"}`),
    ...(analysis?.productionModelSummaries?.length || analysis?.productionContiguousFlicker?.length ? [] : ["- N/A"]),
    "",
    "## Composite test",
    `- Status: ${analysis?.compositeTest?.status ?? "not-run"}; generated ${analysis?.compositeTest?.renderCount ?? 0}/${analysis?.compositeTest?.expectedCount ?? 0} text-behind renders.`,
    "",
    "## Montage review",
    ...(reviewLines.length > 0 ? reviewLines : ["- No manual review reasons recorded"]),
    "",
    "## Measurement flags",
    `- Absolute metrics excluded for reference-limited clips: ${(analysis?.clipModelMetrics ?? []).filter((clip) => clip.referenceStatus === "reference-limited").length}.`,
    `- Best-model median below 0.5: ${analysis?.lowBestModelMedianClips?.length ?? 0} clip(s) flagged; clips were not excluded.`,
    "",
    "## Empty-frame calibration",
    `- Status: ${analysis?.emptyFrameCalibration?.status ?? "not-run"}; threshold: ${analysis?.emptyFrameCalibration?.threshold ?? "N/A"}; no-person rule: ${analysis?.emptyFrameCalibration?.noPersonRule ?? "N/A"}.`,
    `- Person distribution: ${JSON.stringify(analysis?.emptyFrameCalibration?.person ?? {})}`,
    `- Person-free distribution: ${JSON.stringify(analysis?.emptyFrameCalibration?.personFree ?? {})}`,
    `- Per-engine calibration: ${JSON.stringify(analysis?.emptyFrameCalibration?.byModel ?? {})}`,
    `- Reason: ${analysis?.emptyFrameCalibration?.reason ?? "N/A"}`,
    "",
    "## Person-free/background false-positive area",
    `- Fixture count: ${analysis?.noPersonFalsePositive?.fixtureCount ?? 0}`,
    ...(Object.entries(analysis?.noPersonFalsePositive?.byModel ?? {}).map(([model, summary]) =>
      `- ${model}: median confident foreground area ${summary.medianFalsePositiveAreaFraction ?? "N/A"}; worst frame ${summary.worstFalsePositiveAreaFraction ?? "N/A"}; frames ${summary.frameCount}`)),
    ...(Object.keys(analysis?.noPersonFalsePositive?.byModel ?? {}).length ? [] : ["- N/A: no background/no-person fixtures were registered"]),
    "",
    "## Recommendation",
    analysis?.recommendation?.status === "provisional-leader"
      ? `Provisional leader: ${analysis.recommendation.model}; Auto-eligible: no.`
      : minimumClips.inconclusive
        ? "No preferred model is reported because the manifest minimum clip count was not met."
        : `Status: ${analysis?.recommendation?.status ?? "inconclusive"}; model: ${analysis?.recommendation?.model ?? "N/A"}`,
    "- All-clip paired differences are retained in analysis.json; a provisional leader is not Auto-eligible.",
  ];
  return `${lines.join("\n")}\n`;
}

export function completeSubjectMatteBenchmarkRun({ manifestPath, reportPath, analysisPath, markdownPath, historyPath }) {
  const manifest = loadSubjectMatteManifest(manifestPath);
  const report = JSON.parse(fs.readFileSync(path.resolve(reportPath), "utf8"));
  const analysis = analyzeSubjectMatteReport(manifest, report, { bootstrapIterations: 2000 });
  const minimumClips = evaluateMinimumClips({ report, minimumClips: report.minimumClips ?? manifest.runConfig.minimumClips ?? 5 });
  const history = readSubjectMatteHistory(historyPath);
  const previous = [...history].reverse().find((entry) => entry.manifestId === manifest.manifestId) ?? null;
  const currentSummary = {
    runId: `${manifest.manifestId}-${report.measuredAt}`,
    manifestId: manifest.manifestId,
    appCommit: report.appCommit,
    modelFingerprints: analysis.modelFingerprints,
    modelSummaries: report.modelSummaries,
    productionModelSummaries: report.productionModelSummaries ?? [],
    recommendation: analysis.recommendation,
    measuredAt: report.measuredAt,
  };
  const historyComparison = compareSubjectMatteHistory({
    current: currentSummary,
    previous,
    threshold: manifest.runConfig.historyRegressionThreshold ?? manifest.decisionRule.maxWorst10PercentDrop,
  });
  appendSubjectMatteHistory(historyPath, currentSummary);
  if (analysisPath) fs.writeFileSync(path.resolve(analysisPath), `${JSON.stringify({ ...analysis, minimumClips, historyComparison }, null, 2)}\n`);
  if (markdownPath) {
    fs.writeFileSync(path.resolve(markdownPath), renderSubjectMatteMarkdownReport({
      report,
      analysis,
      cacheStats: { hits: report.cacheHits, misses: report.cacheMisses },
      stageTimings: report.stageTimingsMs,
      historyComparison,
      minimumClips,
    }));
  }
  return { analysis, minimumClips, historyComparison, summary: currentSummary };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [manifestPath, reportPath, analysisPath, markdownPath, historyPath] = process.argv.slice(2);
  if (!manifestPath || !reportPath || !historyPath) {
    console.error("Usage: node scripts/benchmarks/subject-matte-pipeline.mjs <manifest.json> <report.json> [analysis.json] [report.md] <history.jsonl>");
    process.exitCode = 1;
  } else {
    try {
      console.log(JSON.stringify(completeSubjectMatteBenchmarkRun({ manifestPath, reportPath, analysisPath, markdownPath, historyPath }), null, 2));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
