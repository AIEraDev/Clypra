#!/usr/bin/env node

/**
 * Build and optionally execute the deterministic native-preview scenario.
 *
 * The scenario is data, not a second playback clock.  With a development app
 * built using `--features perf-driver`, `--endpoint` posts the same JSON to
 * the local debug IPC server.  `--command` is provided for packaged/manual
 * runs: it launches the supplied command with the scenario provenance in its
 * environment, while the app remains responsible for playback.
 */

import { createHash, randomBytes } from "node:crypto";
import { access, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { execFile as execFileCallback, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);

export const SCENARIO_SCHEMA_VERSION = 1;

export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  }
  return value;
}

export function scenarioHash(scenario) {
  const withoutHash = { ...scenario };
  delete withoutHash.scenarioHash;
  // Rust's PerfScenario uses skip_serializing_if for the default false value.
  // Keep the launcher and release perf-driver on the same wire canonical form.
  if (withoutHash.closeAfterRun === false) delete withoutHash.closeAfterRun;
  const canonical = JSON.stringify(canonicalize(withoutHash));
  return createHash("sha256").update(canonical).digest("hex");
}

export function resolveScenarioMediaPaths(scenario, mediaPath) {
  if (!mediaPath) {
    return scenario;
  }
  const resolvedMediaPath = path.resolve(mediaPath);

  return {
    ...scenario,
    actions: scenario.actions.map((action) => {
      if (action.kind !== "subjectMatteBake" || !action.subjectMatteBake) {
        return action;
      }
      const videoPath = action.subjectMatteBake.videoPath;
      if (path.isAbsolute(videoPath)) {
        return action;
      }
      return {
        ...action,
        subjectMatteBake: {
          ...action.subjectMatteBake,
          videoPath: resolvedMediaPath,
        },
      };
    }),
  };
}

async function hashFile(path) {
  const bytes = await readFile(path);
  return createHash("sha256").update(bytes).digest("hex");
}

function parseRate(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== "string") return null;
  const [numerator, denominator] = value.split("/").map(Number);
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null;
  const rate = numerator / denominator;
  return rate > 0 ? rate : null;
}

function ffprobeCandidates() {
  const platform = process.platform;
  const arch = process.arch;
  const target = platform === "darwin"
    ? `${arch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin`
    : platform === "win32"
      ? `${arch === "arm64" ? "aarch64" : "x86_64"}-pc-windows-msvc.exe`
      : `${arch === "arm64" ? "aarch64" : "x86_64"}-unknown-linux-gnu`;
  return [
    process.env.CLYPRA_FFPROBE,
    path.resolve("src-tauri", "bin", `ffprobe-${target}`),
    "ffprobe",
  ].filter(Boolean);
}

async function resolveFfprobe() {
  for (const candidate of ffprobeCandidates()) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      if (candidate === "ffprobe") {
        try {
          await execFile(candidate, ["-version"]);
          return candidate;
        } catch {
          // Continue to the next candidate.
        }
      }
    }
  }
  throw new Error("ffprobe is required to validate the media frame rate");
}

async function probeMediaFrameRate(mediaPath) {
  const ffprobe = await resolveFfprobe();
  const { stdout } = await execFile(ffprobe, [
    "-v", "error",
    "-select_streams", "v:0",
    "-show_entries", "stream=avg_frame_rate,r_frame_rate",
    "-of", "json",
    mediaPath,
  ]);
  const stream = JSON.parse(stdout).streams?.[0];
  const frameRate = parseRate(stream?.avg_frame_rate) ?? parseRate(stream?.r_frame_rate);
  if (!frameRate) throw new Error(`could not determine a positive media frame rate for ${mediaPath}`);
  return frameRate;
}

