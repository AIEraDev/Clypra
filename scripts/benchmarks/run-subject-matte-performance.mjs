import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { scenarioHash } from "../../scripts/perf/run-preview-scenario.mjs";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export const PERFORMANCE_LOAD_THRESHOLD = 2.0;
export const IDLE_SAMPLE_INTERVAL_MS = 10_000;
export const IDLE_REQUIRED_CONSECUTIVE_SAMPLES = 6;
export const IDLE_WAIT_TIMEOUT_MS = 15 * 60 * 1_000;
export const TIMED_RUN_SAMPLE_INTERVAL_MS = 5_000;
export const REAL_WORLD_BAKE_REPEATS = 5;
export const BAKE_POLL_INTERVAL_MS = 1_000;
export const BAKE_TIMEOUT_MS = 30 * 60 * 1_000;
export const MAX_CONSECUTIVE_BAKE_POLL_ERRORS = 6;
// Cold-start evidence must begin only after the project has had time to open;
// this separates transport-start failures from project-load warm-up.
export const PLAYBACK_GATE_SETTLE_MS = 10_000;
export const PLAYBACK_PREFLIGHT_MAX_LOAD = 4.0;
export const PLAYBACK_PREFLIGHT_MIN_BATTERY_PERCENT = 30;
export const EXIT_INVESTIGATION_SAMPLE_INTERVAL_MS = 2_000;
export const EXIT_INVESTIGATION_ATTEMPTS = 3;

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function command(commandName, args) {
  try {
    return execFileSync(commandName, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    return "";
  }
}

export function parseSystemConditions({ platform = process.platform, battery = "", custom = "", thermal = "", memory = "", loadAverage1m = os.loadavg()[0], cpuCount = os.cpus().length } = {}) {
  if (platform !== "darwin") {
    return { supported: false, powerSource: "unknown", pluggedIn: false, batteryLevelPercent: null, lowPowerMode: "unknown", thermalState: "unknown", memoryPressurePercent: null, loadAverage1m, machineIdleThreshold: null, machineIdle: false, valid: false, reason: "Automatic power-state capture is only implemented for macOS" };
  }
  const powerSource = /AC Power/i.test(battery) ? "AC" : /Battery Power/i.test(battery) ? "Battery" : "unknown";
  const pluggedIn = powerSource === "AC";
  const batteryLevelPercent = Number(/(\d+(?:\.\d+)?)%/.exec(battery)?.[1] ?? NaN);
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
  return { supported: true, powerSource, pluggedIn, batteryLevelPercent: Number.isFinite(batteryLevelPercent) ? batteryLevelPercent : null, lowPowerMode, thermalState: thermalWarning ? "warning" : "nominal", memoryPressurePercent: Number.isFinite(memoryPressurePercent) ? memoryPressurePercent : null, loadAverage1m, machineIdleThreshold, machineIdle, valid: reasons.length === 0, reason: reasons.length ? reasons.join(", ") : null };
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
    serialPasses: profiles.length * engines.length * REAL_WORLD_BAKE_REPEATS,
    playbackGateAttempts: engines.length * 6,
    controlPlaybackGateAttempts: 6,
    totalPlaybackGateAttempts: engines.length * 6 + 6,
    expectedDuration: "approximately 35–100 minutes in real-world mode; twelve playback-under-bake attempts plus six interleaved no-bake control attempts, depending on the installed runtime, clip length, and machine",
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

export function captureProcessFootprint(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const output = command("ps", ["-p", String(pid), "-o", "pid=,rss=,vsz=,etime=,state=,comm="]);
  const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(output.trim());
  if (!match) return null;
  return {
    pid: Number(match[1]),
    rssKb: Number(match[2]),
    virtualKb: Number(match[3]),
    elapsed: match[4],
    state: match[5],
    command: match[6].trim(),
  };
}

function readRecentDevLogEvents(limit = 50) {
  const rootDir = process.env.CLYPRA_DEVLOG_DIR || defaultDevLogDir();
  if (!fs.existsSync(rootDir)) return [];
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      else if (entry.name === "events.jsonl" || entry.name.startsWith("events.")) files.push(entryPath);
    }
  };
  visit(rootDir);
  const records = [];
  for (const file of files) {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line);
        if (record && typeof record.t === "number") records.push(record);
      } catch {
        // Ignore a partially written JSONL line.
      }
    }
  }
  return records.sort((a, b) => a.t - b.t).slice(-limit);
}

function collectDiagnosticReports(sinceMs) {
  if (process.platform !== "darwin") return [];
  const directory = path.join(os.homedir(), "Library", "Logs", "DiagnosticReports");
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory)
    .filter((name) => /clypra/i.test(name))
    .map((name) => {
      const reportPath = path.join(directory, name);
      const stat = fs.statSync(reportPath);
      return { name, modifiedAt: stat.mtime.toISOString(), modifiedMs: stat.mtimeMs, sizeBytes: stat.size };
    })
    .filter((report) => report.modifiedMs >= sinceMs)
    .map(({ modifiedMs, ...report }) => report);
}

function collectUnifiedExitLog() {
  if (process.platform !== "darwin") return "";
  return command("log", [
    "show", "--last", "10m", "--style", "compact",
    "--predicate", 'process CONTAINS[c] "clypra" OR eventMessage CONTAINS[c] "jetsam" OR eventMessage CONTAINS[c] "memory pressure" OR eventMessage CONTAINS[c] "killed"',
  ]).split(/\r?\n/).slice(-200).join("\n");
}

