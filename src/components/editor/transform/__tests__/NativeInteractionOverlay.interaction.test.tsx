import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { NativeInteractionOverlay } from "../NativeInteractionOverlay";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import { getTransformController, resetTransformController } from "@/core/interactions";
import {
  registerPreviewRepaintHandler,
  resetPreviewRepaintCoordinator,
} from "@/core/preview/previewRepaintCoordinator";
import { createTextClip } from "@/lib/text/textClip";
import type { Clip, TextClip, Track } from "@/types";

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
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
    resetPreviewRepaintCoordinator();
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
    expect(getTransformController().getActiveTransform()).toBeNull();
    expect(
      container.querySelector('[data-transform-handle="move"]'),
    ).not.toBeNull();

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

  it("repaints the authoritative preview on transform mouse-up", () => {
    const textClip = makeTextClip();
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [textClip],
    });
    useUIStore.getState().selectClip("text-1");

    const repaint = vi.fn();
    const unregisterRepaint = registerPreviewRepaintHandler(repaint);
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
      pointerId: 7,
      clientX: 200,
      clientY: 140,
    });
    fireEvent.pointerMove(overlay!, {
      pointerId: 7,
      clientX: 260,
      clientY: 190,
    });
    fireEvent.pointerUp(overlay!, {
      pointerId: 7,
      clientX: 260,
      clientY: 190,
    });

    expect(repaint).toHaveBeenCalled();
    unregisterRepaint();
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

  it("does not start a caption transform or resize its preview on pointer-down alone", () => {
    const caption = makeTextClip({
      textRole: "caption",
      text: "A caption that is fitted to its visible text",
      baseWidth: undefined,
      baseHeight: undefined,
      width: 900,
      height: 260,
      fontSize: 72,
    });
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [caption],
    });
    useUIStore.getState().selectClip(caption.id);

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
    const initialSize = {
      width: (moveBox as HTMLElement).style.width,
      height: (moveBox as HTMLElement).style.height,
    };

    fireEvent.pointerDown(moveBox!, {
      button: 0,
      pointerId: 22,
      clientX: 400,
      clientY: 300,
    });

    expect(getTransformController().getActiveTransform()).toBeNull();
    expect((moveBox as HTMLElement).style.width).toBe(initialSize.width);
    expect((moveBox as HTMLElement).style.height).toBe(initialSize.height);
    expect(useTimelineStore.getState().clips.find((clip) => clip.id === caption.id))
      .toMatchObject({ width: 900, height: 260, fontSize: 72 });

    fireEvent.pointerUp(overlay!, {
      button: 0,
      pointerId: 22,
      clientX: 400,
      clientY: 300,
    });
    expect(getTransformController().getActiveTransform()).toBeNull();
    expect(useTimelineStore.getState().clips.find((clip) => clip.id === caption.id))
      .toMatchObject({ width: 900, height: 260, fontSize: 72 });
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
    const moveBox = container.querySelector(
      '[data-transform-handle="move"]',
    ) as HTMLElement | null;
    expect(moveBox).not.toBeNull();
    expect(Number.parseFloat(moveBox!.style.width)).toBeCloseTo(
      updated.width,
      0,
    );
  });

  it("CLY-BUG-005a: allows shrinking a small text clip below 130px on inward corner drag at deep zoom out", () => {
    const textClip = makeTextClip({
      text: "Hi",
      fontSize: 28,
      x: 100,
      y: 100,
      width: 150,
      height: 40,
      baseWidth: 150,
      baseHeight: 40,
      aspectRatioLocked: true,
    });
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [textClip],
    });
    useUIStore.getState().selectClip("text-1");

    const { container } = render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={0.5}
        zoom={0.2}
        displayWidth={192}
        displayHeight={108}
        currentTime={1}
        visible={true}
      />,
    );

    const overlay = container.querySelector(
      '[data-transform-overlay="native-interaction"]',
    )!;
    const seHandle = screen.getByLabelText("properties.transform.title", {
      selector: '[data-transform-handle="se"]',
    });
    mockOverlayRect(overlay, 192, 108);

    // At effective scale 0.1, (250, 140) in canvas space is (25, 14) in screen space.
    // Drag inward by (-7.5, -2) screen px => (-75, -20) canvas px (target 75x20).
    fireEvent.pointerDown(seHandle, {
      button: 0,
      pointerId: 6,
      clientX: 25,
      clientY: 14,
    });
    fireEvent.pointerMove(overlay, {
      pointerId: 6,
      clientX: 17.5,
      clientY: 12,
    });
    fireEvent.pointerUp(overlay, {
      pointerId: 6,
      clientX: 17.5,
      clientY: 12,
    });

    const updated = useTimelineStore
      .getState()
      .clips.find((c) => c.id === "text-1") as Clip & { fontSize?: number };
    expect(updated?.width).toBeLessThan(110);
    expect(updated?.fontSize).toBeLessThan(20);
  });

  it("CLY-BUG-005b: separates corner handles on compact zoomed-out boxes via compact outset", () => {
    const textClip = makeTextClip({
      width: 120,
      height: 80,
      baseWidth: 120,
      baseHeight: 80,
    });
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [textClip],
    });
    useUIStore.getState().selectClip("text-1");

    render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={1}
        zoom={0.1}
        displayWidth={192}
        displayHeight={108}
        currentTime={1}
        visible={true}
      />,
    );

    const nwHandle = screen.getByLabelText("properties.transform.title", {
      selector: '[data-transform-handle="nw"]',
    }) as HTMLElement;
    const seHandle = screen.getByLabelText("properties.transform.title", {
      selector: '[data-transform-handle="se"]',
    }) as HTMLElement;

    expect(nwHandle.style.left).not.toBe("0%");
    expect(seHandle.style.left).not.toBe("100%");

    // Visible white dots stay anchored back onto the actual selection box
    // corners instead of floating detached in mid-air above/below compact boxes.
    const nwDot = nwHandle.querySelector(
      '[data-transform-handle-dot="nw"]',
    ) as HTMLElement | null;
    const seDot = seHandle.querySelector(
      '[data-transform-handle-dot="se"]',
    ) as HTMLElement | null;
    expect(nwDot).not.toBeNull();
    expect(seDot).not.toBeNull();
    expect(nwDot!.style.left).toContain("+");
    expect(nwDot!.style.top).toContain("+");
    expect(seDot!.style.left).toContain("-");
    expect(seDot!.style.top).toContain("-");
  });

  it("CLY-BUG-005c: snaps move drags using zoomed effective scale rather than zoomless base scale", () => {
    // 100x80 box centered near 960 when shifted by 30 canvas px (= 3 screen px at zoom 0.1).
    const videoClip = makeVideoClip({
      x: 910 - 30,
      y: 500,
      width: 100,
      height: 80,
    });
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [videoClip],
    });
    useUIStore.getState().selectClip("video-1");

    const { container } = render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={1}
        zoom={0.1}
        displayWidth={192}
        displayHeight={108}
        currentTime={1}
        visible={true}
      />,
    );

    const overlay = container.querySelector(
      '[data-transform-overlay="native-interaction"]',
    )!;
    const moveBox = container.querySelector('[data-transform-handle="move"]')!;
    mockOverlayRect(overlay, 192, 108);

    fireEvent.pointerDown(moveBox, {
      button: 0,
      pointerId: 7,
      clientX: 93,
      clientY: 54,
    });
    fireEvent.pointerMove(overlay, {
      pointerId: 7,
      clientX: 94,
      clientY: 54,
    });
    fireEvent.pointerUp(overlay, {
      pointerId: 7,
      clientX: 94,
      clientY: 54,
    });

    const updated = useTimelineStore
      .getState()
      .clips.find((c) => c.id === "video-1");
    // 960 - 100/2 = 910 canvas center snap
    expect(updated?.x).toBe(910);
  });

  it("renders visible vertical and horizontal snap guide elements during a snapped drag and hides them on drag end", () => {
    const videoClip = makeVideoClip({
      x: 900,
      y: 495,
      width: 100,
      height: 80,
    });
    useTimelineStore.setState({
      tracks: makeTracks(),
      clips: [videoClip],
    });
    useUIStore.getState().selectClip("video-1");

    const { container } = render(
      <NativeInteractionOverlay
        canvasWidth={1920}
        canvasHeight={1080}
        scale={1}
        zoom={0.1}
        displayWidth={192}
        displayHeight={108}
        currentTime={1}
        visible={true}
      />,
    );

    const overlay = container.querySelector(
      '[data-transform-overlay="native-interaction"]',
    )!;
    const moveBox = container.querySelector('[data-transform-handle="move"]')!;
    mockOverlayRect(overlay, 192, 108);

    fireEvent.pointerDown(moveBox, {
      button: 0,
      pointerId: 8,
      clientX: 95,
      clientY: 53.5,
    });
    // Move slightly so center aligns to (960, 540) -> top-left (910, 500)
    fireEvent.pointerMove(overlay, {
      pointerId: 8,
      clientX: 96,
      clientY: 54,
    });

    const vGuide = container.querySelector(
      '[data-snap-guide="vertical"]',
    ) as HTMLElement | null;
    const hGuide = container.querySelector(
      '[data-snap-guide="horizontal"]',
    ) as HTMLElement | null;
    expect(vGuide).not.toBeNull();
    expect(hGuide).not.toBeNull();
    expect(vGuide!.style.display).not.toBe("none");
    expect(hGuide!.style.display).not.toBe("none");
    expect(parseFloat(vGuide!.style.left)).toBeCloseTo(96, 1);
    expect(parseFloat(hGuide!.style.top)).toBeCloseTo(54, 1);

    fireEvent.pointerUp(overlay, {
      pointerId: 8,
      clientX: 96,
      clientY: 54,
    });
    expect(vGuide!.style.display).toBe("none");
    expect(hGuide!.style.display).toBe("none");
  });

  it("removes the selection box immediately when clearSelection is called externally", () => {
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
    )!;
    mockOverlayRect(overlay);

    fireEvent.pointerDown(overlay, {
      button: 0,
      pointerId: 9,
      clientX: 200,
      clientY: 140,
    });
    expect(
      container.querySelector('[data-transform-handle="move"]'),
    ).not.toBeNull();

    // External clear (e.g., Escape, timeline empty click, clip deletion)
    // must not leave a ghost selection box rendered.
    act(() => {
      useUIStore.getState().clearSelection();
    });

    expect(container.querySelector('[data-transform-handle="move"]')).toBeNull();
  });

  it("moves a text clip when pointermove reports W3C spec button=-1, buttons=1, pointerType=mouse", () => {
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
    )!;
    const moveBox = container.querySelector('[data-transform-handle="move"]')!;
    mockOverlayRect(overlay);

    fireEvent.pointerDown(moveBox, {
      button: 0,
      buttons: 1,
      pointerType: "mouse",
      pointerId: 12,
      clientX: 200,
      clientY: 140,
    });
    fireEvent.pointerMove(overlay, {
      button: -1,
      buttons: 1,
      pointerType: "mouse",
      pointerId: 12,
      clientX: 320,
      clientY: 220,
    });
    fireEvent.pointerUp(overlay, {
      button: 0,
      buttons: 0,
      pointerType: "mouse",
      pointerId: 12,
      clientX: 320,
      clientY: 220,
    });

    const updated = useTimelineStore
      .getState()
      .clips.find((c) => c.id === "text-1");
    expect(updated?.x).toBeCloseTo(220, 0);
    expect(updated?.y).toBeCloseTo(180, 0);
  });
});
