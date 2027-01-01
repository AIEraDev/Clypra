import { describe, expect, it } from "vitest";
import { createTextClip } from "@/lib/text/textClip";
import { resolveKineticCaptionTargets } from "../kineticCaptionSelection";

function caption(id: string, cueId: string, mediaId: string) {
  const clip = createTextClip({
    trackId: "captions", startTime: 0, duration: 1, text: id,
    canvasWidth: 1920, canvasHeight: 1080, textRole: "caption",
  });
  return { ...clip, id, captionCueId: cueId, linkedClipId: mediaId };
}

describe("kinetic caption targets", () => {
  const clips = [
    caption("a", "cue-a", "video-a"),
    caption("b", "cue-b", "video-b"),
    { ...caption("group", "cue-c", "video-a"), captionCueIds: ["cue-c", "cue-d"] },
  ];
  const active = new Set(["cue-a", "cue-c", "cue-d"]);

  it("applies to the active track when nothing is selected", () => {
    expect(resolveKineticCaptionTargets(clips, new Set(), new Set(), active).map((c) => c.id))
      .toEqual(["a", "group"]);
  });

  it("limits media selections to their linked captions", () => {
    expect(resolveKineticCaptionTargets(clips, new Set(["video-b"]), new Set(["video-b"]), active).map((c) => c.id))
      .toEqual(["b"]);
  });

  it("does not expand an unrelated selection to the active track", () => {
    expect(resolveKineticCaptionTargets(clips, new Set(["title"]), new Set(), active)).toEqual([]);
  });
});