export function classifyExitEvidence({ exitCode, signal, timedOut = false, closeAfterRun = null, unifiedLog = "", diagnosticReports = [] } = {}) {
  const log = `${unifiedLog}\n${JSON.stringify(diagnosticReports)}`.toLowerCase();
  if (timedOut || closeAfterRun) return "launcher/scenario kill or timeout";
  if (signal === "SIGKILL" || /jetsam|out of memory|memory pressure.*kill|killed process/.test(log)) return "jetsam/OOM";
  if (signal === "SIGABRT" || /panic|abort|assertion failed|fatal error/.test(log)) return "abort/panic";
  if (exitCode === 0) return "normal exit";
  return "unexpected non-zero exit";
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

export function playbackPreflightFailures(sample) {
  const failures = [];
  if (sample.lowPowerMode === true) failures.push("Low Power Mode is enabled");
  if (sample.powerSource !== "AC" && Number.isFinite(sample.batteryLevelPercent)
    && sample.batteryLevelPercent < PLAYBACK_PREFLIGHT_MIN_BATTERY_PERCENT) {
    failures.push(`battery is ${sample.batteryLevelPercent}% (< ${PLAYBACK_PREFLIGHT_MIN_BATTERY_PERCENT}%)`);
  }
  if (Number.isFinite(sample.loadAverage1m) && sample.loadAverage1m > PLAYBACK_PREFLIGHT_MAX_LOAD) {
    failures.push(`load average is ${sample.loadAverage1m.toFixed(2)} (> ${PLAYBACK_PREFLIGHT_MAX_LOAD.toFixed(2)})`);
  }
  const blockedProcess = (sample.topCpuProcesses ?? []).find(({ command: processName = "" }) =>
    /(^|\/)(java|javac|gradle|gradlew|xcodebuild|swift-frontend)(\s|$)/i.test(processName)
    || /Xcode/i.test(processName));
  if (blockedProcess) failures.push(`background build process is running: ${blockedProcess.command}`);
  return failures;
}

export function summarizeLoadSamples(samples) {
  const loads = samples.map((sample) => Number(sample.loadAverage1m)).filter(Number.isFinite);
  const minimum = loads.length ? Math.min(...loads) : null;
  const maximum = loads.length ? Math.max(...loads) : null;
  const swingRatio = minimum != null && minimum > 0 ? maximum / minimum : null;
  return {
    minimumLoadAverage1m: minimum,
    maximumLoadAverage1m: maximum,
    loadSwingRatio: swingRatio,
    loadSwingExceeded2x: swingRatio != null && swingRatio > 2,
  };
}

function createPlaybackBenchmarkProject(videoPath) {
  const fixturePath = path.join(root, "scripts", "perf", "fixtures", "project-steady-30fps.json");
  const project = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  for (const asset of project.media_assets ?? []) {
    if (asset?.type === "video") {
      asset.path = videoPath;
      asset.name = path.basename(videoPath);
    }
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clypra-subject-matte-playback-"));
  const projectPath = path.join(tempDir, "playback-project.json");
  fs.writeFileSync(projectPath, `${JSON.stringify(project, null, 2)}\n`);
  return { projectPath, tempDir };
}

function defaultDevLogDir() {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "com.deenminder.clypra", "dev_logs");
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "com.deenminder.clypra", "dev_logs");
  }
  return path.join(os.homedir(), ".local", "share", "com.deenminder.clypra", "dev_logs");
}

function findResumeFiles() {
  const rootDirs = process.platform === "darwin"
    ? [
      path.join(os.homedir(), "Library", "Application Support", "com.deenminder.clypra"),
      path.join(os.homedir(), "Library", "Caches", "com.deenminder.clypra"),
    ]
    : [path.join(os.homedir(), ".local", "share", "com.deenminder.clypra")];
  const matches = [];
  const visit = (directory) => {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      else if (/\.clymatte(?:\.partial)?\.(?:journal|data|index)(?:\.ckpt\.[0-9a-f-]+)?$|\.clymatte\.partial$/i.test(entry.name)) {
        const stat = fs.statSync(entryPath);
        matches.push({ name: entry.name, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() });
      }
    }
  };
  for (const rootDir of rootDirs) visit(rootDir);
  return matches;
}

function readBakeCompleteEvent(jobId) {
  const rootDir = process.env.CLYPRA_DEVLOG_DIR || defaultDevLogDir();
  if (!fs.existsSync(rootDir)) return null;
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      else if (entry.name === "events.jsonl" || entry.name.startsWith("events.")) files.push(entryPath);
    }
  };
  visit(rootDir);
  for (const file of files.sort().reverse()) {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/).reverse()) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line);
        if (record?.msg === "clymatte:bake-complete" && record.fields?.job_id === jobId) {
          return record.fields;
        }
      } catch {
        // Ignore a partially written final JSONL line.
      }
    }
  }
  return null;
}

function readBakeProgressEvent(jobId) {
  const rootDir = process.env.CLYPRA_DEVLOG_DIR || defaultDevLogDir();
  if (!fs.existsSync(rootDir)) return null;
  const files = [];
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(entryPath);
      else if (entry.name === "events.jsonl" || entry.name.startsWith("events.")) files.push(entryPath);
    }
  };
  visit(rootDir);
  let latest = null;
  for (const file of files) {
    for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const record = JSON.parse(line);
        if (record?.msg === "clymatte:bake-progress" && record.fields?.job_id === jobId) latest = record.fields;
      } catch {
        // Ignore a partially written JSONL line.
      }
    }
  }
  return latest;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 30_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function postPerfJson(url, payload, token, timeoutMs = 30_000) {
  const response = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-clypra-perf-token": token },
    body: JSON.stringify(payload),
  }, timeoutMs);
  const body = await response.text();
  if (!response.ok) throw new Error(body || `perf-driver request failed with HTTP ${response.status}`);
  return body ? JSON.parse(body) : null;
}

function idleSampleIsValid(sample) {
  return sample.valid && sample.loadAverage1m <= PERFORMANCE_LOAD_THRESHOLD;
}

export async function waitForIdleConditions({
  capture = captureSystemConditions,
  sleepFor = sleep,
  timeoutMs = IDLE_WAIT_TIMEOUT_MS,
  intervalMs = IDLE_SAMPLE_INTERVAL_MS,
  requiredConsecutiveSamples = IDLE_REQUIRED_CONSECUTIVE_SAMPLES,
  now = () => Date.now(),
} = {}) {
  const startedAt = now();
  const history = [];
  let consecutive = 0;
  while (now() - startedAt <= timeoutMs) {
    const sample = capture();
    history.push({ at: new Date().toISOString(), ...sample });
    if (idleSampleIsValid(sample)) consecutive += 1;
    else consecutive = 0;
    if (consecutive >= requiredConsecutiveSamples) {
      return { ready: true, consecutiveSamples: consecutive, history, conditions: history.at(-1) };
    }
    await sleepFor(intervalMs);
  }
  return {
    ready: false,
    consecutiveSamples: consecutive,
    history,
    conditions: history.at(-1) ?? null,
    reason: `idle preflight did not obtain ${requiredConsecutiveSamples} consecutive samples under load threshold ${PERFORMANCE_LOAD_THRESHOLD}`,
  };
}

async function runWithLoadSampling(run) {
  const samples = [];
  const sample = () => {
    const conditions = captureSystemConditions();
    const loadAverage1m = os.loadavg()[0];
    samples.push({
      at: new Date().toISOString(),
      powerSource: conditions.powerSource,
      batteryLevelPercent: conditions.batteryLevelPercent,
      lowPowerMode: conditions.lowPowerMode,
      thermalState: conditions.thermalState,
      memoryPressurePercent: conditions.memoryPressurePercent,
      loadAverage1m,
      threshold: PERFORMANCE_LOAD_THRESHOLD,
      exceedsThreshold: loadAverage1m > PERFORMANCE_LOAD_THRESHOLD,
      topCpuProcesses: captureTopCpuProcesses(),
    });
  };
  sample();
  const timer = setInterval(sample, TIMED_RUN_SAMPLE_INTERVAL_MS);
  try {
    const result = await run();
    sample();
    return {
      result,
      loadSamples: samples,
      valid: samples.every((item) => !item.exceedsThreshold && item.lowPowerMode === false),
      loadSummary: summarizeLoadSamples(samples),
    };
  } catch (error) {
    const wrapped = error instanceof Error ? error : new Error(String(error));
    wrapped.loadSamples = samples;
    wrapped.loadSummary = summarizeLoadSamples(samples);
    throw wrapped;
  } finally {
    clearInterval(timer);
  }
}

