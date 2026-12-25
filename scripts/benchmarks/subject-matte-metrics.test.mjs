import test from "node:test";
import assert from "node:assert/strict";
import {
  boundaryFScore,
  edgeBandAlphaError,
  falseArea,
  softAlphaIoU,
  summarizeHigherIsBetter,
  temporalFlickerScore,
  thresholdedIoU,
} from "./subject-matte-metrics.mjs";

const mask = (values) => Uint8Array.from(values);

test("identical soft and thresholded masks score IoU one", () => {
  const reference = mask([0, 64, 128, 255]);
  assert.equal(softAlphaIoU(reference, reference, 2, 2), 1);
  assert.equal(thresholdedIoU(reference, reference, 2, 2), 1);
});

test("all-background candidate has zero overlap against a foreground reference", () => {
  const reference = mask([255, 255, 0, 0]);
  const candidate = mask([0, 0, 0, 0]);
  assert.equal(softAlphaIoU(reference, candidate, 2, 2), 0);
  assert.equal(thresholdedIoU(reference, candidate, 2, 2), 0);
});

test("a one-pixel shift is rejected at zero tolerance and accepted at one-pixel tolerance", () => {
  const reference = mask([
    0, 0, 0, 0, 0,
    0, 255, 0, 0, 0,
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
  ]);
  const shifted = mask([
    0, 0, 0, 0, 0,
    0, 0, 255, 0, 0,
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
  ]);
  assert.equal(boundaryFScore(reference, shifted, 5, 5, 0), 0);
  assert.equal(boundaryFScore(reference, shifted, 5, 5, 1), 1);
});

test("static masks have zero flicker and temporal noise increases it", () => {
  const referenceFrames = [mask([0, 255, 0, 255]), mask([0, 255, 0, 255])];
  const stableCandidate = [mask([0, 255, 0, 255]), mask([0, 255, 0, 255])];
  const noisyCandidate = [mask([0, 255, 0, 255]), mask([0, 240, 0, 255])];
  assert.equal(temporalFlickerScore(referenceFrames, stableCandidate, 2, 2), 0);
  assert.ok(temporalFlickerScore(referenceFrames, noisyCandidate, 2, 2) > 0);
});

test("edge-band error and false-area fractions expose localized cutout errors", () => {
  const reference = mask([
    0, 0, 0, 0,
    0, 255, 255, 0,
    0, 255, 255, 0,
    0, 0, 0, 0,
  ]);
  const candidate = mask([
    0, 0, 0, 0,
    0, 255, 0, 0,
    0, 255, 255, 0,
    0, 0, 0, 0,
  ]);
  const areas = falseArea(reference, candidate, 4, 4);
  assert.equal(areas.falseBackgroundFraction, 1 / 16);
  assert.equal(areas.falseForegroundFraction, 0);
  assert.ok(edgeBandAlphaError(reference, candidate, 4, 4, 1) > 0);
});

test("summary reports median and lower-tail performance", () => {
  assert.deepEqual(summarizeHigherIsBetter([0.4, 0.8, 0.6, 1]), {
    median: 0.7,
    worst10Percent: 0.4,
  });
});
