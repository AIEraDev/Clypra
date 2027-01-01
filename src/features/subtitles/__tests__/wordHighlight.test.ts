import { describe, expect, it, vi } from "vitest";
import { evaluatePlanAt } from "@clypra-studio/engine";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { KINETIC_CAPTION_PACK, WORD_HIGHLIGHT_STYLE, applyReduceMotionToCaptionStyle, findCaptionMotionStyle } from "../kineticCaptions";
import { applyGeneratedKineticCaptions, createKineticCaptionRun } from "../kineticCaptionGroups";
import { partitionCaptionRun } from "../partitionCaptionRun";
import { editCaptionTrack } from "@/core/captions/captionBarEdits";
import { clearRetainedKineticCache, resolveKineticBeatLayersAt, type RetainedKineticBeatEntry } from "@/core/render/kineticBeatLayers";
import { createTextClip } from "@/lib/text/textClip";
import { planKineticSelection } from "../kineticCaptionSelection";
import { rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import { toRustProject, validateAndMigrateProjectPayload } from "@/types/serialization";
import type { Project, Track } from "@/types";
import { createKineticBeatTextLayer } from "@/core/render/kineticCaptionBeatLayer";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";
import { getFontLoader } from "@/core/fonts/FontLoader";
import { evaluateKineticCaptionPlanAt } from "@/core/render/evaluateKineticCaptionPlan";

function fixture(count = 2): CaptionTrack {
  return { id: "track", timelineTrackId: "lane", captionModelVersion: 2, name: "Captions",
    visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: Array.from({ length: count }, (_, i) => ({ id: `c${i}`, text: "Make every word count",
      startTicks: i * 2_000_000, endTicks: i * 2_000_000 + 1_600_000, styleVersion: 1 })) };
}

describe("Word Highlight", () => {
  it("draws one full-page highlight for overlapping legacy word and page transitions", async () => {
    const plan = createKineticCaptionRun(fixture(), ["c0", "c1"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30)
      .group.resolvedChoreography;
    // Older projects retain the previous full-page raster during the next
    // word's fade. A page boundary can overlap in the same way.
    const legacy = { ...plan, beats: plan.beats.map((beat, i) => i === 0
      ? { ...beat, endTicks: 470_000 } : i === 1
        ? { ...beat, inDurationTicks: 70_000 } : i === 3
          ? { ...beat, endTicks: 2_070_000 } : beat) };
    expect(evaluatePlanAt(legacy, 433_333, 30)).toHaveLength(2);
    expect(evaluateKineticCaptionPlanAt(legacy, 433_333, 30)).toMatchObject([
      { beatId: "highlight:c0:1", opacity: 1 },
    ]);
    expect(evaluateKineticCaptionPlanAt(legacy, 2_033_333, 30)).toMatchObject([
      { beatId: "highlight:c1:0", opacity: 1 },
    ]);
    const cache = new Map<string, RetainedKineticBeatEntry>();
    const rasterizeBeat = vi.fn(async (_beat, spec) => ({
      assetId: spec.cacheKey, widthPx: 800, heightPx: 420, padPx: spec.padPx,
    }));
    try {
      const result = await resolveKineticBeatLayersAt({ plan: legacy, fps: 30, outputWidthPx: 1080,
        outputHeightPx: 1920, hasBakedMatte: false, cache, rasterizeBeat, tTicks: 433_333 });
      expect(result.snapshots).toHaveLength(1);
      expect(rasterizeBeat).toHaveBeenCalledTimes(1);
    } finally { clearRetainedKineticCache(cache); }
  });

  it("keeps distinct reveal beats when their entrances overlap", () => {
    const plan = createKineticCaptionRun(fixture(), ["c0"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30)
      .group.resolvedChoreography;
    const reveal = { ...plan, beats: [
      { ...plan.beats[0], beatId: "reveal-a", endTicks: 470_000 },
      { ...plan.beats[1], beatId: "reveal-b", startTicks: 400_000 },
    ] };
    expect(evaluateKineticCaptionPlanAt(reveal, 433_333, 30).map((state) => state.beatId))
      .toEqual(["reveal-a", "reveal-b"]);
  });
  it("replaces a retained fallback raster once its font is ready", async () => {
    const plan = createKineticCaptionRun(fixture(), ["c0"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30)
      .group.resolvedChoreography;
    const loader = getFontLoader();
    let ready = false;
    const loaded = vi.spyOn(loader, "isLoaded").mockImplementation(() => ready);
    const ensure = vi.spyOn(loader, "ensureFont").mockImplementation(async (font) => ({ font, loaded: false, loadTimeMs: 0 }));
    const cache = new Map<string, RetainedKineticBeatEntry>();
    const rasterizeBeat = vi.fn(async (_beat, spec) => ({
      assetId: ready ? "resolved" : "fallback", widthPx: 800, heightPx: 420,
      padPx: spec.padPx, fontResolved: ready,
    }));
    const options = { plan, fps: 30, outputWidthPx: 1080, outputHeightPx: 1920,
      hasBakedMatte: false, cache, rasterizeBeat, tTicks: 0 };
    try {
      expect((await resolveKineticBeatLayersAt(options)).snapshots[0].assetId).toBe("fallback");
      ready = true;
      expect((await resolveKineticBeatLayersAt(options)).snapshots[0].assetId).toBe("resolved");
      expect(rasterizeBeat).toHaveBeenCalledTimes(2);
    } finally {
      clearRetainedKineticCache(cache);
      loaded.mockRestore();
      ensure.mockRestore();
    }
  });
  it("keeps each page in place and switches cached word variants at speech times", async () => {
    const run = createKineticCaptionRun(fixture(), ["c0", "c1"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30);
    const plan = run.group.resolvedChoreography;
    expect(findCaptionMotionStyle(run.group.presetId)).toBe(WORD_HIGHLIGHT_STYLE);
    expect(plan.beats).toHaveLength(8);
    expect(plan.beats.slice(0, 4).map((b) => b.text)).toEqual(Array(4).fill("Make every word count"));
    expect(new Set(plan.beats.slice(0, 4).map((b) => JSON.stringify(b.placement))).size).toBe(1);
    expect(new Set(plan.beats.slice(0, 4).map((b) => b.rasterKey)).size).toBe(4);
    expect(new Set(plan.beats.slice(0, 4).map((b) => b.style.fontSizeFractionOfHeight)).size).toBe(1);
    expect(createKineticBeatTextLayer({ layerType: "text", layerId: "test", textRole: "caption" } as EvaluatedTextLayer,
      plan.beats[0], 1080, 1920, 0).preserveRasterBounds).toBe(true);
    expect(evaluatePlanAt(plan, 200_000, 30)[0].beatId).toBe("highlight:c0:0");
    const transition = evaluatePlanAt(plan, 410_000, 30);
    expect(transition.map((s) => s.beatId)).toEqual(["highlight:c0:1"]);
    expect(transition[0].opacity).toBe(1);
    expect(evaluatePlanAt(plan, 900_000, 30)[0].beatId).toBe("highlight:c0:2");
    const cache = new Map<string, RetainedKineticBeatEntry>();
    const rasterizeBeat = vi.fn(async (_beat, spec) => ({
      assetId: spec.cacheKey, widthPx: 800, heightPx: 420, padPx: spec.padPx,
    }));
    const options = { plan, fps: 30, outputWidthPx: 1080, outputHeightPx: 1920,
      hasBakedMatte: false, cache, rasterizeBeat };
    await resolveKineticBeatLayersAt({ ...options, tTicks: 0 });
    await resolveKineticBeatLayersAt({ ...options, tTicks: 400_000 });
    await resolveKineticBeatLayersAt({ ...options, tTicks: 0 });
    expect(rasterizeBeat).toHaveBeenCalledTimes(2);
    clearRetainedKineticCache(cache);
    expect(run.track.cues.every((cue) => cue.groupId === run.group.id)).toBe(true);
  });

  it("supports reduced motion and re-solves edited text without losing the style", () => {
    const style = applyReduceMotionToCaptionStyle(WORD_HIGHLIGHT_STYLE, true);
    const run = createKineticCaptionRun(fixture(), ["c0"], style, 1920, 1080, 30);
    expect(run.group.resolvedChoreography.beats.every((b) =>
      b.inDurationTicks === 0 && b.spans[0].fontSizeScale === 1)).toBe(true);
    const clip = createTextClip({ trackId: "lane", startTime: 0, duration: 1.6, text: "Make every word count",
      canvasWidth: 1920, canvasHeight: 1080, textRole: "caption" });
    const edited = editCaptionTrack(run.track, { ...clip, captionCueId: "c0", captionCueIds: ["c0"] },
      { type: "update", clipId: clip.id, text: "New words" },
      { width: 1920, height: 1080, fps: 30 });
    expect(edited.kineticGroups?.[0].presetId).toBe(style.id);
    expect(edited.kineticGroups?.[0].resolvedChoreography.beats.map((b) => b.text))
      .toEqual(["New words", "New words"]);
    expect(edited.kineticGroups?.[0].resolvedChoreography.beats.every((b) => b.inDurationTicks === 0)).toBe(true);
  });

  it("bounds long runs and prefers a nearby pause", () => {
    const cues = fixture(100).cues;
    const groups = partitionCaptionRun(cues);
    expect(groups.flat()).toEqual(cues.map((cue) => cue.id));
    for (const group of groups) {
      const members = cues.filter((cue) => group.includes(cue.id));
      expect(members[members.length - 1].endTicks - members[0].startTicks).toBeLessThanOrEqual(30_000_000);
      expect(members.length * 4).toBeLessThanOrEqual(60);
    }
  });

  it("groups generated pages by source clip and keeps cue ownership intact", () => {
    const track = fixture(3);
    const clips = track.cues.map((cue, i) => ({
      ...createTextClip({ trackId: "lane", startTime: cue.startTicks / 1e6, duration: 1.6, text: cue.text,
        canvasWidth: 1080, canvasHeight: 1920, textRole: "caption" }),
      captionCueId: cue.id, linkedClipId: i < 2 ? "media-a" : "media-b",
    }));
    const generated = applyGeneratedKineticCaptions(track, clips, WORD_HIGHLIGHT_STYLE, 1080, 1920, 30);
    expect(generated.track.kineticGroups?.map((group) => group.cueIds)).toEqual([["c0", "c1"], ["c2"]]);
    expect(generated.clips.map((clip) => clip.captionCueIds)).toEqual([["c0", "c1"], ["c2"]]);
    expect(generated.clips.map((clip) => clip.linkedClipId)).toEqual(["media-a", "media-b"]);
  });

  it("composes highlight and reveal on selected cues and retains it after edits", () => {
    const reveal = createKineticCaptionRun(fixture(), ["c0", "c1"], KINETIC_CAPTION_PACK[0], 1080, 1920, 30);
    const clips = rebuildCaptionProjections([], [reveal.track]);
    const [combined] = planKineticSelection({ tracks: [reveal.track], clips,
      selectedIds: new Set([clips[0].id]), style: WORD_HIGHLIGHT_STYLE, width: 1080, height: 1920, fps: 30 });
    const group = combined.kineticGroups![0];
    expect(group.presetId).toBe(KINETIC_CAPTION_PACK[0].id);
    expect(group.highlightStyleId).toBe(WORD_HIGHLIGHT_STYLE.id);
    expect(group.resolvedChoreography.beats.some((beat) => beat.beatId.includes(":highlight:"))).toBe(true);
    const clip = createTextClip({ trackId: "lane", startTime: 0, duration: 1.6, text: "Make every word count",
      canvasWidth: 1080, canvasHeight: 1920, textRole: "caption" });
    const edited = editCaptionTrack(combined, { ...clip, captionCueId: "c0", captionCueIds: ["c0"] },
      { type: "update", clipId: clip.id, text: "New words" }, { width: 1080, height: 1920, fps: 30 });
    expect(edited.kineticGroups![0].highlightStyleId).toBe(WORD_HIGHLIGHT_STYLE.id);
    expect(edited.kineticGroups![0].resolvedChoreography.beats.some((beat) => beat.text.includes("New"))).toBe(true);
  });

  it("persists the composed plan and its highlight setting through project serialization", () => {
    const reveal = createKineticCaptionRun(fixture(), ["c0"], KINETIC_CAPTION_PACK[0], 1080, 1920, 30);
    const group = reveal.group;
    const run = createKineticCaptionRun(reveal.track, ["c0"], KINETIC_CAPTION_PACK[0], 1080, 1920, 30,
      { ...group, highlightStyleId: WORD_HIGHLIGHT_STYLE.id, highlightReducedMotion: true });
    const project: Project = { id: "p", name: "Test", createdAt: 1, updatedAt: 2, aspectRatio: "9:16",
      canvasWidth: 1080, canvasHeight: 1920, frameRate: 30, duration: 6, captionModelVersion: 2 };
    const lane: Track = { id: "lane", type: "text", name: "Captions", visible: true, locked: false, muted: false, height: 40 };
    const saved = toRustProject(project, { tracks: [lane], clips: rebuildCaptionProjections([], [run.track]),
      captionTracks: [run.track], updateModifiedTime: false });
    const reopened = validateAndMigrateProjectPayload(JSON.parse(JSON.stringify(saved)));
    expect(reopened.captionTracks![0].kineticGroups![0]).toEqual(JSON.parse(JSON.stringify(run.group)));
  });

  it("maps Unicode word highlights to raster text runs without changing the page", () => {
    const track = fixture();
    track.cues[0] = { ...track.cues[0], text: "Café 👩🏽‍🍳 tastes good" };
    const plan = createKineticCaptionRun(track, ["c0"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30).group.resolvedChoreography;
    const layer = createKineticBeatTextLayer({ layerType: "text", layerId: "test", textRole: "caption" } as EvaluatedTextLayer,
      plan.beats[2], 1080, 1920, 0);
    expect(layer.text).toBe("Café 👩🏽‍🍳 tastes good");
    const run = layer.textRuns![0];
    expect(layer.text.slice(run.start, run.end)).toBe("tastes");
    expect(run.style?.color).toBe(WORD_HIGHLIGHT_STYLE.highlightColor);
    expect(layer.stroke?.width).toBeGreaterThan(0);
  });

  it("preserves explicit line breaks when a caption is edited", () => {
    const track = fixture();
    track.cues[0] = { ...track.cues[0], text: "Make every\nword count" };
    const plan = createKineticCaptionRun(track, ["c0"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30).group.resolvedChoreography;
    expect(plan.beats.every((beat) => beat.text === "Make every\nword count")).toBe(true);
    const layer = createKineticBeatTextLayer({ layerType: "text", layerId: "test", textRole: "caption" } as EvaluatedTextLayer,
      plan.beats[2], 1080, 1920, 0);
    expect(layer.text.slice(layer.textRuns![0].start, layer.textRuns![0].end)).toBe("word");
  });

  it("also composes reveal when applied after a standalone highlight", () => {
    const highlighted = createKineticCaptionRun(fixture(), ["c0"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30);
    const clips = rebuildCaptionProjections([], [highlighted.track]);
    const [combined] = planKineticSelection({ tracks: [highlighted.track], clips,
      selectedIds: new Set([clips[0].id]), style: KINETIC_CAPTION_PACK[0], width: 1080, height: 1920, fps: 30 });
    expect(combined.kineticGroups![0]).toMatchObject({
      presetId: KINETIC_CAPTION_PACK[0].id, highlightStyleId: WORD_HIGHLIGHT_STYLE.id,
    });
  });

  it("prefetches ahead and cancels queued work on reset", async () => {
    vi.useFakeTimers();
    try {
      const plan = createKineticCaptionRun(fixture(), ["c0"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30).group.resolvedChoreography;
      const cache = new Map<string, RetainedKineticBeatEntry>();
      const rasterizeBeat = vi.fn(async (_beat, spec) => ({
        assetId: spec.cacheKey, widthPx: 800, heightPx: 420, padPx: spec.padPx,
      }));
      const options = { plan, fps: 30, outputWidthPx: 1080, outputHeightPx: 1920,
        hasBakedMatte: false, cache, rasterizeBeat, tTicks: 0, prefetchHighlight: true };
      await resolveKineticBeatLayersAt(options);
      expect(rasterizeBeat).toHaveBeenCalledTimes(1);
      await vi.runAllTimersAsync();
      expect(rasterizeBeat).toHaveBeenCalledTimes(3);
      await resolveKineticBeatLayersAt({ ...options, tTicks: 800_000 });
      clearRetainedKineticCache(cache);
      await vi.runAllTimersAsync();
      expect(cache.size).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("evicts old highlight rasters without evicting legacy beats", async () => {
    const base = createKineticCaptionRun(fixture(), ["c0"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 10).group.resolvedChoreography;
    const beat = base.beats[0];
    const plan = { ...base, beats: Array.from({ length: 66 }, (_, i) => ({
      ...beat, beatId: `highlight:c:${i}`, rasterKey: `wh_${i}`,
      startTicks: i * 100_000, endTicks: (i + 1) * 100_000,
    })) };
    const cache = new Map<string, RetainedKineticBeatEntry>();
    cache.set("legacy", { cacheKey: "legacy", rasterKey: "legacy", assetId: "legacy",
      rasterScale: 1, widthPx: 10, heightPx: 10, padPx: 0 });
    const evicted: string[] = [];
    for (let i = 0; i < 66; i++) {
      await resolveKineticBeatLayersAt({ plan, tTicks: i * 100_000, fps: 10, outputWidthPx: 1080,
        outputHeightPx: 1920, hasBakedMatte: false, cache,
        onEvict: (entry) => evicted.push(entry.rasterKey),
        rasterizeBeat: async (_beat, spec) => ({ assetId: spec.cacheKey, widthPx: 10, heightPx: 10, padPx: 0 }) });
    }
    expect(cache.size).toBe(65);
    expect(cache.has("legacy")).toBe(true);
    expect(evicted).toEqual(["wh_0", "wh_1"]);
    clearRetainedKineticCache(cache);
  });
});
