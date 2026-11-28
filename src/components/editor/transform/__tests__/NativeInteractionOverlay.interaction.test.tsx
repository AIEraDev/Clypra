import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NativeInteractionOverlay } from "../NativeInteractionOverlay";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import { resetTransformController } from "@/core/interactions";
import { createTextClip } from "@/lib/text/textClip";
import type { Clip, TextClip, Track } from "@/types";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("@/core/playback/playbackTrace", () => ({
  tracePlayback: vi.fn(),
}));

function mockOverlayRect(element: Element, width = 1920, height = 1080) {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({
      left: 0,
      top: 0,
      right: width,
      bottom: height,
      width,
      height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }),
  });
}

function makeTracks(): Track[] {
  return [
    {
      id: "track-text",
      name: "Text 1",
      type: "text",
      muted: false,
      locked: false,
      visible: true,
      height: 60,
    },
    {
      id: "track-video",
      name: "Video 1",
      type: "video",
      muted: false,
      locked: false,
      visible: true,
      height: 60,
    },
  ];
}

function makeTextClip(overrides: Partial<TextClip> = {}): TextClip {
  return {
    ...createTextClip({
      trackId: "track-text",
      startTime: 0,
      duration: 5,
      text: "Text",
      canvasWidth: 1920,
      canvasHeight: 1080,
    }),
    id: "text-1",
    x: 100,
    y: 100,
    width: 300,
    height: 80,
    baseWidth: 300,
    baseHeight: 80,
    fontSize: 48,
    ...overrides,
  };
}

function makeVideoClip(overrides: Partial<Clip> = {}): Clip {
  return {
    id: "video-1",
    kind: "video",
    trackId: "track-video",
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
    aspectRatioLocked: true,
    sourceAspectRatio: 16 / 9,
    ...overrides,
  };
}

describe("NativeInteractionOverlay preview selection and drag", () => {
  beforeEach(() => {
    resetTransformController();
    useHistoryStore.getState().clear();
    useUIStore.getState().clearSelection();
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [],
    });
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = vi.fn();
    }
  });

  it("selects an unselected text clip directly from the preview and drags it", () => {
    const textClip = makeTextClip();
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [textClip],
    });

    const { container } = render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={1}
        zoom={1}
        displayWidth={1920}
        displayHeight={1080}
        currentTime={1}
        visible={true}
      />,
    );

    const overlay = container.querySelector(
      '[data-transform-overlay="native-interaction"]',
    );
    expect(overlay).not.toBeNull();
    mockOverlayRect(overlay!);

    fireEvent.pointerDown(overlay!, {
      button: 0,
      pointerId: 1,
      clientX: 200,
      clientY: 140,
    });

    expect(useUIStore.getState().selectedClipIds).toEqual(["text-1"]);

    fireEvent.pointerMove(overlay!, {
      pointerId: 1,
      clientX: 260,
      clientY: 190,
    });
    fireEvent.pointerUp(overlay!, {
      pointerId: 1,
      clientX: 260,
      clientY: 190,
    });

    const updated = useTimelineStore
      .getState()
      .clips.find((c) => c.id === "text-1");
    expect(updated?.x).toBeCloseTo(160, 0);
    expect(updated?.y).toBeCloseTo(150, 0);
  });

  it("renders transform handles and drags an already-selected text clip", () => {
    const textClip = makeTextClip();
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [textClip],
    });
    useUIStore.getState().selectClip("text-1");

    const { container } = render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={1}
        zoom={1}
        displayWidth={1920}
        displayHeight={1080}
        currentTime={1}
        visible={true}
      />,
    );

    const overlay = container.querySelector(
      '[data-transform-overlay="native-interaction"]',
    );
    const moveBox = container.querySelector('[data-transform-handle="move"]');
    expect(overlay).not.toBeNull();
    expect(moveBox).not.toBeNull();
    expect(
      container.querySelector('[data-transform-handle="se"]'),
    ).not.toBeNull();

    mockOverlayRect(overlay!);
    mockOverlayRect(moveBox!, 300, 80);

    fireEvent.pointerDown(moveBox!, {
      button: 0,
      pointerId: 2,
      clientX: 200,
      clientY: 140,
    });
    fireEvent.pointerMove(overlay!, {
      pointerId: 2,
      clientX: 250,
      clientY: 170,
    });
    fireEvent.pointerUp(overlay!, {
      pointerId: 2,
      clientX: 250,
      clientY: 170,
    });

    const updated = useTimelineStore
      .getState()
      .clips.find((c) => c.id === "text-1");
    expect(updated?.x).toBeCloseTo(150, 0);
    expect(updated?.y).toBeCloseTo(130, 0);
  });

  it("selects a foreground text clip when clicking on top of a selected background video clip", () => {
    const videoClip = makeVideoClip();
    const textClip = makeTextClip();
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [videoClip, textClip],
    });
    useUIStore.getState().selectClip("video-1");

    const { container } = render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={1}
        zoom={1}
        displayWidth={1920}
        displayHeight={1080}
        currentTime={1}
        visible={true}
      />,
    );

    const overlay = container.querySelector(
      '[data-transform-overlay="native-interaction"]',
    );
    const moveBox = container.querySelector('[data-transform-handle="move"]');
    expect(overlay).not.toBeNull();
    expect(moveBox).not.toBeNull();
    mockOverlayRect(overlay!);
    mockOverlayRect(moveBox!);

    fireEvent.pointerDown(moveBox!, {
      button: 0,
      pointerId: 3,
      clientX: 200,
      clientY: 140,
    });

    expect(useUIStore.getState().selectedClipIds).toEqual(["text-1"]);
  });

  it("clears selection when clicking empty canvas space", () => {
    const textClip = makeTextClip();
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [textClip],
    });
    useUIStore.getState().selectClip("text-1");

    const { container } = render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={1}
        zoom={1}
        displayWidth={1920}
        displayHeight={1080}
        currentTime={1}
        visible={true}
      />,
    );

    const overlay = container.querySelector(
      '[data-transform-overlay="native-interaction"]',
    );
    expect(overlay).not.toBeNull();
    mockOverlayRect(overlay!);

    fireEvent.pointerDown(overlay!, {
      button: 0,
      pointerId: 4,
      clientX: 900,
      clientY: 900,
    });

    expect(useUIStore.getState().selectedClipIds).toEqual([]);
  });

  it("scales text fontSize when corner-resizing a selected text clip", () => {
    const textClip = makeTextClip({ fontSize: 48, width: 200, height: 80 });
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [textClip],
    });
    useUIStore.getState().selectClip("text-1");

    const { container } = render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={1}
        zoom={1}
        displayWidth={1920}
        displayHeight={1080}
        currentTime={1}
        visible={true}
      />,
    );

    const overlay = container.querySelector(
      '[data-transform-overlay="native-interaction"]',
    );
    const seHandle = screen.getByLabelText("properties.transform.title", {
      selector: '[data-transform-handle="se"]',
    });
    expect(overlay).not.toBeNull();
    mockOverlayRect(overlay!);

    fireEvent.pointerDown(seHandle, {
      button: 0,
      pointerId: 5,
      clientX: 300,
      clientY: 180,
    });
    fireEvent.pointerMove(overlay!, {
      pointerId: 5,
      clientX: 400,
      clientY: 220,
    });
    fireEvent.pointerUp(overlay!, {
      pointerId: 5,
      clientX: 400,
      clientY: 220,
    });

    const updated = useTimelineStore
      .getState()
      .clips.find((c) => c.id === "text-1") as Clip & { fontSize?: number };
    expect(updated?.fontSize).toBeGreaterThan(48);
  });
});
