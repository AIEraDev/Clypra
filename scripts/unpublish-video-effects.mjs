#!/usr/bin/env node
/**
 * Phase 3 (GATED): Unpublish the 8 video-effect presets + soft-vignette on production.
 * Dry-run by default. Refuses to mutate without --confirm-unpublish.
 */
import fs from "node:fs";
import path from "node:path";

const BASE = "https://clypra-worker-api.abdulkabirmusa.com/api/v1";
const apply = process.argv.includes("--confirm-unpublish");

const TARGETS = [
  ["light", "soft-vignette"],
  ["light", "cinema-vignette-tier2"],
  ["light", "warm-amber-leak"],
  ["light", "ethereal-bloom-glow"],
  ["film", "35mm-film-grain"],
  ["optical", "horizontal-anamorphic-ca"],
  ["optical", "diagonal-prism-split"],
  ["distortion", "cyber-slice-glitch"],
  ["stylize", "retro-8bit-mosaic"],
];

async function main() {
  console.log(`Mode: ${apply ? "APPLY (PRODUCTION UNPUBLISH)" : "DRY-RUN (no writes)"}`);
  if (!apply) {
    for (const [category, id] of TARGETS) {
      console.log(`DRY-RUN: would POST ${BASE}/video-effects/unpublish { category: "${category}", id: "${id}" }`);
    }
    console.log("Pass --confirm-unpublish to execute.");
    return;
  }

  const devVarsPath = path.resolve(process.cwd(), "../clypra-api/.dev.vars");
  const devVars = fs.readFileSync(devVarsPath, "utf8");
  const apiKey = devVars.match(/^API_KEY=(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "");
  if (!apiKey) throw new Error("API_KEY not found in ../clypra-api/.dev.vars");

  for (const [category, id] of TARGETS) {
    const res = await fetch(`${BASE}/video-effects/unpublish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: JSON.stringify({ category, id }),
    });
    if (!res.ok) throw new Error(`Failed to unpublish ${category}/${id}: ${res.status}`);
    console.log(`Unpublished ${category}/${id}: ${res.status}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
