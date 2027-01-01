import { afterEach, describe, expect, it, vi } from "vitest";
import type { Project, Track, TextClip } from "@/types";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { KINETIC_CAPTION_PACK } from "@/features/subtitles/kineticCaptions";
import { captionPlanHash, isCaptionProjection, rebuildCaptionProjections } from "../captionOwnership";
import { captionGroupForClip } from "../captionOwnership";
import { ConvertKineticGroupsCommand, selectedKineticGroups } from "../convertKineticGroups";
import { editCaptionTrack } from "../captionBarEdits";
import { CommandJournal } from "@/core/history/CommandJournal";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { evaluateTimelineSceneCached } from "@/core/evaluation/evaluator";
import { resolveKineticBeatLayersAt, transformConvertedKineticBeat } from "@/core/render/kineticBeatLayers";
import { generateSrt, generateVtt } from "@/lib/captions/exportSidecar";
import { toRustProject, validateAndMigrateProjectPayload } from "@/types/serialization";

const lane: Track = { id: "lane", type: "text", name: "Captions", visible: true, locked: false, muted: false, height: 40 };
const project: Project = { id: "p", name: "Test", createdAt: 1, updatedAt: 2, aspectRatio: "16:9",
  canvasWidth: 1920, canvasHeight: 1080, frameRate: 30, duration: 5, captionModelVersion: 2 };
function fixture() {
  vi.stubGlobal("__CLYPRA_KINETIC_V1", true);
  const track: CaptionTrack = { id: "captions", timelineTrackId: lane.id, name: "Captions",
    captionModelVersion: 2, visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: [{ id: "c0", startTicks: 1_000_000, endTicks: 3_000_000,
      text: "Make every word count", styleVersion: 1 }] };
  const run = createKineticCaptionRun(track, ["c0"], KINETIC_CAPTION_PACK[0], 1920, 1080, 30);
  return { tracks: [lane], captionTracks: [run.track],
    clips: rebuildCaptionProjections([], [run.track], 1920, 1080), epoch: 0 };
}
afterEach(() => vi.unstubAllGlobals());
function reopen(state: ReturnType<typeof fixture>) {
  return validateAndMigrateProjectPayload(JSON.parse(JSON.stringify(toRustProject(project, {
    tracks: state.tracks, clips: state.clips, captionTracks: state.captionTracks, updateModifiedTime: false,
  }))));
}