function projectClips(project) {
  const flat = Array.isArray(project?.clips) ? project.clips : [];
  const nested = Array.isArray(project?.tracks)
    ? project.tracks.flatMap((track) => Array.isArray(track?.clips) ? track.clips : [])
    : [];
  const byId = new Map();
  for (const clip of [...flat, ...nested]) if (clip?.id) byId.set(clip.id, clip);
  return [...byId.values()];
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function validateManifestProvenance(mediaPath, projectPath, manifestPath = "scripts/perf/fixtures/manifest.json") {
  if (!manifestPath || !(await fileExists(manifestPath))) return null;
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const mediaName = path.basename(mediaPath);
  const projectName = path.basename(projectPath);

  if (manifest.media && manifest.media[mediaName]) {
    const expectedMediaSha = manifest.media[mediaName].sha256;
    const actualMediaSha = await hashFile(mediaPath);
    if (actualMediaSha !== expectedMediaSha) {
      throw new Error(`Media hash mismatch against manifest for ${mediaName}: expected ${expectedMediaSha}, got ${actualMediaSha}`);
    }
  }

  // The template project file in scripts/perf/fixtures/ (or dirname of manifestPath) defines the baseline hash
  const templateProjectPath = path.join(path.dirname(manifestPath), projectName);
  const targetProjectForHash = (await fileExists(templateProjectPath)) ? templateProjectPath : projectPath;

  if (manifest.projects && manifest.projects[projectName]) {
    const expectedProjectSha = manifest.projects[projectName].sha256;
    const projectContent = await readFile(targetProjectForHash, "utf8");
    const actualProjectSha = createHash("sha256").update(projectContent).digest("hex");
    if (actualProjectSha !== expectedProjectSha) {
      throw new Error(`Project hash mismatch against manifest for ${projectName}: expected ${expectedProjectSha}, got ${actualProjectSha}`);
    }
  }

  return { verified: true, manifestVersion: manifest.schemaVersion };
}

export async function validateProjectMediaInputs(mediaPath, projectPath) {
  const project = JSON.parse(await readFile(projectPath, "utf8"));
  const mediaHash = await hashFile(mediaPath);
  const assets = project.media_assets ?? project.mediaAssets ?? [];
  const resolvedMatchingAssets = [];
  for (const asset of assets) {
    if (typeof asset?.path !== "string" || asset.path.trim() === "") continue;
    const candidates = [
      asset.path,
      path.resolve(path.dirname(projectPath), asset.path),
      path.resolve(path.dirname(mediaPath), path.basename(asset.path)),
      path.resolve("tests", "fixtures", "perf", path.basename(asset.path)),
    ];
    for (const cand of candidates) {
      try {
        if ((await hashFile(cand)) === mediaHash) {
          resolvedMatchingAssets.push(asset);
          break;
        }
      } catch {
        // Continue checking candidates
      }
    }
  }
  const matchingAssetIds = new Set(resolvedMatchingAssets.map((asset) => asset.id));
  const clips = projectClips(project);
  const matchingMediaClip = clips.find(
    (clip) =>
      (clip.kind === "video" || clip.kind === "image" || clip.kind === "audio") &&
      (matchingAssetIds.has(clip.mediaId) || matchingAssetIds.has(clip.assetId) || matchingAssetIds.has(clip.media_id)),
  );
  const textEffects = Array.isArray(project.text_effects)
    ? project.text_effects
    : Array.isArray(project.textEffects)
      ? project.textEffects
      : [];
  const textTemplates = Array.isArray(project.text_templates)
    ? project.text_templates
    : Array.isArray(project.textTemplates)
      ? project.textTemplates
      : [];
  const hasTextClip =
    clips.some(
      (clip) => clip.kind === "text" || clip.kind === "text-template" || clip.kind === "text-effect",
    ) ||
    textEffects.length > 0 ||
    textTemplates.length > 0;
  if (!matchingMediaClip && !hasTextClip) {
    throw new Error("project has no clip referencing the supplied --media file");
  }

  const timelineItems = [...clips, ...textEffects, ...textTemplates];
  const computedDuration = timelineItems.reduce((end, clip) => {
    const start = Number(clip.startTime ?? clip.start_time ?? 0);
    const duration = Number(clip.duration ?? 0);
    return Number.isFinite(start) && Number.isFinite(duration)
      ? Math.max(end, start + duration)
      : end;
  }, 0);
  if (!(computedDuration > 0)) throw new Error("project computed duration must be greater than zero");

  const projectFrameRate = parseRate(project.frame_rate ?? project.frameRate);
  if (!projectFrameRate) throw new Error("project frame rate must be positive");
  let mediaFrameRate = projectFrameRate;
  try {
    mediaFrameRate = await probeMediaFrameRate(mediaPath);
  } catch {
    if (matchingMediaClip?.kind === "video") {
      throw new Error("ffprobe failed to determine video media frame rate");
    }
  }
  return { computedDuration, projectFrameRate, mediaFrameRate, mediaHash };
}

export function validateScenario(scenario) {
  if (scenario?.schemaVersion !== SCENARIO_SCHEMA_VERSION) throw new Error("scenario schemaVersion must be 1");
  if (typeof scenario?.scenarioId !== "string" || scenario.scenarioId.trim() === "") throw new Error("scenarioId must be non-empty");
  if (!Array.isArray(scenario.actions) || scenario.actions.length === 0) throw new Error("scenario actions must be non-empty");
  if (scenario.closeAfterRun !== undefined && typeof scenario.closeAfterRun !== "boolean") {
    throw new Error("closeAfterRun must be boolean");
  }
  for (const action of scenario.actions) {
    if (!["play", "pause", "coldSeek", "clipBoundary", "scrubSweep", "subjectMatteBake"].includes(action?.kind)) {
      throw new Error(`unsupported scenario action: ${String(action?.kind)}`);
    }
    if (["play", "pause", "scrubSweep"].includes(action.kind) &&
      action.durationMs !== undefined && (!Number.isInteger(action.durationMs) || action.durationMs <= 0)) {
      throw new Error(`${action.kind} durationMs must be positive`);
    }
    if (["coldSeek", "clipBoundary"].includes(action.kind) && !Number.isInteger(action.frameIndex)) {
      throw new Error(`${action.kind} requires integer frameIndex`);
    }
    if (action.kind === "scrubSweep" &&
      (!Number.isInteger(action.startFrame) || !Number.isInteger(action.endFrame) ||
        action.startFrame === action.endFrame || !Number.isInteger(action.steps) || action.steps < 2)) {
      throw new Error("scrubSweep requires distinct integer bounds and steps >= 2");
    }
    if (action.kind === "subjectMatteBake" &&
      (!action.subjectMatteBake || typeof action.subjectMatteBake !== "object" ||
        typeof action.subjectMatteBake.jobId !== "string" ||
        typeof action.subjectMatteBake.clipId !== "string" ||
        typeof action.subjectMatteBake.videoPath !== "string")) {
      throw new Error("subjectMatteBake requires a bake request payload");
    }
    if (action.phaseId !== undefined &&
      (typeof action.phaseId !== "string" || action.phaseId.trim() === "")) {
      throw new Error(`${action.kind} phaseId must be a non-empty string`);
    }
  }
  return scenario;
}

export function buildDefaultScenario() {
  return {
    schemaVersion: SCENARIO_SCHEMA_VERSION,
    scenarioId: "preview-multilayer-scrub-v1",
    actions: [
      { kind: "play", phaseId: "steady_playback", durationMs: 30_000 },
      { kind: "coldSeek", phaseId: "cold_seek", frameIndex: 900 },
      { kind: "coldSeek", phaseId: "cold_seek", frameIndex: 450 },
      { kind: "coldSeek", phaseId: "cold_seek", frameIndex: 1_200 },
      {
        kind: "scrubSweep",
        phaseId: "scrub",
        startFrame: 1_200,
        endFrame: 240,
        steps: 48,
        durationMs: 1_200,
      },
      { kind: "clipBoundary", phaseId: "clip_boundary", frameIndex: 1_800 },
      { kind: "pause", phaseId: "pause", durationMs: 1 },
    ],
  };
}

export function buildScenarioPreset(name) {
  const presets = {
    "playback-steady-30s": {
      scenarioId: "playback-steady-30s-v1",
      actions: [
        { kind: "play", phaseId: "steady_playback", durationMs: 30_000 },
        { kind: "pause", phaseId: "pause", durationMs: 1 },
      ],
    },
    "playback-composite-30s": {
      scenarioId: "playback-composite-30s-v1",
      actions: [
        { kind: "play", phaseId: "composite_playback", durationMs: 30_000 },
        { kind: "pause", phaseId: "pause", durationMs: 1 },
      ],
    },
    "composite-scrub-sweep": {
      scenarioId: "composite-scrub-sweep-v1",
      actions: [
        {
          kind: "scrubSweep",
          phaseId: "composite_scrub",
          startFrame: 750,
          endFrame: 50,
          steps: 40,
          durationMs: 1_600,
        },
        { kind: "pause", phaseId: "pause", durationMs: 1 },
      ],
    },
    "cold-seek": {
      scenarioId: "cold-seek-v1",
      actions: [
        { kind: "coldSeek", phaseId: "cold_seek", frameIndex: 900 },
        { kind: "pause", phaseId: "pause", durationMs: 1 },
      ],
    },
    "scrub-sweep": {
      scenarioId: "scrub-sweep-v1",
      actions: [
        {
          kind: "scrubSweep",
          phaseId: "scrub",
          startFrame: 1_200,
          endFrame: 240,
          steps: 48,
          durationMs: 1_200,
        },
        { kind: "pause", phaseId: "pause", durationMs: 1 },
      ],
    },
    "clip-boundary": {
      scenarioId: "clip-boundary-v1",
      actions: [
        { kind: "clipBoundary", phaseId: "clip_boundary", frameIndex: 1_800 },
        { kind: "pause", phaseId: "pause", durationMs: 1 },
      ],
    },
  };
  const preset = presets[name];
  if (!preset) throw new Error(`unknown scenario preset: ${name}`);
  return { schemaVersion: SCENARIO_SCHEMA_VERSION, ...preset };
}

function valueAfter(args, flag, fallback = null) {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function withHash(input) {
  const scenario = { ...input };
  scenario.scenarioHash = scenarioHash(scenario);
  return scenario;
}

async function postScenario(endpoint, scenario, token, retryUntilMs = 0) {
  const deadline = Date.now() + retryUntilMs;
  while (true) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { "x-clypra-perf-token": token } : {}),
      },
      body: JSON.stringify(scenario),
    });
    const body = await response.text();
    if (response.ok) return body ? JSON.parse(body) : null;
    if (
      response.status === 400 &&
      body.includes("Native playback runtime is not initialized") &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      continue;
    }
    throw new Error(`scenario endpoint returned ${response.status}: ${body}`);
  }
}

