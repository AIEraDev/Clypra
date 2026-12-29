import { describe, expect, it } from "vitest";
import {
  computeTransitionResizePlacement,
  MAX_TRANSITION_DURATION,
  MIN_TRANSITION_DURATION,
} from "../TransitionIndicator";

describe("TransitionIndicator resize math", () => {
  it("expands symmetrically when dragging left edge outward (negative deltaTime)", () => {
    const result = computeTransitionResizePlacement({
      edge: "left",
      originalDuration: 0.6,
      deltaTime: -0.2,
      cutPoint: 8.0,
      fromClipDuration: 7.5,
      toClipDuration: 11.0,
    });
    expect(result.duration).toBeCloseTo(1.0, 5);
    expect(result.startTime).toBeCloseTo(7.5, 5);
  });

  it("shrinks symmetrically when dragging left edge inward (positive deltaTime)", () => {
    const result = computeTransitionResizePlacement({
      edge: "left",
      originalDuration: 1.0,
      deltaTime: 0.25,
      cutPoint: 8.0,
      fromClipDuration: 7.5,
      toClipDuration: 11.0,
    });
    expect(result.duration).toBeCloseTo(0.5, 5);
    expect(result.startTime).toBeCloseTo(7.75, 5);
  });

  it("expands symmetrically when dragging right edge outward (positive deltaTime)", () => {
    const result = computeTransitionResizePlacement({
      edge: "right",
      originalDuration: 0.6,
      deltaTime: 0.4,
      cutPoint: 8.0,
      fromClipDuration: 7.5,
      toClipDuration: 11.0,
    });
    expect(result.duration).toBeCloseTo(1.4, 5);
    expect(result.startTime).toBeCloseTo(7.3, 5);
  });

  it("clamps to min/max and adjacent clip durations", () => {
    const tooSmall = computeTransitionResizePlacement({
      edge: "right",
      originalDuration: 0.6,
      deltaTime: -5,
      cutPoint: 8.0,
      fromClipDuration: 7.5,
      toClipDuration: 11.0,
    });
    expect(tooSmall.duration).toBe(MIN_TRANSITION_DURATION);

    const limitedByClip = computeTransitionResizePlacement({
      edge: "right",
      originalDuration: 0.6,
      deltaTime: 5,
      cutPoint: 8.0,
      fromClipDuration: 1.2,
      toClipDuration: 11.0,
    });
    expect(limitedByClip.duration).toBe(1.2);
    expect(limitedByClip.startTime).toBeCloseTo(7.4, 5);

    const limitedByMax = computeTransitionResizePlacement({
      edge: "right",
      originalDuration: 0.6,
      deltaTime: 10,
      cutPoint: 8.0,
      fromClipDuration: 20,
      toClipDuration: 20,
    });
    expect(limitedByMax.duration).toBe(MAX_TRANSITION_DURATION);
    expect(limitedByMax.startTime).toBeCloseTo(5.5, 5);
  });
});
