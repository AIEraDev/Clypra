/**
 * E3 — Audio keyframe right-click delete must be undoable.
 *
 * Regression for the audit S6 finding: the keyframe diamond's onContextMenu
 * handler called `removeAudioKeyframe` directly (AudioEnvelopeEditor.tsx:~484),
 * mutating the timeline store with no history entry, so the delete could never
 * be undone. This suite drives the real component against the real timeline
 * and history stores and asserts undo restores the removed keyframe.
 */
import React from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AudioEnvelopeEditor } from "../AudioEnvelopeEditor";
import { useTimelineStore } from "@/store/timelineStore";
import { useHistoryStore } from "@/store/historyStore";
import { useUIStore } from "@/store/uiStore";
import type { Clip } from "@/types";

const track = {
  id: "track-v1",
  type: "video" as const,
  name: "Video 1",
  muted: false,
  locked: false,
  visible: true,
  height: 68,
};

function clipWithKeyframes(): Clip {
  return {
    id: "clip-1",
    trackId: "track-v1",
    mediaId: "asset-1",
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
    volume: 1,
    kind: "video",
    volumeKeyframes: [
      { id: "akf-1", time: 2, gain: 0.8, easing: "linear" },
      { id: "akf-2", time: 6, gain: 0.5, easing: "linear" },
    ],
  } as unknown as Clip;
}

function storeClip(): Clip | undefined {
  return useTimelineStore.getState().clips.find((c) => c.id === "clip-1");
}

describe("AudioEnvelopeEditor keyframe delete undo", () => {
  beforeEach(() => {
    useHistoryStore.getState().clear();
    useTimelineStore.setState({
      tracks: [track],
      clips: [clipWithKeyframes()],
      gaps: [],
      transitions: [],
      mainVideoTrackId: "track-v1",
      epoch: 0,
      zoomLevel: 1,
      scrollLeft: 0,
      viewportWidth: 1200,
      pixelsPerSecond: 100,
      rippleEditEnabled: false,
      snapEnabled: true,
      snapGuides: [],
    } as never);
    useUIStore.setState({
      selectedClipIds: ["clip-1"],
      selectedGapId: null,
      selectedTrackId: null,
    } as never);
  });

  afterEach(() => {
    cleanup();
  });

  it("removes the keyframe on right-click and restores it on undo", () => {
    render(
      <AudioEnvelopeEditor
        clip={clipWithKeyframes()}
        clipWidthPx={400}
        pixelsPerSecond={40}
      />,
    );

    const keyframesOnScreen = screen.getAllByTitle(/Right-click to remove/);
    expect(keyframesOnScreen.length).toBe(2);
    // Delete the first keyframe (akf-1 at 2s).
    const keyframe = keyframesOnScreen[0];
    expect(keyframe).toBeInTheDocument();

    // Sanity: two keyframes are live in the store before the delete.
    expect(storeClip()?.volumeKeyframes?.map((kf) => kf.id)).toEqual([
      "akf-1",
      "akf-2",
    ]);

    fireEvent.contextMenu(keyframe);

    // The keyframe was removed...
    expect(storeClip()?.volumeKeyframes?.map((kf) => kf.id)).toEqual(["akf-2"]);

    // ...and history can undo the removal.
    expect(useHistoryStore.getState().state.canUndo).toBe(true);
    useHistoryStore.getState().undo();
    expect(storeClip()?.volumeKeyframes?.map((kf) => kf.id)).toEqual([
      "akf-1",
      "akf-2",
    ]);
  });
});