describe("kinetic conversion and export", () => {
  it("resolves track choreography for a group projection with cueIds but no legacy cueId", () => {
    const state = fixture();
    const source = state.clips.find(isCaptionProjection)! as TextClip;
    const group = state.captionTracks[0].kineticGroups![0];
    const applyStyleProjection = {
      ...source,
      id: "kinetic-apply-projection",
      captionCueId: undefined,
      captionCueIds: [...group.cueIds],
      captionGroupId: group.id,
      resolvedChoreography: undefined,
    } as TextClip;

    expect(captionGroupForClip(applyStyleProjection, state.captionTracks)?.id).toBe(group.id);
    const scene = evaluateTimelineSceneCached(1.5, [applyStyleProjection], state.tracks, [], project,
      state.captionTracks, state.epoch, [], undefined);
    const textLayers = scene.visualLayers.filter((item) => item.layerType === "text");
    expect(textLayers).toHaveLength(1);
    expect(textLayers[0]?.resolvedChoreography).toEqual(group.resolvedChoreography);

    const duplicate = { ...applyStyleProjection, id: "legacy-overlapping-caption-bar" } as TextClip;
    const duplicateScene = evaluateTimelineSceneCached(1.5, [applyStyleProjection, duplicate], state.tracks, [], project,
      state.captionTracks, state.epoch + 1, [], undefined);
    expect(duplicateScene.visualLayers.filter((item) => item.layerType === "text" && item.captionGroupId === group.id))
      .toHaveLength(1);
  });

  it("keeps previously migrated kinetic projects readable when new ownership writes are disabled", () => {
    vi.stubEnv("VITE_CLYPRA_CAPTION_OWNERSHIP", "0");
    const state = fixture();
    const scene = evaluateTimelineSceneCached(1.5, state.clips, state.tracks, [], project,
      state.captionTracks, state.epoch, [], undefined);
    const layer = scene.visualLayers.find((item) => item.layerType === "text");
    expect(layer?.resolvedChoreography).toBeDefined();
  });

  it("converts only selected groups in one undo step and retains independent text and cue exports", () => {
    const state = fixture();
    const before = state.captionTracks[0];
    const bar = state.clips.find(isCaptionProjection)!;
    const groups = selectedKineticGroups(state.clips, state.captionTracks, [bar.id]);
    expect(groups.size).toBe(1);
    expect(selectedKineticGroups(state.clips, state.captionTracks, []).size).toBe(0);
    const journal = new CommandJournal();
    const converted = journal.execute(new ConvertKineticGroupsCommand(groups, 1920, 1080), state);
    const text = converted.clips.find((c): c is TextClip => c.kind === "text" && (c as TextClip).convertedKinetic === true)!;
    expect(text).toBeDefined();
    expect(text).toMatchObject({ textRole: "title", text: before.cues[0].text });
    expect(text.captionCueId ?? text.captionGroupId ?? text.captionCueIds).toBeUndefined();
    expect(text.trackId).not.toBe(lane.id);
    expect(converted.clips.filter(isCaptionProjection)).toHaveLength(0);
    expect(converted.captionTracks[0].kineticGroups![0].convertedToText).toBe(true);
    expect(generateSrt(converted.captionTracks[0])).toBe(generateSrt(before));
    expect(generateVtt(converted.captionTracks[0])).toBe(generateVtt(before));
    const undone = journal.undo(converted);
    expect(undone.clips).toEqual(state.clips);
    expect(undone.captionTracks).toEqual(state.captionTracks);
    expect(undone.tracks).toEqual(state.tracks);
    expect(journal.canUndo()).toBe(false);
    const redone = journal.redo(undone);
    expect(redone.clips).toEqual(converted.clips);
    const patch: Partial<TextClip> = { text: "Independent" };
    const edited = journal.execute(new UpdateClipCommand(text.id, text, patch), redone);
    expect(edited.captionTracks[0].cues[0].text).toBe(before.cues[0].text);
    expect((edited.clips.find((c) => c.id === text.id) as TextClip).text).toBe("Independent");
    expect((edited.clips.find((c) => c.id === text.id) as TextClip).resolvedChoreography?.beats.map((b) => b.text).join(" "))
      .toContain("Independent");
    const cueEdit = editCaptionTrack(edited.captionTracks[0], bar,
      { type: "update", clipId: bar.id, text: "Changed cue" }, { width: 1920, height: 1080, fps: 30 });
    expect(cueEdit.kineticGroups![0].convertedToText).toBe(true);
    expect(rebuildCaptionProjections(edited.clips, [cueEdit]).filter(isCaptionProjection)).toHaveLength(0);
    expect((rebuildCaptionProjections(edited.clips, [cueEdit]).find((c) => c.id === text.id) as TextClip).text)
      .toBe("Independent");
    expect(generateSrt(cueEdit)).toContain("Changed cue");
  });

  it("suppresses stale caption bars and renders the independent layer with the same plan", () => {
    const state = fixture();
    const originalBar = state.clips[0];
    const journal = new CommandJournal();
    const converted = journal.execute(new ConvertKineticGroupsCommand(
      selectedKineticGroups(state.clips, state.captionTracks, [originalBar.id]), 1920, 1080), state);
    const scene = evaluateTimelineSceneCached(1.5, [...converted.clips, originalBar], converted.tracks,
      [], project, converted.captionTracks, 42, [], undefined);
    const layers = scene.visualLayers.filter((layer) => layer.layerType === "text");
    expect(layers).toHaveLength(1);
    expect(layers[0].convertedKinetic).toBe(true);
    expect(layers[0].resolvedChoreography).toEqual(state.captionTracks[0].kineticGroups![0].resolvedChoreography);
    expect(selectedKineticGroups(state.clips, [{ ...state.captionTracks[0], locked: true }], [originalBar.id]).size).toBe(0);
  });

  it("transforms converted beats with their independent text layer", () => {
    const bounds = { x: 100, y: 200, width: 400, height: 100, rotation: 0 };
    expect(transformConvertedKineticBeat({ ...bounds, convertedKineticBounds: bounds },
      300, 250, 100, 20, 0)).toEqual({ centerX: 300, centerY: 250, width: 100, height: 20, rotation: 0 });
    expect(transformConvertedKineticBeat({ x: 150, y: 220, width: 800, height: 200, rotation: 0,
      convertedKineticBounds: bounds }, 310, 255, 100, 20, 0))
      .toEqual({ centerX: 570, centerY: 330, width: 200, height: 40, rotation: 0 });
  });

  it("round-trips converted layers without rebuilding caption burn-in", () => {
    const state = fixture();
    const journal = new CommandJournal();
    const converted = journal.execute(new ConvertKineticGroupsCommand(
      selectedKineticGroups(state.clips, state.captionTracks, [state.clips[0].id]), 1920, 1080), state);
    const saved = reopen(converted);
    const text = saved.clips.find((c) => c.kind === "text" && (c as TextClip).convertedKinetic) as TextClip;
    expect(text).toBeDefined();
    expect(text.resolvedChoreography).toEqual(converted.clips.find((c) => c.id === text.id) &&
      (converted.clips.find((c) => c.id === text.id) as TextClip).resolvedChoreography);
    expect(rebuildCaptionProjections(saved.clips, saved.captionTracks!).filter(isCaptionProjection)).toHaveLength(0);
    expect(generateVtt(saved.captionTracks![0])).toBe(generateVtt(state.captionTracks[0]));
  });

  it("uses identical preview and export beat states at five 1080p frame indices", async () => {
    const state = fixture();
    const group = state.captionTracks[0].kineticGroups![0];
    expect((state.clips[0] as TextClip).resolvedChoreography).toBeUndefined();
    expect((state.clips[0] as TextClip).captionPlanHash).toBe(captionPlanHash(group.resolvedChoreography));
    const reopened = reopen(state);
    expect(captionPlanHash(reopened.captionTracks![0].kineticGroups![0].resolvedChoreography))
      .toBe(captionPlanHash(group.resolvedChoreography));
    for (const frame of [31, 35, 45, 65, 85]) {
      const time = frame / 30;
      const preview = evaluateTimelineSceneCached(time, state.clips, state.tracks, [], project, state.captionTracks,
        state.epoch, [], undefined);
      const exportScene = evaluateTimelineSceneCached(time, reopened.clips, reopened.tracks, [], project, reopened.captionTracks ?? [],
        1, [], undefined);
      const previewLayer = preview.visualLayers.find((l) => l.layerType === "text");
      const exportLayer = exportScene.visualLayers.find((l) => l.layerType === "text");
      expect(previewLayer?.resolvedChoreography).toBeDefined();
      expect(exportLayer?.resolvedChoreography).toBeDefined();
      const sample = (plan: NonNullable<typeof previewLayer>["resolvedChoreography"]) =>
        resolveKineticBeatLayersAt({ plan: plan!, tTicks: Math.round((time - 1) * 1_000_000),
          fps: 30, outputWidthPx: 1920, outputHeightPx: 1080, hasBakedMatte: false,
          cache: new Map(), rasterizeBeat: async (_beat, spec) => ({
            assetId: spec.cacheKey, widthPx: spec.outputWidthPx, heightPx: spec.outputHeightPx, padPx: spec.padPx,
          }) });
      const a = await sample(previewLayer?.resolvedChoreography);
      const b = await sample(exportLayer?.resolvedChoreography);
      expect(a.snapshots.length).toBeGreaterThan(0);
      expect(b.snapshots).toEqual(a.snapshots);
    }
  });
});
