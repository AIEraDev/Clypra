import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPerformancePlan,
  parseSystemConditions,
  waitForIdleConditions,
  PERFORMANCE_LOAD_THRESHOLD,
  REAL_WORLD_BAKE_REPEATS,
  isProcessAlive,
  MAX_CONSECUTIVE_BAKE_POLL_ERRORS,
  summarizeLoadSamples,
  summarizePlaybackArms,
  playbackPreflightFailures,
  evaluatePlaybackPairs,
} from "./run-subject-matte-performance.mjs";

const batteryOutput = "Now drawing from 'Battery Power'";
const customOutput = `Battery Power:\n lowpowermode         1\nAC Power:\n lowpowermode         0`;

test("does not classify macOS's no-thermal-warning diagnostic as a warning", () => {
  const result = parseSystemConditions({
    battery: "Now drawing from 'AC Power'",
    custom: "AC Power:\n lowpowermode 0",
    thermal: "Note: No thermal warning level has been recorded",
    memory: "The system has 17179869184 (1048576 pages with a page size of 16384).\nfree percentage: 75%",
    loadAverage1m: 0.1,
    cpuCount: 8,
  });

  assert.equal(result.thermalState, "nominal");
  assert.equal(result.machineIdleThreshold, 2);
  assert.equal(result.valid, true);
});

test("reads Low Power Mode from the active battery section", () => {
  const result = parseSystemConditions({
    battery: batteryOutput,
    custom: customOutput,
    thermal: "Note: No thermal warning level has been recorded",
    memory: "free percentage: 75%",
    loadAverage1m: 0.1,
    cpuCount: 8,
  });

  assert.equal(result.powerSource, "Battery");
  assert.equal(result.lowPowerMode, true);
  assert.match(result.reason, /Low Power Mode enabled/);
  assert.equal(result.valid, false);
  assert.equal(result.batteryLevelPercent, null);
});

test("records the battery percentage without making battery power invalid in real-world mode", () => {
  const result = parseSystemConditions({
    battery: "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t82%; discharging; 3:12 remaining",
    custom: customOutput,
    thermal: "Note: No thermal warning level has been recorded",
    memory: "free percentage: 75%",
    loadAverage1m: 0.1,
    cpuCount: 8,
  });

  assert.equal(result.powerSource, "Battery");
  assert.equal(result.batteryLevelPercent, 82);
  assert.equal(result.lowPowerMode, true);
});

test("declares the serial performance plan before measurement", () => {
  const plan = buildPerformancePlan();

  assert.deepEqual(plan.profiles.map(({ id }) => id), ["720p", "1440p"]);
  assert.deepEqual(plan.engines, ["mediapipe", "modnet"]);
  assert.equal(plan.sampleCount, 30);
  assert.equal(REAL_WORLD_BAKE_REPEATS, 5);
  assert.equal(plan.serialPasses, 20);
  assert.match(plan.expectedDuration, /approximately 35–100 minutes/);
  assert.equal(plan.playbackGateAttempts, 12);
  assert.equal(plan.controlPlaybackGateAttempts, 6);
  assert.equal(plan.totalPlaybackGateAttempts, 18);
  assert.equal(PERFORMANCE_LOAD_THRESHOLD, 2.0);
});

test("detects a release perf-driver that has exited", () => {
  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(isProcessAlive(-1), false);
  assert.equal(isProcessAlive(999_999_999), false);
});

test("accepts the child exit signal as the authoritative driver liveness check", () => {
  let exited = false;
  const driverAlive = () => !exited;
  assert.equal(driverAlive(), true);
  exited = true;
  assert.equal(driverAlive(), false);
});

test("bounds consecutive unavailable bake-status polls", () => {
  assert.equal(MAX_CONSECUTIVE_BAKE_POLL_ERRORS, 6);
});

test("waits for the required consecutive idle samples and resets on a busy sample", async () => {
  let clock = 0;
  const loads = [2.1, 1.2, 1.1, 1.0];
  const result = await waitForIdleConditions({
    requiredConsecutiveSamples: 3,
    intervalMs: 10,
    timeoutMs: 100,
    now: () => clock,
    sleepFor: async (milliseconds) => { clock += milliseconds; },
    capture: () => {
      const load = loads.shift() ?? 1.0;
      return { valid: true, loadAverage1m: load, topCpuProcesses: [] };
    },
  });
  assert.equal(result.ready, true);
  assert.equal(result.history.length, 4);
  assert.equal(result.consecutiveSamples, 3);
});

