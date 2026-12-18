import test from "node:test";
import assert from "node:assert/strict";
import { buildReport, formatReport } from "./devlog-report.mjs";

test("devlog report summarizes spans, gaps, rates, causal fields, and repeated targets", () => {
  const records = [];
  for (let i = 0; i < 21; i += 1) {
    records.push({ t: i * 100_000_000, msg: "audio.action.seek", fields: { durNs: 1_000_000 + i, caller: "scrubber", reason: "user-scrub", targetTime: 4, clipId: "clip-1" } });
  }
  records.push({ t: 5_000_000_000, msg: "audio.decision.silent_start", fields: { durNs: 8_000_000, caller: "probe", reason: "silent-start-timeout", decision: "retry" } });
  const report = buildReport(records);
  assert.equal(report.spans.find((span) => span.name === "audio.action.seek")?.count, 21);
  assert.equal(report.gaps.length, 1);
  assert.equal(report.callerReason.find((item) => item.key === "scrubber|user-scrub")?.count, 21);
  assert.equal(report.repeated[0]?.count, 21);
  assert.match(formatReport(report), /LOW_COUNT\(<20\)/);
  assert.match(formatReport(report), /silent-start-timeout/);
});

test("devlog report preserves low-sample warning and does not invent duration", () => {
  const report = buildReport([{ msg: "audio.seek", fields: { durMs: 12 } }]);
  assert.equal(report.durationNs, 0);
  assert.match(formatReport(report), /LOW_COUNT\(<20\)/);
});
