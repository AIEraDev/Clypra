import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const [outputPath, ...clipPaths] = process.argv.slice(2);
if (!outputPath || clipPaths.length < 5) {
  console.error("Usage: node scripts/benchmarks/create-subject-matte-provisional-manifest.mjs <output.json> <clip> <clip> <clip> <clip> <clip> [...]");
  process.exit(1);
}
const sha256 = (filePath) => crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
const appCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const modelHash = {
  mediapipe: "7f4519a63cdcdadeabc085682985e9dd9c55abd15f730d27d68c776414d3e668",
  modnet: "d381d71c0e85f0edc28df99a6dd59544b0c33cc2bf234b1fc22aa417fec127be",
};
const holdoutCount = Math.max(1, Math.floor(clipPaths.length * 0.25));
const holdoutStart = clipPaths.length - holdoutCount;
const clips = clipPaths.map((filePath, index) => {
  const absolutePath = path.resolve(filePath);
  return {
    id: `provisional-${index + 1}`,
    split: index >= holdoutStart ? "holdout" : "development",
    referenceTier: "provisional",
    sourceSha256: sha256(absolutePath),
    source: { path: absolutePath, owner: "private-local", license: "private-local-use" },
    width: 512,
    height: 288,
    durationUs: 10_000_000,
    fps: 30,
    categories: ["green-screen"],
    frames: [1_000_000, 5_000_000, 9_000_000].map((timestampUs) => ({ timestampUs })),
  };
});
const manifest = {
  schemaVersion: 1,
  manifestId: `subject-matte-provisional-${Date.now()}`,
  appCommit,
  decisionRule: { primaryMetric: "medianIoU", boundaryTolerancePx: 2, edgeBandWidthFractionOfShortSide: 0.01, maxWorst10PercentDrop: 0.05, minimumWinningCategories: 1, confidenceLevel: 0.95 },
  runConfig: { sameDecodedFrames: true, candidateArtifactsTemporary: true, deleteCandidatesAfterRun: true, sampleWarmupFrames: 1, evaluationWidth: 512, evaluationHeight: 288, bootstrapUnit: "clip", minimumClips: 5, historyRegressionThreshold: 0.05, triageWorstFrames: 10, accuracyParallelism: 1, performanceSerial: true },
  models: [
    { id: "mediapipe", displayName: "MediaPipe Selfie Segmentation", version: "pinned", checkpointSha256: modelHash.mediapipe, runtime: "onnxruntime", inputWidth: 256, inputHeight: 256, preprocessing: "native-default", shipPolicy: "candidate", license: { spdxId: "Apache-2.0", sourceUrl: "https://huggingface.co/qualcomm/MediaPipe-Selfie-Segmentation", auditStatus: "verified" } },
    { id: "modnet", displayName: "MODNet portrait", version: "pinned", checkpointSha256: modelHash.modnet, runtime: "onnxruntime", inputWidth: 512, inputHeight: 512, preprocessing: "native-default", shipPolicy: "candidate", license: { spdxId: "Apache-2.0", sourceUrl: "https://github.com/clibdev/MODNet", auditStatus: "verified" } },
  ],
  clips,
};
fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
fs.writeFileSync(path.resolve(outputPath), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(path.resolve(outputPath));
