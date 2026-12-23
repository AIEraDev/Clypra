import { describe, expect, it } from "vitest";
import { shouldClearTimelineSelectionOnPlaybackStart } from "../usePlaybackClock";

describe("program playback selection policy", () => {
  it("clears selection when program playback starts from a paused state", () => {
    expect(shouldClearTimelineSelectionOnPlaybackStart("program", "paused")).toBe(true);
    expect(shouldClearTimelineSelectionOnPlaybackStart("program", "stopped")).toBe(true);
  });

  it("does not clear selection while already playing or during source playback", () => {
    expect(shouldClearTimelineSelectionOnPlaybackStart("program", "playing")).toBe(false);
    expect(shouldClearTimelineSelectionOnPlaybackStart("source", "paused")).toBe(false);
    expect(shouldClearTimelineSelectionOnPlaybackStart(null, "paused")).toBe(false);
  });
});
