import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  findIncompleteWhisperBuilds,
  repairWhisperBuildArtifacts,
} from "./repair-cargo-native-builds.mjs";

async function makeBuildArtifact(targetRoot, relativeBuildPath, { complete }) {
  const whisperRoot = join(targetRoot, relativeBuildPath, "out", "whisper.cpp");
  await mkdir(join(whisperRoot, "src"), { recursive: true });
  await writeFile(join(whisperRoot, "CMakeLists.txt"), "project(whisper.cpp)\n");
  if (complete) {
    await writeFile(join(whisperRoot, "src", "CMakeLists.txt"), "add_library(whisper)\n");
  }
  return whisperRoot;
}

test("repairs incomplete debug and release whisper build artifacts", async () => {
  const targetRoot = await mkdtemp(join(tmpdir(), "clypra-native-builds-"));
  try {
    const incompleteDebug = await makeBuildArtifact(
      targetRoot,
      "debug/build/whisper-rs-sys-incomplete",
      { complete: false },
    );
    const completeRelease = await makeBuildArtifact(
      targetRoot,
      "release/build/whisper-rs-sys-complete",
      { complete: true },
    );

    assert.deepEqual(await findIncompleteWhisperBuilds(targetRoot), [incompleteDebug]);
    await repairWhisperBuildArtifacts(targetRoot);
    await assert.rejects(readFile(join(incompleteDebug, "CMakeLists.txt")));
    assert.equal(await readFile(join(completeRelease, "src", "CMakeLists.txt"), "utf8"), "add_library(whisper)\n");
  } finally {
    await rm(targetRoot, { recursive: true, force: true });
  }
});

test("repairs incomplete artifacts in a target-triple profile without touching complete trees", async () => {
  const targetRoot = await mkdtemp(join(tmpdir(), "clypra-native-builds-"));
  try {
    const incomplete = await makeBuildArtifact(
      targetRoot,
      "aarch64-apple-darwin/release/build/whisper-rs-sys-incomplete",
      { complete: false },
    );
    const complete = await makeBuildArtifact(
      targetRoot,
      "aarch64-apple-darwin/release/build/whisper-rs-sys-complete",
      { complete: true },
    );

    await repairWhisperBuildArtifacts(targetRoot, { dryRun: true });
    assert.equal(await readFile(join(incomplete, "CMakeLists.txt"), "utf8"), "project(whisper.cpp)\n");
    assert.equal(await readFile(join(complete, "src", "CMakeLists.txt"), "utf8"), "add_library(whisper)\n");
  } finally {
    await rm(targetRoot, { recursive: true, force: true });
  }
});
