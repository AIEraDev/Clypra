import { afterEach, describe, expect, it } from "vitest";
import { KINETIC_SOLVER_VERSION } from "@clypra-studio/engine";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import type { Project, Track, TextClip } from "@/types";
import { createTextClip } from "@/lib/text/textClip";
import { createKineticCaptionRun } from "../kineticCaptionGroups";
import { planKineticSelection } from "../kineticCaptionSelection";
import { KINETIC_CAPTION_PACK } from "../kineticCaptions";
import { remapKineticOverrides } from "../kineticOverrideRemap";
import { editCaptionTrack, mergeKineticCaptionCues } from "@/core/captions/captionBarEdits";
import { captionPlanHash, rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import { UpdateCaptionTrackCommand } from "@/core/history/commands/CaptionCommands";
import { CommandJournal } from "@/core/history/CommandJournal";
import { toRustProject, validateAndMigrateProjectPayload } from "@/types/serialization";
import { useCaptionKineticPreviewStore } from "@/store/captionKineticPreviewStore";
import { TransformClipCommand } from "@/core/history/commands/TransformCommand";
import { kineticPlanAnchor } from "@/core/render/kineticBeatLayers";
import { beginOrUpdateDragPreview, createDragPreviewSessionState, resolveDragPreviewCaptionTracks } from "@/components/editor/preview/dragPreviewGeometry";

const dimensions = { width: 1080, height: 1920, fps: 30 };
const style = KINETIC_CAPTION_PACK[0];
function fixture(): CaptionTrack {
  return { id: "captions", timelineTrackId: "lane", name: "Captions", captionModelVersion: 2,
    visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: ["one two", "three four", "five six"].map((text, i) => ({
      id: `c${i}`, text, startTicks: i * 2_000_000, endTicks: (i * 2 + 1) * 1_000_000,
      styleVersion: 1, timingSource: "typed",
    })) };
}
function bar(id: string) {
  return { ...createTextClip({ trackId: "lane", startTime: 0, duration: 1, text: id,
    canvasWidth: 1080, canvasHeight: 1920, textRole: "caption", captionCueId: id }), id: `bar-${id}` };
}
afterEach(() => {
  useCaptionKineticPreviewStore.getState().clear();
});

describe("kinetic caption ownership", () => {
  it("applies only selected cues, with a separate explicit track scope and one undo step", () => {
    const track = fixture();
    const clips = [bar("c0"), bar("c1"), bar("c2")];
    const options = { tracks: [track], clips, selectedIds: new Set(["bar-c1"]), style, ...dimensions };
    const [after] = planKineticSelection(options);
    expect(after.cues.map((cue) => Boolean(cue.groupId))).toEqual([false, true, false]);
    expect(after.kineticGroups?.[0]).toMatchObject({ cueIds: ["c1"], solverVersion: KINETIC_SOLVER_VERSION,
      renderMode: "choreography" });
    expect(planKineticSelection({ ...options, trackId: track.id })[0].kineticGroups?.[0].cueIds)
      .toEqual(["c0", "c1", "c2"]);
    const state = { captionTracks: [track], activeCaptionTrackId: track.id, epoch: 0 };
    const journal = new CommandJournal();
    const edited = journal.execute(new UpdateCaptionTrackCommand(track, after), state);
    const undone = journal.undo(edited);
    expect(undone.captionTracks).toEqual([track]);
    expect(journal.canUndo()).toBe(false);
    expect(journal.redo(undone).captionTracks).toEqual([after]);
  });

  it("seeds the group transform at the selected caption's authored canvas position", () => {
    const source = { ...bar("c0"), x: 280, y: 1480, width: 520, height: 96 } as TextClip;
    const [track] = planKineticSelection({ tracks: [fixture()], clips: [source],
      selectedIds: new Set([source.id]), style, ...dimensions });
    const group = track.kineticGroups?.[0];
    expect(group?.transform).toBeDefined();
    const anchor = kineticPlanAnchor(group!.resolvedChoreography, dimensions.fps);
    expect(anchor.x + group!.transform!.offsetX / dimensions.width)
      .toBeCloseTo((source.x + source.width / 2) / dimensions.width, 6);
    expect(anchor.y + group!.transform!.offsetY / dimensions.height)
      .toBeCloseTo((source.y + source.height / 2) / dimensions.height, 6);
  });

  it("writes kinetic proxy move, resize, and rotation to the owning group and undoes/redoes it", () => {
    const source = { ...bar("c0"), x: 280, y: 1480, width: 520, height: 96 } as TextClip;
    const [track] = planKineticSelection({ tracks: [fixture()], clips: [source],
      selectedIds: new Set([source.id]), style, ...dimensions });
    const group = track.kineticGroups![0]!;
    const proxy = { ...source, captionGroupId: group.id, captionCueIds: group.cueIds };
    const initial = { clips: [proxy], captionTracks: [track], epoch: 0 };
    const command = new TransformClipCommand(proxy.id,
      { x: proxy.x, y: proxy.y, width: proxy.width, height: proxy.height, rotation: proxy.rotation },
      { x: proxy.x + 40, y: proxy.y - 30, width: proxy.width * 1.2, height: proxy.height * 1.1,
        rotation: proxy.rotation + 8 });
    const applied = command.apply(initial);
    const appliedTransform = applied.captionTracks?.[0]?.kineticGroups?.[0]?.transform;
    expect(appliedTransform?.offsetX).toBeCloseTo(group.transform!.offsetX + 40 + (proxy.width * 1.2 - proxy.width) / 2);
    expect(appliedTransform?.offsetY).toBeCloseTo(group.transform!.offsetY - 30 + (proxy.height * 1.1 - proxy.height) / 2);
    expect(appliedTransform?.scaleX).toBeCloseTo(group.transform!.scaleX * 1.2);
    expect(appliedTransform?.scaleY).toBeCloseTo(group.transform!.scaleY * 1.1);
    expect(appliedTransform?.rotationDeg).toBeCloseTo(group.transform!.rotationDeg + 8);
    const undone = command.invert().apply(applied);
    expect(undone.captionTracks).toEqual(initial.captionTracks);
    expect(command.apply(undone).captionTracks).toEqual(applied.captionTracks);
  });

  it("previews a kinetic drag on the track without mutating the saved group", () => {
    const source = { ...bar("c0"), x: 280, y: 1480, width: 520, height: 96 } as TextClip;
    const [track] = planKineticSelection({ tracks: [fixture()], clips: [source],
      selectedIds: new Set([source.id]), style, ...dimensions });
    const group = track.kineticGroups![0]!;
    const proxy = { ...source, captionGroupId: group.id, captionCueIds: group.cueIds };
    const drag = createDragPreviewSessionState();
    beginOrUpdateDragPreview(drag, proxy.id, { x: 280, y: 1480, width: 520, height: 96, rotation: 0 }, 1, 0);
    beginOrUpdateDragPreview(drag, proxy.id, { x: 320, y: 1450, width: 520, height: 96, rotation: 0 }, 1, 1);
    const preview = resolveDragPreviewCaptionTracks(drag, [proxy], [track], dimensions.width, dimensions.height);
    expect(preview[0].kineticGroups![0].transform?.offsetX).toBeCloseTo(group.transform!.offsetX + 40);
    expect(preview[0].kineticGroups![0].transform?.offsetY).toBeCloseTo(group.transform!.offsetY - 30);
    expect(track.kineticGroups![0]).toBe(group);
    expect(preview[0].kineticGroups![0]).not.toBe(group);
  });

  it("previews without changing the project or history and clears on cancel", () => {
    const track = fixture();
    const clips = rebuildCaptionProjections([], [track]);
    const journal = new CommandJournal();
    const preview = planKineticSelection({ tracks: [track], clips, selectedIds: new Set([clips[0].id]),
      style, ...dimensions });
    const store = useCaptionKineticPreviewStore.getState();
    store.show([track], preview, rebuildCaptionProjections(clips, preview));
    expect(useCaptionKineticPreviewStore.getState().tracks?.[0].kineticGroups).toHaveLength(1);
    store.clear();
    expect(useCaptionKineticPreviewStore.getState().tracks).toBeNull();
    expect(track.kineticGroups).toBeUndefined();
    expect(journal.canUndo()).toBe(false);
  });

  it("extracts only checked cues from a grouped selection without losing the other cues", () => {
    const track = createKineticCaptionRun(fixture(), ["c0", "c1", "c2"], style, 1080, 1920, 30).track;
    const clips = rebuildCaptionProjections([], [track]);
    const [next] = planKineticSelection({ tracks: [track], clips, selectedIds: new Set([clips[0].id]),
      selectedCueIds: new Set(["c1"]), style, ...dimensions });
    const groups = next.kineticGroups!;
    expect(groups.map((group) => group.cueIds).sort((a, b) => a[0].localeCompare(b[0])))
      .toEqual([["c0"], ["c1"], ["c2"]]);
    expect(new Set(groups.flatMap((group) => group.cueIds)).size).toBe(3);
    expect(track.kineticGroups).toHaveLength(1);
  });

  it("remaps a changed beat by contributor IDs and retains unmatched overrides as orphans", () => {
    const plan = createKineticCaptionRun(fixture(), ["c0"], style, 1080, 1920, 30).group.resolvedChoreography;
    const old = plan.beats[0];
    const next = { ...plan, beats: [{ ...old, beatId: "changed", text: "one changed" }] };
    const result = remapKineticOverrides(plan, next, { [old.beatId]: { dx: 1 }, missing: { dy: 2 } },
      { [old.beatId]: ["w1", "w2"] }, { changed: ["w1", "w2"] });
    expect(result.overrides).toEqual({ changed: { dx: 1 } });
    // Unknown keys from older files must never be rendered.
    expect(result.orphaned[old.beatId]).toBeUndefined();
    expect(result.orphaned.missing).toEqual({ dy: 2 });
  });

  it("preserves word identities and remaps overrides through text edits, split and merge", () => {
    const run = createKineticCaptionRun(fixture(), ["c0", "c1"], style, 1080, 1920, 30);
    const beat = run.group.resolvedChoreography.beats[0];
    const track: CaptionTrack = { ...run.track, kineticGroups: [{ ...run.group,
      kineticOverrides: { [beat.beatId]: { dx: 0.02 } } }] };
    const clip = rebuildCaptionProjections([], [track])[0];
    if (clip.kind !== "text") throw new Error("Expected caption");
    const edited = editCaptionTrack(track, { ...clip, captionCueId: "c0", captionCueIds: ["c0"] } as TextClip,
      { type: "update", clipId: clip.id, text: "one two!" }, dimensions);
    expect(edited.syntheticWordTicksByCueId?.c0.map((word) => word.id))
      .toEqual(track.syntheticWordTicksByCueId?.c0.map((word) => word.id));
    expect(Object.values(edited.kineticGroups![0].kineticOverrides)).toContainEqual({ dx: 0.02 });
    const split = editCaptionTrack(edited, { ...clip, captionCueId: "c0", captionCueIds: ["c0"] } as TextClip,
      { type: "split", clipId: clip.id, time: 0.5 }, dimensions);
    const ids = split.kineticGroups![0].cueIds;
    expect(ids).toHaveLength(3);
    expect(split.cues.slice(0, 3).map((cue) => cue.groupId)).toEqual(Array(3).fill(run.group.id));
    const merged = mergeKineticCaptionCues(split, ids[0], ids[1], dimensions);
    expect(merged.kineticGroups![0].cueIds).toEqual(["c0", "c1"]);
    expect(merged.cues[0].text).toBe("one two!");
  });

  it("round-trips the identical plan hash without storing a plan on projected clips", () => {
    const track = createKineticCaptionRun(fixture(), ["c0", "c1"], style, 1080, 1920, 30).track;
    const clips = rebuildCaptionProjections([], [track]);
    const first = clips.find((clip) => clip.id === "caption-projection-c0");
    expect(first).toMatchObject({ captionPlanHash: captionPlanHash(track.kineticGroups![0].resolvedChoreography) });
    expect(first).not.toHaveProperty("resolvedChoreography", expect.anything());
    const project: Project = { id: "p", name: "Test", createdAt: 1, updatedAt: 2,
      aspectRatio: "9:16", canvasWidth: 1080, canvasHeight: 1920, frameRate: 30, duration: 6, captionModelVersion: 2 };
    const lane: Track = { id: "lane", type: "text", name: "Captions", visible: true, locked: false, muted: false, height: 40 };
    const saved = toRustProject(project, { tracks: [lane], clips, captionTracks: [track], updateModifiedTime: false });
    const reopened = validateAndMigrateProjectPayload(JSON.parse(JSON.stringify(saved)));
    expect(reopened.captionTracks?.[0].kineticGroups?.[0]).toEqual(JSON.parse(JSON.stringify(track.kineticGroups![0])));
    expect(captionPlanHash(reopened.captionTracks![0].kineticGroups![0].resolvedChoreography))
      .toBe(captionPlanHash(track.kineticGroups![0].resolvedChoreography));
  });

  it("always creates a track-owned choreography group with word timings", () => {
    const run = createKineticCaptionRun(fixture(), ["c0"], style, 1080, 1920, 30);
    expect(run.group.renderMode).toBe("choreography");
    expect(run.group.solverVersion).toBe(KINETIC_SOLVER_VERSION);
    expect(run.track.syntheticWordTicksByCueId?.c0.length).toBeGreaterThan(0);
  });
});
