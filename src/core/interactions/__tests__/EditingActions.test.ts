import { beforeEach, describe, expect, it } from "vitest";
import { EditingActions } from "../EditingActions";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";
import { useHistoryStore } from "@/store/historyStore";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import type { Clip, Project } from "@/types";

const project: Project = {
  id: "project-1",
  name: "Test Project",
  createdAt: 0,
  updatedAt: 0,
  aspectRatio: "16:9",
  canvasWidth: 1920,
  canvasHeight: 1080,
  frameRate: 30,
  duration: 10,
};

const makeClip = (overrides: Partial<Clip> = {}): Clip => ({
  id: "clip-1",
  trackId: "track-1",
  mediaId: "media-1",
  startTime: 0,
  duration: 10,
  trimIn: 0,
  trimOut: 10,
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  opacity: 1,
  rotation: 0,
  ...overrides,
});

describe("EditingActions split interactions", () => {
  beforeEach(() => {
    useHistoryStore.getState().clear();
    useProjectStore.setState({ project, mediaAssets: [] });
    useUIStore.setState({
      selectedClipIds: [],
      selectedGapId: null,
      selectedTransitionId: null,
      selectedTrackId: null,
    });
    useTimelineStore.setState({
      tracks: [{ id: "track-1", type: "video", name: "Video", muted: false, locked: false, visible: true, height: 68 }],
      clips: [makeClip()],
      transitions: [],
      mainVideoTrackId: "track-1",
      epoch: 0,
      zoomLevel: 1,
      scrollLeft: 0,
      pixelsPerSecond: 100,
      rippleEditEnabled: false,
    });
  });

  it("returns and selects the right clip when split time is frame-snapped", () => {
    const result = EditingActions.executeSplit({
      clipId: "clip-1",
      time: 5.467,
      source: "click",
    });

    const snappedTime = Math.round(5.467 * project.frameRate) / project.frameRate;
    const clips = useTimelineStore.getState().clips;
    const rightClip = clips.find((clip) => clip.id === result.rightClipId);

    expect(result.success).toBe(true);
    expect(result.clipName).toBe("Untitled clip");
    expect(result.rightClipId).toBeDefined();
    expect(rightClip).toBeDefined();
    expect(rightClip?.startTime).toBeCloseTo(snappedTime, 6);
    expect(useUIStore.getState().selectedClipIds).toEqual([result.rightClipId]);
  });

  it("renames a clip through the undoable command path", () => {
    useTimelineStore.setState({ clips: [makeClip({ name: "Antler.mp4" })] });

    const result = EditingActions.renameClip("clip-1", "A-roll");

    expect(result).toEqual({ success: true, name: "A-roll" });
    expect(useTimelineStore.getState().clips[0].name).toBe("A-roll");

    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().clips[0].name).toBe("Antler.mp4");
  });

  it("deletes only the selected right split after splitting", () => {
    const result = EditingActions.executeSplit({
      clipId: "clip-1",
      time: 5,
      source: "click",
    });

    expect(result.success).toBe(true);
    expect(result.rightClipId).toBeDefined();

    const selectedClipIds = useUIStore.getState().selectedClipIds;
    expect(selectedClipIds).toEqual([result.rightClipId]);

    EditingActions.deleteSelection(selectedClipIds);

    const remainingClips = useTimelineStore.getState().clips;
    expect(remainingClips).toHaveLength(1);
    expect(remainingClips[0].id).toBe(result.leftClipId);
  });

  it("rejects split when the requested time snaps to a clip boundary", () => {
    const result = EditingActions.executeSplit({
      clipId: "clip-1",
      time: 0.001,
      source: "click",
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe("Split time 0.00s snaps to a clip boundary");
    expect(useTimelineStore.getState().clips).toHaveLength(1);
    expect(useUIStore.getState().selectedClipIds).toEqual([]);
  });

  it("ripple deletes a selected middle range and selects the next clip", () => {
    useTimelineStore.setState({
      clips: [
        makeClip({ id: "left", startTime: 0, duration: 2, trimOut: 2 }),
        makeClip({ id: "middle-a", startTime: 2, duration: 2, trimIn: 2, trimOut: 4 }),
        makeClip({ id: "middle-b", startTime: 4, duration: 2, trimIn: 4, trimOut: 6 }),
        makeClip({ id: "right", startTime: 6, duration: 4, trimIn: 6, trimOut: 10 }),
      ],
      gaps: [{ id: "stale-gap", trackId: "track-1", startTime: 2, duration: 4, type: "auto", source: "clip-delete", protected: false }],
    });

    const result = EditingActions.deleteSelection(["middle-a", "middle-b"], false);
    const state = useTimelineStore.getState();
    expect(result).toMatchObject({ editTime: 2, selectedClipId: "right" });
    expect(state.clips.find((clip) => clip.id === "right")?.startTime).toBe(2);
    expect(state.gaps).toEqual([]);
    expect(useUIStore.getState().selectedClipIds).toEqual(["right"]);

    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().clips.map((clip) => [clip.id, clip.startTime])).toEqual([
      ["left", 0],
      ["middle-a", 2],
      ["middle-b", 4],
      ["right", 6],
    ]);
  });

  it("lift deletes without shifting later clips", () => {
    useTimelineStore.setState({
      clips: [makeClip({ id: "left", startTime: 0, duration: 5, trimOut: 5 }), makeClip({ id: "right", startTime: 5, duration: 5, trimIn: 5, trimOut: 10 })],
    });
    EditingActions.deleteSelection(["left"], true);
    expect(useTimelineStore.getState().clips.find((clip) => clip.id === "right")?.startTime).toBe(5);
  });

  it("restores lift-deleted clip order and gaps on undo", () => {
    useTimelineStore.setState({
      clips: [
        makeClip({ id: "left", startTime: 0, duration: 5, trimOut: 5 }),
        makeClip({ id: "middle", startTime: 5, duration: 5, trimIn: 5, trimOut: 10 }),
        makeClip({ id: "right", startTime: 10, duration: 5, trimIn: 10, trimOut: 15 }),
      ],
      gaps: [],
    });

    EditingActions.deleteSelection(["middle"], true);
    expect(useTimelineStore.getState().gaps).toHaveLength(1);

    useHistoryStore.getState().undo();

    const restored = useTimelineStore.getState();
    expect(restored.clips.map((clip) => clip.id)).toEqual(["left", "middle", "right"]);
    expect(restored.gaps).toEqual([]);
  });

  it("deleteLeftAtPlayhead closes the space to the beginning when there is no earlier clip on the track and ripples later clips", () => {
    useTimelineStore.setState({
      clips: [
        makeClip({ id: "clip-a", startTime: 0, duration: 10, trimIn: 0, trimOut: 10 }),
        makeClip({ id: "clip-b", startTime: 10, duration: 5, trimIn: 0, trimOut: 5 }),
      ],
    });
    getPlaybackClock().setDuration(30);
    getPlaybackClock().seek(4);

    const results = EditingActions.deleteLeftAtPlayhead();
    expect(results).toEqual([{ success: true, clipId: "clip-a" }]);

    const state = useTimelineStore.getState();
    const clipA = state.clips.find((c) => c.id === "clip-a");
    const clipB = state.clips.find((c) => c.id === "clip-b");
    expect(clipA).toMatchObject({ startTime: 0, trimIn: 4, duration: 6 });
    expect(clipB).toMatchObject({ startTime: 6 });
    expect(getPlaybackClock().time).toBeCloseTo(0, 3);

    useHistoryStore.getState().undo();
    const restored = useTimelineStore.getState();
    expect(restored.clips.find((c) => c.id === "clip-a")).toMatchObject({
      startTime: 0,
      trimIn: 0,
      duration: 10,
    });
    expect(restored.clips.find((c) => c.id === "clip-b")).toMatchObject({
      startTime: 10,
    });
  });

  it("deleteLeftAtPlayhead closes the space to the closest earlier clip on the same track", () => {
    useTimelineStore.setState({
      clips: [
        makeClip({ id: "left", startTime: 0, duration: 2, trimIn: 0, trimOut: 2 }),
        makeClip({ id: "target", startTime: 3, duration: 10, trimIn: 0, trimOut: 10 }),
        makeClip({ id: "after", startTime: 13, duration: 4, trimIn: 0, trimOut: 4 }),
      ],
    });
    getPlaybackClock().setDuration(30);
    getPlaybackClock().seek(6);

    const results = EditingActions.deleteLeftAtPlayhead();
    expect(results).toEqual([{ success: true, clipId: "target" }]);

    const state = useTimelineStore.getState();
    expect(state.clips.find((c) => c.id === "left")).toMatchObject({ startTime: 0, duration: 2 });
    expect(state.clips.find((c) => c.id === "target")).toMatchObject({
      startTime: 2,
      trimIn: 3,
      duration: 7,
    });
    expect(state.clips.find((c) => c.id === "after")).toMatchObject({ startTime: 9 });
    expect(getPlaybackClock().time).toBeCloseTo(2, 3);
  });
});
