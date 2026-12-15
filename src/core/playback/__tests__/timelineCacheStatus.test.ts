import { describe, it, expect, beforeEach } from "vitest";
import {
  computeTimelineCacheSegments,
  isHeavyClip,
  useTimelineCacheStore,
} from "../timelineCacheStatus";
import type { Clip, Track } from "@/types";

const BASE_TRACKS: Track[] = [
  { id: "v1", name: "V1", type: "video", height: 60, visible: true, muted: false, locked: false },
  { id: "v2", name: "V2", type: "animated-overlay", height: 60, visible: true, muted: false, locked: false },
];

function makeClip(overrides: Partial<Clip>): Clip {
  return {
    id: "c1",
    trackId: "v1",
    mediaId: "m1",
    startTime: 0,
    duration: 4,
    trimIn: 0,
    trimOut: 4,
    x: 0,
    y: 0,
    width: 1920,
    height: 1080,
    opacity: 1,
    rotation: 0,
    ...overrides,
  };
}

describe("timelineCacheStatus (Release 7)", () => {
  beforeEach(() => {
    useTimelineCacheStore.getState().reset();
  });

  it("identifies heavy clips with GPU effects or non-normal playback mapping", () => {
    expect(isHeavyClip(makeClip({}))).toBe(false);
    expect(
      isHeavyClip(
        makeClip({
          effects: [{ id: "e1", type: "blur", name: "Blur", enabled: true, intensity: 0.5, params: {} } as any],
        }),
      ),
    ).toBe(true);
    expect(
      isHeavyClip(
        makeClip({
          playbackMapping: { kind: "reverse" } as any,
        }),
      ),
    ).toBe(true);
  });

  it("marks heavy uncached, cached, and dropped segments and merges adjacent buckets", () => {
    const clips = [
      makeClip({ id: "c1", trackId: "v1", startTime: 0, duration: 4 }),
      makeClip({ id: "c2", trackId: "v2", startTime: 2, duration: 2 }), // overlaps 2..4
    ];

    useTimelineCacheStore.getState().recordFrameStatus(0.2, false);
    useTimelineCacheStore.getState().recordFrameStatus(1.5, false);
    useTimelineCacheStore.getState().recordFrameStatus(2.4, true);

    const { cachedBuckets, droppedBuckets } = useTimelineCacheStore.getState();
    const segments = computeTimelineCacheSegments(
      clips,
      BASE_TRACKS,
      0,
      5,
      cachedBuckets,
      droppedBuckets,
    );

    expect(segments).toEqual([
      { startTime: 0, endTime: 2, state: "cached" },
      { startTime: 2, endTime: 3, state: "dropped" },
      { startTime: 3, endTime: 4, state: "heavy-uncached" },
    ]);

    useTimelineCacheStore.getState().invalidateRange(0, 1);
    expect(useTimelineCacheStore.getState().cachedBuckets).toEqual({});
  });
});
