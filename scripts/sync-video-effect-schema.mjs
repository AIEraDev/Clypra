#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const vendoredPath = path.join(
  repoRoot,
  "src/features/video-effects/schema/video-effect-manifest.v1.json",
);
const sourcePath = path.resolve(
  repoRoot,
  "../clypra-packages/packages/clypra-generator/schemas/video-effect-manifest.v1.json",
);
const isCheck = process.argv.includes("--check");

if (!fs.existsSync(vendoredPath)) {
  console.error(`❌ Missing vendored schema: ${vendoredPath}`);
  process.exit(1);
}

const vendoredText = fs.readFileSync(vendoredPath, "utf8");
const parsed = JSON.parse(vendoredText);
if (
  !Array.isArray(parsed?.properties?.renderer?.enum) ||
  !parsed?.["x-rendererParamBounds"]
) {
  console.error(`❌ Invalid vendored video-effect schema: ${vendoredPath}`);
  process.exit(1);
}

if (!fs.existsSync(sourcePath)) {
  console.log("ℹ️ Sibling clypra-packages checkout not present; vendored schema validated standalone.");
  process.exit(0);
}

const sourceText = fs.readFileSync(sourcePath, "utf8");
if (isCheck) {
  if (vendoredText !== sourceText) {
    console.error("❌ Vendored video-effect-manifest.v1.json has drifted from clypra-packages. Run: npm run schema:sync");
    process.exit(1);
  }
  console.log("✅ Video-effect schema parity verified against clypra-packages.");
} else {
  fs.writeFileSync(vendoredPath, sourceText);
  console.log("✅ Synced video-effect-manifest.v1.json from clypra-packages.");
}
