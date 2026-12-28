#!/usr/bin/env node
/**
 * Unified one-command verification runner for Clypra Desktop, Mobile, Studio, and API.
 * Usage:
 *   node scripts/verify-all.mjs            # runs desktop + mobile + studio
 *   node scripts/verify-all.mjs --desktop
 *   node scripts/verify-all.mjs --mobile
 *   node scripts/verify-all.mjs --studio
 *   node scripts/verify-all.mjs --api
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = new Set(process.argv.slice(2));
const runAll = args.size === 0 || args.has("--all");
const wantDesktop = runAll || args.has("--desktop");
const wantMobile = runAll || args.has("--mobile");
const wantStudio = runAll || args.has("--studio");
const wantApi = args.has("--api");

const root = process.cwd();
const studioDir = path.resolve(root, "../clypra-studio");
const results = [];

function runStep(name, cmd, cmdArgs, cwd = root) {
  console.log(`\n==> [${name}] ${cmd} ${cmdArgs.join(" ")}`);
  const start = Date.now();
  const res = spawnSync(cmd, cmdArgs, { cwd, stdio: "inherit" });
  const secs = ((Date.now() - start) / 1000).toFixed(1);
  const ok = res.status === 0;
  results.push({ name, ok, secs });
  return ok;
}

if (wantDesktop) {
  runStep("desktop:typecheck", "npx", ["tsc", "--noEmit"]);
  runStep("desktop:i18n", "npm", ["run", "i18n:check"]);
  runStep("desktop:diagnostics-fixtures", "npx", [
    "vitest",
    "run",
    "src/services/__tests__/diagnosticsBundle.test.ts",
    "src/services/__tests__/sharedFixtures.test.ts",
  ]);
}

if (wantMobile) {
  runStep("mobile:manifest-test", "node", [
    "--test",
    "mobile/scripts/generate-mobile-manifest.test.mjs",
  ]);
  runStep("mobile:android-unit", "bash", [
    "mobile/android-prototype/Tests/run_unit_tests.sh",
  ]);
  runStep("mobile:ios-unit", "bash", [
    "mobile/ios-prototype/Tests/run_unit_tests.sh",
  ]);
}

if (wantStudio) {
  if (fs.existsSync(studioDir)) {
    runStep("studio:typecheck", "npm", ["run", "typecheck"], studioDir);
    runStep("studio:build", "npm", ["run", "build"], studioDir);
  } else {
    console.log(`\n==> [studio] skipped (${studioDir} not found)`);
  }
}

if (wantApi) {
  runStep("api:contract", "node", ["scripts/verify-api.mjs"]);
}

console.log("\n=== Clypra Verify Summary ===");
let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name.padEnd(28)} ${r.secs}s`);
  if (!r.ok) failed++;
}
if (failed > 0) process.exit(1);
