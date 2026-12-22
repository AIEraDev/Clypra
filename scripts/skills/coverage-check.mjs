import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = process.cwd();
const manifest = JSON.parse(await readFile(resolve(root, "scripts/skills/coverage-map.json"), "utf8"));
const group = process.argv[2] ?? null;
const errors = [];
let checked = 0;
for (const [source, record] of Object.entries(manifest.sources)) {
  if (group && record.targetSkill !== group) continue;
  const targetPath = resolve(root, record.targetFile);
  if (!existsSync(targetPath)) {
    errors.push(`${source}: missing target ${record.targetFile}`);
    continue;
  }
  const target = (await readFile(targetPath, "utf8")).replace(/\r\n/g, "\n");
  for (const item of record.items) {
    checked += 1;
    if (item.disposition === "preserve") {
      if (item.targetFile !== record.targetFile) errors.push(`${item.id}: row target differs from source target`);
      if (!target.includes(item.targetText ?? item.text)) errors.push(`${item.id}: mapped ${item.kind} missing in ${item.targetFile}`);
    } else if (!item.reason || !item.reason.trim()) {
      errors.push(`${item.id}: deletion lacks a reason`);
    }
  }
  if (!record.description || !record.targetSkill) errors.push(`${source}: missing description or target skill mapping`);
}
if (errors.length) {
  console.error(`Coverage failed (${checked} rows checked):\n${errors.join("\n")}`);
  process.exit(1);
}
console.log(`Coverage passed: ${checked} headings/rules mapped for ${group ?? "all groups"}.`);
