import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SourcePreview } from "../SourcePreview";
import { PreviewTransport } from "../PreviewTransport";
import { PlaybackSpeedSelector } from "../PlaybackSpeedSelector";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";
import { SourcePlaybackContext } from "@/core/playback/SourcePlaybackContext";
import React, { useState } from "react";

const mockSourceCtx = new SourcePlaybackContext();

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (value: string) => value,
}));

vi.mock("@/core/runtime/ProjectSession", () => ({
  getActiveSessionOrNull: () => ({
    sourceContext: mockSourceCtx,
    transportAuthority: {
      setActiveContext: vi.fn(),
    },
  }),
}));

vi.mock("@/core/runtime/nativeSurfaceLifecycle", () => ({
  hideNativeSurfaceWhenIdle: vi.fn(() => Promise.resolve()),
}));

describe("SourcePreview playback speed", () => {
  beforeEach(() => {
    mockSourceCtx.setMediaElement(null);
    mockSourceCtx.setSpeed(1);

    useProjectStore.setState({
      project: {
        id: "proj-1",
        name: "Test Project",
        createdAt: 0,
        updatedAt: 0,
        aspectRatio: "16:9",
        canvasWidth: 1920,
        canvasHeight: 1080,
        frameRate: 30,
        duration: 60,
      },
      mediaAssets: [],
      recentProjects: [],
    });
  });

  it("renders speed selector with 0.5x, 1.0x, 1.5x, 2x, 3x options for video preview and updates video playbackRate", () => {
    useUIStore.setState({
      previewMode: "source",
      sourceAsset: {
        id: "vid-1",
        name: "clip.mp4",
        type: "video",
        path: "/videos/clip.mp4",
        duration: 120,
        size: 4096,
      },
      sourceInPoint: null,
      sourceOutPoint: null,
    });

    const { container } = render(<SourcePreview />);
    const videoEl = container.querySelector("video") as HTMLVideoElement;
    expect(videoEl).toBeTruthy();
    expect(videoEl.playbackRate).toBe(1);

    const speedButton = screen.getByTitle("Playback speed");
    expect(speedButton).toHaveTextContent("1.0x");

    fireEvent.click(speedButton);
    const options = screen.getAllByRole("option").map((el) => el.textContent?.trim());
    expect(options).toEqual(["0.5x", "1.0x", "1.5x", "2x", "3x"]);

    fireEvent.click(screen.getByRole("option", { name: "3x" }));
    expect(speedButton).toHaveTextContent("3x");
    expect(videoEl.playbackRate).toBe(3);

    fireEvent.click(speedButton);
    fireEvent.click(screen.getByRole("option", { name: "0.5x" }));
    expect(speedButton).toHaveTextContent("0.5x");
    expect(videoEl.playbackRate).toBe(0.5);
  });

  it("updates audio playbackRate when speed is changed in audio source preview", () => {
    useUIStore.setState({
      previewMode: "source",
      sourceAsset: {
        id: "aud-1",
        name: "track.mp3",
        type: "audio",
        path: "/audio/track.mp3",
        duration: 60,
        size: 2048,
      },
      sourceInPoint: null,
      sourceOutPoint: null,
    });

    const { container } = render(<SourcePreview />);
    const audioEl = container.querySelector("audio") as HTMLAudioElement;
    expect(audioEl).toBeTruthy();

    fireEvent.click(screen.getByTitle("Playback speed"));
    fireEvent.click(screen.getByRole("option", { name: "1.5x" }));

    expect(screen.getByTitle("Playback speed")).toHaveTextContent("1.5x");
    expect(audioEl.playbackRate).toBe(1.5);
  });

  it("does not render speed selector for still image preview", () => {
    useUIStore.setState({
      previewMode: "source",
      sourceAsset: {
        id: "img-1",
        name: "photo.png",
        type: "image",
        path: "/images/photo.png",
        duration: 0,
        size: 1024,
      },
      sourceInPoint: null,
      sourceOutPoint: null,
    });

    render(<SourcePreview />);
    expect(screen.queryByTitle("Playback speed")).not.toBeInTheDocument();
  });

  it("keeps leftActions visible at all widths when alwaysShowLeftActions is set on PreviewTransport", () => {
    const Wrapper = () => {
      const [speed, setSpeed] = useState(1);
      const [open, setOpen] = useState(false);
      return (
        <PreviewTransport
          currentTime={0}
          duration={10}
          isPlaying={false}
          onPlayPause={vi.fn()}
          onSeek={vi.fn()}
          formatTime={(s) => `00:0${Math.floor(s)}`}
          alwaysShowLeftActions
          leftActions={
            <PlaybackSpeedSelector
              playbackSpeed={speed}
              speedMenuOpen={open}
              setSpeedMenuOpen={setOpen}
              setSpeed={setSpeed}
              speeds={[0.5, 1, 1.5, 2, 3]}
              formatSpeed={(s) => (s === 1 ? "1.0x" : `${s}x`)}
            />
          }
        />
      );
    };

    render(<Wrapper />);
    const speedButton = screen.getByTitle("Playback speed");
    expect(speedButton.closest(".hidden")).toBeNull();
  });
});
