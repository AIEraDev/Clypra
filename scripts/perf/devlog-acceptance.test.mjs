// End to end: the dev log lines the app writes, through lint and acceptance.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { evaluateSession } from "./evaluate-acceptance.mjs";
import { readNdjson } from "./clypra-perf.mjs";

const MS = 1e6; // dev log `t` is nanoseconds

function line(ms, msg, fields) {
  return { t: ms * MS, src: "rs", cat: "general", lvl: "info", msg, fields };
}

const phase = (ms, phaseId, phaseEvent, extra = {}) => [
  line(ms, "perf.phase", { marker: "perf-phase", phaseId, phaseKind: "play", phaseEvent, ...extra }),
  line(ms, "perf.engine-telemetry", {
    perfPhaseId: phaseId,
    perfPhaseEvent: phaseEvent,
    previewConcurrency: { dirtyRecoveries: 0 },
    transfers: { zero_copy_guard_violations: 0 },
  }),
];

function session() {
  return [
    {
      type: "header",
      schemaVersion: 1,
      t: 0,
      build: { perfDriverEnabled: true },
      experimentArmMeaning: "dirty-recovery-enabled",
      resolvedFlags: { CLYPRA_DEBUG_DISABLE_DIRTY_RECOVERY: false },
      mediaHash: "media",
      projectHash: "project",
      projectComputedDuration: 35,
      projectFrameRate: 30,
      mediaFrameRate: 30,
    },
    ...phase(100, "startup", "start"),
    line(400, "perf.first-frame", {
      marker: "native-playback-startup",
      stage: "first-native-frame-presented",
      elapsedUs: 250000,
    }),
    ...phase(3600, "startup", "end"),
    ...phase(3600, "steady_playback", "start", { playStartAttempts: 1 }),
    line(5000, "perf.sched-decision", {
      marker: "sched.decision",
      action: "keep",
      lookaheadFrames: 4,
      phaseId: "steady_playback",
    }),
    line(30100, "perf.playback-window", {
      phaseId: "steady_playback",
      expectedFrames: 795,
      presentedFrames: 791,
      droppedFrames: 4,
      missedFrames: [200, 201, 500, 794],
      longestGapMs: 100,
      p99GapMs: 34,
    }),
    ...phase(30101, "steady_playback", "end"),
    line(30200, "perf-session-end", { completedActions: 2 }),
  ];
}

async function evaluate(records) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "clypra-devlog-"));
  try {
    const file = path.join(directory, "events.jsonl");
    await writeFile(file, records.map((r) => JSON.stringify(r)).join("\n"));
    return { acceptance: await evaluateSession(file), lint: await readNdjson(file) };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const failed = (result) =>
  Object.entries(result.criteria).filter(([, c]) => !c.pass).map(([name]) => name.split("_")[0]);

test("a complete dev log passes acceptance and is trusted by lint", async () => {
  const { acceptance, lint } = await evaluate(session());
  assert.deepEqual(failed(acceptance), []);
  assert.equal(lint.trusted, true, JSON.stringify(lint.errors.concat(lint.warnings)));
  assert.equal(acceptance.phases.steady_playback.presented, 791);
  assert.deepEqual(acceptance.playbackWindows[0].missedFrames, [200, 201, 500, 794]);
});

test("a header with no playback data passes no data-dependent criterion", async () => {
  const [header, ...rest] = session();
  const { acceptance } = await evaluate([header, rest.at(-1)]);
  assert.deepEqual(failed(acceptance), ["c4", "c5", "c6", "c7", "c10", "c11", "c12", "c13", "c14"]);
});

test("a missing playback window fails the frame and gap checks", async () => {
  const { acceptance } = await evaluate(session().filter((r) => r.msg !== "perf.playback-window"));
  assert.deepEqual(failed(acceptance), ["c5", "c11", "c12"]);
});

test("a missing session end fails acceptance and lint", async () => {
  const { acceptance, lint } = await evaluate(session().slice(0, -1));
  assert.deepEqual(failed(acceptance), ["c8"]);
  assert.equal(lint.trusted, false);
});
