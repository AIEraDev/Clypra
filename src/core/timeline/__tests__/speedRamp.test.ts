import { describe, expect, it } from "vitest";
import { SpeedRampTimeline } from "../speedRamp";

describe("SpeedRampTimeline", () => {
  it("integrates constant speed accurately with initialTrimIn", () => {
    const ramp = new SpeedRampTimeline([{ time: 0, speed: 2.0 }]);
    expect(ramp.getSpeedAt(0)).toBe(2.0);
    expect(ramp.getSpeedAt(5)).toBe(2.0);
    expect(ramp.timelineToSourceTime(3, 1.5)).toBeCloseTo(7.5, 4);
  });

  it("interpolates linear speed ramp monotonically", () => {
    const ramp = new SpeedRampTimeline([
      { time: 0, speed: 1.0, easing: "linear" },
      { time: 2, speed: 3.0, easing: "linear" },
    ]);
    expect(ramp.getSpeedAt(1)).toBeCloseTo(2.0, 2);
    // Integral of (1 + t) from 0..2 = [t + t^2/2]_0^2 = 4.0
    expect(ramp.timelineToSourceTime(2, 0)).toBeCloseTo(4.0, 2);
    expect(ramp.timelineToSourceTime(1.5)).toBeGreaterThan(
      ramp.timelineToSourceTime(1.0),
    );
  });

  it("clamps coincident keyframes, zero/negative speeds, and non-finite inputs safely", () => {
    const ramp = new SpeedRampTimeline([
      { time: 1.0, speed: 0 },
      { time: 1.0, speed: -5 },
      { time: 2.0, speed: Number.NaN },
    ]);
    expect(ramp.getSpeedAt(1.0)).toBeGreaterThanOrEqual(0.01);
    expect(ramp.getSpeedAt(Number.NaN)).toBe(1.0);
    expect(ramp.getSpeedAt(2.0)).toBe(1.0);
    expect(ramp.timelineToSourceTime(Number.NaN, 2.0)).toBe(2.0);
    expect(ramp.timelineToSourceTime(-1, 2.0)).toBe(2.0);
    expect(Number.isFinite(ramp.timelineToSourceTime(3.0, 0))).toBe(true);
  });
});
