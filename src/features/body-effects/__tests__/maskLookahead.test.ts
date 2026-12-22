import { describe, expect, it } from "vitest";
import {
  buildMaskLookaheadRequests,
  makeMaskLookaheadWindowKey,
} from "../segmentation/maskLookahead";

describe("body mask lookahead policy", () => {
  it("keeps the visible frame first and schedules a bounded forward window during playback", () => {
    const requests = buildMaskLookaheadRequests({
      currentTime: 10,
      mode: "playback",
      direction: 1,
      frameStep: 1 / 30,
      playbackFrames: 3,
    });

    expect(requests.map((request) => request.time)).toEqual([
      10,
      10 + 1 / 30,
      10 + 2 / 30,
      10 + 3 / 30,
    ]);
    expect(requests[0]?.priority).toBe("visible");
    expect(requests.slice(1).every((request) => request.priority === "lookahead")).toBe(true);
  });

  it("looks both directions around a paused seek without duplicating the visible frame", () => {
    const requests = buildMaskLookaheadRequests({
      currentTime: 5,
      mode: "paused",
      frameStep: 0.1,
      pausedFrames: 2,
    });

    expect(requests.map((request) => request.time)).toEqual([5, 5.1, 4.9, 5.2, 4.8]);
  });

  it("clamps to clip boundaries and deduplicates clamped timestamps", () => {
    const requests = buildMaskLookaheadRequests({
      currentTime: 0.05,
      duration: 0.1,
      mode: "paused",
      frameStep: 0.1,
      pausedFrames: 3,
    });

    expect(requests.map((request) => request.time)).toEqual([0.05, 0]);
  });

  it("uses a stable half-second window key for repeated playback ticks", () => {
    expect(makeMaskLookaheadWindowKey(10.01, "playback", 1)).toBe(
      makeMaskLookaheadWindowKey(10.49, "playback", 1),
    );
    expect(makeMaskLookaheadWindowKey(10.51, "playback", 1)).not.toBe(
      makeMaskLookaheadWindowKey(10.49, "playback", 1),
    );
    expect(makeMaskLookaheadWindowKey(10.49, "playback", 1)).not.toBe(
      makeMaskLookaheadWindowKey(10.49, "playback", -1),
    );
  });
});