function defaultPerfLogDir() {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "com.deenminder.clypra", "perf_logs");
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "com.deenminder.clypra", "perf_logs");
  }
  return path.join(os.homedir(), ".local", "share", "com.deenminder.clypra", "perf_logs");
}

async function readClosedFooter(filePath, scenarioHashValue, notBeforeEpochMs = 0) {
  let text;
  try {
    text = await readFile(filePath, "utf8");
  } catch {
    return false;
  }
  let matchesScenario = false;
  let closed = false;
  let headerTimestampEpochMs = 0;
  let hasDevlogHeader = false;
  let hasPerfSessionEnd = false;
  let frameCount = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record?.kind === "session-header" && record.payload?.scenarioHash === scenarioHashValue) {
        matchesScenario = true;
        headerTimestampEpochMs = Number(record.timestampEpochMs ?? 0);
      }
      if (record?.kind === "session-footer" && record.payload?.status === "closed") {
        closed = true;
      }
      if (record?.type === "header") {
        hasDevlogHeader = true;
      }
      if (record?.msg === "perf-session-end") {
        hasPerfSessionEnd = true;
      }
      if (record?.msg === "rust.present_native_frame") {
        frameCount += 1;
      }
    } catch {
      // A file may be observed while its final line is still being written.
    }
  }
  if (hasDevlogHeader && hasPerfSessionEnd && frameCount > 0) {
    return true;
  }
  return matchesScenario && closed && headerTimestampEpochMs >= notBeforeEpochMs;
}

