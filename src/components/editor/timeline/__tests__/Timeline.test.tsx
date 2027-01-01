import React from "react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Timeline } from "../Timeline";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import {
  TIMELINE_CLIP_START_OFFSET_PX,
  timelineTimeToPixel,
} from "@/lib/timeline/timelineViewport";

const seekMock = vi.fn();
const setDurationMock = vi.fn();
const trackPropsSpy = vi.fn();
const mockRuntimeRef = { current: null as any };

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn().mockResolvedValue(() => undefined),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((value: string) => value),
}));

vi.mock("@/hooks/usePlaybackClock", () => ({
  usePlaybackClock: () => ({
    time: 0,
    duration: 20,
    state: "stopped",
    speed: 1,
    frameRate: 30,
  }),
  usePlaybackStatus: () => ({
    isPlaying: false,
    duration: 20,
    state: "stopped",
  }),
  getPlaybackClock: () => ({
    time: 0,
    duration: 20,
    state: "stopped",
    speed: 1,
    frameRate: 30,
    getState: () => ({
      time: 0,
      duration: 20,
      state: "stopped",
      speed: 1,
      frameRate: 30,
    }),
    subscribe: () => () => {},
  }),
  usePlaybackControls: () => ({
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    seek: seekMock,
    setSpeed: vi.fn(),
    setDuration: setDurationMock,
    setFrameRate: vi.fn(),
  }),
  useTransport: () => null,
  useTransportControls: () => ({
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    seek: seekMock,
    setSpeed: vi.fn(),
    setActiveContext: vi.fn(),
  }),
  useTransportSnapshot: () => ({
    time: 0,
    state: "stopped",
    duration: 20,
    speed: 1,
    contextType: null,
  }),
}));


vi.mock("@/hooks/useRenderRuntime", () => ({
  useRenderRuntime: () => mockRuntimeRef.current,
}));

vi.mock("../TimelineToolbar", () => ({
  TimelineToolbar: () => <div>Toolbar</div>,
}));

vi.mock("../TimelineRuler", () => ({
  TimelineRuler: () => <div data-testid="timeline-ruler">Ruler</div>,
}));

vi.mock("../TrackLabel", () => ({
  TrackLabel: (props: any) => <div data-track-label="true">TrackLabel-{props.track.id}</div>,
}));

vi.mock("../Track", () => ({
  Track: (props: any) => {
    trackPropsSpy(props);
    return (
      <div data-timeline-interactive="true" data-track-id={props.track.id} style={{ height: `${props.track.height}px` }}>
        Interactive Clip
        {(props.clips ?? []).map((clip: any) => (
          <div key={clip.id} data-clip-id={clip.id} data-testid={`mock-clip-${clip.id}`} />
        ))}
      </div>
    );
  },
}));

vi.mock("../Playhead", () => ({
  Playhead: () => <div data-timeline-interactive="true">Playhead</div>,
}));

vi.mock("../GhostTrack", () => ({
  GhostTrack: () => null,
}));

vi.mock("../EmptyTimelineDropZone", () => ({
  EmptyTimelineDropZone: () => null,
}));

vi.mock("react-dnd", () => ({
  useDragLayer: () => ({ isDragging: false }),
}));

