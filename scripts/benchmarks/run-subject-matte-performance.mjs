import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import os from "node:os";
import { pathToFileURL } from "node:url";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function command(commandName, args) {
  try {
    return execFileSync(commandName, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return "";
  }
}

export function parseSystemConditions({ platform = process.platform, battery = "", custom = "", thermal = "", memory = "", loadAverage1m = os.loadavg()[0], cpuCount = os.cpus().length } = {}) {
  if (platform !== "darwin") {
    return { supported: false, powerSource: "unknown", pluggedIn: false, lowPowerMode: "unknown", thermalState: "unknown", memoryPressurePercent: null, loadAverage1m, machineIdleThreshold: null, machineIdle: false, valid: false, reason: "Automatic power-state capture is only implemented for macOS" };
  }
  const powerSource = /AC Power/i.test(battery) ? "AC" : /Battery Power/i.test(battery) ? "Battery" : "unknown";
  const pluggedIn = powerSource === "AC";
  const activePowerSection = powerSource === "AC" ? /AC Power:[\s\S]*?(?=\n(?:Battery Power|$))/i.exec(custom)?.[0] : /Battery Power:[\s\S]*?(?=\nAC Power|$)/i.exec(custom)?.[0];
  const lowPowerMode = /lowpowermode\s+(\d+)/i.exec(activePowerSection ?? "")?.[1] === "1";
  const thermalWarning = !/No thermal warning level has been recorded/i.test(thermal) && /warning|critical|throttl/i.test(thermal);
  const memoryPressurePercent = Number(/free percentage:\s*([0-9.]+)%/i.exec(memory)?.[1] ?? NaN);
  const machineIdleThreshold = Math.max(1, cpuCount * 0.25);
  const machineIdle = Number.isFinite(loadAverage1m) && loadAverage1m <= machineIdleThreshold && !thermalWarning;
  const reasons = [];
  if (!pluggedIn) reasons.push("not plugged in");
  if (lowPowerMode) reasons.push("Low Power Mode enabled");
  if (thermalWarning) reasons.push("thermal warning reported");
  if (!Number.isFinite(memoryPressurePercent) || memoryPressurePercent < 20) reasons.push("memory pressure is high or unavailable");
  if (!machineIdle) reasons.push("machine load is not idle");
  return { supported: true, powerSource, pluggedIn, lowPowerMode, thermalState: thermalWarning ? "warning" : "nominal", memoryPressurePercent: Number.isFinite(memoryPressurePercent) ? memoryPressurePercent : null, loadAverage1m, machineIdleThreshold, machineIdle, valid: reasons.length === 0, reason: reasons.length ? reasons.join(", ") : null };
}

export function buildPerformancePlan() {
  const profiles = [
    { id: "720p", width: 1280, height: 720 },
    { id: "1440p", width: 2560, height: 1440 },
  ];
  const engines = ["mediapipe", "modnet"];
  const sampleCount = 30;
  return {
    profiles,
    engines,
    sampleCount,
    serialPasses: profiles.length * engines.length,
    expectedDuration: "approximately 1–3 minutes; four serial passes × 30 samples, depending on the installed runtime and machine",
  };
}

function captureTopCpuProcesses() {
  const output = command("ps", ["-Ao", "pid=,pcpu=,pmem=,comm=", "-r"]);
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 5)
    .map((line) => {
      const match = /^(\d+)\s+([0-9.]+)\s+([0-9.]+)\s+(.+)$/.exec(line);
      return match
        ? { pid: Number(match[1]), cpuPercent: Number(match[2]), memoryPercent: Number(match[3]), command: match[4].trim() }
        : { raw: line };
    });
}

function captureSystemConditions() {
  const conditions = parseSystemConditions({
    battery: command("pmset", ["-g", "batt"]),
    custom: command("pmset", ["-g", "custom"]),
    thermal: command("pmset", ["-g", "therm"]),
    memory: command("memory_pressure", []),
  });
  return { ...conditions, topCpuProcesses: captureTopCpuProcesses() };
}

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
  const [videoPathArg, outputPathArg] = process.argv.slice(2);
  if (!videoPathArg || !outputPathArg) {
    throw new Error("Usage: npm run benchmark:subject:performance -- <video-path> <output.json>");
  }
  const videoPath = path.resolve(videoPathArg);
  const outputPath = path.resolve(outputPathArg);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const app = spawn("npm", ["run", "tauri", "dev"], { cwd: root, stdio: "ignore" });
  try {
    await waitForNativeApp(300_000);
    const before = captureSystemConditions();
    const plan = buildPerformancePlan();
    console.log(JSON.stringify({ phase: "preflight", expectedDuration: plan.expectedDuration, serialPasses: plan.serialPasses, sampleCount: plan.sampleCount, conditions: before }, null, 2));
    if (!before.valid) {
      const report = {
        kind: "subject-matte-performance",
        accuracySeparated: true,
        serial: true,
        valid: false,
        abortedBeforeMeasurement: true,
        invalidReason: before.reason,
        expectedDuration: plan.expectedDuration,
        conditions: { before, after: before },
        videoPath: "[redacted]",
        results: [],
      };
      fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
      console.log(JSON.stringify({
        outputPath,
        valid: false,
        abortedBeforeMeasurement: true,
        reason: before.reason,
        measuredLoadAverage1m: before.loadAverage1m,
        loadThreshold: before.machineIdleThreshold,
        topCpuProcesses: before.topCpuProcesses,
      }, null, 2));
      return;
    }
    const results = [];
    for (const profile of plan.profiles) {
      for (const engine of plan.engines) {
        const startedAt = Date.now();
        const response = await fetch("http://127.0.0.1:1422/debug/run_subject_matte_performance", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceFingerprint: "local-performance-pass",
            modelFingerprint: `${engine}-${profile.id}`,
            videoPath,
            clipId: `performance-pass-${profile.id}`,
            engine,
            startSecs: 0,
            endSecs: 10,
            sampleCount: plan.sampleCount,
            width: profile.width,
            height: profile.height,
          }),
        });
        const body = await response.text();
        if (!response.ok) throw new Error(body || `Performance pass failed for ${engine} at ${profile.id} with HTTP ${response.status}`);
        const result = JSON.parse(body);
        results.push({ profile: profile.id, width: profile.width, height: profile.height, model: engine, result, wallTimeMs: Date.now() - startedAt, bakeTimeSecondsPerVideoMinute: (result.latencyP95Ms * 180) / 1000 });
      }
    }
    const after = captureSystemConditions();
    const conditionsValid = before.valid && after.valid;
    const report = {
      kind: "subject-matte-performance",
      accuracySeparated: true,
      serial: true,
      valid: conditionsValid,
      invalidReason: conditionsValid ? null : [before.reason, after.reason].filter(Boolean).join("; "),
      abortedBeforeMeasurement: false,
      expectedDuration: plan.expectedDuration,
      conditions: { before, after },
      videoPath: "[redacted]",
      results,
    };
    fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ outputPath, valid: conditionsValid, results: results.map(({ profile, model, result, bakeTimeSecondsPerVideoMinute }) => ({ profile, model, latencyP95Ms: result.latencyP95Ms, bakeTimeSecondsPerVideoMinute })), serial: true, pluggedIn: before.pluggedIn, machineIdle: before.machineIdle }, null, 2));
  } finally {
    app.kill("SIGTERM");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
