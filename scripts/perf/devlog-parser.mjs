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

// Records the app writes straight to the dev log, by message name.
const DIAGNOSTIC_MESSAGES = new Set(["perf.phase", "perf.sched-decision", "perf.first-frame"]);
const TYPED_MESSAGES = {
  "perf.engine-telemetry": "engine-telemetry",
  "perf.playback-window": "perf-playback-window",
};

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
  const push = (record) => {
    normalized.push({
      schemaVersion: 2,
      sessionId,
      timestampEpochMs: prevTs,
      seq: normalized.length,
      ...record,
    });
  };

  for (let idx = 0; idx < rawRecords.length; idx++) {
    const r = rawRecords[idx];
    const rawTs = typeof r.t === "number" ? baseEpochMs + Math.round(r.t / 1e6) : baseEpochMs + idx;
    prevTs = Math.max(prevTs, rawTs);
    const scope = r.cat || "general";

    if (r.type === "header") {
      const header = { ...r, schemaVersion: 2, sessionId };
      push({ ...header, kind: "session-header", scope, payload: header });
    } else if (r.msg === "perf-session-end") {
      // Lint needs a close marker and a terminal footer.
      push({ kind: "native-diagnostic", scope, payload: { marker: "session-close" } });
      const payload = { status: "closed", ...r.fields };
      push({ kind: "session-footer", scope, status: "closed", payload });
      break;
    } else if (DIAGNOSTIC_MESSAGES.has(r.msg)) {
      push({ kind: "native-diagnostic", scope, payload: r.fields ?? {} });
    } else if (TYPED_MESSAGES[r.msg]) {
      push({ kind: TYPED_MESSAGES[r.msg], scope, payload: r.fields ?? {} });
    } else {
      // Frontend diagnostic events nest their body under `fields.payload`.
      const nested = r.msg === "frontend.diagnostic_event" ? r.fields?.payload : undefined;
      push({
        kind: r.fields?.kind || r.msg || "devlog-event",
        scope,
        payload: nested ?? r.fields ?? {},
      });
    }
  }

  return normalized;
}

/**
 * Load either a dev log or an already-normalized NDJSON session. Lint and
 * acceptance both go through this so they can never read different records.
 */
export function loadSessionRecords(rawContent, sessionId) {
  const { records, parseErrors } = parseDevLogEvents(rawContent);
  const isDevLog = records[0]?.type === "header";
  return {
    records: isDevLog ? normalizeDevLogRecords(rawContent, sessionId) : records,
    parseErrors,
    isDevLog,
  };
}
