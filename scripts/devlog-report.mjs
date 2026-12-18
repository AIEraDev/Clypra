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

import fs from "node:fs";
import path from "node:path";

const LOW_COUNT = 20;
const GAP_NS = 2_000_000_000;
const REGULARITY_TOLERANCE = 0.15;

function usage() {
  console.error("Usage: node scripts/devlog-report.mjs <session-dir|events.jsonl>");
}

function loadRecords(inputPath) {
  const stat = fs.statSync(inputPath);
  const filePath = stat.isDirectory() ? path.join(inputPath, "events.jsonl") : inputPath;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
  const records = [];
  let parseErrors = 0;
  for (const line of lines) {
    try {
      records.push(JSON.parse(line));
    } catch {
      parseErrors += 1;
    }
  }
  return { filePath, records, parseErrors };
}

function eventName(record) {
  return record.msg ?? record.name ?? record.kind ?? "unknown";
}

function fieldsOf(record) {
  return record.fields ?? record.payload ?? {};
}

function timestamp(record) {
  return typeof record.t === "number"
    ? record.t
    : typeof record.timestampNs === "number"
      ? record.timestampNs
      : typeof record.timestampEpochMs === "number"
        ? record.timestampEpochMs * 1e6
        : null;
}

function numberField(fields, ...names) {
  for (const name of names) {
    if (typeof fields[name] === "number" && Number.isFinite(fields[name])) return fields[name];
  }
  return null;
}

function percentile(values, fraction) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function formatNumber(value) {
  return value === null ? "-" : Number.isInteger(value) ? String(value) : value.toFixed(3);
}

function spanDurationMs(record) {
  const fields = fieldsOf(record);
  const durationNs = numberField(fields, "durNs", "durationNs");
  if (durationNs !== null) return durationNs / 1e6;
  const durationUs = numberField(fields, "durUs", "durationUs");
  if (durationUs !== null) return durationUs / 1e3;
  const durationMs = numberField(fields, "durMs", "durationMs");
  return durationMs;
}

function groupBy(records, keyFn) {
  const groups = new Map();
  for (const record of records) {
    const key = keyFn(record);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }
  return groups;
}

function repeatedGroups(records) {
  const candidates = records
    .map((record) => ({ record, t: timestamp(record), fields: fieldsOf(record) }))
    .filter(({ t, fields }) => t !== null && (fields.targetTime !== undefined || fields.position !== undefined || fields.target !== undefined));
  const groups = groupBy(candidates, ({ record, fields }) => {
    const target = fields.targetTime ?? fields.position ?? fields.target;
    return `${eventName(record)}|${String(target)}|${fields.clipId ?? fields.trackId ?? ""}`;
  });
  return [...groups.entries()]
    .map(([key, entries]) => {
      const intervals = entries.slice(1).map((entry, i) => entry.t - entries[i].t);
      if (entries.length < 3 || intervals.length === 0) return null;
      const median = percentile(intervals, 0.5);
      const regular = median !== null && intervals.every((interval) => Math.abs(interval - median) / Math.max(1, median) <= REGULARITY_TOLERANCE);
      return regular ? { key, count: entries.length, intervalMs: median / 1e6 } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export function buildReport(records, parseErrors = 0) {
  const timed = records.filter((record) => timestamp(record) !== null);
  const times = timed.map(timestamp).sort((a, b) => a - b);
  const durationNs = times.length > 1 ? times.at(-1) - times[0] : 0;
  const messages = groupBy(records, eventName);
  const spans = [];
  for (const [name, group] of messages) {
    const durations = group.map(spanDurationMs).filter((value) => value !== null);
    if (durations.length > 0) {
      spans.push({ name, count: durations.length, p50: percentile(durations, 0.5), p95: percentile(durations, 0.95), max: Math.max(...durations) });
    }
  }
  spans.sort((a, b) => a.name.localeCompare(b.name));

  const gaps = [];
  for (let i = 1; i < times.length; i += 1) {
    const gap = times[i] - times[i - 1];
    if (gap > GAP_NS) gaps.push({ gapMs: gap / 1e6, fromNs: times[i - 1], toNs: times[i] });
  }

  const callerReason = new Map();
  for (const record of records) {
    const fields = fieldsOf(record);
    if (fields.caller === undefined && fields.reason === undefined) continue;
    const key = `${fields.caller ?? "-"}|${fields.reason ?? "-"}`;
    callerReason.set(key, (callerReason.get(key) ?? 0) + 1);
  }
  return { records, parseErrors, durationNs, spans, gaps, rates: [...messages].map(([name, group]) => ({ name, count: group.length, perSecond: durationNs > 0 ? group.length / (durationNs / 1e9) : 0 })).sort((a, b) => a.name.localeCompare(b.name)), callerReason: [...callerReason].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)), repeated: repeatedGroups(records) };
}

export function formatReport(report) {
  const lines = [];
  lines.push(`records: ${report.records.length} (parseErrors: ${report.parseErrors})`);
  lines.push(`duration: ${formatNumber(report.durationNs / 1e9)}s`);
  lines.push("spans: name | count | p50_ms | p95_ms | max_ms | warning");
  for (const span of report.spans) lines.push(`  ${span.name} | ${span.count} | ${formatNumber(span.p50)} | ${formatNumber(span.p95)} | ${formatNumber(span.max)} | ${span.count < LOW_COUNT ? "LOW_COUNT(<20)" : ""}`);
  lines.push("gaps_over_2s:");
  for (const gap of report.gaps) lines.push(`  ${formatNumber(gap.gapMs)}ms`);
  if (report.gaps.length === 0) lines.push("  none");
  lines.push("events_per_second: name | count | eps");
  for (const rate of report.rates) lines.push(`  ${rate.name} | ${rate.count} | ${formatNumber(rate.perSecond)}`);
  lines.push("repeated_events: event|target|clip_or_track | count | interval_ms");
  for (const repeated of report.repeated) lines.push(`  ${repeated.key} | ${repeated.count} | ${formatNumber(repeated.intervalMs)}`);
  if (report.repeated.length === 0) lines.push("  none");
  lines.push("caller_reason: caller|reason | count");
  for (const item of report.callerReason) lines.push(`  ${item.key} | ${item.count}`);
  if (report.callerReason.length === 0) lines.push("  none");
  return lines.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const inputPath = process.argv[2];
  if (!inputPath) {
    usage();
    process.exitCode = 2;
  } else {
    try {
      const loaded = loadRecords(inputPath);
      console.log(`session: ${loaded.filePath}`);
      console.log(formatReport(buildReport(loaded.records, loaded.parseErrors)));
    } catch (error) {
      console.error(`devlog-report: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