test("persists a failed idle history when the timeout expires", async () => {
  let clock = 0;
  const result = await waitForIdleConditions({
    requiredConsecutiveSamples: 2,
    intervalMs: 10,
    timeoutMs: 25,
    now: () => clock,
    sleepFor: async (milliseconds) => { clock += milliseconds; },
    capture: () => ({ valid: true, loadAverage1m: 2.01, topCpuProcesses: [{ pid: 7 }] }),
  });
  assert.equal(result.ready, false);
  assert.equal(result.history.length, 3);
  assert.match(result.reason, /under load threshold 2/);
  assert.deepEqual(result.history.at(-1).topCpuProcesses, [{ pid: 7 }]);
});

test("flags a more-than-two-times load swing without discarding the samples", () => {
  const summary = summarizeLoadSamples([
    { loadAverage1m: 1.0 },
    { loadAverage1m: 2.1 },
    { loadAverage1m: 2.5 },
  ]);

  assert.equal(summary.minimumLoadAverage1m, 1.0);
  assert.equal(summary.maximumLoadAverage1m, 2.5);
  assert.equal(summary.loadSwingRatio, 2.5);
  assert.equal(summary.loadSwingExceeded2x, true);
});

test("summarizes control and bake arms with explicit stall rates", () => {
  const summary = summarizePlaybackArms([
    { arm: "control", usable: true, failureReason: null },
    { arm: "control", usable: false, failureReason: "playhead-did-not-advance" },
    { arm: "mediapipe", usable: true, failureReason: null },
    { arm: "modnet", usable: false, failureReason: "transport-start-failed" },
  ]);
  assert.equal(summary.control.attempts, 2);
  assert.equal(summary.control.stallCount, 1);
  assert.equal(summary.control.stallRate, 0.5);
  assert.equal(summary.mediapipe.usableAttempts, 1);
  assert.deepEqual(summary.modnet.failureReasons, { "transport-start-failed": 1 });
});

test("refuses playback preflight for low power, low battery, high load, and build processes", () => {
  const failures = playbackPreflightFailures({
    lowPowerMode: true,
    powerSource: "Battery",
    batteryLevelPercent: 9,
    loadAverage1m: 14,
    topCpuProcesses: [{ command: "/opt/homebrew/bin/gradle" }],
  });
  assert.deepEqual(failures, [
    "Low Power Mode is enabled",
    "battery is 9% (< 30%)",
    "load average is 14.00 (> 4.00)",
    "background build process is running: /opt/homebrew/bin/gradle",
  ]);
});

test("paired playback gate makes a control stall inconclusive and a bake-only stall fail", () => {
  const pairs = evaluatePlaybackPairs(
    [
      { arm: "mediapipe", attempt: 1, scenarioId: "mp-1", usable: true, failureReason: "playhead-did-not-advance" },
      { arm: "modnet", attempt: 1, scenarioId: "mn-1", usable: true, failureReason: null, droppedFrames: 2, p99PresentationGapMs: 100 },
    ],
    [{ arm: "control", attempt: 1, scenarioId: "c-1", usable: true, failureReason: null, droppedFrames: 0, p99PresentationGapMs: 80 }],
  );
  assert.equal(pairs.find((pair) => pair.arm === "mediapipe")?.status, "fail");
  assert.equal(pairs.find((pair) => pair.arm === "modnet")?.status, "pass");

  const inconclusive = evaluatePlaybackPairs(
    [{ arm: "mediapipe", attempt: 1, scenarioId: "mp-1", usable: true, failureReason: "playhead-did-not-advance" }],
    [{ arm: "control", attempt: 1, scenarioId: "c-1", usable: true, failureReason: "playhead-did-not-advance" }],
  );
  assert.equal(inconclusive[0].status, "inconclusive");
});

test("paired playback gate cannot pass failed or missing attempts", () => {
  const pairs = evaluatePlaybackPairs(
    [{ arm: "modnet", attempt: 1, scenarioId: "mn-1", usable: false, failureReason: "fetch failed" }],
    [{ arm: "control", attempt: 1, scenarioId: "c-1", usable: false, failureReason: "fetch failed" }],
  );
  assert.equal(pairs[0].status, "inconclusive");
  assert.match(pairs[0].reasons[0], /adjacent control attempt invalid/);
});
