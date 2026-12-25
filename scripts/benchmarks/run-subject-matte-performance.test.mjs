import test from "node:test";
import assert from "node:assert/strict";
import { buildPerformancePlan, parseSystemConditions } from "./run-subject-matte-performance.mjs";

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
});

test("declares the serial performance plan before measurement", () => {
  const plan = buildPerformancePlan();

  assert.deepEqual(plan.profiles.map(({ id }) => id), ["720p", "1440p"]);
  assert.deepEqual(plan.engines, ["mediapipe", "modnet"]);
  assert.equal(plan.sampleCount, 30);
  assert.equal(plan.serialPasses, 4);
  assert.match(plan.expectedDuration, /approximately 1–3 minutes/);
});
