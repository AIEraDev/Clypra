import { describe, expect, it, vi } from "vitest";
import { PreviewPresenterAuthority } from "../PreviewPresenterAuthority";

describe("PreviewPresenterAuthority", () => {
  it("starts in canvas-interactive with native surface hidden", () => {
    const authority = new PreviewPresenterAuthority({ logInfo: vi.fn() });
    expect(authority.state).toBe("canvas-interactive");
    expect(authority.isNativeSurfaceShown).toBe(false);
    expect(authority.isCanvasHandoverPending).toBe(false);
    expect(authority.epoch).toBe(0);
  });

  it("blocks late native surface visibility commits while paused on canvas-owned platforms", () => {
    const logInfo = vi.fn();
    const authority = new PreviewPresenterAuthority({ logInfo });

    const accepted = authority.commitNativeSurfaceVisible(
      "native-playback-progress-first-frame",
      { isPlaying: false, allowPausedNativeSurface: false },
    );

    expect(accepted).toBe(false);
    expect(authority.state).toBe("canvas-interactive");
    expect(authority.isNativeSurfaceShown).toBe(false);
    expect(logInfo).not.toHaveBeenCalled();
  });

  it("handles full Play -> Pause Handover -> Canvas Interactive lifecycle cleanly", () => {
    vi.useFakeTimers();
    try {
      const logInfo = vi.fn();
      const authority = new PreviewPresenterAuthority({
        setTimeoutFn: (fn, ms) => window.setTimeout(fn, ms),
        clearTimeoutFn: (id) => window.clearTimeout(id),
        logInfo,
      });

      // 1. Play: transition to native-playback
      expect(
        authority.commitNativeSurfaceVisible("first-native-frame-presented", {
          isPlaying: true,
          allowPausedNativeSurface: false,
        }),
      ).toBe(true);
      expect(authority.state).toBe("native-playback");
      expect(authority.isNativeSurfaceShown).toBe(true);
      expect(authority.epoch).toBe(1);

      // 2. Pause: begin handover to canvas
      const onTimeout = vi.fn();
      expect(
        authority.beginCanvasHandover("pause-handover", 350, onTimeout),
      ).toBe(true);
      expect(authority.state).toBe("handing-off-to-canvas");
      expect(authority.isNativeSurfaceShown).toBe(true);
      expect(authority.isCanvasHandoverPending).toBe(true);

      // 3. Canvas paints before timeout -> commits canvas-interactive and cancels timer
      expect(authority.commitCanvasInteractive("canvas-handover-complete")).toBe(
        true,
      );
      expect(authority.state).toBe("canvas-interactive");
      expect(authority.isNativeSurfaceShown).toBe(false);
      expect(authority.isCanvasHandoverPending).toBe(false);

      vi.advanceTimersByTime(500);
      expect(onTimeout).not.toHaveBeenCalled();

      // Verify both canonical transition and backward-compatible handoff logs fired
      expect(logInfo).toHaveBeenCalledWith(
        "preview",
        "preview.presenter_handoff",
        expect.objectContaining({ from: "webview-canvas", to: "native-surface" }),
      );
      expect(logInfo).toHaveBeenCalledWith(
        "preview",
        "preview.presenter_handoff",
        expect.objectContaining({ from: "native-surface", to: "webview-canvas" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("fires safety timeout when paused canvas readback stalls and cancels if playback resumes", () => {
    vi.useFakeTimers();
    try {
      const authority = new PreviewPresenterAuthority({
        setTimeoutFn: (fn, ms) => window.setTimeout(fn, ms),
        clearTimeoutFn: (id) => window.clearTimeout(id),
        logInfo: vi.fn(),
      });

      authority.commitNativeSurfaceVisible("play", {
        isPlaying: true,
        allowPausedNativeSurface: false,
      });

      const onTimeout1 = vi.fn();
      authority.beginCanvasHandover("pause-1", 350, onTimeout1);
      // User hits Play again before 350ms -> cancelCanvasHandover
      expect(authority.cancelCanvasHandover("resumed-playback")).toBe(true);
      expect(authority.state).toBe("native-playback");
      vi.advanceTimersByTime(500);
      expect(onTimeout1).not.toHaveBeenCalled();

      // Now pause again and let the safety timeout fire
      const onTimeout2 = vi.fn(() => {
        authority.commitCanvasInteractive("handover-safety-timeout");
      });
      authority.beginCanvasHandover("pause-2", 350, onTimeout2);
      vi.advanceTimersByTime(350);
      expect(onTimeout2).toHaveBeenCalledTimes(1);
      expect(authority.state).toBe("canvas-interactive");
      expect(authority.isNativeSurfaceShown).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
