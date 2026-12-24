#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function summarizeSpanMs(records, msg) {
  const vals = [];
  for (const r of records) {
    if (r.msg === msg && typeof r.fields?.durNs === "number") {
      vals.push(r.fields.durNs / 1e6);
    }
  }
  if (!vals.length) return null;
  return {
    count: vals.length,
    min: Math.min(...vals),
    p50: percentile(vals, 50),
    p95: percentile(vals, 95),
    max: Math.max(...vals),
  };
}

/**
 * Pure forensic analyzer for Clypra dev_logs JSONL records.
 * Detects dual-presenter split-brain bugs, invalidation storms, self-aborting
 * canvas paints, and handover timeouts automatically.
 */
export function analyzeDevlogRecords(records) {
  const header = records.find((record) => record.type === "header") ?? {};
  const body = records
    .filter((record) => record.type !== "header")
    .sort((a, b) => (a.t ?? 0) - (b.t ?? 0));

  const seeks = body.filter((record) => record.msg === "audio.flush_on_seek");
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

  // --- Preview Health Audit ---
  const anomalies = [];

  // 1. Rogue native surface show / split-brain occlusion detection:
  // Track JS presenter state via preview.presenter_handoff. If Rust executes
  // native_surface.show_completed while JS is not handing off to / on native-surface
  // (no `to: "native-surface"` handoff within ±250ms and JS believes canvas owns
  // presentation), flag a split-brain occlusion.
  const handoffs = body.filter((r) => r.msg === "preview.presenter_handoff");
  const surfaceShows = body.filter(
    (r) => r.msg === "native_surface.show_completed" && r.fields?.ok !== false,
  );
  const surfaceHides = body.filter((r) => r.msg === "native_surface.hide_completed");
  const canvasRoutes = body.filter((r) => r.msg === "preview.canvas_route_decision");

  let rogueShowCount = 0;
  const rogueShowTimestampsSec = [];
  for (const show of surfaceShows) {
    const showT = show.t ?? 0;
    // Check last handoff before (or within 250ms after) this show
    let jsOwnsNative = false;
    for (const h of handoffs) {
      const hT = h.t ?? 0;
      if (hT <= showT + 250_000_000) {
        jsOwnsNative = h.fields?.to === "native-surface";
      } else {
        break;
      }
    }
    // Also check if a canvas_route_decision within ±100ms explicitly reports nativeSurfaceShown === false
    const conflictingCanvasRoute = canvasRoutes.some(
      (c) =>
        Math.abs((c.t ?? 0) - showT) <= 100_000_000 &&
        c.fields?.nativeSurfaceShown === false,
    );
    if (!jsOwnsNative || conflictingCanvasRoute) {
      rogueShowCount += 1;
      rogueShowTimestampsSec.push((showT / 1e9).toFixed(3));
    }
  }
  if (rogueShowCount > 0) {
    anomalies.push({
      code: "ROGUE_NATIVE_SURFACE_SHOW",
      severity: "P0",
      count: rogueShowCount,
      detail: `Native child window became visible ${rogueShowCount}x while JS canvas owned presentation (t=${rogueShowTimestampsSec.slice(0, 6).join("s, ")}s).`,
    });
  }

  // 2. Canvas paint self-aborts (e.g. self-invalidating repaint loop)
  const canvasPaints = body.filter((r) => r.msg === "preview.canvas_paint_result");
  const abortedCanvasPaints = canvasPaints.filter((r) => r.fields?.shouldPaintCurrent === false);
  if (abortedCanvasPaints.length > 0) {
    anomalies.push({
      code: "CANVAS_PAINT_SELF_ABORT",
      severity: "P0",
      count: abortedCanvasPaints.length,
      detail: `${abortedCanvasPaints.length}/${canvasPaints.length} canvas paints aborted (shouldPaintCurrent=false).`,
    });
  }

  // 3. Preview invalidation storm (>25 non-seek invalidations in any 1s window;
  // active 30-60Hz playhead scrubbing legitimately emits reason="seek" events)
  const invalidations = body.filter((r) => r.msg === "preview.invalidation");
  const nonSeekInvalidations = invalidations.filter(
    (r) => r.fields?.reason !== "seek",
  );
  let maxInvalidationsPerSec = 0;
  let left = 0;
  for (let right = 0; right < nonSeekInvalidations.length; right += 1) {
    while (
      (nonSeekInvalidations[right].t ?? 0) -
        (nonSeekInvalidations[left].t ?? 0) >
      1_000_000_000
    ) {
      left += 1;
    }
    const windowCount = right - left + 1;
    if (windowCount > maxInvalidationsPerSec) {
      maxInvalidationsPerSec = windowCount;
    }
  }
  if (maxInvalidationsPerSec > 25) {
    anomalies.push({
      code: "INVALIDATION_STORM",
      severity: "P1",
      count: maxInvalidationsPerSec,
      detail: `Peak ${maxInvalidationsPerSec} non-seek preview.invalidation events/sec (total ${nonSeekInvalidations.length} non-seek / ${invalidations.length} all).`,
    });
  }

  // 4. Handover safety timeouts
  const handoverTimeouts = handoffs.filter(
    (r) => r.fields?.reason === "handover-safety-timeout",
  );
  if (handoverTimeouts.length > 0) {
    anomalies.push({
      code: "HANDOVER_SAFETY_TIMEOUT",
      severity: "P1",
      count: handoverTimeouts.length,
      detail: `${handoverTimeouts.length} Native→Canvas handovers hit the safety timeout.`,
    });
  }

  const latencies = {
    rustRenderNativeFrame: summarizeSpanMs(body, "rust.render_native_frame"),
    ipcRenderNativeFrame: summarizeSpanMs(body, "preview.ipc.render_native_frame"),
    previewFrameTotal: summarizeSpanMs(body, "preview.frame.total"),
    rustPresentNativeFrame: summarizeSpanMs(body, "rust.present_native_frame"),
  };

  const textAnimFrames = body.filter((r) => r.msg === "text.animation.frame");
  const textAnimAnomalies = body.filter((r) => r.msg === "text.animation.anomaly");
  const textAnimByPreset = new Map();
  for (const r of textAnimFrames) {
    const f = r.fields ?? {};
    const key = `${f.presetId ?? "unknown"}|${f.phase ?? "unknown"}|${f.path ?? "unknown"}`;
    const bucket = textAnimByPreset.get(key) ?? {
      presetId: f.presetId ?? "unknown",
      phase: f.phase ?? "unknown",
      path: f.path ?? "unknown",
      totalMs: [],
      frameGapMs: [],
      sequentialCount: 0,
      samples: 0,
      anomalyCount: 0,
    };
    bucket.samples += 1;
    if (typeof f.totalMs === "number") bucket.totalMs.push(f.totalMs);
    if (typeof f.frameGapMs === "number" && f.frameGapMs < 1000) bucket.frameGapMs.push(f.frameGapMs);
    if (f.sequential !== false) bucket.sequentialCount += 1;
    textAnimByPreset.set(key, bucket);
  }
  for (const r of textAnimAnomalies) {
    const f = r.fields ?? {};
    const key = `${f.presetId ?? "unknown"}|${f.phase ?? "unknown"}|${f.path ?? "unknown"}`;
    const bucket = textAnimByPreset.get(key);
    if (bucket) bucket.anomalyCount += 1;
  }
  const textAnimations = [...textAnimByPreset.values()].map((b) => ({
    presetId: b.presetId,
    phase: b.phase,
    path: b.path,
    samples: b.samples,
    totalMsP50: percentile(b.totalMs, 50),
    totalMsP95: percentile(b.totalMs, 95),
    totalMsMax: b.totalMs.length ? Math.max(...b.totalMs) : null,
    frameGapMsP95: percentile(b.frameGapMs, 95),
    sequentialPct: b.samples ? (b.sequentialCount / b.samples) * 100 : 100,
    anomalyCount: b.anomalyCount,
  }));

  return {
    header,
    seeks,
    seekGroups: [...groups.values()],
    counts: {
      events: body.length,
      handoffs: handoffs.length,
      surfaceShows: surfaceShows.length,
      surfaceHides: surfaceHides.length,
      invalidations: invalidations.length,
      maxInvalidationsPerSec,
      canvasPaints: canvasPaints.length,
      abortedCanvasPaints: abortedCanvasPaints.length,
    },
    latencies,
    textAnimations,
    anomalies,
    passed: anomalies.length === 0,
  };
}

