import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useKeyboardShortcuts } from "../useKeyboardShortcuts";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";
import { useSettingsStore } from "@/store/settingsStore";
import * as PlaybackClockModule from "@/hooks/usePlaybackClock";

describe("useKeyboardShortcuts - J/K/L Shuttle Transport", () => {
  let mockPlay: ReturnType<typeof vi.fn>;
  let mockPause: ReturnType<typeof vi.fn>;
  let mockSetSpeed: ReturnType<typeof vi.fn>;
  let mockSeek: ReturnType<typeof vi.fn>;
  let mockTogglePlayback: ReturnType<typeof vi.fn>;
  let mockClock: {
    state: "playing" | "paused" | "stopped";
    speed: number;
    time: number;
    duration: number;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);

    mockPlay = vi.fn(() => {
      mockClock.state = "playing";
    });
    mockPause = vi.fn(() => {
      mockClock.state = "paused";
    });
    mockSetSpeed = vi.fn((speed: number) => {
      mockClock.speed = speed;
    });
    mockSeek = vi.fn((time: number) => {
      mockClock.time = time;
    });
    mockTogglePlayback = vi.fn();

    mockClock = {
      state: "paused",
      speed: 1.0,
      time: 10.0,
      duration: 100.0,
    };

    vi.spyOn(PlaybackClockModule, "useTransportControls").mockReturnValue({
      play: mockPlay,
      pause: mockPause,
      setSpeed: mockSetSpeed,
      seek: mockSeek,
      stop: vi.fn(),
      togglePlayback: mockTogglePlayback,
      beginScrub: vi.fn(),
      updateScrub: vi.fn(),
      endScrub: vi.fn(),
      setActiveContext: vi.fn(),
    } as any);

    vi.spyOn(PlaybackClockModule, "getPlaybackClock").mockReturnValue(mockClock as any);
    useUIStore.setState({
      previewMode: "program",
      showAccountModal: false,
      showSettingsModal: false,
      showExportModal: false,
      showNewProjectModal: false,
      showTransferModal: false,
      pasteAttributesDialogOpen: false,
      activeOverlayIds: [],
    });
    useProjectStore.setState({ project: { id: "p1", name: "Test", frameRate: 30, duration: 100 } as any });
    useSettingsStore.setState({ experimentalFlags: {} });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("pressing L while paused sets speed to 1x and starts playback", () => {
    renderHook(() => useKeyboardShortcuts());

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", bubbles: true }));

    expect(mockSetSpeed).toHaveBeenCalledWith(1.0);
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });

  it("keeps the global keyboard listener attached across transport-time updates", () => {
    const addKeydown = vi.spyOn(window, "addEventListener");
    const removeKeydown = vi.spyOn(window, "removeEventListener");
    const snapshotSpy = vi
      .spyOn(PlaybackClockModule, "useTransportSnapshot")
      .mockReturnValue({
        time: 10,
        state: "paused",
        duration: 100,
        speed: 1,
        contextType: "program",
      });

    const rendered = renderHook(() => useKeyboardShortcuts());
    const addedAfterMount = addKeydown.mock.calls.filter(([type]) => type === "keydown").length;
    const removedAfterMount = removeKeydown.mock.calls.filter(([type]) => type === "keydown").length;

    snapshotSpy.mockReturnValue({
      time: 10.05,
      state: "paused",
      duration: 100,
      speed: 1,
      contextType: "program",
    });
    rendered.rerender();

    expect(addKeydown.mock.calls.filter(([type]) => type === "keydown").length).toBe(addedAfterMount);
    expect(removeKeydown.mock.calls.filter(([type]) => type === "keydown").length).toBe(removedAfterMount);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true }));
    expect(mockTogglePlayback).toHaveBeenCalledTimes(1);
  });

  it("treats a key-only Space event as play/pause and never as a seek", () => {
    renderHook(() => useKeyboardShortcuts());

    window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));

    expect(mockTogglePlayback).toHaveBeenCalledTimes(1);
    expect(mockSeek).not.toHaveBeenCalled();
  });

  it("pressing L while playing accelerates from 1x to 2x, then 4x", () => {
    mockClock.state = "playing";
    mockClock.speed = 1.0;
    renderHook(() => useKeyboardShortcuts());

    // First L press -> 2x
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", bubbles: true }));
    expect(mockSetSpeed).toHaveBeenCalledWith(2.0);

    // Second L press -> 4x
    mockClock.speed = 2.0;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", bubbles: true }));
    expect(mockSetSpeed).toHaveBeenCalledWith(4.0);
  });

  it("pressing K pauses playback and resets speed to 1x", () => {
    mockClock.state = "playing";
    mockClock.speed = 4.0;
    renderHook(() => useKeyboardShortcuts());

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", bubbles: true }));

    expect(mockPause).toHaveBeenCalledTimes(1);
    expect(mockSetSpeed).toHaveBeenCalledWith(1.0);
  });

  it("pressing J while playing decelerates: 4x -> 2x -> 1x -> pause", () => {
    mockClock.state = "playing";
    mockClock.speed = 4.0;
    renderHook(() => useKeyboardShortcuts());

    // J at 4x -> 2x
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
    expect(mockSetSpeed).toHaveBeenCalledWith(2.0);

    // J at 2x -> 1x
    mockClock.speed = 2.0;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
    expect(mockSetSpeed).toHaveBeenCalledWith(1.0);

    // J at 1x -> pause + reset
    mockClock.speed = 1.0;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
    expect(mockPause).toHaveBeenCalledTimes(1);
    expect(mockSetSpeed).toHaveBeenCalledWith(1.0);
  });

  it("pressing J while paused starts reverse shuttle (-1x -> -2x -> -4x) when reversePlayback is enabled", () => {
    mockClock.state = "paused";
    mockClock.time = 10.0;
    renderHook(() => useKeyboardShortcuts());

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
    expect(mockSetSpeed).toHaveBeenCalledWith(-1.0);
    expect(mockPlay).toHaveBeenCalledTimes(1);

    mockClock.state = "playing";
    mockClock.speed = -1.0;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
    expect(mockSetSpeed).toHaveBeenCalledWith(-2.0);

    mockClock.speed = -2.0;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));
    expect(mockSetSpeed).toHaveBeenCalledWith(-4.0);
  });

  it("pressing J while paused steps backward 1 frame when reversePlayback flag is off", () => {
    useSettingsStore.getState().setExperimentalFlag("reversePlayback", false);
    mockClock.state = "paused";
    mockClock.time = 10.0;
    renderHook(() => useKeyboardShortcuts());

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));

    expect(mockSeek).toHaveBeenCalledWith(
      expect.closeTo(10.0 - 1 / 30, 4),
      expect.objectContaining({ mode: "frameStep" })
    );
  });

  it("holding K and pressing L jogs forward 1 frame", () => {
    mockClock.state = "paused";
    mockClock.time = 10.0;
    renderHook(() => useKeyboardShortcuts());

    // Press down K
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", bubbles: true }));
    // Press L while K is down
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", bubbles: true }));

    expect(mockSeek).toHaveBeenCalledWith(
      expect.closeTo(10.0 + 1 / 30, 4),
      expect.objectContaining({ mode: "frameStep" })
    );
  });

  it("holding K and pressing J jogs backward 1 frame", () => {
    mockClock.state = "paused";
    mockClock.time = 10.0;
    renderHook(() => useKeyboardShortcuts());

    // Press down K
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", bubbles: true }));
    // Press J while K is down
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", bubbles: true }));

    expect(mockSeek).toHaveBeenCalledWith(
      expect.closeTo(10.0 - 1 / 30, 4),
      expect.objectContaining({ mode: "frameStep" })
    );
  });

  it("does not trigger J/K/L shuttle when typing in input", () => {
    renderHook(() => useKeyboardShortcuts());

    const input = document.createElement("input");
    document.body.appendChild(input);

    const event = new KeyboardEvent("keydown", { key: "l", code: "KeyL", bubbles: true });
    Object.defineProperty(event, "target", { value: input });
    window.dispatchEvent(event);

    expect(mockPlay).not.toHaveBeenCalled();
    expect(mockSetSpeed).not.toHaveBeenCalled();

    document.body.removeChild(input);
  });

  it("does not trigger J/K/L shuttle when Cmd/Ctrl modifier is held", () => {
    renderHook(() => useKeyboardShortcuts());

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", metaKey: true, bubbles: true }));
    expect(mockSetSpeed).not.toHaveBeenCalled();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "l", code: "KeyL", ctrlKey: true, bubbles: true }));
    expect(mockPlay).not.toHaveBeenCalled();
  });
});
