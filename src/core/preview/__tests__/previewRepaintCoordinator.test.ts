import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  registerPreviewRepaintHandler,
  requestPreviewRepaint,
  isPreviewRepaintPending,
  resetPreviewRepaintCoordinator,
  forceRepaintNativeProgramPreview,
  getPreviewInvalidationGeneration,
  isPreviewInvalidationCurrent,
} from "../previewRepaintCoordinator";

describe("previewRepaintCoordinator", () => {
  beforeEach(() => {
    resetPreviewRepaintCoordinator();
  });

  it("latches repaint requests when no handler is registered yet", () => {
    expect(isPreviewRepaintPending()).toBe(false);
    requestPreviewRepaint();
    expect(isPreviewRepaintPending()).toBe(true);

    const handler = vi.fn();
    const unregister = registerPreviewRepaintHandler(handler);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(isPreviewRepaintPending()).toBe(false);

    unregister();
  });

  it("invokes registered handler directly when requested", () => {
    const handler = vi.fn();
    const unregister = registerPreviewRepaintHandler(handler);

    expect(handler).not.toHaveBeenCalled();
    requestPreviewRepaint();
    expect(handler).toHaveBeenCalledTimes(1);

    forceRepaintNativeProgramPreview();
    expect(handler).toHaveBeenCalledTimes(2);

    unregister();
    requestPreviewRepaint();
    expect(handler).toHaveBeenCalledTimes(2);
    expect(isPreviewRepaintPending()).toBe(true);
  });

  it("assigns a monotonic generation and preserves the latest pending invalidation", () => {
    const first = requestPreviewRepaint("seek", "frame", 27);
    const second = requestPreviewRepaint("text-asset-ready", "layer", 27);

    expect(first).toEqual({
      generation: 1,
      reason: "seek",
      scope: "frame",
      targetTime: 27,
    });
    expect(second.generation).toBe(2);
    expect(getPreviewInvalidationGeneration()).toBe(2);
    expect(isPreviewInvalidationCurrent(first.generation)).toBe(false);
    expect(isPreviewInvalidationCurrent(second.generation)).toBe(true);

    const handler = vi.fn();
    const unregister = registerPreviewRepaintHandler(handler);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(second);
    unregister();
  });

  it("delivers each registered invalidation with its generation", () => {
    const handler = vi.fn();
    const unregister = registerPreviewRepaintHandler(handler);

    const invalidation = requestPreviewRepaint("resize", "scene");

    expect(handler).toHaveBeenCalledWith(invalidation);
    expect(isPreviewInvalidationCurrent(invalidation.generation)).toBe(true);
    unregister();
  });
});
