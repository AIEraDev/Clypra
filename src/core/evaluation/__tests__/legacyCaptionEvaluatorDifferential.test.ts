import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Clip, MediaAsset, Project, TextClip, Track } from "@/types";
import type { CaptionTrack } from "@/types/captions";
import { createTextClip } from "@/lib/text/textClip";
import { evaluateTimelineScene } from "../evaluator";
import type { EvaluatedScene } from "../types";

const evaluate = evaluateTimelineScene as unknown as (
  time: number, clips: Clip[], tracks: Track[], assets: MediaAsset[], project: Project | null,
  captionTracks?: CaptionTrack[],
) => EvaluatedScene;
const project: Project = {
  id: "synthetic-caption-diff", name: "Synthetic caption evaluator fixture", createdAt: 1, updatedAt: 1,
  aspectRatio: "9:16", canvasWidth: 1080, canvasHeight: 1920, frameRate: 30, duration: 4,
};
const lanes: Track[] = [
  { id: "caption-lane-a", type: "text", name: "Caption A", visible: true, locked: false, muted: false, height: 40 },
  { id: "caption-lane-b", type: "text", name: "Caption B", visible: true, locked: false, muted: false, height: 40 },
];
const assets: MediaAsset[] = [];
const makeClip = (id: string, trackId: string, startTime: number, duration: number, text: string, extra: Partial<TextClip> = {}): TextClip => ({
  ...createTextClip({ trackId, startTime, duration, text, canvasWidth: 1080, canvasHeight: 1920, textRole: "caption", position: "bottom", fontFamily: "Outfit", fontSize: 42 }),
  id, trackId, text, textRole: "caption", ...extra,
});
const track = (cues: CaptionTrack["cues"], timelineTrackId?: string): CaptionTrack => ({
  id: "captions-a", captionModelVersion: 1, timelineTrackId, name: "Synthetic", visible: true, locked: false,
  defaultStyle: { text: "", fontFamily: "Outfit", fontSize: 42, color: "#ffffff", align: "center", verticalAlign: "middle", fontWeight: 700, fontStyle: "normal", lineHeight: 1.2, letterSpacing: 0 }, cues,
});
const cue = (id: string, startTicks: number, endTicks: number, text: string) => ({ id, startTicks, endTicks, text, styleVersion: 1 });
const fixtures: Array<{ name: string; clips: Clip[]; captionTracks: CaptionTrack[] }> = [
  { name: "clips-only", clips: [makeClip("legacy-only", lanes[0].id, 0.2, 1.1, "Legacy clip only")], captionTracks: [] },
  { name: "clips-and-cues", clips: [makeClip("legacy-linked", lanes[0].id, 0.2, 1.1, "Matching cue", { captionCueId: "cue-match" })], captionTracks: [track([cue("cue-match", 200_000, 1_300_000, "Matching cue")])] },
  { name: "inline-word-timings", clips: [makeClip("legacy-words", lanes[0].id, 0.1, 1.4, "Inline words remain", { words: [
    { word: "Inline", start: 0, end: 0.35 }, { word: "words", start: 0.38, end: 0.7 }, { word: "remain", start: 0.74, end: 1.1 },
  ] })], captionTracks: [] },
  { name: "multi-line-multi-lane", clips: [
    makeClip("legacy-multiline", lanes[0].id, 0.2, 1.2, "First line\nsecond line", { captionCueId: "cue-multi" }),
    makeClip("legacy-lane-b", lanes[1].id, 1.6, 1.0, "Other lane caption", { captionCueId: "cue-lane-b" }),
  ], captionTracks: [track([cue("cue-multi", 200_000, 1_400_000, "First line\nsecond line"), cue("cue-lane-b", 1_600_000, 2_600_000, "Other lane caption")])] },
];
const sampleTimes = [0.25, 0.75, 1.25, 1.75, 2.25];
const collectOutput = () => fixtures.flatMap((fixture) => sampleTimes.map((time) => {
  const scene = evaluate(time, fixture.clips, lanes, assets, project,
    process.env.CAPTION_DIFF_BASELINE === "1" ? undefined : fixture.captionTracks);
  return {
    fixture: fixture.name, time,
    textLayers: scene.visualLayers.filter((layer) => layer.layerType === "text").map((layer) => ({
      clipId: layer.clipId, text: layer.text, x: layer.x, y: layer.y, width: layer.width, height: layer.height,
      fontFamily: layer.fontFamily, fontSize: layer.fontSize, color: layer.color, opacity: layer.opacity,
      captionCue: layer.captionCue, wordTiming: layer.wordTiming,
    })),
  };
}));

describe("legacy caption evaluator differential", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("matches synthetic legacy evaluated text output at sampled times", () => {
    vi.stubEnv("VITE_CLYPRA_CAPTION_OWNERSHIP", "0");
    const output = collectOutput();
    if (process.env.CAPTION_DIFF_WRITE === "1") {
      writeFileSync(resolve(__dirname, "fixtures/legacy-caption-evaluator-golden.json"), `${JSON.stringify(output, null, 2)}\n`);
      return;
    }
    const golden = JSON.parse(readFileSync(resolve(__dirname, "fixtures/legacy-caption-evaluator-golden.json"), "utf8")) as typeof output;
    expect(output).toEqual(golden);
  });
});
