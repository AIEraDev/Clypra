import test from "node:test";
import assert from "node:assert/strict";
import { parseDevLogEvents } from "./devlog-parser.mjs";

const TRIMMED_VALID_EVENTS = [
  JSON.stringify({
    schemaVersion: 1,
    type: "header",
    t: 1000,
    commit: "efa92df6",
    dirty: false,
    mediaHash: "abc123",
    projectHash: "def456",
    build: { perfDriverEnabled: true },
    profile: "profiling",
    os: "macos",
    arch: "aarch64",
    levels: [3, 3, 3, 0, 0, 0, 0, 0, 0, 0, 3],
  }),
  JSON.stringify({
    t: 2000,
    src: "rs",
    thr: 3,
    cat: "preview",
    lvl: "info",
    msg: "rust.present_native_frame",
    fields: { durNs: 100000, kind: "span" },
  }),
  JSON.stringify({
    t: 3000,
    src: "rs",
    thr: 3,
    cat: "general",
    lvl: "info",
    msg: "perf-session-end",
    fields: { completedActions: 2, expectedFrames: 900 },
  }),
].join("\n");

test("parseDevLogEvents parses trimmed valid events.jsonl with terminal perf-session-end", () => {
  const parsed = parseDevLogEvents(TRIMMED_VALID_EVENTS);
  assert.equal(parsed.parseErrors, 0);
  assert.equal(parsed.header?.build?.perfDriverEnabled, true);
  assert.equal(parsed.header?.dirty, false);
  assert.equal(parsed.isTerminalSessionEnd, true);
  assert.equal(parsed.presentSpans.length, 1);
  assert.equal(parsed.sessionEnd?.fields?.expectedFrames, 900);
});

test("parseDevLogEvents flags missing perf-session-end", () => {
  const noEnd = TRIMMED_VALID_EVENTS.split("\n").slice(0, 2).join("\n");
  const parsed = parseDevLogEvents(noEnd);
  assert.equal(parsed.sessionEnd, null);
  assert.equal(parsed.isTerminalSessionEnd, false);
});

test("parseDevLogEvents flags zero frames", () => {
  const lines = TRIMMED_VALID_EVENTS.split("\n");
  const zeroFrames = [lines[0], lines[2]].join("\n");
  const parsed = parseDevLogEvents(zeroFrames);
  assert.equal(parsed.presentSpans.length, 0);
  assert.equal(parsed.isTerminalSessionEnd, true);
});
