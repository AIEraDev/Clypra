import { describe, expect, it, vi } from "vitest";
import { CanvasPresenter } from "../CanvasPresenter";
import type { NativePreviewFrame } from "../../nativePreviewScheduler";

function makeFrame(width = 960, height = 540): NativePreviewFrame {
  return {
    rgba: new ArrayBuffer(width * height * 4),
    width,
    height,
  };
}

describe("CanvasPresenter", () => {
  it("paints a new native frame and advances lastPaintedPausedGeneration", () => {
    const drawFrameFn = vi.fn().mockReturnValue(true);
    const onFramePresentedFn = vi.fn();
    const presenter = new CanvasPresenter({ drawFrameFn, onFramePresentedFn });

    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 540;
    const frame = makeFrame(960, 540);

    const res = presenter.paintNativeFrame(canvas, frame, {
      lastPaintedFrame: null,
      forceCommit: false,
      targetGeneration: 7,
      isPlaying: false,
      frameRate: 30,
      timeToRender: 33.4,
    });

    expect(res.painted).toBe(true);
    expect(drawFrameFn).toHaveBeenCalledWith(canvas, frame);
    expect(onFramePresentedFn).toHaveBeenCalledWith(false, 30, 33.4);
    expect(presenter.lastPaintedPausedGeneration).toBe(7);

    // Same frame with matching dimensions and forceCommit=false is a no-op
    const res2 = presenter.paintNativeFrame(canvas, frame, {
      lastPaintedFrame: frame,
      forceCommit: false,
      targetGeneration: 7,
      isPlaying: false,
      frameRate: 30,
      timeToRender: 33.4,
    });
    expect(res2.painted).toBe(false);
    expect(drawFrameFn).toHaveBeenCalledTimes(1);
  });

  it("enforces single-in-flight progressive scrub dispatch and accepts newer monotonic generations", async () => {
    const drawFrameFn = vi.fn().mockReturnValue(true);
    const onFramePresentedFn = vi.fn();
    const presenter = new CanvasPresenter({ drawFrameFn, onFramePresentedFn });
    const canvas = document.createElement("canvas");
    const frame = makeFrame(640, 360);

    let resolveRequest!: (f: NativePreviewFrame) => void;
    const scheduler = {
      requestVisible: vi.fn(
        () =>
          new Promise<NativePreviewFrame>((res) => {
            resolveRequest = res;
          }),
      ),
    } as any;

    const onFrameAccepted = vi.fn();
    const onFramePainted = vi.fn();
    const onNeedsFollowUpRender = vi.fn();
    const onFinally = vi.fn();

    const ctx = {
      source: {
        readbackRequest: {} as any,
        readbackRequestKey: "key-1",
        visibleSource: {
          requestKey: "key-1",
          frameIndex: 1002,
          request: {} as any,
          generation: 12,
        },
      },
      canvasEl: canvas,
      scheduler,
      capturedProjectId: "proj-1",
      capturedEpoch: 1,
      capturedGeneration: 12,
      capturedFrameIndex: 1002,
      capturedDragRevision: 0,
      capturedTimeToRender: 33.4,
      getCurrentState: () => ({
        isActive: true,
        projectId: "proj-1",
        epoch: 1,
        isPlaying: false,
        currentFrameIndex: 1005, // playhead moved ahead while readback was in flight
        visibleRequestGeneration: 13,
        dragRevision: 0,
        frameRate: 30,
      }),
      onFrameAccepted,
      onFramePainted,
      onNeedsFollowUpRender,
      onError: vi.fn(),
      onFinally,
    };

    expect(presenter.dispatchProgressiveScrub(ctx, () => null)).toBe(true);
    expect(presenter.isProgressiveScrubInFlight).toBe(true);
    // Second concurrent dispatch while in-flight is coalesced
    expect(presenter.dispatchProgressiveScrub(ctx, () => null)).toBe(false);

    resolveRequest(frame);
    await new Promise((r) => setTimeout(r, 0));

    expect(onFrameAccepted).toHaveBeenCalledWith(frame, "key-1");
    expect(onFramePainted).toHaveBeenCalledWith(frame, 33.4, 30);
    expect(onNeedsFollowUpRender).toHaveBeenCalledTimes(1);
    expect(onFinally).toHaveBeenCalledTimes(1);
    expect(presenter.isProgressiveScrubInFlight).toBe(false);
    expect(presenter.lastPaintedPausedGeneration).toBe(12);
  });

  it("deduplicates preview.canvas_route_decision logs for identical frame signatures", () => {
    const logDebugFn = vi.fn();
    const presenter = new CanvasPresenter({ logDebugFn });

    const input = {
      frameIndex: 1002,
      targetTime: 33.4,
      nativeFrameAvailable: true,
      nativeSurfaceShown: false,
      presenterState: "canvas-interactive" as const,
      needsCanvasFallback: false,
      visualLayerIds: ["t1", "t2"],
      textLayerIds: ["t1", "t2"],
    };

    presenter.recordRouteDecision(input);
    presenter.recordRouteDecision(input);
    expect(logDebugFn).toHaveBeenCalledTimes(1);

    presenter.recordRouteDecision({ ...input, frameIndex: 1563, targetTime: 52.1 });
    expect(logDebugFn).toHaveBeenCalledTimes(2);
  });
});
