import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const expectedVersion = "2.3.0";
const require = createRequire(import.meta.url);

export function isEngineResolvedInsideNodeModules(entry) {
  const normalizedEntry = entry.replaceAll("\\", "/").toLowerCase();
  return normalizedEntry.includes("/node_modules/@clypra-studio/engine/");
}

export function verifyEngineResolution(entry = require.resolve("@clypra-studio/engine")) {
  const packageRoot = resolve(dirname(entry), "..");
  const packageJsonPath = resolve(packageRoot, "package.json");

  if (!isEngineResolvedInsideNodeModules(entry)) {
    throw new Error(`Engine resolved outside node_modules: ${entry}`);
  }
  if (!existsSync(packageJsonPath)) {
    throw new Error(`Resolved engine package.json not found: ${packageJsonPath}`);
  }

  const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  if (packageJson.name !== "@clypra-studio/engine") {
    throw new Error(`Unexpected engine package name: ${packageJson.name}`);
  }
  if (packageJson.version !== expectedVersion) {
    throw new Error(`Expected @clypra-studio/engine ${expectedVersion}, found ${packageJson.version}`);
  }

  console.log(`Engine resolution OK: ${packageJson.name}@${packageJson.version} (${entry})`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  verifyEngineResolution();
}
