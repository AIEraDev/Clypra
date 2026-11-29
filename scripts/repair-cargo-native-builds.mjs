import { readdir, lstat, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve, join } from "node:path";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, "..");
const WHISPER_BUILD_PREFIX = "whisper-rs-sys-";
const SKIPPED_TARGET_DIRECTORIES = new Set([
  ".fingerprint",
  "bundle",
  "deps",
  "incremental",
]);

export function resolveCargoTargetRoot({ cwd = projectRoot, targetDirectory } = {}) {
  if (targetDirectory) {
    return resolve(cwd, targetDirectory);
  }

  return join(projectRoot, "src-tauri", "target");
}

async function findWhisperBuildDirectories(currentDirectory, depth = 0) {
  if (depth > 4) {
    return [];
  }

  let entries;
  try {
    entries = await readdir(currentDirectory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const buildDirectories = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      continue;
    }

    const entryPath = join(currentDirectory, entry.name);
    if (entry.name === "build") {
      const buildEntries = await readdir(entryPath, { withFileTypes: true });
      for (const buildEntry of buildEntries) {
        if (
          buildEntry.isDirectory() &&
          !buildEntry.isSymbolicLink() &&
          buildEntry.name.startsWith(WHISPER_BUILD_PREFIX)
        ) {
          buildDirectories.push(join(entryPath, buildEntry.name));
        }
      }
      continue;
    }

    if (SKIPPED_TARGET_DIRECTORIES.has(entry.name)) {
      continue;
    }

    buildDirectories.push(
      ...(await findWhisperBuildDirectories(entryPath, depth + 1)),
    );
  }

  return buildDirectories;
}

export async function findIncompleteWhisperBuilds(targetRoot) {
  const buildDirectories = await findWhisperBuildDirectories(resolve(targetRoot));
  const incompleteBuilds = [];

  for (const buildDirectory of buildDirectories) {
    const whisperRoot = join(buildDirectory, "out", "whisper.cpp");
    try {
      const whisperRootStats = await lstat(whisperRoot);
      if (!whisperRootStats.isDirectory()) {
        continue;
      }
    } catch (error) {
      if (error?.code === "ENOENT") {
        continue;
      }
      throw error;
    }

    try {
      const sourceManifest = join(whisperRoot, "src", "CMakeLists.txt");
      const sourceManifestStats = await lstat(sourceManifest);
      if (sourceManifestStats.isFile()) {
        continue;
      }
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw error;
      }
    }

    incompleteBuilds.push(whisperRoot);
  }

  return incompleteBuilds;
}

export async function repairWhisperBuildArtifacts(targetRoot, { dryRun = false } = {}) {
  const incompleteBuilds = await findIncompleteWhisperBuilds(targetRoot);

  if (!dryRun) {
    for (const whisperRoot of incompleteBuilds) {
      await rm(whisperRoot, { recursive: true, force: true });
    }
  }

  return incompleteBuilds;
}

function formatProjectRelativePath(filePath) {
  const projectRelativePath = relative(projectRoot, filePath);
  return projectRelativePath || ".";
}

async function main() {
  const dryRun = process.argv.includes("--check");
  const targetDirectory = process.env.CARGO_TARGET_DIR;
  const targetRoot = resolveCargoTargetRoot({ targetDirectory });
  const repairedBuilds = await repairWhisperBuildArtifacts(targetRoot, { dryRun });

  if (repairedBuilds.length === 0) {
    console.log("[NativeBuildRepair] No incomplete whisper-rs build artifacts found.");
    return;
  }

  const action = dryRun ? "Detected" : "Removed";
  for (const whisperRoot of repairedBuilds) {
    console.log(`[NativeBuildRepair] ${action} incomplete artifact: ${formatProjectRelativePath(whisperRoot)}`);
  }
}

const isDirectExecution = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectExecution) {
  await main();
}
