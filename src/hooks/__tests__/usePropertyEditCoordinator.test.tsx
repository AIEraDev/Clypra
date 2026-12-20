import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTextClip } from "@/lib/text/textClip";
import { useTimelineStore } from "@/store/timelineStore";
import {
  registerPreviewRepaintHandler,
  resetPreviewRepaintCoordinator,
} from "@/core/preview/previewRepaintCoordinator";
import { usePropertyEditCoordinator } from "../usePropertyEditCoordinator";

describe("usePropertyEditCoordinator preview invalidation", () => {
  let rafCallback: FrameRequestCallback | null;

  beforeEach(() => {
    rafCallback = null;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      rafCallback = callback;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    resetPreviewRepaintCoordinator();

    const textClip = createTextClip({
      trackId: "track-text",
      startTime: 0,
      duration: 5,
      text: "Before",
      canvasWidth: 1920,
      canvasHeight: 1080,
    });
    useTimelineStore.setState({
      tracks: [],
      clips: [{ ...textClip, id: "text-1" }],
    });
  });

  afterEach(() => {
    resetPreviewRepaintCoordinator();
    vi.unstubAllGlobals();
  });

  it("wakes the preview after a live text update that skips epoch increments", () => {
    const repaint = vi.fn();
    const unregister = registerPreviewRepaintHandler(repaint);
    const { result, unmount } = renderHook(() => usePropertyEditCoordinator(true));

    act(() => {
      result.current.queueTextPropertyUpdate({ text: "After" }, "text-1", true);
    });
    expect(repaint).not.toHaveBeenCalled();

    act(() => {
      rafCallback?.(performance.now());
    });

    expect(useTimelineStore.getState().clips[0]).toMatchObject({
      id: "text-1",
      text: "After",
    });
    expect(repaint).toHaveBeenCalledTimes(1);

    unregister();
    unmount();
  });
});
