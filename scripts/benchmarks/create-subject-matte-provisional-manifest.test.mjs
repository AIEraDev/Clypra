import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

test("provisional manifest reserves roughly 25 percent of clips as holdout", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "clypra-provisional-manifest-"));
  const clips = Array.from({ length: 9 }, (_, index) => {
    const clip = path.join(directory, `clip-${index}.mp4`);
    fs.writeFileSync(clip, `fixture-${index}`);
    return clip;
  });
  const manifestPath = path.join(directory, "manifest.json");
  execFileSync("node", ["scripts/benchmarks/create-subject-matte-provisional-manifest.mjs", manifestPath, ...clips], { cwd: path.resolve(new URL("../..", import.meta.url).pathname), stdio: "pipe" });
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.clips.filter((clip) => clip.split === "holdout").length, 2);
});
