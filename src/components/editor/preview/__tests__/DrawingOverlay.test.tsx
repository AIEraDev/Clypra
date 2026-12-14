import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DrawingOverlay } from "../DrawingOverlay";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";

vi.mock("@/core/playback/PlaybackClock", () => ({
  getPlaybackClock: () => ({
    time: 1.0,
    state: "paused",
    pause: vi.fn(),
  }),
}));

vi.mock("@/core/runtime/nativeSurfaceLifecycle", () => ({
  hideNativeSurfaceWhenIdle: vi.fn(async () => {}),
}));

describe("DrawingOverlay", () => {
  beforeEach(() => {
    useHistoryStore.getState().clear();
    useProjectStore.setState({
      project: {
        id: "p1",
        name: "P1",
        canvasWidth: 1920,
        canvasHeight: 1080,
        fps: 30,
        duration: 20,
        mediaAssets: [],
      } as any,
    });
    useTimelineStore.setState({
      tracks: [
        {
          id: "track-1",
          type: "video",
          name: "Video 1",
          muted: false,
          locked: false,
          visible: true,
          volume: 1,
          height: 64,
        },
      ],
      clips: [],
      transitions: [],
      mainVideoTrackId: "track-1",
    });
    useUIStore.setState({
      drawingMode: true,
      selectedClipIds: [],
      activeOverlayIds: [],
    });
  });

  it("draws a stroke onto a new drawing clip and supports undo/redo and eraser", () => {
    render(<DrawingOverlay displayWidth={640} displayHeight={360} />);

    const canvas = screen.getByTestId(
      "program-preview-drawing-canvas",
    ) as HTMLCanvasElement;
    canvas.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 640,
        height: 360,
        right: 640,
        bottom: 360,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    canvas.hasPointerCapture = vi.fn(() => false);

    // Draw stroke 1
    fireEvent.pointerDown(canvas, { button: 0, clientX: 64, clientY: 180, pointerId: 1 });
    fireEvent.pointerMove(canvas, { clientX: 320, clientY: 180, pointerId: 1 });
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    let clips = useTimelineStore.getState().clips;
    expect(clips).toHaveLength(1);
    expect(clips[0].kind).toBe("drawing");
    expect(clips[0].startTime).toBe(1.0);
    expect(clips[0].duration).toBe(5);
    expect(clips[0].drawingStrokes).toHaveLength(1);

    // Draw stroke 2 on the same drawing clip
    fireEvent.pointerDown(canvas, { button: 0, clientX: 100, clientY: 90, pointerId: 2 });
    fireEvent.pointerUp(canvas, { pointerId: 2 });
    expect(useTimelineStore.getState().clips[0].drawingStrokes).toHaveLength(2);

    // Undo removes stroke 2; Redo restores it
    fireEvent.click(screen.getByRole("button", { name: /^Undo$/i }));
    expect(useTimelineStore.getState().clips[0].drawingStrokes).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^Redo$/i }));
    expect(useTimelineStore.getState().clips[0].drawingStrokes).toHaveLength(2);

    // Switch to Eraser and erase stroke 1
    fireEvent.click(screen.getByRole("button", { name: /^Eraser$/i }));
    fireEvent.pointerDown(canvas, { button: 0, clientX: 160, clientY: 180, pointerId: 3 });
    fireEvent.pointerUp(canvas, { pointerId: 3 });
    expect(useTimelineStore.getState().clips[0].drawingStrokes).toHaveLength(1);

    // Done exits drawing mode
    fireEvent.click(screen.getByRole("button", { name: /^Done$/i }));
    expect(useUIStore.getState().drawingMode).toBe(false);
  });
});