export async function waitForClosedFooter(
  targetPath,
  scenarioHashValue,
  timeoutMs = 30_000,
  notBeforeEpochMs = 0,
) {
  const deadline = Date.now() + timeoutMs;
  const candidateFiles = async () => {
    try {
      const targetStat = await stat(targetPath);
      if (targetStat.isFile()) return [targetPath];
    } catch {
      // The default directory may not exist until the app opens its session.
    }
    try {
      const entries = await readdir(targetPath, { withFileTypes: true });
      const files = [];
      for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith(".ndjson")) {
          files.push(path.join(targetPath, entry.name));
        } else if (entry.isDirectory() && entry.name.startsWith("session-")) {
          files.push(path.join(targetPath, entry.name, "events.jsonl"));
        }
      }
      return files;
    } catch {
      return [];
    }
  };
  while (Date.now() <= deadline) {
    for (const filePath of await candidateFiles()) {
      if (await readClosedFooter(filePath, scenarioHashValue, notBeforeEpochMs)) return filePath;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out waiting for a closed footer for scenario ${scenarioHashValue}`);
}

function runCommand(command, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { shell: true, stdio: "inherit", env: { ...process.env, CLYPRA_DEVLOG: "preview:info,decode:info,general:info,devlog:info", CLYPRA_DEVLOG_DIR: process.env.CLYPRA_DEVLOG_DIR || defaultPerfLogDir(), ...env } });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) reject(new Error(`scenario command terminated by ${signal}`));
      else if (code !== 0) reject(new Error(`scenario command exited with ${code}`));
      else resolve({ exitCode: code ?? 0 });
    });
  });
}

function startCommand(command, env) {
  const child = spawn(command, {
    shell: true,
    stdio: "inherit",
    env: { ...process.env, CLYPRA_DEVLOG: "preview:info,decode:info,general:info,devlog:info", CLYPRA_DEVLOG_DIR: process.env.CLYPRA_DEVLOG_DIR || defaultPerfLogDir(), ...env },
  });
  const exited = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (signal) reject(new Error(`scenario command terminated by ${signal}`));
      else resolve({ exitCode: code ?? 0 });
    });
  });
  return { child, exited };
}

async function waitForEndpoint(endpoint, token, timeoutMs = 180_000) {
  const pingEndpoint = new URL("/debug/ping", endpoint).toString();
  const deadline = Date.now() + timeoutMs;
  let lastStatus = "unreachable";
  while (Date.now() <= deadline) {
    try {
      const response = await fetch(pingEndpoint, {
        headers: token ? { "x-clypra-perf-token": token } : undefined,
      });
      if (response.ok) return;
      const text = await response.text();
      lastStatus = `${response.status} ${text}`;
    } catch (err) {
      lastStatus = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out waiting for perf-driver endpoint ${endpoint} (last status: ${lastStatus})`);
}