function percentile(values, fraction) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((sorted.length - 1) * fraction))];
}

function summarizeBakeRuns(results) {
  return Object.fromEntries(
    ["720p", "1440p"].flatMap((profile) => ["mediapipe", "modnet"].map((model) => {
      const runs = results.filter((run) => run.profile === profile && run.model === model && Number.isFinite(run.bakeTimeSecondsPerVideoMinute));
      const values = runs.map((run) => run.bakeTimeSecondsPerVideoMinute);
      const completed = results.filter((run) => run.profile === profile && run.model === model && run.usable);
      return [`${profile}:${model}`, {
        runCount: completed.length,
        medianBakeTimeSecondsPerVideoMinute: percentile(values, 0.5),
        p90BakeTimeSecondsPerVideoMinute: percentile(values, 0.9),
        medianFramesPerSecond: percentile(completed.map((run) => run.framesPerSecond), 0.5),
        p90FramesPerSecond: percentile(completed.map((run) => run.framesPerSecond), 0.9),
        medianFixedStartupMs: percentile(completed.map((run) => run.fixedStartupMs), 0.5),
        p90FixedStartupMs: percentile(completed.map((run) => run.fixedStartupMs), 0.9),
        medianRealTimeFactor: percentile(completed.map((run) => run.realTimeFactor), 0.5),
        p90RealTimeFactor: percentile(completed.map((run) => run.realTimeFactor), 0.9),
      }];
    })),
  );
}

function buildPlaybackGateScenario({ engine, videoPath, attempt, longer = false }) {
  const matteSize = engine === "modnet"
    ? { width: 320, height: 180 }
    : { width: 256, height: 144 };
  const scenario = {
    schemaVersion: 1,
    scenarioId: `subject-matte-playback-gate-${engine}-${longer ? "long" : attempt}`,
    scenarioHash: "",
    actions: [
      {
        kind: "subjectMatteBake",
        phaseId: "subject_matte_bake",
        durationMs: 500,
        subjectMatteBake: {
          jobId: `subject-matte-playback-gate-${engine}-${longer ? "long" : attempt}`,
          clipId: `subject-matte-playback-gate-${engine}-${longer ? "long" : attempt}`,
          videoPath,
          engine,
          startSecs: 0,
          endSecs: longer ? 30 : 10,
          fps: 30,
          width: matteSize.width,
          height: matteSize.height,
        },
      },
      { kind: "coldSeek", phaseId: "seek_start", frameIndex: 0, durationMs: 100 },
      { kind: "play", phaseId: "steady_playback", durationMs: longer ? 20_000 : 8_000 },
      { kind: "pause", phaseId: "pause", durationMs: 100 },
    ],
    closeAfterRun: false,
  };
  return { ...scenario, scenarioHash: scenarioHash(scenario) };
}

function buildControlPlaybackScenario({ videoPath, attempt, longer = false }) {
  const scenario = {
    schemaVersion: 1,
    scenarioId: `subject-matte-playback-control-${longer ? "long" : attempt}`,
    scenarioHash: "",
    actions: [
      { kind: "coldSeek", phaseId: "seek_start_control", frameIndex: 0, durationMs: 100 },
      { kind: "play", phaseId: "steady_playback_control", durationMs: longer ? 20_000 : 8_000 },
      { kind: "pause", phaseId: "pause_control", durationMs: 100 },
    ],
    closeAfterRun: false,
  };
  return { ...scenario, scenarioHash: scenarioHash(scenario) };
}

async function runPlaybackGateScenario(scenario) {
  return postPerfJson("http://127.0.0.1:1422/debug/run_perf_scenario", scenario, process.env.CLYPRA_PERF_DRIVER_TOKEN ?? "", 60_000);
}

async function clearPlaybackMatteArtifact(clipId, token = process.env.CLYPRA_PERF_DRIVER_TOKEN ?? "") {
  return postPerfJson(
    "http://127.0.0.1:1422/debug/clear_subject_matte_artifact",
    { clipId },
    token,
    5_000,
  );
}

async function waitForBakesToFinish(timeoutMs = BAKE_TIMEOUT_MS) {
  const startedAt = Date.now();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const count = await postPerfJson(
      "http://127.0.0.1:1422/debug/subject_matte_bake_count",
      {},
      process.env.CLYPRA_PERF_DRIVER_TOKEN ?? "",
      5_000,
    );
    if (!count?.active) return { waitMs: Date.now() - startedAt, completed: true };
    await sleep(BAKE_POLL_INTERVAL_MS);
  }
  throw new Error(`Timed out waiting for playback-gate bake jobs to finish after ${timeoutMs}ms`);
}

function playbackRunFields({ arm, scenario, loadSampled, startedAt, bake = null }) {
  const result = loadSampled.result;
  const window = result?.playbackWindows?.[0] ?? null;
  return {
    arm,
    engine: arm === "control" ? null : arm,
    attempt: scenario.scenarioId.endsWith("-long") ? "long" : Number(scenario.scenarioId.split("-").at(-1)),
    longer: scenario.scenarioId.endsWith("-long"),
    scenarioId: scenario.scenarioId,
    result,
    wallTimeMs: Date.now() - startedAt,
    usable: Boolean(result?.valid),
    valid: Boolean(loadSampled.valid && result?.valid),
    droppedFrames: window?.droppedFrames ?? null,
    missedFrames: window?.missedFrames ?? [],
    missedFrameCount: window?.missedFrameCount ?? window?.missedFrames?.length ?? 0,
    p99PresentationGapMs: window?.p99GapMs ?? null,
    avDriftMs: window?.audioSync?.deltaMs ?? null,
    audioSync: window?.audioSync ?? null,
    bakeCompleted: bake?.completed ?? arm === "control",
    bakeWaitMs: bake?.waitMs ?? 0,
    bakeRunMs: bake?.event?.actual_ms ?? null,
    bakeOverlapSeconds: Number.isFinite(window?.fps) && Number.isFinite(window?.bakeActivePresentations)
      ? Number(window.bakeActivePresentations) / Number(window.fps)
      : null,
    failureReason: result?.invalidReason ?? null,
    loadSamples: loadSampled.loadSamples,
    loadSummary: loadSampled.loadSummary,
  };
}

export function summarizePlaybackArms(runs) {
  return Object.fromEntries(["control", "mediapipe", "modnet"].map((arm) => {
    const selected = runs.filter((run) => run.arm === arm);
    const failed = selected.filter((run) => !run.usable);
    return [arm, {
      attempts: selected.length,
      usableAttempts: selected.filter((run) => run.usable).length,
      stallCount: failed.filter((run) => run.failureReason === "playhead-did-not-advance").length,
      stallRate: selected.length ? failed.filter((run) => run.failureReason === "playhead-did-not-advance").length / selected.length : null,
      failureReasons: Object.fromEntries([...new Set(failed.map((run) => run.failureReason).filter(Boolean))].map((reason) => [reason, failed.filter((run) => run.failureReason === reason).length])),
    }];
  }));
}

