import test from "node:test";
import assert from "node:assert/strict";
import { comparableReport, persistDecodedFramesInManifest } from "./run-subject-matte-benchmark.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("cache comparison ignores nondeterministic model summary ordering", () => {
  const base = {
    manifestId: "manifest",
    appCommit: "commit",
    frameResults: [],
    contactSheetPaths: [],
    textBehindRenderPaths: [],
    pipelineVersion: "1",
    seed: 1,
  };
  const first = comparableReport({ ...base, modelSummaries: [{ model: "mediapipe" }, { model: "modnet" }] });
  const second = comparableReport({ ...base, modelSummaries: [{ model: "modnet" }, { model: "mediapipe" }] });
  assert.equal(first, second);
});

test("persists native decoded-frame identity into the manifest", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clypra-benchmark-manifest-"));
  const manifestPath = path.join(directory, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({
    clips: [{ id: "clip-a", frames: [{ timestampUs: 1000 }, { timestampUs: 2000 }] }],
  }));
  const report = {
    decodedFrames: [
      { clipId: "clip-a", timestampUs: 1000, frameIndex: 1, path: "/private/a.png", sha256: "a".repeat(64), width: 512, height: 288 },
      { clipId: "clip-a", timestampUs: 2000, frameIndex: 2, path: "/private/b.png", sha256: "b".repeat(64), width: 512, height: 288 },
    ],
  };
  const result = persistDecodedFramesInManifest(manifestPath, report);
  assert.equal(result.changed, true);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.clips[0].frames[1].decodedFrame.frameIndex, 2);
  assert.equal(persistDecodedFramesInManifest(manifestPath, report).changed, false);
  fs.rmSync(directory, { recursive: true, force: true });
});
