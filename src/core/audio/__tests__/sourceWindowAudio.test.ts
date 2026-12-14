import { describe, expect, it } from "vitest";
import {
  buildSourceWindowAudioTimeline,
  computeSourceAudioWindow,
  shouldRefreshSourceAudioWindow,
} from "../nativeAudioTimeline";

describe("Source preview windowed audio loader", () => {
  it("computes a bounded 60s window around seek positions in 1h+ videos", () => {
    const duration = 3776.565; // ~1h02m
    expect(computeSourceAudioWindow(0, duration)).toEqual({ start: 0, end: 60 });
    expect(computeSourceAudioWindow(2842, duration)).toEqual({
      start: 2840,
      end: 2900,
    });
    expect(computeSourceAudioWindow(3760, duration)).toEqual({
      start: 3758,
      end: 3776.565,
    });
  });

  it("refreshes only on out-of-window seeks or when approaching window end", () => {
    const duration = 3776;
    const loaded = { start: 2840, end: 2900 };

    expect(shouldRefreshSourceAudioWindow(2850, loaded, duration)).toBe(false);
    expect(shouldRefreshSourceAudioWindow(2887, loaded, duration)).toBe(false);
    expect(shouldRefreshSourceAudioWindow(2888, loaded, duration)).toBe(true);
    expect(shouldRefreshSourceAudioWindow(100, loaded, duration)).toBe(true);
    expect(shouldRefreshSourceAudioWindow(2910, loaded, duration)).toBe(true);
    expect(
      shouldRefreshSourceAudioWindow(3770, { start: 3716, end: 3776 }, duration),
    ).toBe(false);
  });

  it("builds a single-clip native audio snapshot aligned to timeline ticks", () => {
    const snapshot = buildSourceWindowAudioTimeline(
      { id: "asset-mkv", path: "/media/Nine_to_Six.mkv" },
      2840,
      2900,
    );

    expect(snapshot.clips).toHaveLength(1);
    expect(snapshot.clips[0]).toMatchObject({
      clipId: "source-preview-asset-mkv",
      path: "/media/Nine_to_Six.mkv",
      timelineStartTicks: 2_840_000_000,
      sourceStartTicks: 2_840_000_000,
      durationTicks: 60_000_000,
      preservePitch: true,
      clipSpeed: 1,
    });
  });
});
