import { describe, expect, it } from "vitest";
import {
  fromCaptionTrackCue,
  fromTextClipWords,
  fromTranscriptWords,
  roundSecondsToFrameStartTicks,
  toEngineCaptionWords,
  toWordTimingSeconds,
} from "../wordTimingTicks";
import { evaluateTimelineScene } from "@/core/evaluation/evaluator";
import type { Clip, Project, Track } from "@/types";

describe("F2 canonical 1 MHz word-timing adapters", () => {
  it("converts a sub-second millisecond word (500 ms) without heuristic corruption", () => {
    const canonical = fromTextClipWords([
      { id: "w0", text: "Hello", startMs: 500, endMs: 900 },
    ]);
    expect(canonical).toEqual([
      { id: "w0", text: "Hello", startTicks: 500_000, endTicks: 900_000 },
    ]);
    expect(toEngineCaptionWords(canonical)).toEqual([
      { id: "w0", text: "Hello", startMs: 500, endMs: 900 },
    ]);
    expect(toWordTimingSeconds(canonical)).toEqual([
      { id: "w0", text: "Hello", startSec: 0.5, endSec: 0.9 },
    ]);
  });

  it("treats explicit start/end fields strictly as seconds", () => {
    const canonical = fromTextClipWords([
      { word: "Welcome", start: 0.5, end: 0.9, probability: 0.98 },
      { word: "back", start: 1200, end: 1201 },
    ]);
    expect(canonical[0]).toMatchObject({
      text: "Welcome",
      startTicks: 500_000,
      endTicks: 900_000,
      probability: 0.98,
    });
    expect(canonical[1]).toMatchObject({
      text: "back",
      startTicks: 1_200_000_000,
      endTicks: 1_201_000_000,
    });
  });

  it("preserves explicit startTicks/endTicks verbatim", () => {
    const canonical = fromTextClipWords([
      { id: "t0", text: "Exact", startTicks: 500_000, endTicks: 750_000 },
    ]);
    expect(canonical[0]).toEqual({
      id: "t0",
      text: "Exact",
      startTicks: 500_000,
      endTicks: 750_000,
    });
  });

  it("adapts Project.transcripts words with trim offset explicitly in ms", () => {
    const canonical = fromTranscriptWords(
      [{ id: "tr1", text: "Intro", startMs: 2_500, endMs: 2_900 }],
      2_000,
    );
    expect(canonical).toEqual([
      { id: "tr1", text: "Intro", startTicks: 500_000, endTicks: 900_000 },
    ]);
  });

  it("adapts CaptionTrack cues in 1 MHz ticks and re-anchors overlapping transcript words", () => {
    const canonical = fromCaptionTrackCue(
      {
        id: "cue-1",
        startTicks: 1_000_000,
        endTicks: 3_000_000,
        text: "Hello world",
        styleVersion: 1,
      },
      [
        { id: "w1", text: "Hello", startMs: 1_500, endMs: 1_900 },
        { id: "w2", text: "world", startMs: 2_000, endMs: 2_600 },
      ],
    );
    expect(canonical).toEqual([
      { id: "w1", text: "Hello", startTicks: 500_000, endTicks: 900_000 },
      { id: "w2", text: "world", startTicks: 1_000_000, endTicks: 1_600_000 },
    ]);
  });

  it("rounds frame times deterministically to frame-start ticks", () => {
    expect(roundSecondsToFrameStartTicks(0.5, 30)).toBe(500_000);
    expect(roundSecondsToFrameStartTicks(1 / 30, 30)).toBe(33_333);
    expect(roundSecondsToFrameStartTicks(-1, 30)).toBe(0);
  });

  it("evaluator activates a 500 ms startMs word at t=0.6s (regression for wStart < 1000 bug)", () => {
    const track: Track = {
      id: "t1",
      type: "text",
      name: "Text",
      muted: false,
      locked: false,
      visible: true,
      height: 50,
    };
    const clip = {
      id: "cap-1",
      kind: "text",
      trackId: "t1",
      mediaId: "",
      startTime: 0,
      duration: 2,
      trimIn: 0,
      trimOut: 2,
      x: 100,
      y: 800,
      width: 800,
      height: 120,
      opacity: 1,
      rotation: 0,
      text: "Hello world",
      textRole: "caption",
      fontFamily: "Inter Variable",
      fontSize: 48,
      color: "#FFFFFF",
      words: [
        { id: "w0", text: "Hello", startMs: 500, endMs: 900 },
        { id: "w1", text: "world", startMs: 1_000, endMs: 1_500 },
      ],
    } as unknown as Clip;
    const project = {
      id: "p1",
      name: "Test",
      canvasWidth: 1920,
      canvasHeight: 1080,
      frameRate: 30,
      duration: 2,
      aspectRatio: "16:9",
      createdAt: 0,
      updatedAt: 0,
    } as Project;

    const scene = evaluateTimelineScene(0.6, [clip], [track], [], project, []);
    const layer = scene.visualLayers.find((l) => l.layerType === "text") as any;
    expect(layer).toBeDefined();
    expect(layer.captionCue.words[0].startMs).toBe(500);
    expect(layer.captionCue.words[0].endMs).toBe(900);
    expect(layer.activeWordIndex).toBe(0);
  });
});