export function formatDevlogReport(sessionName, analysis) {
  const { header, seeks, seekGroups, counts, latencies, textAnimations = [], anomalies, passed } = analysis;
  const verdict = passed
    ? "PASS (0 preview anomalies)"
    : `FAIL (${anomalies.length} preview ${anomalies.length === 1 ? "anomaly" : "anomalies"})`;

  const fmtSpan = (label, s) =>
    s
      ? `| ${label} | ${s.count} | ${s.p50.toFixed(2)} | ${s.p95.toFixed(2)} | ${s.max.toFixed(2)} |`
      : null;

  const latencyRows = [
    fmtSpan("rust.render_native_frame", latencies.rustRenderNativeFrame),
    fmtSpan("preview.ipc.render_native_frame", latencies.ipcRenderNativeFrame),
    fmtSpan("preview.frame.total", latencies.previewFrameTotal),
    fmtSpan("rust.present_native_frame", latencies.rustPresentNativeFrame),
  ].filter(Boolean);

  const lines = [
    `# Devlog report: ${sessionName}`,
    "",
    `- Verdict: **${verdict}**`,
    `- Commit: ${header.gitSha ?? header.commit ?? "unknown"}`,
    `- Branch: ${header.branch ?? "unknown"}`,
    `- Dirty: ${header.dirty ?? "unknown"}`,
    `- Seek spans: ${seeks.length}`,
    `- Presenter transitions: ${counts.handoffs} handoffs · ${counts.surfaceShows} surface shows · ${counts.surfaceHides} surface hides · ${counts.invalidations} invalidations (peak ${counts.maxInvalidationsPerSec}/s)`,
    "",
  ];

  if (anomalies.length > 0) {
    lines.push("## Preview Health Anomalies", "");
    lines.push("| Severity | Code | Count | Detail |");
    lines.push("|---|---|---:|---|");
    for (const a of anomalies) {
      lines.push(`| ${a.severity} | \`${a.code}\` | ${a.count} | ${a.detail} |`);
    }
    lines.push("");
  }

  if (latencyRows.length > 0) {
    lines.push("## Preview Latencies (ms)", "");
    lines.push("| Metric | Samples | p50 | p95 | max |");
    lines.push("|---|---:|---:|---:|---:|");
    lines.push(...latencyRows);
    lines.push("");
  }

  if (textAnimations.length > 0) {
    lines.push("## Text Animation Performance & Smoothness", "");
    lines.push("| Preset | Phase | Path | Samples | totalMs p50 | p95 | max | frameGap p95 | Sequential | Anomalies |");
    lines.push("|---|---|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const row of textAnimations) {
      lines.push(
        `| \`${row.presetId}\` | ${row.phase} | ${row.path} | ${row.samples} | ${row.totalMsP50?.toFixed(2) ?? "-"} | ${row.totalMsP95?.toFixed(2) ?? "-"} | ${row.totalMsMax?.toFixed(2) ?? "-"} | ${row.frameGapMsP95?.toFixed(2) ?? "-"} | ${row.sequentialPct.toFixed(1)}% | ${row.anomalyCount} |`,
      );
    }
    lines.push("");
  }

  lines.push(
    "## Seek Spans",
    "",
    "| intentId | source | reason | count | targets |",
    "|---|---|---|---:|---|",
    ...seekGroups.map((group) =>
      `| ${group.intentId} | ${group.source} | ${group.reason} | ${group.count} | ${group.targets.join(", ")} |`,
    ),
    "",
  );

  return lines.join("\n");
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const args = process.argv.slice(2);
  const input = args.find((arg) => !arg.startsWith("--"));
  const outputIndex = args.indexOf("--output");
  const output = outputIndex >= 0 ? args[outputIndex + 1] : null;
  if (!input) {
    console.error("Usage: node scripts/devlog-report.mjs <events.jsonl> [--output report.md]");
    process.exit(2);
  }

  const resolved = path.resolve(input);
  const targetFile = fs.statSync(resolved).isDirectory()
    ? path.join(resolved, "events.jsonl")
    : resolved;

  const records = fs
    .readFileSync(targetFile, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  const analysis = analyzeDevlogRecords(records);
  const report = formatDevlogReport(path.basename(path.dirname(targetFile)), analysis);
  if (output) {
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    fs.writeFileSync(path.resolve(output), report, "utf8");
  } else {
    process.stdout.write(report);
  }
}
