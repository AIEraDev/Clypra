import { describe, expect, it } from "vitest";
import { CommandJournal } from "../../CommandJournal";
import { SetTrackHeightCommand } from "../TrackCommands";
import type { Track } from "@/types";

const originalTrack: Track = {
  id: "track-1",
  type: "video",
  name: "Video 1",
  muted: false,
  locked: false,
  visible: true,
  height: 80,
};

describe("SetTrackHeightCommand", () => {
  it("applies a persisted preset and restores the prior row height on undo", () => {
    const journal = new CommandJournal({ maxSize: 10, enableCoalescing: false, coalescingWindowMs: 0 });
    const initialState = { tracks: [originalTrack], clips: [], mainVideoTrackId: "track-1", epoch: 0 };

    const applied = journal.execute(new SetTrackHeightCommand("track-1", "small"), initialState);
    expect(applied.tracks[0]).toMatchObject({ height: 40, heightPreset: "small" });

    const undone = journal.undo(applied);
    expect(undone.tracks[0]).toEqual(originalTrack);
  });

  it("keeps the selected preset visible through the visual track spec", async () => {
    const { getTrackVisualSpec } = await import("@/lib/timeline/trackTypeConfig");
    const track = { ...originalTrack, height: 120, heightPreset: "large" as const };
    expect(getTrackVisualSpec(track, [track], "track-1").height).toBe(120);
  });
});
