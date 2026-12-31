#!/usr/bin/env node
/**
 * Release binary guard: fails if a production desktop binary contains
 * dev-only perf-driver markers (`x-clypra-perf-token` or `/debug/run_export`).
 *
 * Usage:
 *   node scripts/verify-no-debug-routes.mjs <path-to-binary>
 *   node scripts/verify-no-debug-routes.mjs --search-dir src-tauri/target
 */
import fs from "node:fs";
import path from "node:path";

const FORBIDDEN_MARKERS = [
  "x-clypra-perf-token",
  "/debug/run_export",
  "CLYPRA_KINETIC_V1",
  "__CLYPRA_KINETIC_V1",
];

function findReleaseBinaries(rootDir) {
  const found = [];
  if (!fs.existsSync(rootDir)) return found;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "deps" || entry.name === "build" || entry.name === ".fingerprint" || entry.name === "incremental" || entry.name === "examples") {
          continue;
        }
        walk(full);
      } else if (
        dir.endsWith(`${path.sep}release`) &&
        (entry.name === "clypra" || entry.name === "clypra.exe" || entry.name === "Clypra")
      ) {
        found.push(full);
      }
    }
  };
  walk(rootDir);
  return found;
}

function scanBinary(binPath) {
  const buf = fs.readFileSync(binPath);
  const hits = [];
  for (const marker of FORBIDDEN_MARKERS) {
    if (buf.includes(Buffer.from(marker, "utf8"))) {
      hits.push(marker);
    }
  }
  return hits;
}

const args = process.argv.slice(2);
let targets = [];
if (args[0] === "--search-dir" && args[1]) {
  targets = findReleaseBinaries(path.resolve(args[1]));
} else {
  targets = args.map((p) => path.resolve(p));
}

if (targets.length === 0) {
  console.error("Error: no release binary found to verify.");
  process.exit(1);
}

let failed = false;
for (const bin of targets) {
  if (!fs.existsSync(bin)) {
    console.error(`Error: binary does not exist: ${bin}`);
    failed = true;
    continue;
  }
  const hits = scanBinary(bin);
  if (hits.length > 0) {
    console.error(`FAIL: forbidden dev/perf markers found in ${bin}: ${hits.join(", ")}`);
    failed = true;
  } else {
    console.log(`PASS: ${bin} contains no perf-driver or /debug/run_export markers.`);
  }
}

process.exit(failed ? 1 : 0);
