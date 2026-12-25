import test from "node:test";
import assert from "node:assert/strict";
import { createBlindAbReview, renderBlindAbHtml } from "./create-blind-ab-review.mjs";

const manifest = {
  manifestId: "blind-test",
  appCommit: "a".repeat(40),
  models: [{ id: "mediapipe" }, { id: "modnet" }],
};

const report = {
  frameResults: [
    { clipId: "clip-1", timestampUs: 1000, model: "mediapipe" },
    { clipId: "clip-1", timestampUs: 1000, model: "modnet" },
  ],
  textBehindRenderPaths: [
    "/tmp/clip-1-mediapipe-1000-text-behind.svg",
    "/tmp/clip-1-modnet-1000-text-behind.svg",
  ],
};

test("creates a deterministic blinded pair without exposing model identities", () => {
  const review = createBlindAbReview(manifest, report, { seed: 7 });
  assert.equal(review.referenceTier, "human-preference");
  assert.equal(typeof review.seed, "number");
  assert.equal(review.items.length, 1);
  assert.deepEqual(Object.keys(review.items[0].left), ["renderPath"]);
  assert.deepEqual(Object.keys(review.items[0].right), ["renderPath"]);
  assert.equal(review.items[0].left.renderPath.includes("mediapipe") || review.items[0].right.renderPath.includes("mediapipe"), true);
});

test("renders an exportable review page with hidden model labels", () => {
  const review = createBlindAbReview(manifest, report, { seed: 7 });
  review.items[0].left.renderPath = "blind-assets/ab-1-left.svg";
  review.items[0].right.renderPath = "blind-assets/ab-1-right.svg";
  const html = renderBlindAbHtml(review);
  assert.match(html, /Left looks better/);
  assert.match(html, /Export choices/);
  assert.match(html, /Neither is good/);
  assert.doesNotMatch(html, /mediapipe/);
  assert.doesNotMatch(html, /modnet/);
});
