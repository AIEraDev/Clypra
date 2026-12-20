#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const input = args.find((arg) => !arg.startsWith("--"));
const outputIndex = args.indexOf("--output");
const output = outputIndex >= 0 ? args[outputIndex + 1] : null;
if (!input) {
  console.error("Usage: node scripts/devlog-report.mjs <events.jsonl> [--output report.md]");
  process.exit(2);
}

const records = fs
  .readFileSync(path.resolve(input), "utf8")
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const header = records.find((record) => record.type === "header") ?? {};
const seeks = records
  .filter((record) => record.msg === "audio.flush_on_seek")
  .sort((a, b) => a.t - b.t);

const groups = new Map();
for (const record of seeks) {
  const fields = record.fields ?? {};
  const key = [fields.intentId ?? "null", fields.source ?? "null", fields.reason ?? "null"].join("|");
  const group = groups.get(key) ?? {
    intentId: fields.intentId ?? null,
    source: fields.source ?? null,
    reason: fields.reason ?? null,
    count: 0,
    targets: [],
  };
  group.count += 1;
  group.targets.push(fields.targetTimeTicks ?? null);
  groups.set(key, group);
}

const lines = [
  `# Devlog report: ${path.basename(path.dirname(path.resolve(input)))}`,
  "",
  `- Commit: ${header.gitSha ?? header.commit ?? "unknown"}`,
  `- Branch: ${header.branch ?? "unknown"}`,
  `- Dirty: ${header.dirty ?? "unknown"}`,
  `- Seek spans: ${seeks.length}`,
  "",
  "| intentId | source | reason | count | targets |",
  "|---|---|---|---:|---|",
  ...[...groups.values()].map((group) =>
    `| ${group.intentId} | ${group.source} | ${group.reason} | ${group.count} | ${group.targets.join(", ")} |`,
  ),
  "",
];
const report = lines.join("\n");
if (output) {
  fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
  fs.writeFileSync(path.resolve(output), report, "utf8");
} else {
  process.stdout.write(report);
}
