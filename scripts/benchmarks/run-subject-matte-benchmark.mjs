import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { completeSubjectMatteBenchmarkRun } from "./subject-matte-pipeline.mjs";

const root = path.resolve(new URL("../..", import.meta.url).pathname);

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForNativeApp(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch("http://127.0.0.1:1422/debug/ping");
      if (response.ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error("Timed out waiting for the debug Tauri benchmark bridge on 127.0.0.1:1422");
}

async function runNative(request) {
  const response = await fetch("http://127.0.0.1:1422/debug/run_subject_matte_benchmark", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(body || `Native benchmark failed with HTTP ${response.status}`);
  return JSON.parse(body);
}

function comparableReport(report) {
  return JSON.stringify({
    manifestId: report.manifestId,
    appCommit: report.appCommit,
    frameResults: report.frameResults,
    modelSummaries: report.modelSummaries,
    contactSheetCount: report.contactSheetPaths?.length ?? 0,
    textBehindRenderCount: report.textBehindRenderPaths?.length ?? 0,
    pipelineVersion: report.pipelineVersion,
    seed: report.seed,
  });
}

async function main() {
  const [manifestPathArg, outputDirectoryArg] = process.argv.slice(2);
  if (!manifestPathArg || !outputDirectoryArg) {
    throw new Error("Usage: npm run benchmark:subject:run -- <manifest.json> <output-directory>");
  }
  const manifestPath = path.resolve(manifestPathArg);
  const outputDirectory = path.resolve(outputDirectoryArg);
  fs.mkdirSync(outputDirectory, { recursive: true });
  const reportPath = path.join(outputDirectory, "report.json");
  const evidenceDirectory = path.join(outputDirectory, "gallery");
  const analysisPath = path.join(outputDirectory, "analysis.json");
  const markdownPath = path.join(outputDirectory, "report.md");
  const historyPath = path.join(outputDirectory, "history.jsonl");
  const secondReportPath = path.join(outputDirectory, "report-cache-hit.json");
  const secondEvidenceDirectory = path.join(outputDirectory, "gallery-cache-hit");

  const app = spawn("npm", ["run", "tauri", "dev"], {
    cwd: root,
    stdio: "ignore",
    detached: false,
  });
  try {
    await waitForNativeApp(120_000);
    const request = { manifestPath, reportPath, evidenceDir: evidenceDirectory };
    const firstReport = await runNative(request);
    const firstCompletion = completeSubjectMatteBenchmarkRun({ manifestPath, reportPath, analysisPath, markdownPath, historyPath });
    const secondReport = await runNative({ ...request, reportPath: secondReportPath, evidenceDir: secondEvidenceDirectory });
    const cacheEquivalent = comparableReport(firstReport) === comparableReport(secondReport);
    fs.writeFileSync(path.join(outputDirectory, "cache-verification.json"), `${JSON.stringify({
      cacheEquivalent,
      first: { cacheHits: firstReport.cacheHits, cacheMisses: firstReport.cacheMisses },
      second: { cacheHits: secondReport.cacheHits, cacheMisses: secondReport.cacheMisses },
      note: "Operational timing and cache counters are intentionally excluded from identity comparison.",
    }, null, 2)}\n`);
    if (!cacheEquivalent) throw new Error("Second benchmark pass did not reproduce identical measured output");
    console.log(JSON.stringify({
      reportPath,
      analysisPath,
      markdownPath,
      historyPath,
      cacheVerificationPath: path.join(outputDirectory, "cache-verification.json"),
      status: firstCompletion.analysis.recommendation?.status ?? "inconclusive",
      recommendation: firstCompletion.analysis.recommendation?.model ?? null,
      firstCache: { hits: firstReport.cacheHits, misses: firstReport.cacheMisses },
      secondCache: { hits: secondReport.cacheHits, misses: secondReport.cacheMisses },
    }, null, 2));
  } finally {
    app.kill("SIGTERM");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