describe("Timeline click behavior", () => {
  beforeEach(() => {
    seekMock.mockClear();
    setDurationMock.mockClear();
    trackPropsSpy.mockClear();
    useUIStore.setState({ selectedClipIds: [] });
    useTimelineStore.setState({
      tracks: [{ id: "track-1", type: "video", name: "Video 1", muted: false, locked: false, visible: true, height: 68 }],
      clips: [],
      zoomLevel: 1,
      scrollLeft: 0,
      pixelsPerSecond: 100,
    });
    useProjectStore.setState({ project: null, mediaAssets: [], recentProjects: [] });
  });

  it("seeks when clicking empty timeline area", () => {
    const { container } = render(<Timeline />);
    const scroller = container.querySelector("#timeline-tracks-container") as HTMLDivElement;
    expect(scroller).toBeTruthy();

    Object.defineProperty(scroller, "scrollLeft", { value: 50, configurable: true });
    scroller.getBoundingClientRect = () =>
      ({
        left: 10,
        top: 0,
        right: 500,
        bottom: 100,
        width: 490,
        height: 100,
        x: 10,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    fireEvent.click(scroller, { clientX: 210, clientY: 20 });
    const expectedSnappedTime =
      Math.round(((250 - TIMELINE_CLIP_START_OFFSET_PX) / 100) * 30) / 30;
    expect(seekMock).toHaveBeenCalledWith(
      expect.closeTo(expectedSnappedTime, 6),
      expect.objectContaining({ source: "timeline-click-seek" })
    );
  });

  it("does not seek when clicking interactive timeline elements", () => {
    useTimelineStore.setState({
      clips: [
        { id: "c1", trackId: "track-1", mediaId: "m1", startTime: 0, duration: 3, trimIn: 0, trimOut: 3, x: 0, y: 0, width: 100, height: 100, opacity: 1, rotation: 0 },
      ],
    });
    render(<Timeline />);

    fireEvent.click(screen.getByText("Interactive Clip"));
    fireEvent.click(screen.getByText("Playhead"));

    expect(seekMock).not.toHaveBeenCalled();
  });

  it("starts marquee selection from the visible empty lane area beyond zoomed-out content", () => {
    useTimelineStore.setState({
      tracks: [{ id: "track-1", type: "video", name: "Video 1", muted: false, locked: false, visible: true, height: 68 }],
      clips: [
        {
          id: "c1",
          trackId: "track-1",
          mediaId: "m1",
          startTime: 0,
          duration: 3,
          trimIn: 0,
          trimOut: 3,
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          opacity: 1,
          rotation: 0,
        },
      ],
      pixelsPerSecond: 12,
    });
    const { container } = render(<Timeline />);
    const scroller = container.querySelector("#timeline-tracks-container") as HTMLDivElement;
    const clip = screen.getByTestId("mock-clip-c1");
    scroller.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 1200,
        bottom: 500,
        width: 1200,
        height: 500,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    clip.getBoundingClientRect = () =>
      ({
        left: 450,
        top: 80,
        right: 550,
        bottom: 125,
        width: 100,
        height: 45,
        x: 450,
        y: 80,
        toJSON: () => ({}),
      }) as DOMRect;
    scroller.setPointerCapture = vi.fn();
    scroller.hasPointerCapture = vi.fn(() => true);
    scroller.releasePointerCapture = vi.fn();

    fireEvent.pointerDown(scroller, {
      button: 0,
      pointerId: 31,
      clientX: 900,
      clientY: 200,
    });
    fireEvent.pointerMove(scroller, {
      pointerId: 31,
      clientX: 440,
      clientY: 70,
    });

    expect(screen.getByTestId("timeline-selection-marquee")).toBeInTheDocument();
    expect(useUIStore.getState().selectedClipIds).toEqual(["c1"]);

    fireEvent.pointerUp(scroller, {
      pointerId: 31,
      clientX: 440,
      clientY: 70,
    });
    expect(useUIStore.getState().selectedClipIds).toEqual(["c1"]);
  });

  it("reveals a clip selected from the program preview", () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    useTimelineStore.setState({
      tracks: [{ id: "track-1", type: "video", name: "Video 1", muted: false, locked: false, visible: true, height: 68 }],
      clips: [
        {
          id: "far-clip",
          kind: "video",
          trackId: "track-1",
          mediaId: "m1",
          startTime: 8,
          duration: 3,
          trimIn: 0,
          trimOut: 3,
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          opacity: 1,
          rotation: 0,
        },
      ],
      scrollLeft: 0,
      pixelsPerSecond: 100,
    });

    const { container } = render(<Timeline />);
    const scroller = container.querySelector("#timeline-tracks-container") as HTMLDivElement;
    const clip = screen.getByTestId("mock-clip-far-clip");

    Object.defineProperty(scroller, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: 1200, configurable: true });
    Object.defineProperty(scroller, "scrollLeft", { value: 0, writable: true, configurable: true });
    scroller.getBoundingClientRect = () => ({
      left: 0,
      right: 400,
      top: 0,
      bottom: 120,
      width: 400,
      height: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
    clip.getBoundingClientRect = () => ({
      left: 500,
      right: 600,
      top: 30,
      bottom: 80,
      width: 100,
      height: 50,
      x: 500,
      y: 30,
      toJSON: () => ({}),
    }) as DOMRect;

    act(() => {
      useUIStore.getState().selectClip("far-clip");
    });

    expect(scroller.scrollLeft).toBeGreaterThan(0);
    expect(useTimelineStore.getState().scrollLeft).toBeGreaterThan(0);
    vi.unstubAllGlobals();
  });

  it("does not jump timeline scroll when selecting a clip whose end is currently visible", () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    useTimelineStore.setState({
      tracks: [{ id: "track-1", type: "video", name: "Video 1", muted: false, locked: false, visible: true, height: 68 }],
      clips: [
        {
          id: "long-clip",
          kind: "video",
          trackId: "track-1",
          mediaId: "m1",
          startTime: 0,
          duration: 30,
          trimIn: 0,
          trimOut: 30,
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          opacity: 1,
          rotation: 0,
        },
      ],
      scrollLeft: 800,
      pixelsPerSecond: 50,
    });

    const { container } = render(<Timeline />);
    const scroller = container.querySelector("#timeline-tracks-container") as HTMLDivElement;
    const clip = screen.getByTestId("mock-clip-long-clip");

    Object.defineProperty(scroller, "clientWidth", { value: 600, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: 2000, configurable: true });
    Object.defineProperty(scroller, "scrollLeft", { value: 800, writable: true, configurable: true });

    // Scroller viewport from left=0 to right=600 (with label column 160px)
    scroller.getBoundingClientRect = () => ({
      left: 0,
      right: 600,
      top: 0,
      bottom: 120,
      width: 600,
      height: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

    // Clip starts at -640 (offscreen left), ends at 400 (visible inside [160, 600])
    clip.getBoundingClientRect = () => ({
      left: -640,
      right: 400,
      top: 30,
      bottom: 80,
      width: 1040,
      height: 50,
      x: -640,
      y: 30,
      toJSON: () => ({}),
    }) as DOMRect;

    act(() => {
      useUIStore.getState().selectClip("long-clip");
    });

    // scrollLeft must NOT have jumped back to 0
    expect(scroller.scrollLeft).toBe(800);
    expect(useTimelineStore.getState().scrollLeft).toBe(800);
    vi.unstubAllGlobals();
  });

  it("does not jump timeline scroll when selecting a clip that spans across the entire viewport", () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    useTimelineStore.setState({
      tracks: [{ id: "track-1", type: "video", name: "Video 1", muted: false, locked: false, visible: true, height: 68 }],
      clips: [
        {
          id: "spanning-clip",
          kind: "video",
          trackId: "track-1",
          mediaId: "m1",
          startTime: 0,
          duration: 60,
          trimIn: 0,
          trimOut: 60,
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          opacity: 1,
          rotation: 0,
        },
      ],
      scrollLeft: 500,
      pixelsPerSecond: 50,
    });

    const { container } = render(<Timeline />);
    const scroller = container.querySelector("#timeline-tracks-container") as HTMLDivElement;
    const clip = screen.getByTestId("mock-clip-spanning-clip");

    Object.defineProperty(scroller, "clientWidth", { value: 600, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: 3000, configurable: true });
    Object.defineProperty(scroller, "scrollLeft", { value: 500, writable: true, configurable: true });

    scroller.getBoundingClientRect = () => ({
      left: 0,
      right: 600,
      top: 0,
      bottom: 120,
      width: 600,
      height: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

    // Clip starts at -340 (left of viewport), ends at 1200 (right of viewport)
    clip.getBoundingClientRect = () => ({
      left: -340,
      right: 1200,
      top: 30,
      bottom: 80,
      width: 1540,
      height: 50,
      x: -340,
      y: 30,
      toJSON: () => ({}),
    }) as DOMRect;

    act(() => {
      useUIStore.getState().selectClip("spanning-clip");
    });

    expect(scroller.scrollLeft).toBe(500);
    expect(useTimelineStore.getState().scrollLeft).toBe(500);
    vi.unstubAllGlobals();
  });

  it("keeps a video inserted above the main track classified as B-roll", () => {
    useTimelineStore.setState({
      mainVideoTrackId: "track-main",
      tracks: [
        { id: "track-overlay", type: "video", name: "Overlay", muted: false, locked: false, visible: true, height: 68 },
        { id: "track-main", type: "video", name: "Main", muted: false, locked: false, visible: true, height: 68 },
      ],
      clips: [
        { id: "overlay-clip", trackId: "track-overlay", mediaId: "m-overlay", startTime: 0, duration: 1, trimIn: 0, trimOut: 1, x: 0, y: 0, width: 100, height: 100, opacity: 1, rotation: 0 },
        { id: "main-clip", trackId: "track-main", mediaId: "m-main", startTime: 0, duration: 1, trimIn: 0, trimOut: 1, x: 0, y: 0, width: 100, height: 100, opacity: 1, rotation: 0 },
      ],
    });

    render(<Timeline />);

    const overlayProps = trackPropsSpy.mock.calls.map((call) => call[0]).find((props) => props.track.id === "track-overlay");
    const mainProps = trackPropsSpy.mock.calls.map((call) => call[0]).find((props) => props.track.id === "track-main");

    expect(overlayProps.visualSpec).toMatchObject({ role: "b-roll", height: 60 });
    expect(overlayProps.track.height).toBe(60);
    expect(mainProps.visualSpec).toMatchObject({ role: "a-roll", height: 80 });
    expect(mainProps.track.height).toBe(80);
    expect(mainProps.visualSpec.height).toBeGreaterThan(overlayProps.visualSpec.height);
  });
});

describe("Timeline drag interactions", () => {
  beforeEach(() => {
    trackPropsSpy.mockClear();
    useUIStore.setState({ selectedClipIds: [] });
    useTimelineStore.setState({
      tracks: [
        { id: "track-1", type: "video", name: "Video 1", muted: false, locked: false, visible: true, height: 68 },
        { id: "track-2", type: "video", name: "Video 2", muted: false, locked: false, visible: true, height: 68 },
      ],
      mainVideoTrackId: "track-1",
      clips: [
        { id: "c1", trackId: "track-1", mediaId: "m1", startTime: 0, duration: 3, trimIn: 0, trimOut: 3, x: 0, y: 0, width: 100, height: 100, opacity: 1, rotation: 0 },
        { id: "c2", trackId: "track-1", mediaId: "m2", startTime: 3, duration: 2, trimIn: 0, trimOut: 2, x: 0, y: 0, width: 100, height: 100, opacity: 1, rotation: 0 },
      ],
      zoomLevel: 1,
      scrollLeft: 0,
      pixelsPerSecond: 100,
      rippleEditEnabled: false,
    });
    useProjectStore.setState({
      project: null,
      mediaAssets: [
        { id: "m1", name: "v1", path: "/v1.mp4", type: "video", duration: 10, width: 1920, height: 1080, size: 1 },
        { id: "m2", name: "v2", path: "/v2.mp4", type: "video", duration: 10, width: 1920, height: 1080, size: 1 },
      ],
      recentProjects: [],
    });
  });

  it.each(["Delete", "Backspace"].flatMap((key) => [
    { key, selected: ["c1"], remaining: [["c2", 3], ["c3", 5]] },
    { key, selected: ["c1", "c2"], remaining: [["c3", 5]] },
  ]))("removes $selected without rippling on $key", ({ key, selected, remaining }) => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    useHistoryStore.getState().clear();
    useTimelineStore.setState((state) => ({ captionTracks: [], gaps: [], transitions: [],
      clips: [...state.clips, { ...state.clips[1], id: "c3", startTime: 5 }] }));
    useUIStore.setState({ selectedClipIds: selected, selectedGapId: null, selectedTransitionId: null,
      showExportModal: false, showNewProjectModal: false, showSettingsModal: false,
      showTransferModal: false, showAccountModal: false, pasteAttributesDialogOpen: false });
    render(<Timeline />);
    fireEvent.keyDown(window, { key });
    expect(useTimelineStore.getState().clips.map((clip) => [clip.id, clip.startTime])).toEqual(remaining);
    act(() => useHistoryStore.getState().undo());
    expect(useTimelineStore.getState().clips.map((clip) => clip.id).sort()).toEqual(["c1", "c2", "c3"]);
    useHistoryStore.getState().clear();
    focus.mockRestore();
  });

  const setupRects = (container: HTMLElement) => {
    const scroller = container.querySelector("#timeline-tracks-container") as HTMLDivElement;
    Object.defineProperty(scroller, "scrollLeft", { value: 0, writable: true, configurable: true });
    scroller.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 300, width: 1000, height: 300, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const rows = Array.from(container.querySelectorAll("[data-track-id]")) as HTMLElement[];
    rows.forEach((el, i) => {
      el.getBoundingClientRect = () => ({ left: 0, top: i * 68, right: 1000, bottom: i * 68 + 68, width: 1000, height: 68, x: 0, y: i * 68, toJSON: () => ({}) }) as DOMRect;
    });
  };

  it("rejects moving a non-audio clip below the main video track", () => {
    const { container } = render(<Timeline />);
    setupRects(container);
    const firstTrackProps = trackPropsSpy.mock.calls[0][0];

    act(() => {
      firstTrackProps.onClipDragStart("c1", 100, 10);
    });
    act(() => {
      firstTrackProps.onClipDragMove("c1", 0, 0, 400, 80);
    });
    act(() => {
      firstTrackProps.onClipDragEnd("c1");
    });

    const c1 = useTimelineStore.getState().clips.find((c) => c.id === "c1");
    expect(c1?.trackId).toBe("track-1");
  });

  it("drags clip within same track", () => {
    const { container } = render(<Timeline />);
    setupRects(container);
    const firstTrackProps = trackPropsSpy.mock.calls[0][0];

    act(() => {
      firstTrackProps.onClipDragStart("c1", 100, 10);
      firstTrackProps.onClipDragMove("c1", 0, 0, 700, 20);
      firstTrackProps.onClipDragEnd("c1");
    });

    const c1 = useTimelineStore.getState().clips.find((c) => c.id === "c1");
    expect(c1?.trackId).toBe("track-1");
    expect((c1?.startTime ?? 0) + c1!.duration).toBeLessThanOrEqual(10);
  });

  it("rejects drag to locked track", () => {
    useTimelineStore.setState((s) => ({
      tracks: s.tracks.map((t) => (t.id === "track-2" ? { ...t, locked: true } : t)),
    }));
    const { container } = render(<Timeline />);
    setupRects(container);
    const firstTrackProps = trackPropsSpy.mock.calls[0][0];

    act(() => {
      firstTrackProps.onClipDragStart("c1", 100, 10);
    });
    act(() => {
      firstTrackProps.onClipDragMove("c1", 0, 0, 400, 80);
    });
    act(() => {
      firstTrackProps.onClipDragEnd("c1");
    });

    const c1 = useTimelineStore.getState().clips.find((c) => c.id === "c1");
    expect(c1?.trackId).toBe("track-1");
  });

  it("cancels drag on ESC and restores original placement", () => {
    const { container } = render(<Timeline />);
    setupRects(container);
    const firstTrackProps = trackPropsSpy.mock.calls[0][0];

    act(() => {
      firstTrackProps.onClipDragStart("c1", 100, 10);
      firstTrackProps.onClipDragMove("c1", 0, 0, 400, 80);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    const c1 = useTimelineStore.getState().clips.find((c) => c.id === "c1");
    expect(c1?.trackId).toBe("track-1");
    expect(c1?.startTime).toBe(0);
  });

  it("drags selected clip group together", () => {
    useTimelineStore.setState({ mainVideoTrackId: "track-2" });
    useUIStore.setState({ selectedClipIds: ["c1", "c2"] });
    const { container } = render(<Timeline />);
    setupRects(container);
    const firstTrackProps = trackPropsSpy.mock.calls[0][0];

    act(() => {
      firstTrackProps.onClipDragStart("c1", 100, 10);
      firstTrackProps.onClipDragMove("c1", 0, 0, 400, 80);
      firstTrackProps.onClipDragEnd("c1");
    });

    const state = useTimelineStore.getState();
    expect(state.clips.find((c) => c.id === "c1")?.trackId).toBe("track-2");
    expect(state.clips.find((c) => c.id === "c2")?.trackId).toBe("track-2");
  });

  it("removes a non-main source track when it becomes empty after drop", () => {
    useTimelineStore.setState({
      mainVideoTrackId: "track-1",
      tracks: [
        { id: "track-1", type: "video", name: "Main", muted: false, locked: false, visible: true, height: 68 },
        { id: "track-2", type: "video", name: "Aux", muted: false, locked: false, visible: true, height: 68 },
      ],
      clips: [{ id: "c2", trackId: "track-2", mediaId: "m2", startTime: 0, duration: 2, trimIn: 0, trimOut: 2, x: 0, y: 0, width: 100, height: 100, opacity: 1, rotation: 0 }],
    });

    const { container } = render(<Timeline />);
    setupRects(container);
    const track2Props = trackPropsSpy.mock.calls.map((c) => c[0]).find((p) => p.track.id === "track-2");
    expect(track2Props).toBeTruthy();

    act(() => {
      track2Props.onClipDragStart("c2", 100, 80);
      track2Props.onClipDragMove("c2", 0, 0, 400, 10); // move to track-1 row
      track2Props.onClipDragEnd("c2");
    });

    const state = useTimelineStore.getState();
    expect(state.clips.find((c) => c.id === "c2")?.trackId).toBe("track-1");
    expect(state.tracks.some((t) => t.id === "track-2")).toBe(false);
  });

  it("allows moving clips freely without main track protection", () => {
    useTimelineStore.setState({
      mainVideoTrackId: "track-1",
      tracks: [
        { id: "track-1", type: "video", name: "Main", muted: false, locked: false, visible: true, height: 68 },
        { id: "track-2", type: "video", name: "Aux", muted: false, locked: false, visible: true, height: 68 },
      ],
      clips: [
        { id: "c1", trackId: "track-1", mediaId: "m1", startTime: 0, duration: 3, trimIn: 0, trimOut: 3, x: 0, y: 0, width: 100, height: 100, opacity: 1, rotation: 0 },
        { id: "c2", trackId: "track-2", mediaId: "m2", startTime: 0, duration: 2, trimIn: 0, trimOut: 2, x: 0, y: 0, width: 100, height: 100, opacity: 1, rotation: 0 },
      ],
    });

    const { container } = render(<Timeline />);
    setupRects(container);
    const track1Props = trackPropsSpy.mock.calls.map((c) => c[0]).find((p) => p.track.id === "track-1");
    expect(track1Props).toBeTruthy();

    // Move clip from main track - should succeed (no protection)
    act(() => {
      track1Props.onClipDragStart("c1", 100, 10);
      track1Props.onClipDragMove("c1", 0, 0, 400, 80); // move to track-2 row
      track1Props.onClipDragEnd("c1");
    });

    // Clip should be movable - no longer blocked by main track protection
    const state = useTimelineStore.getState();
    const clip = state.clips.find((c) => c.id === "c1");
    expect(clip).toBeDefined();
    // Track should still exist (not removed)
    expect(state.tracks.some((t) => t.id === "track-1")).toBe(true);
  });
});

describe("Timeline wheel zoom", () => {
  beforeEach(() => {
    // Coalesced zoom uses requestAnimationFrame; run flush in test harness with re-entrancy guard.
    let isExecutingRaf = false;
    let simulatedTime = 1000;
    const rafQueue: Array<(time: number) => void> = [];
    vi.stubGlobal("requestAnimationFrame", (cb: (time: number) => void) => {
      rafQueue.push(cb);
      if (!isExecutingRaf) {
        isExecutingRaf = true;
        let iterations = 0;
        try {
          while (rafQueue.length > 0 && iterations < 60) {
            iterations++;
            simulatedTime += 16.6;
            const next = rafQueue.shift();
            next?.(simulatedTime);
          }
        } finally {
          isExecutingRaf = false;
        }
      }
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    seekMock.mockClear();
    setDurationMock.mockClear();
    useTimelineStore.setState({
      tracks: [{ id: "track-1", type: "video", name: "Video 1", muted: false, locked: false, visible: true, height: 68 }],
      clips: [],
      zoomLevel: 1,
      scrollLeft: 200,
      pixelsPerSecond: 100,
      rippleEditEnabled: false,
    });
    useProjectStore.setState({ project: null, mediaAssets: [], recentProjects: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("Ctrl+wheel changes pixelsPerSecond and scroll (zoom-to-cursor)", async () => {
    useTimelineStore.setState({
      clips: [
        {
          id: "clip-1",
          kind: "video",
          trackId: "track-1",
          mediaId: "asset-1",
          startTime: 0,
          duration: 20,
          trimIn: 0,
          trimOut: 20,
          x: 0,
          y: 0,
          width: 1920,
          height: 1080,
          opacity: 1,
          rotation: 0,
        } as any,
      ],
      scrollLeft: 200,
      pixelsPerSecond: 100,
      zoomLevel: 1,
    });

    const { container } = render(<Timeline />);
    const scroller = container.querySelector("#timeline-tracks-container") as HTMLDivElement;
    expect(scroller).toBeTruthy();

    Object.defineProperty(scroller, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(scroller, "scrollLeft", { value: 200, writable: true, configurable: true });
    // jsdom does not lay out children; without this the auto-scroll effect clamps scroll to 0.
    Object.defineProperty(scroller, "scrollWidth", { value: 5000, configurable: true });

    scroller.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 800,
        bottom: 400,
        width: 800,
        height: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    await act(async () => {});

    const beforePps = useTimelineStore.getState().pixelsPerSecond;
    // deltaY < 0 → zoom in (increase pps). Zoom handler coalesces to requestAnimationFrame.
    await act(async () => {
      scroller.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: 400,
          clientY: 50,
          deltaY: -120,
          deltaMode: WheelEvent.DOM_DELTA_PIXEL,
          ctrlKey: true,
        }),
      );
    });

    const afterPps = useTimelineStore.getState().pixelsPerSecond;
    expect(afterPps).toBeGreaterThan(beforePps);
    expect(afterPps).toBeLessThanOrEqual(400);

    // Anchor time was (200 + 400) / 100 = 6s; scroll should move to keep ~that time under x=400
    expect(scroller.scrollLeft).toBeGreaterThan(200);
    expect(useTimelineStore.getState().scrollLeft).toBe(scroller.scrollLeft);
  });

  it("Ctrl+wheel anchors to the timeline lane when track labels are visible", async () => {
    useTimelineStore.setState({
      clips: [
        {
          id: "clip-1",
          kind: "video",
          trackId: "track-1",
          mediaId: "asset-1",
          startTime: 0,
          duration: 20,
          trimIn: 0,
          trimOut: 20,
          x: 0,
          y: 0,
          width: 1920,
          height: 1080,
          opacity: 1,
          rotation: 0,
        } as any,
      ],
      scrollLeft: 200,
      pixelsPerSecond: 100,
      zoomLevel: 1,
    });

    const { container } = render(<Timeline />);
    const scroller = container.querySelector("#timeline-tracks-container") as HTMLDivElement;

    Object.defineProperty(scroller, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(scroller, "scrollLeft", { value: 200, writable: true, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: 2160, configurable: true });
    scroller.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 400, width: 800, height: 400, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    await act(async () => {});

    await act(async () => {
      scroller.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: 400,
          clientY: 50,
          deltaY: -120,
          deltaMode: WheelEvent.DOM_DELTA_PIXEL,
          ctrlKey: true,
        }),
      );
    });

    const afterPps = useTimelineStore.getState().pixelsPerSecond;
    const localTimelineX = 400 - 160;
    const anchorTime = (200 + localTimelineX - TIMELINE_CLIP_START_OFFSET_PX) / 100;
    const expected = timelineTimeToPixel(anchorTime, afterPps) - localTimelineX;

    expect(scroller.scrollLeft).toBeCloseTo(expected, 0);
    expect(useTimelineStore.getState().scrollLeft).toBe(scroller.scrollLeft);
  });

  it("notifies render runtime with normalized zoom scale", async () => {
    const runtime = {
      attach: vi.fn(() => vi.fn()),
      notifyZoom: vi.fn(),
    };

    // Set the mock runtime for this test
    mockRuntimeRef.current = runtime;

    useTimelineStore.setState({ pixelsPerSecond: 250, zoomLevel: 2.5 });

    render(<Timeline />);

    await act(async () => {});

    expect(runtime.notifyZoom).toHaveBeenCalledWith(2.5);
    expect(runtime.notifyZoom).not.toHaveBeenCalledWith(250);

    // Reset mock
    mockRuntimeRef.current = null;
  });

  it("plain wheel without Ctrl does not change pixelsPerSecond", async () => {
    render(<Timeline />);
    const el = document.getElementById("timeline-tracks-container") as HTMLDivElement;
    expect(el).toBeTruthy();

    Object.defineProperty(el, "clientWidth", { value: 800, configurable: true });

    await act(async () => {});

    const before = useTimelineStore.getState().pixelsPerSecond;
    el.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: 100,
        clientY: 50,
        deltaY: -500,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        ctrlKey: false,
      }),
    );

    expect(useTimelineStore.getState().pixelsPerSecond).toBe(before);
  });

  it("normalizes DOM_DELTA_LINE wheel delta", async () => {
    render(<Timeline />);
    const el = document.getElementById("timeline-tracks-container") as HTMLDivElement;
    Object.defineProperty(el, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(el, "scrollLeft", { value: 0, writable: true, configurable: true });
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 400, width: 800, height: 400, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;

    await act(async () => {});

    const before = useTimelineStore.getState().pixelsPerSecond;
    await act(async () => {
      el.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: 100,
          clientY: 50,
          deltaY: 1,
          deltaMode: WheelEvent.DOM_DELTA_LINE,
          ctrlKey: true,
        }),
      );
    });
    expect(useTimelineStore.getState().pixelsPerSecond).not.toBe(before);
  });

  it("keeps Fit Sequence's overview density when Ctrl+wheel zooms out", async () => {
    useTimelineStore.setState({
      clips: [
        {
          id: "clip-1",
          kind: "video",
          trackId: "track-1",
          mediaId: "asset-1",
          startTime: 0,
          duration: 300,
          trimIn: 0,
          trimOut: 300,
          x: 0,
          y: 0,
          width: 1920,
          height: 1080,
          opacity: 1,
          rotation: 0,
        } as any,
      ],
      pixelsPerSecond: 4.2,
      zoomLevel: 0.042,
      scrollLeft: 0,
    });

    const firstRender = render(<Timeline />);
    const { container } = firstRender;
    const scroller = container.querySelector(
      "#timeline-tracks-container",
    ) as HTMLDivElement;
    Object.defineProperty(scroller, "clientWidth", {
      value: 800,
      configurable: true,
    });
    Object.defineProperty(scroller, "scrollLeft", {
      value: 0,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(scroller, "scrollWidth", {
      value: 5000,
      configurable: true,
    });
    scroller.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 800,
        bottom: 400,
        width: 800,
        height: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    await act(async () => {});

    await act(async () => {
      scroller.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: 400,
          clientY: 50,
          deltaY: 100,
          deltaMode: WheelEvent.DOM_DELTA_PIXEL,
          ctrlKey: true,
        }),
      );
    });

    expect(useTimelineStore.getState().pixelsPerSecond).toBeLessThan(4.2);

    await act(async () => {
      firstRender.unmount();
      useTimelineStore.getState().setPixelsPerSecond(4.2, true);
    });

    const { container: zoomInContainer } = render(<Timeline />);
    const zoomInScroller = zoomInContainer.querySelector(
      "#timeline-tracks-container",
    ) as HTMLDivElement;
    Object.defineProperty(zoomInScroller, "clientWidth", {
      value: 800,
      configurable: true,
    });
    Object.defineProperty(zoomInScroller, "scrollLeft", {
      value: 0,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(zoomInScroller, "scrollWidth", {
      value: 5000,
      configurable: true,
    });
    zoomInScroller.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        right: 800,
        bottom: 400,
        width: 800,
        height: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    await act(async () => {});

    await act(async () => {
      zoomInScroller.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          clientX: 400,
          clientY: 50,
          deltaY: -100,
          deltaMode: WheelEvent.DOM_DELTA_PIXEL,
          ctrlKey: true,
        }),
      );
    });

    expect(useTimelineStore.getState().pixelsPerSecond).toBeGreaterThan(4.2);
  });
});
