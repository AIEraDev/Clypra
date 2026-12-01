import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";

const expectedVersion = "2.2.0";
const require = createRequire(import.meta.url);
const entry = require.resolve("@clypra-studio/engine");
const packageRoot = resolve(dirname(entry), "..");
const packageJsonPath = resolve(packageRoot, "package.json");

if (!entry.includes("node_modules/@clypra-studio/engine")) {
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
