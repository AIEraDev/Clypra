import { describe, expect, it } from "vitest";
import { shouldAcceptProgressiveScrubFrame } from "../programReadbackCanvas";

describe("shouldAcceptProgressiveScrubFrame", () => {
  it("accepts a newer generation while paused even if the playhead kept moving", () => {
    expect(
      shouldAcceptProgressiveScrubFrame({
        isActive: true,
        sameProject: true,
        sameEpoch: true,
        isCurrentlyPlaying: false,
        requestGeneration: 12,
        lastPaintedGeneration: 9,
      }),
    ).toBe(true);
  });

  it("rejects older out-of-order generations so the canvas never regresses", () => {
    expect(
      shouldAcceptProgressiveScrubFrame({
        isActive: true,
        sameProject: true,
        sameEpoch: true,
        isCurrentlyPlaying: false,
        requestGeneration: 8,
        lastPaintedGeneration: 12,
      }),
    ).toBe(false);
  });

  it("rejects paused scrub frames once playback starts or project/epoch changes", () => {
    expect(
      shouldAcceptProgressiveScrubFrame({
        isActive: true,
        sameProject: true,
        sameEpoch: true,
        isCurrentlyPlaying: true,
        requestGeneration: 15,
        lastPaintedGeneration: 12,
      }),
    ).toBe(false);

    expect(
      shouldAcceptProgressiveScrubFrame({
        isActive: true,
        sameProject: false,
        sameEpoch: true,
        isCurrentlyPlaying: false,
        requestGeneration: 15,
        lastPaintedGeneration: 12,
      }),
    ).toBe(false);

    expect(
      shouldAcceptProgressiveScrubFrame({
        isActive: true,
        sameProject: true,
        sameEpoch: false,
        isCurrentlyPlaying: false,
        requestGeneration: 15,
        lastPaintedGeneration: 12,
      }),
    ).toBe(false);
  });
});
