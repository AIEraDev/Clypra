import { describe, it, expect } from "vitest";
import { planSoundHitsForTimeline } from "@/lib/audio/soundHits";
import { TextFrameCache, TEXT_PERF_BUDGET } from "../textPerfBudget";
import {
  resolveTextSubjectLayering,
  isBehindSubjectEffectivelyActive,
  setTextBehindSubjectEnabled,
} from "../subjectMatteLayering";
import { buildWordTimedRuns, WORD_TIMING_PRESETS } from "../wordTimedText";

describe("Release 8h: Sound hits on text entrances and cuts", () => {
  it("places whoosh hits on text entrances and cuts and ducks under speech", () => {
    const clips = [
      { id: "v1", kind: "video" as const, startTime: 0, duration: 5, muted: false },
      { id: "t1", kind: "text" as const, startTime: 1.0, duration: 2, muted: false },
      { id: "v2", kind: "video" as const, startTime: 5.0, duration: 4, muted: true },
    ];

    const hits = planSoundHitsForTimeline(clips, { kind: "whoosh" });
    expect(hits).toHaveLength(2);
    expect(hits[0].anchorClipId).toBe("t1");
    expect(hits[0].duckedUnderSpeech).toBe(true);
    expect(hits[0].volume).toBeLessThan(0.5);

    expect(hits[1].anchorClipId).toBe("v2");
    expect(hits[1].startTime).toBeCloseTo(4.88, 2);
  });
});

describe("Release 8j: Text performance budget & frame cache", () => {
  it("caches text rasters with LRU eviction and holds 3 animated layers inside 30fps budget", () => {
    const cache = new TextFrameCache<string>(3);
    cache.set("k1", "img1");
    cache.set("k2", "img2");
    cache.set("k3", "img3");
    expect(cache.get("k1")).toBe("img1");
    cache.set("k4", "img4"); // evicts k2
    expect(cache.get("k2")).toBeUndefined();
    expect(cache.get("k1")).toBe("img1");
    expect(cache.hitRate).toBeGreaterThan(0.5);

    // Evaluate 3 concurrent word-timed text layers across 30 frames (1 second @ 30fps)
    const preset = WORD_TIMING_PRESETS[1].config;
    const start = performance.now();
    for (let frame = 0; frame < 30; frame++) {
      const t = frame / 30;
      for (let layer = 0; layer < TEXT_PERF_BUDGET.concurrentAnimatedLayers; layer++) {
        buildWordTimedRuns(
          "so this could be the nail in the coffin for the match",
          t,
          preset,
          { clipDuration: 3.0 },
        );
      }
    }
    const elapsedMs = performance.now() - start;
    const avgFrameMs = elapsedMs / 30;
    expect(avgFrameMs).toBeLessThan(TEXT_PERF_BUDGET.maxTextRasterBudgetMs);
  });
});

describe("Release 8e: Text behind the subject (feature-flagged)", () => {
  it("only reports the timeline state as active when the baked matte is ready", () => {
    expect(
      isBehindSubjectEffectivelyActive({
        behindSubject: true,
        matteArtifact: { status: "missing" },
      }),
    ).toBe(false);
    expect(
      isBehindSubjectEffectivelyActive({
        behindSubject: true,
        matteArtifact: { status: "ready" },
      }),
    ).toBe(true);
    expect(
      isBehindSubjectEffectivelyActive({
        behindSubject: false,
        matteArtifact: { status: "ready" },
      }),
    ).toBe(false);
  });

  it("falls back to in-front when flag is disabled or .clymatte is missing", () => {
    setTextBehindSubjectEnabled(false);
    expect(
      resolveTextSubjectLayering({
        behindSubject: true,
        mattePath: "/tmp/subject.clymatte",
      }),
    ).toMatchObject({ mode: "in-front", fallbackReason: "flag-disabled" });

    expect(
      resolveTextSubjectLayering({
        behindSubject: true,
        mattePath: null,
        flagOverride: true,
      }),
    ).toMatchObject({ mode: "in-front", fallbackReason: "missing-matte" });

    expect(
      resolveTextSubjectLayering({
        behindSubject: true,
        mattePath: "/tmp/subject.clymatte",
        subjectFeather: 6,
        flagOverride: true,
      }),
    ).toEqual({
      mode: "behind-subject",
      mattePath: "/tmp/subject.clymatte",
      featherPx: 6,
    });
  });
});