function playbackPairGate(bake, control) {
  const reasons = [];
  if (!control) return { status: "inconclusive", reasons: ["adjacent control result is missing"] };
  if (!control.usable || control.failureReason) {
    return { status: "inconclusive", reasons: [`adjacent control attempt invalid: ${control.failureReason ?? "unusable"}`] };
  }
  if (!bake?.usable || bake.failureReason) {
    return { status: "fail", reasons: [`bake attempt invalid: ${bake?.failureReason ?? "unusable"}`] };
  }
  const controlStalled = control?.failureReason === "playhead-did-not-advance";
  const bakeStalled = bake?.failureReason === "playhead-did-not-advance";
  if (bakeStalled && controlStalled) return { status: "inconclusive", reasons: ["adjacent control also stalled"] };
  if (bakeStalled) return { status: "fail", reasons: ["bake arm stalled while adjacent control advanced"] };
  if (controlStalled) return { status: "inconclusive", reasons: ["adjacent control stalled"] };
  if ((bake?.droppedFrames ?? 0) > (control?.droppedFrames ?? 0) + 2) {
    reasons.push(`dropped frames ${bake.droppedFrames} > control ${control.droppedFrames} + 2`);
  }
  if (Number.isFinite(bake?.p99PresentationGapMs) && Number.isFinite(control?.p99PresentationGapMs)
    && bake.p99PresentationGapMs > control.p99PresentationGapMs * 1.25) {
    reasons.push(`p99 gap ${bake.p99PresentationGapMs.toFixed(2)}ms > 1.25x control ${control.p99PresentationGapMs.toFixed(2)}ms`);
  }
  return { status: reasons.length ? "fail" : "pass", reasons };
}

export function evaluatePlaybackPairs(playbackGateResults, controlPlaybackResults) {
  return ["mediapipe", "modnet"].flatMap((arm) => {
    const bakeRuns = playbackGateResults.filter((run) => run.arm === arm);
    return bakeRuns.map((bake) => {
      const control = controlPlaybackResults.find((run) => run.attempt === bake.attempt);
      const gate = playbackPairGate(bake, control);
      return { arm, attempt: bake.attempt, bakeScenarioId: bake.scenarioId, controlScenarioId: control?.scenarioId ?? null, ...gate };
    });
  });
}

async function waitForNativeApp(timeoutMs, token) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await fetchWithTimeout("http://127.0.0.1:1422/debug/ping", { headers: { "x-clypra-perf-token": token } }, 2_000)).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error("Timed out waiting for the debug Tauri bridge");
}

async function runProductionBake(request, token, { driverPid = null, driverAlive = null, onPoll = null } = {}) {
  const started = await postPerfJson("http://127.0.0.1:1422/debug/run_subject_matte_production_bake", request, token);
  const jobId = started?.jobId;
  if (!jobId) throw new Error("Perf driver did not return a bake job id");
  const deadline = Date.now() + BAKE_TIMEOUT_MS;
  const pollErrors = [];
  let consecutivePollErrors = 0;
  while (Date.now() < deadline) {
    if (onPoll) await onPoll({ jobId, progress: readBakeProgressEvent(jobId) });
    if (driverAlive && !driverAlive()) {
      throw new Error(`Release perf-driver exited while bake job '${jobId}' was active`);
    }
    try {
      const status = await postPerfJson("http://127.0.0.1:1422/debug/subject_matte_bake_status", { clipId: request.clipId }, token, 5_000);
      consecutivePollErrors = 0;
      if (!status?.active) {
        const eventDeadline = Date.now() + 10_000;
        while (Date.now() < eventDeadline) {
          const event = readBakeCompleteEvent(jobId);
          if (event) return { jobId, event, pollErrors };
          await sleep(250);
        }
        throw new Error(`Bake job '${jobId}' stopped without a clymatte:bake-complete event`);
      }
    } catch (error) {
      consecutivePollErrors += 1;
      pollErrors.push(error instanceof Error ? error.message : String(error));
      const event = readBakeCompleteEvent(jobId);
      if (event) return { jobId, event, pollErrors };
      if ((driverAlive && !driverAlive()) || (driverPid !== null && !isProcessAlive(driverPid))) {
        throw new Error(`Release perf-driver exited while bake job '${jobId}' was active; ${pollErrors.join(" | ")}`);
      }
      if (consecutivePollErrors >= MAX_CONSECUTIVE_BAKE_POLL_ERRORS) {
        throw new Error(`Bake status was unavailable for ${MAX_CONSECUTIVE_BAKE_POLL_ERRORS} consecutive polls; ${pollErrors.join(" | ")}`);
      }
    }
    await sleep(BAKE_POLL_INTERVAL_MS);
  }

  try {
    await postPerfJson("http://127.0.0.1:1422/debug/cancel_subject_matte_bake", { clipId: request.clipId }, token, 5_000);
  } catch (error) {
    pollErrors.push(`cancel: ${error instanceof Error ? error.message : String(error)}`);
  }
  const cancelDeadline = Date.now() + 30_000;
  while (Date.now() < cancelDeadline) {
    try {
      const status = await postPerfJson("http://127.0.0.1:1422/debug/subject_matte_bake_status", { clipId: request.clipId }, token, 5_000);
      if (!status?.active) {
        throw new Error(`Bake job '${jobId}' timed out after ${BAKE_TIMEOUT_MS}ms and was cancelled`);
      }
    } catch (error) {
      pollErrors.push(error instanceof Error ? error.message : String(error));
    }
    await sleep(250);
  }
  throw new Error(`Bake job '${jobId}' timed out and did not leave the active-job registry after cancellation; ${pollErrors.join(" | ")}`);
}

