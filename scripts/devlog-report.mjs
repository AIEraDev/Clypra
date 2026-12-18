#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const input = process.argv[2];
if (!input) {
  console.error("Usage: node scripts/devlog-report.mjs <events.jsonl>");
  process.exit(2);
}

const records = fs
  .readFileSync(path.resolve(input), "utf8")
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));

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

console.table([...groups.values()]);
