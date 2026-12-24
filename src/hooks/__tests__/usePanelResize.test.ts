import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { usePanelResize } from "../usePanelResize";
import { DEFAULT_PANEL_WIDTH } from "@/store/settingsStore";

describe("panel default width and double-click reset", () => {
  it("defines DEFAULT_PANEL_WIDTH as 400px", () => {
    expect(DEFAULT_PANEL_WIDTH).toBe(400);
  });

  it("resets a resized panel back to defaultSize (400px) on double-click", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      usePanelResize({
        initial: 317,
        defaultSize: DEFAULT_PANEL_WIDTH,
        min: 280,
        max: 640,
        direction: "horizontal",
        onCommit,
      }),
    );

    expect(result.current.size).toBe(317);

    act(() => {
      result.current.handleDoubleClick();
    });

    expect(result.current.size).toBe(400);
    expect(onCommit).toHaveBeenCalledWith(400);
  });

  it("clamps double-click reset within [min, max] bounds", () => {
    const onCommit = vi.fn();
    const { result } = renderHook(() =>
      usePanelResize({
        initial: 320,
        defaultSize: DEFAULT_PANEL_WIDTH,
        min: 280,
        max: 360,
        direction: "horizontal-reverse",
        onCommit,
      }),
    );

    act(() => {
      result.current.handleDoubleClick();
    });

    expect(result.current.size).toBe(360);
    expect(onCommit).toHaveBeenCalledWith(360);
  });
});
