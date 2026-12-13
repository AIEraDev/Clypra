/**
 * Shared parser for Clypra `dev_logs/session-star/events.jsonl` files.
 * Used by both `clypra-perf.mjs` (lint) and `evaluate-acceptance.mjs` (acceptance).
 * Never invents defaults: missing fields remain undefined so callers fail closed.
 */

export function parseDevLogEvents(rawContent) {
  const lines = rawContent.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const records = [];
  let parseErrors = 0;

  for (const line of lines) {
    try {
      records.push(JSON.parse(line));
    } catch {
      parseErrors += 1;
    }
  }

  const header = records.find((r) => r?.type === "header") ?? null;
  const sessionEndIndex = records.findIndex((r) => r?.msg === "perf-session-end");
  const sessionEnd = sessionEndIndex >= 0 ? records[sessionEndIndex] : null;
  const isTerminalSessionEnd =
    sessionEndIndex >= 0 && sessionEndIndex === records.length - 1;

  const presentSpans = records.filter((r) => r?.msg === "rust.present_native_frame");

  return {
    records,
    parseErrors,
    header,
    sessionEnd,
    isTerminalSessionEnd,
    presentSpans,
  };
}

/**
 * Normalize raw `events.jsonl` text into the perf-v2 record array consumed by
 * both `clypra-perf.mjs` (lint) and `evaluate-acceptance.mjs` (acceptance).
 * Never invents default values: missing fields stay undefined.
 */
export function normalizeDevLogRecords(rawContent, sessionId = "devlog-session") {
  const { records: rawRecords } = parseDevLogEvents(rawContent);
  if (rawRecords.length === 0 || rawRecords[0]?.type !== "header") {
    return rawRecords;
  }

  const normalized = [];
  const baseEpochMs = Date.now();
  let prevTs = baseEpochMs;

  for (let idx = 0; idx < rawRecords.length; idx++) {
    const r = rawRecords[idx];
    const rawTs = typeof r.t === "number" ? baseEpochMs + Math.round(r.t / 1e6) : baseEpochMs + idx;
    const ts = Math.max(prevTs, rawTs);
    prevTs = ts;
    const scope = r.cat || "general";

    if (r.type === "header") {
      normalized.push({
        ...r,
        schemaVersion: 2,
        kind: "session-header",
        scope,
        sessionId,
        timestampEpochMs: ts,
        seq: idx,
        payload: { ...r, schemaVersion: 2 },
      });
    } else if (r.msg === "perf-session-end") {
      normalized.push({
        schemaVersion: 2,
        kind: "session-close",
        scope,
        sessionId,
        timestampEpochMs: ts,
        seq: idx,
        status: "closed",
        ...r.fields,
        payload: { status: "closed", ...r.fields },
      });
      normalized.push({
        schemaVersion: 2,
        kind: "session-footer",
        scope,
        sessionId,
        timestampEpochMs: ts,
        seq: idx + 1,
        status: "closed",
        ...r.fields,
        payload: { status: "closed", ...r.fields },
      });
      break;
    } else if (
      typeof r.msg === "string" &&
      r.msg.startsWith("[native-diagnostic]") &&
      Array.isArray(r.fields?.args) &&
      r.fields.args[0] &&
      typeof r.fields.args[0] === "object"
    ) {
      normalized.push({
        schemaVersion: 2,
        kind: "native-diagnostic",
        scope,
        sessionId,
        timestampEpochMs: ts,
        seq: idx,
        payload: r.fields.args[0],
      });
    } else {
      normalized.push({
        schemaVersion: 2,
        kind: r.fields?.kind || r.msg || "devlog-event",
        scope,
        sessionId,
        timestampEpochMs: ts,
        seq: idx,
        payload: r.fields ?? {},
      });
    }
  }

  return normalized;
}