async function runCommandWithScenario(
  command,
  env,
  endpoint,
  scenario,
  token,
  startupTimeoutMs,
  settleMs,
) {
  const { child, exited } = startCommand(command, env);
  try {
    await waitForEndpoint(endpoint, token, startupTimeoutMs);
    if (settleMs > 0) await new Promise((resolve) => setTimeout(resolve, settleMs));
    const scenarioResult = await postScenario(endpoint, scenario, token, startupTimeoutMs);
    const processResult = await exited;
    return { ...processResult, scenarioResult };
  } catch (error) {
    child.kill("SIGTERM");
    throw error;
  }
}

export async function main(argv = process.argv.slice(2)) {
  const inputPath = valueAfter(argv, "--scenario");
  const outputPath = valueAfter(argv, "--output");
  const endpoint = valueAfter(argv, "--endpoint");
  const command = valueAfter(argv, "--command");
  const presetName = valueAfter(argv, "--preset");
  const footerTarget = valueAfter(argv, "--wait-for-footer");
  const footerTimeoutMs = Number(valueAfter(argv, "--footer-timeout-ms", "30000"));
  const startupTimeoutMs = Number(valueAfter(argv, "--startup-timeout-ms", "180000"));
  const settleMs = Number(valueAfter(argv, "--settle-ms", "4000"));
  const mediaPath = valueAfter(argv, "--media");
  const projectPath = valueAfter(argv, "--project");
  const manifestPath = valueAfter(argv, "--manifest", "scripts/perf/fixtures/manifest.json");
  const arm = valueAfter(argv, "--arm", "C");
  const suppliedToken = valueAfter(argv, "--token", process.env.CLYPRA_PERF_DRIVER_TOKEN ?? null);
  const instrumentationPatchHash = valueAfter(
    argv,
    "--instrumentation-patch-hash",
    process.env.CLYPRA_INSTRUMENTATION_PATCH_HASH ?? "",
  );
  if (inputPath && presetName) throw new Error("--scenario and --preset are mutually exclusive");
  const input = inputPath
    ? JSON.parse(await readFile(inputPath, "utf8"))
    : presetName
      ? buildScenarioPreset(presetName)
      : buildDefaultScenario();
  if (argv.includes("--close-after-run")) input.closeAfterRun = true;
  const scenario = withHash(validateScenario(resolveScenarioMediaPaths(input, mediaPath)));
  if ((endpoint || command) && (!mediaPath || !projectPath)) {
    throw new Error("acceptance runs require both --media and --project");
  }
  if (mediaPath && projectPath) {
    await validateManifestProvenance(mediaPath, projectPath, manifestPath);
  }
  const inputMetadata = mediaPath && projectPath
    ? await validateProjectMediaInputs(mediaPath, projectPath)
    : null;
  const driverToken = endpoint
    ? suppliedToken ?? (command ? randomBytes(32).toString("hex") : null)
    : null;
  if (endpoint && !driverToken) {
    throw new Error("endpoint runs require --token, or use --command so the runner can generate one");
  }
  const provenance = {
    CLYPRA_SCENARIO_ID: scenario.scenarioId,
    CLYPRA_SCENARIO_HASH: scenario.scenarioHash,
    CLYPRA_EXPERIMENT_ARM: arm,
    ...(instrumentationPatchHash ? { CLYPRA_INSTRUMENTATION_PATCH_HASH: instrumentationPatchHash } : {}),
    ...(mediaPath ? { CLYPRA_MEDIA_HASH: inputMetadata?.mediaHash ?? await hashFile(mediaPath) } : {}),
    ...(projectPath ? { CLYPRA_PROJECT_HASH: await hashFile(projectPath) } : {}),
    ...(projectPath ? { CLYPRA_BENCH_PROJECT: projectPath } : {}),
    ...(inputMetadata ? {
      CLYPRA_PROJECT_COMPUTED_DURATION: String(inputMetadata.computedDuration),
      CLYPRA_PROJECT_FRAME_RATE: String(inputMetadata.projectFrameRate),
      CLYPRA_MEDIA_FRAME_RATE: String(inputMetadata.mediaFrameRate),
    } : {}),
    ...(driverToken ? { CLYPRA_PERF_DRIVER_TOKEN: driverToken } : {}),
  };

  if (outputPath) await writeFile(outputPath, `${JSON.stringify(scenario, null, 2)}\n`);
  let result = { mode: "plan", scenario };
  const runStartedAtEpochMs = Date.now();
  if (command && endpoint) {
    result = {
      mode: "command-and-endpoint",
      scenario,
      result: await runCommandWithScenario(
        command,
        provenance,
        endpoint,
        scenario,
        driverToken,
        Number.isFinite(startupTimeoutMs) && startupTimeoutMs > 0 ? startupTimeoutMs : 180_000,
        Number.isFinite(settleMs) && settleMs > 0 ? settleMs : 0,
      ),
    };
  } else if (endpoint) {
    result = { mode: "endpoint", scenario, result: await postScenario(endpoint, scenario, driverToken) };
  } else if (command) {
    result = { mode: "command", scenario, result: await runCommand(command, provenance) };
  }
  if (!endpoint && !command) result = { ...result, environment: provenance };
  if (footerTarget || (endpoint && argv.includes("--close-after-run"))) {
    const footerPath = await waitForClosedFooter(
      footerTarget ?? defaultPerfLogDir(),
      scenario.scenarioHash,
      Number.isFinite(footerTimeoutMs) && footerTimeoutMs > 0 ? footerTimeoutMs : 30_000,
      runStartedAtEpochMs,
    );
    result = { ...result, footerPath };
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
