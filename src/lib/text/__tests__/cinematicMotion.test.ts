import { describe, expect, it } from "vitest";
import {
  applyCinematicEasing,
  DEFAULT_CINEMATIC_MOTION,
  resolveCinematicMotion,
  scaleCinematicDuration,
} from "../cinematicMotion";

describe("cinematic motion contract", () => {
  it("uses backward-compatible defaults when no motion config is persisted", () => {
    expect(resolveCinematicMotion(undefined)).toEqual(DEFAULT_CINEMATIC_MOTION);
  });

  it("clamps persisted speed and word transition values", () => {
    expect(
      resolveCinematicMotion({ speed: 20, wordTransitionDuration: -1 }),
    ).toEqual({
      speed: 4,
      easing: "ease-out",
      wordTransitionDuration: 0,
    });
  });

  it("scales authored durations by the master speed", () => {
    expect(scaleCinematicDuration(0.8, { speed: 2 })).toBeCloseTo(0.4);
    expect(scaleCinematicDuration(0.8, { speed: 0.5 })).toBeCloseTo(1.6);
  });

  it("keeps easing deterministic and bounded", () => {
    expect(applyCinematicEasing(0, "ease-in-out")).toBe(0);
    expect(applyCinematicEasing(0.5, "ease-in-out")).toBe(0.5);
    expect(applyCinematicEasing(1, "ease-in-out")).toBe(1);
    expect(applyCinematicEasing(2, "ease-out")).toBe(1);
  });
});
