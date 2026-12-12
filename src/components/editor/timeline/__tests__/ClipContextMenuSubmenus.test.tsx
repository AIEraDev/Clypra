/**
 * Slice 5 — Submenu structure for Speed and Audio groups.
 *
 * Written BEFORE the submenu implementation so the first run is red.
 * After the implementation the tests must be green.
 *
 * Uses the same real-store + setState pattern as ClipContextMenu.test.tsx.
 */
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ClipContextMenu } from "../ClipContextMenu";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { clipboardService } from "@/core/clipboard/clipboardService";

vi.mock("@/lib/toast", () => ({
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/hooks/usePlaybackClock", () => ({
  getPlaybackClock: () => ({
    time: 0,
    subscribe: vi.fn(() => () => undefined),
  }),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

const VIDEO_CLIP = {
  id: "clip-v1",
  kind: "video",
  trackId: "track-v1",
  mediaId: "media-1",
  startTime: 0,
  duration: 5,
  trimIn: 0,
  trimOut: 5,
  name: "Video",
  path: "/video.mp4",
  muted: false,
  volume: 1,
  speed: 1,
  locked: false,
  offsetTime: 0,
  originalDuration: 5,
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  opacity: 1,
  rotation: 0,
} as any;

describe("ClipContextMenu submenu structure", () => {
  beforeEach(() => {
    clipboardService.clear();
    useTimelineStore.setState({
      tracks: [
        {
          id: "track-v1",
          type: "video",
          name: "V1",
          muted: false,
          locked: false,
          visible: true,
          height: 68,
        },
      ],
      clips: [VIDEO_CLIP],
    });
    useUIStore.setState({ selectedClipIds: ["clip-v1"] });
  });

  it("renders a Speed submenu trigger instead of flat speed items", () => {
    render(
      <ClipContextMenu
        clickedClipId="clip-v1"
        clickedTrackId="track-v1"
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    // Submenu trigger must be present
    expect(screen.getByTestId("submenu-trigger-speed")).toBeTruthy();
    // Flat items must NOT be in the main menu
    expect(screen.queryByText("Set Speed 0.5×")).toBeNull();
    expect(screen.queryByText("Reset Speed (1×)")).toBeNull();
    expect(screen.queryByText("Set Speed 2×")).toBeNull();
  });

  it("opens the Speed submenu on hover and shows all three speed items", () => {
    render(
      <ClipContextMenu
        clickedClipId="clip-v1"
        clickedTrackId="track-v1"
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.mouseEnter(screen.getByTestId("submenu-trigger-speed"));
    expect(screen.getByText("Set Speed 0.5×")).toBeTruthy();
    expect(screen.getByText("Reset Speed (1×)")).toBeTruthy();
    expect(screen.getByText("Set Speed 2×")).toBeTruthy();
  });

  it("renders an Audio submenu trigger for video clips", () => {
    render(
      <ClipContextMenu
        clickedClipId="clip-v1"
        clickedTrackId="track-v1"
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("submenu-trigger-audio")).toBeTruthy();
    // Audio items hidden until opened
    expect(screen.queryByText("Mute / Unmute")).toBeNull();
    expect(screen.queryByText("Reset Volume to 100%")).toBeNull();
    expect(screen.queryByText("Detach Audio")).toBeNull();
  });

  it("opens the Audio submenu on hover and shows audio items", () => {
    render(
      <ClipContextMenu
        clickedClipId="clip-v1"
        clickedTrackId="track-v1"
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    fireEvent.mouseEnter(screen.getByTestId("submenu-trigger-audio"));
    expect(screen.getByText("Mute / Unmute")).toBeTruthy();
    expect(screen.getByText("Reset Volume to 100%")).toBeTruthy();
    expect(screen.getByText("Detach Audio")).toBeTruthy();
  });
});
