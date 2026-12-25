import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function waitForNativeApp(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetch("http://127.0.0.1:1422/debug/ping")).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error("Timed out waiting for the debug Tauri bridge");
}

async function main() {
  const [videoPathArg, outputPathArg, engine = "mediapipe"] = process.argv.slice(2);
  if (!videoPathArg || !outputPathArg || !["mediapipe", "modnet"].includes(engine)) {
    throw new Error("Usage: npm run benchmark:subject:performance -- <video-path> <output.json> [mediapipe|modnet]");
  }
  const videoPath = path.resolve(videoPathArg);
  const outputPath = path.resolve(outputPathArg);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const app = spawn("npm", ["run", "tauri", "dev"], { cwd: root, stdio: "ignore" });
  try {
    await waitForNativeApp(120_000);
    const response = await fetch("http://127.0.0.1:1422/debug/run_subject_matte_performance", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sourceFingerprint: "local-performance-pass",
        modelFingerprint: engine,
        videoPath,
        clipId: "performance-pass",
        engine,
        startSecs: 0,
        endSecs: 10,
        sampleCount: 30,
        width: 512,
        height: 288,
      }),
    });
    const body = await response.text();
    if (!response.ok) throw new Error(body || `Performance pass failed with HTTP ${response.status}`);
    const result = JSON.parse(body);
    const report = {
      kind: "subject-matte-performance",
      accuracySeparated: true,
      serial: true,
      pluggedIn: "unverified",
      machineIdle: "unverified",
      model: engine,
      videoPath: "[redacted]",
      result,
    };
    fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ outputPath, model: engine, latencyP95Ms: result.latencyP95Ms, serial: true, pluggedIn: "unverified", machineIdle: "unverified" }, null, 2));
  } finally {
    app.kill("SIGTERM");
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
