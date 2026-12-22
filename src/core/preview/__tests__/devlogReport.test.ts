import { describe, expect, it } from "vitest";
import {
  analyzeDevlogRecords,
  formatDevlogReport,
} from "../../../../scripts/devlog-report.mjs";

describe("devlog-report Preview Health Audit", () => {
  it("flags ROGUE_NATIVE_SURFACE_SHOW when native surface becomes visible while JS canvas owns presentation", () => {
    const analysis = analyzeDevlogRecords([
      { type: "header", gitSha: "abc123", dirty: false },
      {
        t: 10_000_000_000,
        msg: "native_surface.show_completed",
        fields: { ok: true, surfaceVisible: true },
      },
      {
        t: 10_005_000_000,
        msg: "preview.canvas_route_decision",
        fields: { nativeSurfaceShown: false, nativeFrameAvailable: true },
      },
    ]);

    expect(analysis.passed).toBe(false);
    expect(analysis.anomalies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "ROGUE_NATIVE_SURFACE_SHOW",
          severity: "P0",
          count: 1,
        }),
      ]),
    );
  });

  it("passes when native_surface.show_completed corresponds to a native-surface handoff", () => {
    const analysis = analyzeDevlogRecords([
      { type: "header", gitSha: "abc123", dirty: false },
      {
        t: 10_000_000_000,
        msg: "native_surface.show_completed",
        fields: { ok: true, surfaceVisible: true },
      },
      {
        t: 10_020_000_000,
        msg: "preview.presenter_handoff",
        fields: { from: "webview-canvas", to: "native-surface", reason: "native-playback-progress-first-frame" },
      },
      {
        t: 15_000_000_000,
        msg: "preview.presenter_handoff",
        fields: { from: "native-surface", to: "webview-canvas", reason: "canvas-handover-complete" },
      },
      {
        t: 15_002_000_000,
        msg: "native_surface.hide_completed",
        fields: { ok: true, surfaceVisible: false },
      },
    ]);

    expect(analysis.passed).toBe(true);
    expect(analysis.anomalies).toHaveLength(0);
    expect(analysis.counts.surfaceShows).toBe(1);
    expect(analysis.counts.surfaceHides).toBe(1);
    const md = formatDevlogReport("session-clean", analysis);
    expect(md).toContain("PASS (0 preview anomalies)");
  });

  it("flags CANVAS_PAINT_SELF_ABORT, INVALIDATION_STORM, and HANDOVER_SAFETY_TIMEOUT", () => {
    const storm = Array.from({ length: 30 }, (_, i) => ({
      t: 20_000_000_000 + i * 20_000_000,
      msg: "preview.invalidation",
      fields: { reason: "external" },
    }));
    const analysis = analyzeDevlogRecords([
      { type: "header", gitSha: "abc123", dirty: true },
      ...storm,
      {
        t: 21_000_000_000,
        msg: "preview.canvas_paint_result",
        fields: { shouldPaintCurrent: false, submittedLayerIds: [] },
      },
      {
        t: 22_000_000_000,
        msg: "preview.presenter_handoff",
        fields: { from: "native-surface", to: "webview-canvas", reason: "handover-safety-timeout" },
      },
    ]);

    expect(analysis.passed).toBe(false);
    const codes = analysis.anomalies.map((a: { code: string }) => a.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        "CANVAS_PAINT_SELF_ABORT",
        "INVALIDATION_STORM",
        "HANDOVER_SAFETY_TIMEOUT",
      ]),
    );
  });
});
