import { describe, expect, it, vi } from "vitest";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import {
  NativePreviewFrameScheduler,
  type NativePreviewFrame,
  type NativePreviewRequestSource,
} from "../nativePreviewScheduler";
import { isExpectedStaleNativePreviewError } from "../nativeVideoPreview";

function makeRequest(frameIndex: number): NativeFrameRequest {
  return {
    contractVersion: 2,
    requestId: `request-${frameIndex}`,
    frameTime: { frameIndex, ticks: frameIndex * 33_333, timescale: 1_000_000 },
    project: {
      schemaVersion: 1,
      projectRevision: "project:1",
      canvasWidth: 1,
      canvasHeight: 1,
      clearColor: [0, 0, 0, 1],
      videoLayers: [],
    },
    outputWidth: 1,
    outputHeight: 1,
    quality: "full",
    colorPolicy: {
      version: 1,
      workingSpace: "linear-rec709",
      outputFormat: "rgba8Srgb",
      toneMapHdrToSdr: true,
      displayProfile: "srgb-reference",
    },
    renderGraphVersion: 1,
  };
}

function makeSource(frameIndex: number, priority?: number): NativePreviewRequestSource {
  return {
    requestKey: `frame-${frameIndex}`,
    frameIndex,
    request: makeRequest(frameIndex),
    priority,
  };
}

function makeFrame(frameIndex: number): NativePreviewFrame {
  return {
    rgba: new Uint8Array([frameIndex, 0, 0, 255]).buffer,
    width: 1,
    height: 1,
  };
}

describe("NativePreviewFrameScheduler", () => {
  it("keeps one active request and promotes the visible request after prefetch", async () => {
    const pending = new Map<number, (frame: NativePreviewFrame) => void>();
    const load = vi.fn((request: NativeFrameRequest) => new Promise<NativePreviewFrame>((resolve) => {
      pending.set(request.frameTime.frameIndex, resolve);
    }));
    const scheduler = new NativePreviewFrameScheduler({ load, maxInFlight: 1 });

    scheduler.prefetch([makeSource(1)]);
    const visible = scheduler.requestVisible(makeSource(0));

    expect(load).toHaveBeenCalledTimes(1);
    resolveFrame(pending, 1);
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith(makeRequest(0), expect.any(AbortSignal)));
    resolveFrame(pending, 0);

    await expect(visible).resolves.toEqual(makeFrame(0));
    scheduler.dispose();
  });

  it("drops queued lookahead from the previous visible target", async () => {
    const pending = new Map<number, (frame: NativePreviewFrame) => void>();
    const load = vi.fn((request: NativeFrameRequest) => new Promise<NativePreviewFrame>((resolve) => {
      pending.set(request.frameTime.frameIndex, resolve);
    }));
    const scheduler = new NativePreviewFrameScheduler({ load, maxInFlight: 1 });

    scheduler.prefetch([makeSource(1), makeSource(2)]);
    scheduler.setVisibleGeneration();
    scheduler.prefetch([makeSource(3)]);

    resolveFrame(pending, 1);
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith(makeRequest(3), expect.any(AbortSignal)));
    expect(load).not.toHaveBeenCalledWith(makeRequest(2), expect.any(AbortSignal));

    resolveFrame(pending, 3);
    scheduler.dispose();
  });

  it("shares duplicate work and returns cached frames", async () => {
    const load = vi.fn(async (request: NativeFrameRequest) => makeFrame(request.frameTime.frameIndex));
    const scheduler = new NativePreviewFrameScheduler({ load, maxCacheEntries: 2 });
    const source = makeSource(4);

    const [first, second] = await Promise.all([
      scheduler.requestVisible(source),
      scheduler.requestVisible(source),
    ]);

    expect(load).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
    await expect(scheduler.requestVisible(source)).resolves.toEqual(first);
    expect(load).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it("keeps the cache bounded with least-recently-used eviction", async () => {
    const load = vi.fn(async (request: NativeFrameRequest) => makeFrame(request.frameTime.frameIndex));
    const scheduler = new NativePreviewFrameScheduler({ load, maxCacheEntries: 2 });

    await scheduler.requestVisible(makeSource(0));
    await scheduler.requestVisible(makeSource(1));
    await scheduler.requestVisible(makeSource(0));
    await scheduler.requestVisible(makeSource(2));
    await scheduler.requestVisible(makeSource(1));

    expect(load).toHaveBeenCalledTimes(4);
    scheduler.dispose();
  });

  it("aborts obsolete visible work and keeps only the newest generation cacheable", async () => {
    const pending = new Map<number, { resolve: (frame: NativePreviewFrame) => void; signal?: AbortSignal }>();
    const load = vi.fn((request: NativeFrameRequest, signal?: AbortSignal) => new Promise<NativePreviewFrame>((resolve) => {
      pending.set(request.frameTime.frameIndex, { resolve, signal });
    }));
    const scheduler = new NativePreviewFrameScheduler({ load });

    const old = scheduler.requestVisible({ ...makeSource(1), generation: 1 });
    const current = scheduler.requestVisible({ ...makeSource(2), generation: 2 });

    expect(pending.get(1)?.signal?.aborted).toBe(true);
    pending.get(1)?.resolve(makeFrame(1));
    await vi.waitFor(() => expect(pending.get(2)).toBeDefined());
    pending.get(2)?.resolve(makeFrame(2));
    await expect(old).resolves.toEqual(makeFrame(1));
    await expect(current).resolves.toEqual(makeFrame(2));
    expect(scheduler.getCached("frame-1")).toBeNull();
    expect(scheduler.getCached("frame-2")).toEqual(makeFrame(2));
    scheduler.dispose();
  });

  it("clears queued work when the visible generation advances", () => {
    const load = vi.fn(async (request: NativeFrameRequest) => makeFrame(request.frameTime.frameIndex));
    const scheduler = new NativePreviewFrameScheduler({ load, maxInFlight: 1 });

    scheduler.prefetch([{ ...makeSource(1), generation: 1 }]);
    scheduler.setVisibleGeneration(2);
    scheduler.prefetch([{ ...makeSource(2), generation: 2 }]);

    expect(load).not.toHaveBeenCalledWith(makeRequest(1));
    scheduler.dispose();
  });

  it("observes the private load rejection for an aborted visible request", async () => {
    const scheduler = new NativePreviewFrameScheduler({
      load: (_request, signal) =>
        new Promise<NativePreviewFrame>((_resolve, reject) => {
          signal?.addEventListener("abort", () => {
            reject(new DOMException("superseded", "AbortError"));
          });
        }),
    });
    const old = scheduler.requestVisible({ ...makeSource(10), generation: 1 });
    old.catch(() => undefined);
    await Promise.resolve();

    const current = scheduler.requestVisible({ ...makeSource(11), generation: 2 });
    current.catch(() => undefined);
    await expect(old).rejects.toMatchObject({ name: "AbortError" });
    scheduler.dispose();
  });
});

