import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: any[]) => mockInvoke(...args),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

vi.mock("@/lib/platform/tauri", () => ({
  isTauriRuntime: () => true,
}));

vi.mock("@/hooks/usePlaybackClock", () => ({
  usePlaybackClock: () => ({ time: 1.0, state: "paused", duration: 10, speed: 1 }),
}));

vi.mock("@/core/evaluation/evaluator", () => ({
  evaluateTimelineSceneCached: () => ({ visualLayers: [], metadata: {} }),
}));

vi.mock("@/components/editor/preview/nativeVideoPreview", () => ({
  buildNativeFrameRequest: () => ({ canvasWidth: 960, canvasHeight: 540 }),
}));

vi.mock("../VideoScopeCanvas", () => ({
  VideoScopeCanvas: () => <div data-testid="scope-canvas" />,
}));

import { VideoScopesModal } from "../VideoScopesModal";

describe("Phase 3 / C3 — VideoScopesModal", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockInvoke.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("enforces single in-flight scope IPC request and exposes localized controls", () => {
    // Keep the first scope request unresolved while multiple poll ticks fire
    let resolveFirst!: (v: unknown) => void;
    mockInvoke.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
    );

    const onClose = vi.fn();
    render(<VideoScopesModal isOpen onClose={onClose} />);

    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "preview.scopes.waveform" }),
    ).toHaveAttribute("aria-pressed", "true");

    // Advance past 3 poll intervals — must NOT overlap new GPU scope renders
    vi.advanceTimersByTime(600);
    expect(mockInvoke).toHaveBeenCalledTimes(1);

    // Close button is accessible & localized
    fireEvent.click(
      screen.getByRole("button", { name: "preview.scopes.close" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    resolveFirst({});
  });
});
