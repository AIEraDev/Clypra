import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";
import { createKineticBeatTextLayer } from "@/core/render/kineticCaptionBeatLayer";
import { rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import { editCaptionTrack } from "@/core/captions/captionBarEdits";
import { createTextClip } from "@/lib/text/textClip";
import { CAPTION_HIGHLIGHT_PRESETS, KINETIC_CAPTION_PACK, applyReduceMotionToCaptionStyle, findCaptionMotionStyle } from "../kineticCaptions";
import { CAPTION_STYLE_PRESETS } from "../captionPresets";
import { createKineticCaptionRun } from "../kineticCaptionGroups";
import { planKineticSelection } from "../kineticCaptionSelection";
import type { CaptionHighlightBeat } from "../wordHighlightPlan";
import { toRustProject, validateAndMigrateProjectPayload } from "@/types/serialization";
import type { Project, Track } from "@/types";

function fixture(): CaptionTrack {
  return { id: "track", timelineTrackId: "lane", captionModelVersion: 2, name: "Captions",
    visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: [{ id: "cue", text: "Make every word count", startTicks: 0, endTicks: 1_600_000, styleVersion: 1 }] };
}

describe("caption highlight treatments", () => {
  it("keeps the mobile Plain preset seed identical to the desktop catalog", () => {
    const mobile = JSON.parse(readFileSync(resolve(process.cwd(), "mobile/shared/caption-presets/plain-v1.json"), "utf8")) as typeof CAPTION_STYLE_PRESETS;
    expect(mobile).toEqual(CAPTION_STYLE_PRESETS);
  });

  it("keeps the mobile preset seed in parity with the desktop highlight catalog", () => {
    const mobile = JSON.parse(readFileSync(resolve(process.cwd(), "mobile/shared/caption-presets/highlight-v1.json"), "utf8")) as Array<{
      id: string; name: string; kind: string; color: string; textColor?: string; fontFamily: string; fontWeight: number;
    }>;
    expect(mobile).toHaveLength(CAPTION_HIGHLIGHT_PRESETS.length);
    expect(mobile.map(({ id, name, fontFamily, fontWeight }) => [id, name, fontFamily, fontWeight])).toEqual(
      CAPTION_HIGHLIGHT_PRESETS.map(({ id, name, fontFamily, wordTiming }) => [id, name, fontFamily, wordTiming.active?.fontWeight]),
    );
    expect(mobile.slice(1).map(({ kind, color, textColor }) => ({ kind, color, textColor }))).toEqual(
      CAPTION_HIGHLIGHT_PRESETS.slice(1).map(({ highlightTreatment }) => highlightTreatment),
    );
  });

  it("resolves ten stable presets and renders the intended active-word styles", () => {
    expect(CAPTION_HIGHLIGHT_PRESETS).toHaveLength(10);
    expect(new Set(CAPTION_HIGHLIGHT_PRESETS.map((style) => style.id)).size).toBe(10);
    const expected = [
      {}, { textDecoration: "underline", underlineColor: "#5EEAD4" },
      { textDecoration: "underline", underlineDouble: true },
      { highlightShape: "sweep" }, { highlightShape: "fill" }, { highlightShape: "fill", highlightRadius: 0 },
      { highlightShape: "outline" }, { textDecoration: "underline", underlineWidthEm: 0.14 },
      { highlightShape: "fill", color: "#0F172A" }, { glowColor: "#C4B5FD", color: "#EDE9FE" },
    ];
    CAPTION_HIGHLIGHT_PRESETS.forEach((style, index) => {
      expect(findCaptionMotionStyle(style.id)).toBe(style);
      const run = createKineticCaptionRun(fixture(), ["cue"], style, 1080, 1920, 30);
      const beats = run.group.resolvedChoreography.beats;
      expect(beats.length).toBeGreaterThanOrEqual(4);
      const finalWord = beats.filter((beat) => (beat as CaptionHighlightBeat).captionHighlight?.start === 16);
      const last = finalWord[finalWord.length - 1] ?? beats[0];
      const layer = createKineticBeatTextLayer({ layerType: "text", layerId: "test", textRole: "caption" } as EvaluatedTextLayer,
        last, 1080, 1920, 0);
      expect(layer.text).toBe("Make every word count");
      expect(layer.textRuns![0].style).toMatchObject(expected[index]);
    });
  });

  it("keeps word metrics constant as the active treatment moves", () => {
    for (const style of CAPTION_HIGHLIGHT_PRESETS.slice(1)) {
      const beats = createKineticCaptionRun(fixture(), ["cue"], style, 1080, 1920, 30)
        .group.resolvedChoreography.beats;
      const layers = beats.map((beat) => createKineticBeatTextLayer(
        { layerType: "text", layerId: "test", textRole: "caption" } as EvaluatedTextLayer, beat, 1080, 1920, 0));
      expect(new Set(layers.map((layer) => layer.fontSize)).size).toBe(1);
      expect(layers.every((layer) => layer.textRuns?.every((run) =>
        run.style.fontWeight === undefined && run.style.fontSizeScale === 1))).toBe(true);
    }
  });

  it("draws progressively, caches different states, and respects reduced motion", () => {
    const style = CAPTION_HIGHLIGHT_PRESETS[1];
    const plan = createKineticCaptionRun(fixture(), ["cue"], style, 1920, 1080, 30).group.resolvedChoreography;
    const first = plan.beats.slice(0, 4) as CaptionHighlightBeat[];
    expect(first.map((beat) => beat.captionHighlight?.progress)).toEqual([0.25, 0.5, 0.75, 1]);
    expect(new Set(first.map((beat) => beat.rasterKey)).size).toBe(4);
    const still = createKineticCaptionRun(fixture(), ["cue"], applyReduceMotionToCaptionStyle(style, true), 1920, 1080, 30);
    expect(still.group.resolvedChoreography.beats).toHaveLength(4);
    expect(still.group.resolvedChoreography.beats.every((beat) =>
      (beat as CaptionHighlightBeat).captionHighlight?.progress === 1 && beat.inDurationTicks === 0)).toBe(true);
  });

  it("retains the chosen treatment when composed with reveal and edited", () => {
    const style = CAPTION_HIGHLIGHT_PRESETS[3];
    const run = createKineticCaptionRun(fixture(), ["cue"], style, 1080, 1920, 30);
    const clips = rebuildCaptionProjections([], [run.track]);
    const [track] = planKineticSelection({ tracks: [run.track], clips, selectedIds: new Set([clips[0].id]),
      style: KINETIC_CAPTION_PACK[0], width: 1080, height: 1920, fps: 30 });
    expect(track.kineticGroups![0].highlightStyleId).toBe(style.id);
    const clip = createTextClip({ trackId: "lane", startTime: 0, duration: 1.6, text: "Make every word count",
      canvasWidth: 1080, canvasHeight: 1920, textRole: "caption" });
    const edited = editCaptionTrack(track, { ...clip, captionCueId: "cue", captionCueIds: ["cue"] },
      { type: "update", clipId: clip.id, text: "New words" }, { width: 1080, height: 1920, fps: 30 });
    expect(edited.kineticGroups![0].highlightStyleId).toBe(style.id);
    expect(edited.kineticGroups![0].resolvedChoreography.beats.some((beat) =>
      (beat as CaptionHighlightBeat).captionHighlight?.treatment.kind === "marker")).toBe(true);
  });

  it("preserves treatment and draw progress on save and reopen", () => {
    const run = createKineticCaptionRun(fixture(), ["cue"], CAPTION_HIGHLIGHT_PRESETS[1], 1080, 1920, 30);
    const project: Project = { id: "p", name: "Test", createdAt: 1, updatedAt: 2, aspectRatio: "9:16",
      canvasWidth: 1080, canvasHeight: 1920, frameRate: 30, duration: 2, captionModelVersion: 2 };
    const lane: Track = { id: "lane", type: "text", name: "Captions", visible: true, locked: false, muted: false, height: 40 };
    const saved = toRustProject(project, { tracks: [lane], clips: rebuildCaptionProjections([], [run.track]),
      captionTracks: [run.track], updateModifiedTime: false });
    const reopened = validateAndMigrateProjectPayload(JSON.parse(JSON.stringify(saved)));
    const group = reopened.captionTracks![0].kineticGroups![0];
    expect(group.presetId).toBe(CAPTION_HIGHLIGHT_PRESETS[1].id);
    expect((group.resolvedChoreography.beats[1] as CaptionHighlightBeat).captionHighlight?.progress).toBe(0.5);
  });
});
