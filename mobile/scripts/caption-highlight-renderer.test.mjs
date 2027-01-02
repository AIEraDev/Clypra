import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";

test("mobile renderer draws every shared highlight treatment and delegates Plain word color", async () => {
  const calls = [];
  const results = [];
  let originalCalls = 0;
  const context = {
    save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() {}, rect() {}, roundRect() {},
    moveTo() {}, lineTo() {}, stroke() { calls.push("stroke"); }, fill() { calls.push("fill"); }, fillRect() { calls.push("fillRect"); },
    measureText(text) { return { width: String(text).length * 18 }; }, strokeText() { calls.push("strokeText"); }, fillText() { calls.push("fillText"); },
    getImageData(_x, _y, width, height) { return { data: new Uint8ClampedArray(width * height * 4) }; },
  };
  const document = {
    createElement() { return { width: 0, height: 0, getContext: () => context, toDataURL: () => "data:image/png;base64,test" }; },
    fonts: { load: async () => [] },
  };
  const window = {
    renderClypraCaptionFrame() { originalCalls += 1; },
    ClypraHost: { onRendered(id, dataUrl, width, height, error) { results.push({ id, dataUrl, width, height, error }); } },
  };
  runInNewContext(readFileSync(new URL("../shared/text-effect-engine/caption-highlight-renderer.js", import.meta.url), "utf8"), { window, document, setTimeout });

  const kinds = ["underline", "double-underline", "marker", "pill", "block", "outline", "baseline", "inverted", "glow"];
  for (const [index, kind] of kinds.entries()) {
    await window.renderClypraCaptionFrame(index + 1, "Make every word count", JSON.stringify({
      id: `caption-${kind}`, fontFamily: "Inter", fontSize: 54, highlightTreatment: { kind, color: "#5EEAD4", textColor: "#FFFFFF" },
    }), 1, 1800, 820, 240);
  }
  await window.renderClypraCaptionFrame(11, "Make every word count", JSON.stringify({
    id: "caption-word-highlight-v1", fontFamily: "Inter", highlightTreatment: { kind: "word-color", color: "#FFD166" },
  }), 1, 1800, 820, 240);

  assert.equal(results.length, 9);
  assert.ok(results.every((result) => result.dataUrl.startsWith("data:image/png;base64,") && result.width > 0 && result.height > 0 && result.error === ""));
  assert.ok(calls.includes("stroke") && calls.includes("fill") && calls.includes("fillRect") && calls.includes("fillText"));
  assert.equal(originalCalls, 1);
});