async function runMemoryInvestigation(videoPath, outputPath) {
  const binaryPath = ensureReleasePerfBinary();
  const project = createPlaybackBenchmarkProject(videoPath);
  const token = randomBytes(16).toString("hex");
  const driver = await launchPerfDriver(binaryPath, token, project.projectPath);
  const duration = Number(command("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath]).trim());
  const report = {
    kind: "subject-matte-memory-investigation",
    mode: "one-process-four-consecutive-1440p-modnet-bakes",
    binaryPath,
    videoDurationSeconds: duration,
    samples: [],
  };
  const sampleFootprint = (stage, bake, progress = null) => {
    const footprint = captureProcessFootprint(driver.app.pid);
    report.samples.push({ bake, stage, progress, at: new Date().toISOString(), footprint });
  };
  try {
    const repeats = process.argv.includes("--single-bake") ? 1 : 4;
    for (let repeat = 1; repeat <= repeats; repeat += 1) {
      const jobId = `memory-investigation-1440p-modnet-${repeat}-${Date.now()}`;
      await clearPlaybackMatteArtifact(jobId, token);
      const seen = new Set();
      sampleFootprint("start", repeat, 0);
      const result = await runProductionBake({
        jobId,
        videoPath,
        clipId: jobId,
        engine: "modnet",
        startSecs: 0,
        endSecs: duration,
        fps: 30,
        width: 2560,
        height: 1440,
      }, token, {
        driverPid: driver.app.pid,
        driverAlive: () => !driver.getExitInfo(),
        onPoll: async ({ progress }) => {
          const percent = Number(progress?.progress ?? progress?.fraction ?? NaN) * (Number(progress?.progress ?? progress?.fraction ?? 0) <= 1 ? 100 : 1);
          for (const target of [10, 25, 50, 75, 100]) {
            if (percent >= target && !seen.has(target)) {
              seen.add(target);
              sampleFootprint("progress", repeat, target);
            }
          }
        },
      });
      sampleFootprint("end", repeat, 100);
      await sleep(30_000);
      sampleFootprint("after-30s", repeat, 100);
      report.samples.push({ bake: repeat, stage: "complete", event: result.event });
    }
  } finally {
    if (!driver.getExitInfo()) driver.app.kill("SIGTERM");
    fs.rmSync(project.tempDir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath, bakeCount: 4, sampleCount: report.samples.length }, null, 2));
}

async function runLongClipMemoryInvestigation(videoPath, outputPath) {
  const binaryPath = ensureReleasePerfBinary();
  const project = createPlaybackBenchmarkProject(videoPath);
  const token = randomBytes(16).toString("hex");
  const driver = await launchPerfDriver(binaryPath, token, project.projectPath);
  const sourceDuration = Number(command("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath]).trim());
  const duration = Math.min(sourceDuration, 240);
  const engine = process.argv.includes("--engine=modnet") ? "modnet" : "mediapipe";
  const jobId = `long-memory-1080p-${engine}-${Date.now()}`;
  const report = {
    kind: "subject-matte-long-clip-memory-investigation",
    mode: `single-${Math.round(duration)}s-1080p-${engine}-bake`,
    binaryPath,
    engine,
    width: 1920,
    height: 1080,
    videoDurationSeconds: duration,
    samples: [],
  };
  const sampleFootprint = (stage, progress = null) => {
    const footprint = captureProcessFootprint(driver.app.pid);
    report.samples.push({ stage, progress, at: new Date().toISOString(), footprint });
  };
  try {
    await clearPlaybackMatteArtifact(jobId, token);
    const seen = new Set();
    const targets = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    sampleFootprint("start", 0);
    const result = await runProductionBake({
      jobId,
      videoPath,
      clipId: jobId,
      engine,
      startSecs: 0,
      endSecs: duration,
      fps: 30,
      width: 1920,
      height: 1080,
    }, token, {
      driverPid: driver.app.pid,
      driverAlive: () => !driver.getExitInfo(),
      onPoll: async ({ progress }) => {
        const raw = Number(progress?.progress ?? progress?.fraction ?? NaN);
        const percent = raw * (raw <= 1 ? 100 : 1);
        for (const target of targets) {
          if (percent >= target && !seen.has(target)) {
            seen.add(target);
            sampleFootprint("progress", target);
          }
        }
      },
    });
    sampleFootprint("end", 100);
    await sleep(30_000);
    sampleFootprint("after-30s", 100);
    report.event = result.event;
  } finally {
    if (!driver.getExitInfo()) driver.app.kill("SIGTERM");
    fs.rmSync(project.tempDir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath, engine, durationSeconds: duration, sampleCount: report.samples.length, event: report.event?.decoder_telemetry ?? null }, null, 2));
}

async function runResumeInvestigation(videoPath, outputPath) {
  const binaryPath = ensureReleasePerfBinary();
  const project = createPlaybackBenchmarkProject(videoPath);
  const duration = Number(command("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath]).trim());
  const clipId = `resume-investigation-1440p-modnet-${Date.now()}`;
  const request = {
    jobId: `${clipId}-killed`, videoPath, clipId, engine: "modnet", startSecs: 0,
    endSecs: duration, fps: 30, width: 2560, height: 1440,
  };
  const report = { kind: "subject-matte-resume-investigation", binaryPath, clipId, durationSeconds: duration };
  let driver = null;
  try {
    const firstToken = randomBytes(16).toString("hex");
    driver = await launchPerfDriver(binaryPath, firstToken, project.projectPath);
    await clearPlaybackMatteArtifact(clipId, firstToken);
    let killIssued = false;
    try {
      await runProductionBake(request, firstToken, {
        driverPid: driver.app.pid,
        driverAlive: () => !driver.getExitInfo(),
        onPoll: async ({ progress }) => {
          const fraction = Number(progress?.progress ?? NaN);
          if (!killIssued && Number.isFinite(fraction) && fraction >= 0.5) {
            killIssued = true;
            report.kill = { progress: fraction, at: new Date().toISOString(), signal: "SIGKILL" };
            driver.app.kill("SIGKILL");
          }
        },
      });
    } catch (error) {
      report.interrupted = { error: error instanceof Error ? error.message : String(error), killIssued, exitInfo: driver.getExitInfo() };
    }
    if (driver.app && !driver.getExitInfo()) driver.app.kill("SIGKILL");
    await sleep(1_000);
    report.resumeFilesAfterKill = findResumeFiles();
    const resumeToken = randomBytes(16).toString("hex");
    const resumedDriver = await launchPerfDriver(binaryPath, resumeToken, project.projectPath);
    try {
      const resumed = await runProductionBake({ ...request, jobId: `${clipId}-resumed` }, resumeToken, {
        driverPid: resumedDriver.app.pid,
        driverAlive: () => !resumedDriver.getExitInfo(),
      });
      report.resumed = {
        event: resumed.event,
        resumeFromFrame: resumed.event?.resume_from_frame ?? null,
        artifactValidated: resumed.event?.artifact_validated ?? false,
        readerRoundTrip: resumed.event?.artifact_validated === true,
      };
    } finally {
      if (!resumedDriver.getExitInfo()) resumedDriver.app.kill("SIGTERM");
    }
  } finally {
    if (driver?.app && !driver.getExitInfo()) driver.app.kill("SIGTERM");
    fs.rmSync(project.tempDir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath, killIssued: report.kill != null, resumeFromFrame: report.resumed?.resumeFromFrame ?? null, artifactValidated: report.resumed?.artifactValidated ?? false }, null, 2));
}

function ensureReleasePerfBinary() {
  if (process.env.CLYPRA_SKIP_RELEASE_BUILD === "1") {
    const existing = path.join(root, "src-tauri", "target", "release", process.platform === "win32" ? "clypra.exe" : "clypra");
    if (!fs.existsSync(existing)) throw new Error(`CLYPRA_SKIP_RELEASE_BUILD=1 but no release binary exists at ${existing}`);
    return existing;
  }
  const env = { ...process.env, CLYPRA_DEVLOG_BUILD: "1" };
  execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit", env });
  execFileSync("npx", ["tauri", "build", "--no-bundle", "--features", "perf-driver,custom-protocol,devlog"], { cwd: root, stdio: "inherit", env });
  const binaryPath = path.join(root, "src-tauri", "target", "release", process.platform === "win32" ? "clypra.exe" : "clypra");
  if (!fs.existsSync(binaryPath)) throw new Error(`Release perf-driver binary was not produced at ${binaryPath}`);
  return binaryPath;
}

async function launchPerfDriver(binaryPath, token, projectPath) {
  const app = spawn(binaryPath, [], {
    cwd: root,
    stdio: "ignore",
    env: {
      ...process.env,
      CLYPRA_PERF_DRIVER_TOKEN: token,
      CLYPRA_DEVLOG_BUILD: "1",
      CLYPRA_BENCH_PROJECT: projectPath,
    },
  });
  let exitInfo = null;
  app.once("exit", (code, signal) => {
    exitInfo = { code, signal, at: new Date().toISOString(), atMs: Date.now() };
  });
  await waitForNativeApp(300_000, token);
  await sleep(PLAYBACK_GATE_SETTLE_MS);
  return { app, getExitInfo: () => exitInfo };
}

async function runExitInvestigation(videoPath, outputPath) {
  const binaryPath = ensureReleasePerfBinary();
  const benchmarkProject = createPlaybackBenchmarkProject(videoPath);
  const results = [];
  let resumeCandidate = null;
  const runAttempt = async ({ attempt, resume = false, clipId }) => {
    const token = randomBytes(16).toString("hex");
    const jobId = `exit-investigation-1440p-modnet-${resume ? "resume-" : ""}${attempt}-${Date.now()}`;
    const startedAt = Date.now();
    const appStart = Date.now();
    let driver = null;
    const footprintSamples = [];
    const sampleFootprint = () => {
      const footprint = driver ? captureProcessFootprint(driver.app.pid) : null;
      if (footprint) footprintSamples.push({ at: new Date().toISOString(), ...footprint });
    };
    let timer = null;
    try {
      driver = await launchPerfDriver(binaryPath, token, benchmarkProject.projectPath);
      if (!resume) {
        await clearPlaybackMatteArtifact(clipId, token);
      }
      sampleFootprint();
      timer = setInterval(sampleFootprint, EXIT_INVESTIGATION_SAMPLE_INTERVAL_MS);
      const loadSampled = await runWithLoadSampling(() => runProductionBake({
        jobId,
        videoPath,
        clipId,
        engine: "modnet",
        startSecs: 0,
        endSecs: Number(command("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath]).trim()),
        fps: 30,
        width: 2560,
        height: 1440,
      }, token, { driverPid: driver.app.pid, driverAlive: () => !driver.getExitInfo() }));
      const event = loadSampled.result.event;
      return {
        attempt,
        resume,
        jobId,
        clipId,
        outcome: "completed",
        wallTimeMs: Date.now() - startedAt,
        exitInfo: driver.getExitInfo(),
        footprintSamples,
        loadSamples: loadSampled.loadSamples,
        event,
        resumeFromFrame: event?.resume_from_frame ?? null,
        artifactValidated: event?.artifact_validated ?? false,
        evidence: { closeAfterRun: null, bakeTimeoutMs: BAKE_TIMEOUT_MS, pollIntervalMs: BAKE_POLL_INTERVAL_MS },
      };
    } catch (error) {
      const exitInfo = driver?.getExitInfo() ?? null;
      const exitTime = exitInfo?.atMs ?? Date.now();
      const unifiedLog = collectUnifiedExitLog();
      const diagnosticReports = collectDiagnosticReports(appStart);
      return {
        attempt,
        resume,
        jobId,
        clipId,
        outcome: "failed",
        wallTimeMs: exitTime - startedAt,
        exitInfo,
        exitClassification: classifyExitEvidence({
          exitCode: exitInfo?.code,
          signal: exitInfo?.signal,
          timedOut: /timed out/i.test(error instanceof Error ? error.message : String(error)),
          closeAfterRun: null,
          unifiedLog,
          diagnosticReports,
        }),
        error: error instanceof Error ? error.message : String(error),
        footprintSamples,
        loadSamples: error.loadSamples ?? [],
        last50DevLogEvents: readRecentDevLogEvents(50),
        unifiedLog,
        diagnosticReports,
        evidence: { closeAfterRun: null, bakeTimeoutMs: BAKE_TIMEOUT_MS, pollIntervalMs: BAKE_POLL_INTERVAL_MS },
      };
    } finally {
      if (timer) clearInterval(timer);
      if (driver?.app && !driver.getExitInfo()) driver.app.kill("SIGTERM");
    }
  };

  try {
    const clipId = `exit-investigation-1440p-modnet-${Date.now()}`;
    for (let attempt = 1; attempt <= EXIT_INVESTIGATION_ATTEMPTS; attempt += 1) {
      const result = await runAttempt({ attempt, resume: false, clipId: `${clipId}-${attempt}` });
      results.push(result);
      if (result.outcome === "failed" && !resumeCandidate) resumeCandidate = result;
    }
    if (resumeCandidate) {
      const resumed = await runAttempt({ attempt: "resume", resume: true, clipId: resumeCandidate.clipId });
      results.push(resumed);
    }
  } finally {
    fs.rmSync(benchmarkProject.tempDir, { recursive: true, force: true });
  }
  const report = {
    kind: "subject-matte-exit-investigation",
    mode: "isolated-1440p-modnet",
    attemptsRequested: EXIT_INVESTIGATION_ATTEMPTS,
    binaryPath,
    configuredTimeouts: { waitForNativeAppMs: 300_000, bakeTimeoutMs: BAKE_TIMEOUT_MS, pollIntervalMs: BAKE_POLL_INTERVAL_MS, closeAfterRun: null },
    results,
    resumeProof: results.find((result) => result.resume) ?? null,
  };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath, results: results.map(({ attempt, resume, outcome, exitClassification, error, resumeFromFrame, artifactValidated }) => ({ attempt, resume, outcome, exitClassification, error, resumeFromFrame, artifactValidated })) }, null, 2));
}

async function main() {
  const [videoPathArg, outputPathArg] = process.argv.slice(2);
  if (!videoPathArg || !outputPathArg) {
    throw new Error("Usage: npm run benchmark:subject:performance -- <video-path> <output.json>");
  }
  const videoPath = path.resolve(videoPathArg);
  const outputPath = path.resolve(outputPathArg);
  if (process.argv.includes("--exit-investigation")) {
    await runExitInvestigation(videoPath, outputPath);
    return;
  }
  if (process.argv.includes("--memory-investigation")) {
    await runMemoryInvestigation(videoPath, outputPath);
    return;
  }
  if (process.argv.includes("--long-clip-memory-investigation")) {
    await runLongClipMemoryInvestigation(videoPath, outputPath);
    return;
  }
  if (process.argv.includes("--resume-investigation")) {
    await runResumeInvestigation(videoPath, outputPath);
    return;
  }
  const mode = process.argv.includes("--mode=strict-controlled") ? "strict-controlled" : "real-world-uncontrolled";
  const playbackOnly = process.argv.includes("--playback-only");
  const singleAttempt = process.argv.includes("--single-attempt");
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const plan = buildPerformancePlan();
  console.log(JSON.stringify({ phase: "estimate", mode, expectedDuration: plan.expectedDuration, serialPasses: plan.serialPasses, playbackGateAttempts: plan.playbackGateAttempts }, null, 2));
  const preflightConditions = captureSystemConditions();
  const preflightFailures = playbackPreflightFailures(preflightConditions);
  console.log(JSON.stringify({ phase: "preflight", conditions: preflightConditions, failures: preflightFailures }, null, 2));
  if (preflightFailures.length) {
    const report = {
      kind: "subject-matte-performance",
      accuracySeparated: true,
      mode,
      label: "preflight rejected",
      valid: false,
      usable: false,
      abortedBeforeMeasurement: true,
      invalidReason: preflightFailures.join("; "),
      preflight: { conditions: preflightConditions, failures: preflightFailures },
      results: [],
      playbackGateResults: [],
      controlPlaybackResults: [],
    };
    fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
    console.error(`Playback matrix refused to start: ${preflightFailures.join("; ")}`);
    return;
  }
  const binaryPath = ensureReleasePerfBinary();
  const perfDriverToken = randomBytes(16).toString("hex");
  process.env.CLYPRA_PERF_DRIVER_TOKEN = perfDriverToken;
  const benchmarkProject = createPlaybackBenchmarkProject(videoPath);
  const app = spawn(binaryPath, [], {
    cwd: root,
    stdio: "ignore",
    env: {
      ...process.env,
      CLYPRA_PERF_DRIVER_TOKEN: perfDriverToken,
      CLYPRA_DEVLOG_BUILD: "1",
      CLYPRA_BENCH_PROJECT: benchmarkProject.projectPath,
    },
  });
  let driverExited = false;
  app.once("exit", () => { driverExited = true; });
  try {
    await waitForNativeApp(300_000, perfDriverToken);
    await sleep(PLAYBACK_GATE_SETTLE_MS);
    const probe = command("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", videoPath]);
    const videoDurationSeconds = Number(probe.trim());
    if (!Number.isFinite(videoDurationSeconds) || videoDurationSeconds <= 0) {
      throw new Error(`Unable to determine source duration for ${videoPath}`);
    }
    const shortClipTiming = videoDurationSeconds < 60;
    const idle = { ready: true, history: [], conditions: preflightConditions, reason: "playback preflight passed" };
    const before = idle.conditions;
    console.log(JSON.stringify({ phase: "preflight", mode, expectedDuration: plan.expectedDuration, serialPasses: plan.serialPasses, sampleCount: plan.sampleCount, loadThreshold: PERFORMANCE_LOAD_THRESHOLD, idleIntervalMs: IDLE_SAMPLE_INTERVAL_MS, requiredConsecutiveSamples: IDLE_REQUIRED_CONSECUTIVE_SAMPLES, maxWaitMs: IDLE_WAIT_TIMEOUT_MS }, null, 2));
    console.log(JSON.stringify({
      phase: "preflight-conditions",
      topCpuProcessesAtStart: before.topCpuProcesses,
    }, null, 2));
    console.log(JSON.stringify({ timing: shortClipTiming ? "short-clip alternative" : "seconds-per-video-minute", videoDurationSeconds, reportFramesPerSecond: true, reportFixedStartupMs: true, binaryPath }, null, 2));
    if (mode === "strict-controlled" && (!idle.ready || !before)) {
      const report = {
        kind: "subject-matte-performance",
        accuracySeparated: true,
        mode,
        label: "real-world, uncontrolled",
        serial: true,
        valid: false,
        abortedBeforeMeasurement: true,
        invalidReason: idle.reason,
        expectedDuration: plan.expectedDuration,
        loadThreshold: PERFORMANCE_LOAD_THRESHOLD,
        idlePreflight: idle,
        conditions: { before, after: before },
        videoPath: "[redacted]",
        results: [],
      };
      fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
      console.log(JSON.stringify({
        outputPath,
        valid: false,
        abortedBeforeMeasurement: true,
        reason: idle.reason,
        measuredLoadAverage1m: before?.loadAverage1m ?? null,
        loadThreshold: PERFORMANCE_LOAD_THRESHOLD,
        loadHistory: idle.history,
        topCpuProcesses: before?.topCpuProcesses ?? [],
      }, null, 2));
      return;
    }
    const results = [];
    const playbackGateResults = [];
    const controlPlaybackResults = [];
    const writeCheckpoint = (complete = false, after = null) => {
      fs.writeFileSync(outputPath, `${JSON.stringify({
        kind: "subject-matte-performance",
        accuracySeparated: true,
        serial: true,
        valid: false,
        complete,
        abortedBeforeMeasurement: false,
        invalidReason: complete ? null : "session incomplete; inspect per-run results",
        expectedDuration: plan.expectedDuration,
        loadThreshold: PERFORMANCE_LOAD_THRESHOLD,
        idlePreflight: idle,
        conditions: { before, after },
        videoPath: "[redacted]",
        results,
        playbackGateResults,
        controlPlaybackResults,
        playbackPairResults: evaluatePlaybackPairs(playbackGateResults, controlPlaybackResults),
      }, null, 2)}\n`);
    };
    for (const profile of playbackOnly ? [] : plan.profiles) {
      for (let repeat = 1; repeat <= REAL_WORLD_BAKE_REPEATS; repeat += 1) {
        for (const engine of ["mediapipe", "modnet"]) {
        const startedAt = Date.now();
        const jobId = `performance-pass-${profile.id}-${engine}-${repeat}-${Date.now()}`;
        try {
          const loadSampled = await runWithLoadSampling(async () => {
            return runProductionBake({
              jobId,
              videoPath,
              clipId: jobId,
              engine,
              startSecs: 0,
              endSecs: videoDurationSeconds,
              fps: 30,
              width: profile.width,
              height: profile.height,
            }, perfDriverToken, { driverPid: app.pid, driverAlive: () => !driverExited });
          });
          const event = loadSampled.result.event;
          const durationMs = Number(event.duration_ms);
          const frameCount = Number(event.frame_count);
          const processingFps = Number(event.processing_fps) || (frameCount / Math.max(durationMs / 1_000, 0.001));
          results.push({ profile: profile.id, repeat, width: profile.width, height: profile.height, model: engine, result: loadSampled.result, timingBasis: shortClipTiming ? "short-clip-frames-per-second-plus-fixed-startup" : "complete-production-bake", durationMs, frameCount, videoDurationSeconds, framesPerSecond: processingFps, fixedStartupMs: Number(event.fixed_startup_ms ?? 0), realTimeFactor: videoDurationSeconds / Math.max(durationMs / 1_000, 0.001), bakeTimeSecondsPerVideoMinute: shortClipTiming ? null : (durationMs / 1000 / videoDurationSeconds) * 60, usable: Number.isFinite(durationMs) && durationMs > 0 && frameCount > 0, valid: loadSampled.valid, loadSamples: loadSampled.loadSamples, startConditions: loadSampled.loadSamples[0], endConditions: loadSampled.loadSamples.at(-1) });
        } catch (error) {
          results.push({ profile: profile.id, repeat, width: profile.width, height: profile.height, model: engine, timingBasis: shortClipTiming ? "short-clip-frames-per-second-plus-fixed-startup" : "complete-production-bake", wallTimeMs: Date.now() - startedAt, usable: false, valid: false, error: error instanceof Error ? error.message : String(error), loadSamples: error.loadSamples ?? [] });
        }
        writeCheckpoint();
        }
      }
    }
    const playbackEngines = singleAttempt ? ["mediapipe"] : plan.engines;
    const attempts = singleAttempt ? [1] : [1, 2, 3, 4, 5];
    const runPlaybackArm = async ({ arm, attempt, longer = false }) => {
      const isControl = arm === "control";
      const scenario = isControl
        ? buildControlPlaybackScenario({ videoPath, attempt, longer })
        : buildPlaybackGateScenario({ engine: arm, videoPath, attempt, longer });
      const startedAt = Date.now();
      try {
        if (!isControl) {
          await clearPlaybackMatteArtifact(scenario.actions[0].subjectMatteBake.clipId);
        }
        const loadSampled = await runWithLoadSampling(() => runPlaybackGateScenario(scenario));
        let bake = null;
        if (!isControl) {
          bake = await waitForBakesToFinish();
          bake.event = readBakeCompleteEvent(scenario.actions[0].subjectMatteBake.jobId);
        }
        const run = playbackRunFields({ arm, scenario, loadSampled, startedAt, bake });
        (isControl ? controlPlaybackResults : playbackGateResults).push(run);
      } catch (error) {
        const samples = error.loadSamples ?? [];
        let bakeWaitMs = 0;
        let bakeCompleted = isControl;
        if (!isControl) {
          try {
            const bake = await waitForBakesToFinish();
            bakeWaitMs = bake.waitMs;
            bakeCompleted = bake.completed;
          } catch {}
        }
        const run = {
          arm,
          engine: isControl ? null : arm,
          attempt: longer ? "long" : attempt,
          longer,
          scenarioId: scenario.scenarioId,
          wallTimeMs: Date.now() - startedAt,
          usable: false,
          valid: false,
          droppedFrames: null,
          missedFrames: [],
          missedFrameCount: 0,
          p99PresentationGapMs: null,
          avDriftMs: null,
          audioSync: null,
          bakeCompleted,
          bakeWaitMs,
          bakeRunMs: null,
          bakeOverlapSeconds: null,
          failureReason: error instanceof Error ? error.message : String(error),
          error: error instanceof Error ? error.message : String(error),
          loadSamples: samples,
          loadSummary: error.loadSummary ?? summarizeLoadSamples(samples),
        };
        (isControl ? controlPlaybackResults : playbackGateResults).push(run);
      }
      writeCheckpoint();
    };
    for (const attempt of attempts) {
      for (const arm of ["control", ...playbackEngines]) {
        await runPlaybackArm({ arm, attempt });
      }
    }
    if (!singleAttempt) {
      for (const arm of ["control", ...playbackEngines]) {
        await runPlaybackArm({ arm, attempt: "long", longer: true });
      }
    }
    const after = captureSystemConditions();
    console.log(JSON.stringify({
      phase: "postflight-conditions",
      topCpuProcessesAtEnd: after.topCpuProcesses,
    }, null, 2));
    const measurementsUsable = results.length === plan.serialPasses
      && results.every((run) => run.usable)
      && playbackGateResults.length === plan.playbackGateAttempts
      && playbackGateResults.every((run) => run.usable)
      && controlPlaybackResults.length === plan.controlPlaybackGateAttempts
      && controlPlaybackResults.every((run) => run.usable);
    const measurementsValid = results.every((run) => run.valid)
      && playbackGateResults.every((run) => run.valid)
      && controlPlaybackResults.every((run) => run.valid);
    const playbackPairResults = evaluatePlaybackPairs(playbackGateResults, controlPlaybackResults);
    const pairedGatePassed = playbackPairResults.length > 0
      && playbackPairResults.every((pair) => pair.status === "pass");
    const conditionsValid = mode === "strict-controlled"
      ? before.valid && after.valid && measurementsValid && pairedGatePassed
      : measurementsValid && pairedGatePassed;
    const report = {
      kind: "subject-matte-performance",
      accuracySeparated: true,
      mode,
      label: "real-world, uncontrolled",
      serial: true,
      playbackOnly,
      valid: conditionsValid,
      usable: measurementsUsable,
      invalidReason: conditionsValid ? null : [before.reason, after.reason, ...playbackPairResults.flatMap((pair) => pair.reasons)].filter(Boolean).join("; "),
      strictPreflightValid: before.valid && after.valid,
      abortedBeforeMeasurement: false,
      expectedDuration: plan.expectedDuration,
      loadThreshold: PERFORMANCE_LOAD_THRESHOLD,
      idlePreflight: idle,
      conditions: { before, after },
      videoPath: "[redacted]",
      results,
      playbackGateResults,
      controlPlaybackResults,
      playbackPairResults,
      pairedGatePassed,
      playbackArmSummary: summarizePlaybackArms([...playbackGateResults, ...controlPlaybackResults]),
      bakeSummaries: summarizeBakeRuns(results),
      timing: { videoDurationSeconds, shortClipTiming, timingBasis: shortClipTiming ? "frames-per-second-plus-fixed-startup" : "seconds-per-video-minute" },
    };
    fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ outputPath, valid: conditionsValid, results: results.map(({ profile, model, result, timingBasis, bakeTimeSecondsPerVideoMinute, valid, error }) => ({ profile, model, durationMs: result?.durationMs ?? null, timingBasis, bakeTimeSecondsPerVideoMinute: bakeTimeSecondsPerVideoMinute ?? null, valid, error: error ?? null })), playbackGateResults: [...playbackGateResults, ...controlPlaybackResults].map(({ arm, engine, attempt, result, valid, failureReason, error }) => ({ arm, engine, attempt, valid, scenarioValid: result?.valid ?? false, invalidReason: failureReason ?? error ?? null })), serial: true, pluggedIn: before.pluggedIn, machineIdle: before.machineIdle }, null, 2));
  } finally {
    app.kill("SIGTERM");
    fs.rmSync(benchmarkProject.tempDir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
