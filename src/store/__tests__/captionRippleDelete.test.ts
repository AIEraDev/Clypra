import { beforeEach, describe, expect, it } from "vitest";
import { EditingActions } from "@/core/interactions/EditingActions";
import { rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { KINETIC_CAPTION_PACK } from "@/features/subtitles/kineticCaptions";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { useHistoryStore } from "../historyStore";
import { useProjectStore } from "../projectStore";
import { useTimelineStore } from "../timelineStore";
import { useUIStore } from "../uiStore";
import { createTextClip } from "@/lib/text/textClip";
import { ensureCaptionLanes } from "@/core/captions/captionOwnership";
import { DeleteClipCommand } from "@/core/history/commands/DeleteClipCommand";

const dimensions = { width: 1080, height: 1920, fps: 30 };
const placement = { anchorX: 0.5, anchorY: 0.8, offsetX: 12, offsetY: -90,
  scaleX: 1.1, scaleY: 1.1, rotationDeg: 0 };

function fixture() {
  const track: CaptionTrack = { id: "captions", timelineTrackId: "lane", name: "Captions",
    captionModelVersion: 2, visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: ["first", "second", "third", "fourth"].map((text, i) => ({ id: `c${i}`, text,
      startTicks: i * 1_000_000, endTicks: (i + 1) * 1_000_000, styleVersion: 1, timingSource: "typed" })) };
  const run = createKineticCaptionRun(track, ["c2", "c3"], KINETIC_CAPTION_PACK[0], 1080, 1920, 30);
  const styled = { ...run.track, kineticGroups: [{ ...run.group, transform: placement }] };
  return { track: styled, clips: rebuildCaptionProjections([], [styled], 1080, 1920) };
}

describe("caption ripple deletion", () => {
  beforeEach(() => {
    useHistoryStore.getState().clear();
    useUIStore.setState({ selectedClipIds: [], selectedGapId: null, selectedTrackId: null });
    useProjectStore.setState({ project: { id: "p", name: "Test", createdAt: 0, updatedAt: 0,
      aspectRatio: "9:16", canvasWidth: dimensions.width, canvasHeight: dimensions.height,
      frameRate: 30, duration: 4 }, mediaAssets: [] });
    const { track, clips } = fixture();
    useTimelineStore.setState({ captionTracks: [track], clips,
      tracks: [{ id: "lane", type: "text", name: "Captions", visible: true, locked: false, muted: false, height: 40 }],
      gaps: [], transitions: [], mainVideoTrackId: null, epoch: 0 });
  });

  it("ordinary multi-delete removes only selected captions and leaves surviving timing and style intact", () => {
    const before = useTimelineStore.getState();
    EditingActions.deleteSelection(["caption-projection-c0", "caption-projection-c1"]);
    const after = useTimelineStore.getState();
    expect(after.captionTracks[0].cues.map((cue) => [cue.id, cue.startTicks])).toEqual([
      ["c2", 2_000_000], ["c3", 3_000_000],
    ]);
    expect(after.captionTracks[0].kineticGroups).toEqual(before.captionTracks[0].kineticGroups);
    expect(after.clips).toHaveLength(1);
    expect(after.clips[0]).toMatchObject({ startTime: 2, captionGroupId: before.captionTracks[0].kineticGroups![0].id });
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().captionTracks).toEqual(before.captionTracks);
    expect(useTimelineStore.getState().clips).toEqual(before.clips);
    useHistoryStore.getState().redo();
    expect(useTimelineStore.getState().captionTracks).toEqual(after.captionTracks);
  });

  it("ordinary delete of the whole caption track does not recreate unstyled text", () => {
    const before = useTimelineStore.getState();
    EditingActions.deleteSelection(before.clips.map((clip) => clip.id));
    expect(useTimelineStore.getState().captionTracks).toEqual([]);
    expect(useTimelineStore.getState().tracks).toEqual([]);
    expect(useTimelineStore.getState().clips).toEqual([]);
    const deleted = useTimelineStore.getState();
    expect(ensureCaptionLanes(deleted.captionTracks, deleted.tracks, deleted.clips).lanes).toEqual([]);
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().captionTracks).toEqual(before.captionTracks);
    expect(useTimelineStore.getState().tracks).toEqual(before.tracks);
    useHistoryStore.getState().redo();
    expect(useTimelineStore.getState().clips).toEqual([]);
    expect(useTimelineStore.getState().tracks).toEqual([]);
  });

  it("keeps a lane containing an ordinary title when its last caption is deleted", () => {
    const title = createTextClip({ trackId: "lane", startTime: 0, duration: 1, text: "Title",
      canvasWidth: 1080, canvasHeight: 1920, textRole: "title" });
    useTimelineStore.setState((state) => ({ clips: [...state.clips, title] }));
    const before = useTimelineStore.getState();
    EditingActions.deleteSelection(before.clips.filter((clip) => clip.id !== title.id).map((clip) => clip.id));
    expect(useTimelineStore.getState().captionTracks).toEqual([]);
    expect(useTimelineStore.getState().tracks).toEqual(before.tracks);
    expect(useTimelineStore.getState().clips).toEqual([title]);
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().captionTracks).toEqual(before.captionTracks);
  });

  it("prunes the last caption lane through a direct delete and restores it on undo", () => {
    const before = useTimelineStore.getState();
    EditingActions.deleteSelection(["caption-projection-c0", "caption-projection-c1"]);
    const remaining = useTimelineStore.getState();
    useHistoryStore.getState().execute(new DeleteClipCommand(remaining.clips[0].id));
    expect(useTimelineStore.getState().tracks).toEqual([]);
    expect(useTimelineStore.getState().captionTracks).toEqual([]);
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().tracks).toEqual(before.tracks);
    expect(useTimelineStore.getState().captionTracks).toEqual(remaining.captionTracks);
  });

  it("deletes a grouped caption and one plain caption without changing an unselected style", () => {
    useTimelineStore.setState((state) => ({ clips: state.clips.map((clip) => clip.id === "caption-projection-c1"
      ? { ...clip, color: "#3B82F6" } : clip) }));
    const before = useTimelineStore.getState();
    EditingActions.deleteSelection(["caption-projection-c0", "caption-projection-c2"]);
    const after = useTimelineStore.getState();
    expect(after.captionTracks[0].cues.map((cue) => cue.id)).toEqual(["c1"]);
    expect(after.captionTracks[0].kineticGroups).toEqual([]);
    expect(after.clips).toEqual([expect.objectContaining({ id: "caption-projection-c1", color: "#3B82F6", startTime: 1 })]);
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().captionTracks).toEqual(before.captionTracks);
    expect(useTimelineStore.getState().clips).toEqual(before.clips);
  });

  it("deletes all selected caption bars and their cues, with undo and redo", () => {
    const before = useTimelineStore.getState();
    EditingActions.deleteSelection(before.clips.map((clip) => clip.id), false);
    expect(useTimelineStore.getState().captionTracks).toEqual([]);
    expect(useTimelineStore.getState().tracks).toEqual([]);
    expect(useTimelineStore.getState().clips).toEqual([]);
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().captionTracks).toEqual(before.captionTracks);
    expect(useTimelineStore.getState().tracks).toEqual(before.tracks);
    expect(useTimelineStore.getState().clips).toEqual(before.clips);
    useHistoryStore.getState().redo();
    expect(useTimelineStore.getState().captionTracks).toEqual([]);
    expect(useTimelineStore.getState().clips).toEqual([]);
  });

  it("also removes an emptied caption lane on explicit ripple delete", () => {
    const before = useTimelineStore.getState();
    EditingActions.deleteSelection(before.clips.map((clip) => clip.id), false);
    expect(useTimelineStore.getState().tracks).toEqual([]);
    expect(useTimelineStore.getState().captionTracks).toEqual([]);
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().tracks).toEqual(before.tracks);
    expect(useTimelineStore.getState().captionTracks).toEqual(before.captionTracks);
    useHistoryStore.getState().redo();
    expect(useTimelineStore.getState().tracks).toEqual([]);
  });

  it("ripples surviving kinetic captions without losing their style or placement", () => {
    const before = useTimelineStore.getState();
    EditingActions.deleteSelection(["caption-projection-c0", "caption-projection-c1"], false);
    const after = useTimelineStore.getState();
    expect(after.captionTracks[0].cues.map((cue) => [cue.id, cue.startTicks])).toEqual([
      ["c2", 0], ["c3", 1_000_000],
    ]);
    expect(after.captionTracks[0].kineticGroups?.[0]).toMatchObject({
      id: before.captionTracks[0].kineticGroups![0].id, presetId: KINETIC_CAPTION_PACK[0].id,
      cueIds: ["c2", "c3"], transform: placement,
    });
    expect(after.clips[0]).toMatchObject({ captionGroupId: before.captionTracks[0].kineticGroups![0].id, startTime: 0 });
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().captionTracks).toEqual(before.captionTracks);
    useHistoryStore.getState().redo();
    expect(useTimelineStore.getState().captionTracks).toEqual(after.captionTracks);
  });
});
