import { describe, expect, it } from "vitest";
import type { CaptionTrack } from "@/types/captions";
import { KINETIC_CAPTION_PACK } from "../kineticCaptions";
import { createKineticCaptionRun } from "../kineticCaptionGroups";

const track: CaptionTrack = {
  id: "track-1",
  captionModelVersion: 2,
  name: "Captions",
  visible: true,
  locked: false,
  defaultStyle: {
    text: "",
    fontFamily: "Inter Variable",
    fontSize: 36,
    color: "#ffffff",
    align: "center",
    verticalAlign: "middle",
    fontWeight: 700,
    fontStyle: "normal",
    lineHeight: 1.25,
    letterSpacing: 0,
  },
  cues: [
    { id: "cue-1", startTicks: 0, endTicks: 1_000_000, text: "One", styleVersion: 1 },
    { id: "cue-2", startTicks: 1_000_000, endTicks: 2_500_000, text: "two words", styleVersion: 1 },
  ],
};

describe("createKineticCaptionRun", () => {
  it("stores one solved plan and one group for a contiguous cue run", () => {
    const result = createKineticCaptionRun(
      track,
      ["cue-1", "cue-2"],
      KINETIC_CAPTION_PACK[0],
      1920,
      1080,
      30,
    );
    expect(result.track.kineticGroups).toHaveLength(1);
    expect(result.group.cueIds).toEqual(["cue-1", "cue-2"]);
    expect(result.group.resolvedChoreography.beats.length).toBeGreaterThan(0);
    expect(result.track.cues.map((cue) => cue.groupId)).toEqual([result.group.id, result.group.id]);
    expect(result.text).toBe("One two words");
  });

  it("rejects noncontiguous cue runs", () => {
    const noncontiguous = { ...track, cues: [...track.cues, { id: "cue-3", startTicks: 4, endTicks: 5, text: "Three", styleVersion: 1 }] };
    expect(() =>
      createKineticCaptionRun(noncontiguous, ["cue-1", "cue-3"], KINETIC_CAPTION_PACK[0], 1920, 1080, 30),
    ).toThrow("contiguous run");
  });
});
