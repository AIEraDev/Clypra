import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SCAN_FILES = [
  "README.md", "FAQ.md", "CONTRIBUTING.md", "SPONSORS.md",
  "docs/api/canvas-patterns-api-plan.md",
  "src/components/ui/modals/ExportDialog.tsx",
  "src/components/ui/primitives/UpdateModal.tsx",
  "src/features/video-effects/components/EffectPicker.tsx",
  "src/components/editor/sidebar/tabs/TransitionsTab.tsx",
  "src/store/presetStore.ts",
];

const CONTRADICTIONS = [
  /open core/i, /proprietary commercial ai/i, /commercial ai layer/i,
  /free pro tier/i, /premium tier asset/i, /requires clypra pro/i,
  /mark as premium\s*\(requires subscription\)/i, /premium export modal/i,
  /premium subtitle/i, /implement premium pattern access control/i,
  /add pattern purchase flow/i, /premium conversion rate/i,
];

export function auditText(text, file = "<text>") {
  return CONTRADICTIONS.filter((pattern) => pattern.test(text))
    .map((pattern) => `${file}: matches ${pattern}`);
}

export function auditRepository(root = path.dirname(ROOT)) {
  return SCAN_FILES.flatMap((relativePath) => {
    const file = path.join(root, relativePath);
    if (!fs.existsSync(file)) return [`${relativePath}: file is missing`];
    return auditText(fs.readFileSync(file, "utf8"), relativePath);
  });
}

if (pathToFileURL(process.argv[1] ?? "").href === import.meta.url) {
  const violations = auditRepository();
  if (violations.length > 0) {
    console.error(violations.join("\n"));
    process.exitCode = 1;
  } else {
    console.log(`Product promise check passed (${SCAN_FILES.length} files).`);
  }
}
