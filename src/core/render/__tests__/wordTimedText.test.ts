import { describe, it, expect } from "vitest";
import {
  chunkIntoSpeechLines,
  resolveWordTimings,
  classifyWordState,
  buildWordTimedRuns,
  applyReduceMotionToWordTiming,
  getWordTimingStatus,
  WORD_TIMING_PRESETS,
} from "../wordTimedText";
import { evaluateTimelineScene } from "@/core/evaluation/evaluator";
import type { Project, TextClip, Track } from "@/types";

describe("Release 8c: Word-timed text (coming / active / past + stacked lines)", () => {
  it("chunks phrases into short speech-sized lines", () => {
    const chunked = chunkIntoSpeechLines(
      "so this could be the nail in the coffin",
      4,
    );
    expect(chunked).toBe("so this could be\nthe nail in the\ncoffin");
  });

  it("classifies words into coming, active, and past states from transcript timing", () => {
    const words = [
      { word: "hello", start: 0.0, end: 0.5 },
      { word: "world", start: 0.5, end: 1.0 },
      { word: "today", start: 1.0, end: 1.5 },
    ];
    const timed = resolveWordTimings("hello world today", words, 1.5);
    expect(timed).toHaveLength(3);

    expect(classifyWordState(0.75, timed[0].startTime, timed[0].endTime)).toBe("past");
    expect(classifyWordState(0.75, timed[1].startTime, timed[1].endTime)).toBe("active");
    expect(classifyWordState(0.75, timed[2].startTime, timed[2].endTime)).toBe("coming");
  });

  it("distributes timings evenly across clipDuration when no transcript words exist", () => {
    const timed = resolveWordTimings("one two three", undefined, 3.0);
    expect(timed.map((w) => [w.startTime, w.endTime])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
    ]);
  });

  it("applies stacked-line shrink, fade, and blur to earlier lines", () => {
    const stackedPreset = WORD_TIMING_PRESETS.find((p) => p.id === "stacked-focus")!;
    const phrase = "line one words here line two active now";
    // 8 words over 4s => 0.5s per word; line 0 = words 0..3 (0..2s), line 1 = words 4..7 (2..4s)
    const { text, runs } = buildWordTimedRuns(phrase, 2.75, stackedPreset.config, {
      clipDuration: 4.0,
    });

    expect(text).toBe("line one words here\nline two active now");
    expect(runs).toHaveLength(8);

    // Word 0 is on line 0 (age 1) => shrunk, faded, blurred
    expect(runs[0].style.fontSizeScale).toBeLessThan(1);
    expect(runs[0].style.opacity).toBeLessThan(0.5);
    expect(runs[0].style.blur).toBeGreaterThan(0);

    // Word 5 ("two") is active on line 1 => full opacity, slightly scaled up, sharp
    expect(runs[5].style.opacity).toBe(1);
    expect(runs[5].style.fontSizeScale).toBeGreaterThan(1);
    expect(runs[5].style.blur ?? 0).toBe(0);

    // Word 7 ("now") is coming on line 1 => hidden
    expect(runs[7].style.opacity).toBe(0);
  });

  it("forwards wordTiming through evaluateTimelineScene and keeps legacy clips untouched", () => {
    const project: Project = {
      id: "p-8c",
      name: "8c Test",
      createdAt: 0,
      updatedAt: 0,
      aspectRatio: "16:9",
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: 5,
    };
    const tracks: Track[] = [
      { id: "t1", type: "text", name: "Text", muted: false, locked: false, visible: true, height: 56 },
    ];
    const clip: TextClip = {
      id: "c-8c",
      kind: "text",
      trackId: "t1",
      mediaId: "",
      startTime: 0,
      duration: 3,
      trimIn: 0,
      trimOut: 3,
      x: 100,
      y: 100,
      width: 600,
      height: 120,
      opacity: 1,
      rotation: 0,
      text: "hello world today",
      fontSize: 48,
      fontFamily: "Inter",
      color: "#ffffff",
      align: "center",
      valign: "middle",
      lineHeight: 1.2,
      paddingX: 16,
      paddingY: 16,
      wordTiming: WORD_TIMING_PRESETS[0].config,
    };

    const scene = evaluateTimelineScene(1.0, [clip], tracks, [], project, []);
    expect((scene.visualLayers[0] as any).wordTiming?.enabled).toBe(true);

    const legacyClip: TextClip = { ...clip, wordTiming: undefined };
    const legacyScene = evaluateTimelineScene(1.0, [legacyClip], tracks, [], project, []);
    expect((legacyScene.visualLayers[0] as any).wordTiming).toBeUndefined();
  });

  it("preserves Word Emphasis baseRuns when text has trailing whitespace or speech-line wrapping", () => {
    const result = buildWordTimedRuns(
      "Abdulkabir ",
      0.5,
      WORD_TIMING_PRESETS[0].config,
      {
        clipDuration: 3,
        baseRuns: [
          {
            start: 0,
            end: 10,
            style: {
              fontFamily: "Georgia",
              fontStyle: "italic",
              fontWeight: 700,
              fontSizeScale: 1.2,
              color: "#FEF08A",
            },
          },
        ],
      },
    );

    expect(result.text).toBe("Abdulkabir");
    const emphasisRun = result.runs.find((r) => r.style.fontFamily === "Georgia");
    expect(emphasisRun).toBeDefined();
    expect(emphasisRun?.start).toBe(0);
    expect(emphasisRun?.end).toBe(10);
    expect(emphasisRun?.style.color).toBe("#FEF08A");
  });

  it("interpolates word states using the persisted cinematic transition window", () => {
    const config = WORD_TIMING_PRESETS[0].config;
    const atTransition = buildWordTimedRuns("one two", 0.05, config, {
      clipDuration: 2,
      cinematicMotion: {
        wordTransitionDuration: 0.2,
        easing: "linear",
      },
    });

    expect(atTransition.runs[0].style.opacity).toBeCloseTo(0.25, 4);
    expect(atTransition.runs[1].style.opacity).toBe(0);
  });

  it("reports transcript coverage or explicit estimated fallback status", () => {
    expect(getWordTimingStatus("one two three", undefined)).toEqual({
      mode: "estimated",
      wordCount: 3,
      timedCount: 0,
      coverage: 0,
    });

    const partial = getWordTimingStatus("one two three four", [
      { word: "one", start: 0, end: 0.5 },
      { word: "two", start: 0.5, end: 1.0 },
    ]);
    expect(partial.mode).toBe("transcript");
    expect(partial.timedCount).toBe(2);
    expect(partial.wordCount).toBe(4);
    expect(partial.coverage).toBeCloseTo(0.5, 4);
  });

  it("swaps scale, blur, and stacked-line motion for readable highlight in reduce-motion mode", () => {
    const stackedPreset = WORD_TIMING_PRESETS.find((p) => p.id === "stacked-focus")!;
    const reduced = applyReduceMotionToWordTiming(stackedPreset.config);
    expect(reduced.reduceMotion).toBe(true);
    expect(reduced.stackedLines).toBe(false);
    expect(reduced.coming?.scale).toBe(1);
    expect(reduced.coming?.blur).toBe(0);
    expect(reduced.active?.scale).toBe(1);
    expect(reduced.active?.blur).toBe(0);
    expect(reduced.past?.scale).toBe(1);
    expect(reduced.past?.blur).toBe(0);

    const { runs } = buildWordTimedRuns(
      "line one words here line two active now",
      2.75,
      { ...stackedPreset.config, reduceMotion: true },
      { clipDuration: 4.0 },
    );

    // Earlier line must not shrink or blur under reduce motion
    expect(runs[0].style.fontSizeScale).toBe(1);
    expect(runs[0].style.blur).toBe(0);
    // Active word uses crisp highlight without scaling
    expect(runs[5].style.fontSizeScale).toBe(1);
    expect(runs[5].style.opacity).toBe(1);
    expect(runs[5].style.fontWeight).toBe(700);
    // Coming word stays legible instead of hidden
    expect(runs[7].style.opacity).toBeGreaterThan(0);
  });

  it("handles overlapping word timestamps without producing negative durations", () => {
    const timed = resolveWordTimings(
      "hello world",
      [
        { word: "hello", start: 0.2, end: 0.8 },
        { word: "world", start: 0.6, end: 0.5 },
      ],
      2.0,
    );
    expect(timed[0].startTime).toBeCloseTo(0.2, 4);
    expect(timed[0].endTime).toBeCloseTo(0.8, 4);
    expect(timed[1].startTime).toBeCloseTo(0.6, 4);
    expect(timed[1].endTime).toBeGreaterThan(timed[1].startTime);
  });
});
