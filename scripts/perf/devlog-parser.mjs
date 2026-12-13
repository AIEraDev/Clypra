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
