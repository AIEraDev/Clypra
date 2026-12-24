import { describe, expect, it, vi } from "vitest";
import {
  canSubmitDirectNativeSurfacePresentation,
  getNativePresentationRequestToken,
  NativeSurfacePresenter,
  shouldSkipStaleNativePresentationRequest,
} from "../NativeSurfacePresenter";

describe("getNativePresentationRequestToken", () => {
  it("distinguishes request generations while preserving the request identity", () => {
    const token = getNativePresentationRequestToken("frame-42", 7);

    expect(token).toBe(getNativePresentationRequestToken("frame-42", 7));
    expect(token).not.toBe(getNativePresentationRequestToken("frame-42", 8));
    expect(token).not.toBe(getNativePresentationRequestToken("frame-43", 7));
  });

  it("skips the rejected request but permits a newer generation", () => {
    const staleToken = getNativePresentationRequestToken("frame-42", 7);

    expect(
      shouldSkipStaleNativePresentationRequest("frame-42", 7, staleToken),
    ).toBe(true);
    expect(
      shouldSkipStaleNativePresentationRequest("frame-42", 8, staleToken),
    ).toBe(false);
    expect(
      shouldSkipStaleNativePresentationRequest("frame-43", 7, staleToken),
    ).toBe(false);
  });
});

describe("canSubmitDirectNativeSurfacePresentation", () => {
  it("holds playback while the persistent graph is warming", () => {
    expect(
      canSubmitDirectNativeSurfacePresentation({
        nativeSurfaceUsable: true,
        qualificationForcesWebView: false,
        renderGraphConfiguring: true,
      }),
    ).toBe(false);
  });

  it("holds paused presentation while the graph is warming", () => {
    expect(
      canSubmitDirectNativeSurfacePresentation({
        nativeSurfaceUsable: true,
        qualificationForcesWebView: false,
        renderGraphConfiguring: true,
      }),
    ).toBe(false);
    expect(
      canSubmitDirectNativeSurfacePresentation({
        nativeSurfaceUsable: true,
        qualificationForcesWebView: false,
        renderGraphConfiguring: false,
      }),
    ).toBe(true);
  });

  it("never bypasses an unusable surface or WebView qualification", () => {
    expect(
      canSubmitDirectNativeSurfacePresentation({
        nativeSurfaceUsable: false,
        qualificationForcesWebView: false,
        renderGraphConfiguring: false,
      }),
    ).toBe(false);
    expect(
      canSubmitDirectNativeSurfacePresentation({
        nativeSurfaceUsable: true,
        qualificationForcesWebView: true,
        renderGraphConfiguring: false,
      }),
    ).toBe(false);
  });
});

describe("NativeSurfacePresenter", () => {
  it("configures once, coalesces overlapping updates to latest, and falls back to configure on update failure", async () => {
    let resolveFirst!: () => void;
    const configureRenderFn = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((res) => {
            resolveFirst = res;
          }),
      )
      .mockResolvedValue(undefined);
    const updateRenderFn = vi
      .fn()
      .mockRejectedValueOnce(new Error("structural mismatch"));
    const emitDiagnosticFn = vi.fn();
    const onSettled = vi.fn();

    const presenter = new NativeSurfacePresenter({
      buildGraphKeyFn: (req) => req.requestId,
      configureRenderFn,
      updateRenderFn,
      emitDiagnosticFn,
    });

    const hooks = { isActive: () => true, onSettled };
    presenter.ensureRenderGraph({ requestId: "graph-1" } as any, hooks);
    expect(presenter.isConfiguring).toBe(true);
    expect(presenter.isConfigured).toBe(false);

    // Overlapping requests while graph-1 is configuring coalesce to latest (graph-3)
    presenter.ensureRenderGraph({ requestId: "graph-2" } as any, hooks);
    presenter.ensureRenderGraph({ requestId: "graph-3" } as any, hooks);

    resolveFirst();
    await new Promise((r) => setTimeout(r, 0));

    expect(configureRenderFn).toHaveBeenCalledTimes(2);
    expect(updateRenderFn).toHaveBeenCalledTimes(1);
    expect(updateRenderFn).toHaveBeenCalledWith({ requestId: "graph-3" });
    expect(presenter.snapshotKey).toBe("graph-3");
    expect(presenter.isReadyForKey("graph-3")).toBe(true);
    expect(presenter.hasFailed).toBe(false);
    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  it("tracks failure cooldown and clears failure once cooldown elapses", () => {
    let now = 1_000;
    const presenter = new NativeSurfacePresenter({
      nowFn: () => now,
      emitDiagnosticFn: vi.fn(),
    });

    presenter.markFailed(1_000, true);
    expect(presenter.hasFailed).toBe(true);
    expect(presenter.isConfigured).toBe(false);
    expect(presenter.clearFailureIfCooldownElapsed()).toBe(false);

    now = 2_000;
    expect(presenter.clearFailureIfCooldownElapsed()).toBe(true);
    expect(presenter.hasFailed).toBe(false);
  });
});
