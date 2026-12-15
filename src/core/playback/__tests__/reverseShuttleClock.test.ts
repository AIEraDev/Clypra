import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PlaybackClock } from "../PlaybackClock";

describe("PlaybackClock reverse shuttle (Release 7)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("extrapolates backward and ignores forward CPAL samples when speed < 0", () => {
    const clock = new PlaybackClock();
    clock.setDuration(60);
    clock.setNativeClockAuthority(true);
    clock.seek(10);
    clock.completeSeek();

    clock.setSpeed(-2.0);
    clock.play();

    // Even if a stale native position sample arrived, reverse speed must move backward
    clock.resyncNativeClockPosition(10.5, 1.0);

    vi.advanceTimersByTime(1000);
    // 10s - 2.0 * 1.0s = 8.0s
    expect(clock.time).toBeCloseTo(8.0, 2);

    vi.advanceTimersByTime(5000);
    // Clamped at 0
    expect(clock.time).toBe(0);

    clock.dispose();
  });
});
