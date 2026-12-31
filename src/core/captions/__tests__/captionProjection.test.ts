import { describe, expect, it } from "vitest";
import { syncCaptionProjection } from "../captionProjection";
import { createSyntheticWordTicks } from "@/types/captions";
import type { CaptionTrack } from "@/types/captions";
import type { TextClip } from "@/types";

const track: CaptionTrack = {
  id: "captions-1",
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
    {
      id: "cue-1",
      startTicks: 1_000_000,
      endTicks: 3_000_000,
      text: "Original",
      styleVersion: 1,
    },
  ],
};

const projection = {
  id: "text-1",
  kind: "text",
  textRole: "caption",
  captionCueId: "cue-1",
  startTime: 4,
  duration: 1.5,
  text: "Edited",
} as TextClip;

describe("syncCaptionProjection", () => {
  const tracks = [track];

  it("projects text and timeline timing into the canonical cue", () => {
    expect(syncCaptionProjection(tracks, projection)?.[0].cues[0]).toMatchObject({
      id: "cue-1",
      startTicks: 4_000_000,
      endTicks: 5_500_000,
      text: "Edited",
    });
    expect(track.cues[0].text).toBe("Original");
  });

  it("leaves tracks unchanged for non-caption and unlinked clips", () => {
    expect(
      syncCaptionProjection(tracks, { ...projection, textRole: "title" }),
    ).toBe(tracks);
    expect(
      syncCaptionProjection(tracks, { ...projection, captionCueId: undefined }),
    ).toBe(tracks);
  });
});

describe("createSyntheticWordTicks", () => {
  it("stores deterministic, contiguous ticks across the cue interval", () => {
    expect(createSyntheticWordTicks("cue-typed", "one two three", 100, 1000)).toEqual([
      { id: "tw_cue-typed_0", cueId: "cue-typed", text: "one", startTicks: 100, endTicks: 400 },
      { id: "tw_cue-typed_1", cueId: "cue-typed", text: "two", startTicks: 400, endTicks: 700 },
      { id: "tw_cue-typed_2", cueId: "cue-typed", text: "three", startTicks: 700, endTicks: 1000 },
    ]);
  });

  it("returns no ticks for empty text or an empty interval", () => {
    expect(createSyntheticWordTicks("cue", "   ", 0, 100)).toEqual([]);
    expect(createSyntheticWordTicks("cue", "word", 100, 100)).toEqual([]);
  });
});