describe("isExpectedStaleNativePreviewError", () => {
  it("recognizes AbortError as an expected stale error so circuit breaker never trips", () => {
    const abortError = new DOMException("Native preview request superseded", "AbortError");
    expect(isExpectedStaleNativePreviewError(abortError)).toBe(true);
  });

  it("recognizes TimeoutError as an expected stale error", () => {
    const timeoutError = new DOMException("The operation timed out", "TimeoutError");
    expect(isExpectedStaleNativePreviewError(timeoutError)).toBe(true);
  });

  it("recognizes stale / cancelled / superseded strings in error messages", () => {
    expect(isExpectedStaleNativePreviewError(new Error("native preview frame request is stale"))).toBe(true);
    expect(isExpectedStaleNativePreviewError(new Error("request cancelled by scheduler"))).toBe(true);
    expect(isExpectedStaleNativePreviewError(new Error("request superseded by newer drag frame"))).toBe(true);
    expect(isExpectedStaleNativePreviewError(new Error("operation aborted"))).toBe(true);
  });

  it("does not treat unexpected native engine failures as stale", () => {
    expect(isExpectedStaleNativePreviewError(new Error("wgpu render pipeline failed"))).toBe(false);
    expect(isExpectedStaleNativePreviewError(new Error("failed to decode frame at timestamp"))).toBe(false);
  });
});

function resolveFrame(
  pending: Map<number, (frame: NativePreviewFrame) => void>,
  frameIndex: number,
): void {
  const resolve = pending.get(frameIndex);
  if (!resolve) throw new Error(`Frame ${frameIndex} is not pending`);
  pending.delete(frameIndex);
  resolve(makeFrame(frameIndex));
}
