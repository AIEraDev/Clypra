import React from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShuttleSpeedHud } from "../ShuttleSpeedHud";
import { emitShuttleHud } from "@/core/playback/shuttleHudBus";

describe("ShuttleSpeedHud", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("slides down on J/K/L shuttle change, updates in place without hiding on rapid presses, and slides out after idle", () => {
    render(<ShuttleSpeedHud autoHideMs={1000} />);

    // Hidden / not mounted initially
    expect(screen.queryByTestId("shuttle-speed-hud")).toBeNull();

    // First press: L -> 1x
    act(() => {
      emitShuttleHud({ direction: "forward", speed: 1 });
    });

    const hud = screen.getByTestId("shuttle-speed-hud");
    expect(hud.getAttribute("data-visible")).toBe("true");
    expect(screen.getByTestId("shuttle-speed-hud-value").textContent).toBe("1×");

    // Advance 700ms (still visible) and press L again -> 2x
    // Must update the SAME active node in place and reset the auto-hide timer
    act(() => {
      vi.advanceTimersByTime(700);
      emitShuttleHud({ direction: "forward", speed: 2 });
    });

    expect(screen.getByTestId("shuttle-speed-hud")).toBe(hud);
    expect(hud.getAttribute("data-visible")).toBe("true");
    expect(screen.getByTestId("shuttle-speed-hud-value").textContent).toBe("2×");

    // 500ms after the second press (1200ms total): still visible because timer reset
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(hud.getAttribute("data-visible")).toBe("true");

    // Press J -> -2x reverse updates in place again
    act(() => {
      emitShuttleHud({ direction: "reverse", speed: -2 });
    });
    expect(hud.getAttribute("data-visible")).toBe("true");
    expect(screen.getByTestId("shuttle-speed-hud-value").textContent).toBe("-2×");

    // After full 1000ms idle -> slides back up
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(hud.getAttribute("data-visible")).toBe("false");
  });

  it("shows paused state cleanly without a speed badge", () => {
    render(<ShuttleSpeedHud autoHideMs={1000} />);

    act(() => {
      emitShuttleHud({ direction: "paused", speed: 0 });
    });

    const hud = screen.getByTestId("shuttle-speed-hud");
    expect(hud.getAttribute("data-visible")).toBe("true");
    expect(screen.queryByTestId("shuttle-speed-hud-value")).toBeNull();
  });
});
