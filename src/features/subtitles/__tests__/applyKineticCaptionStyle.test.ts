import { describe, expect, it } from "vitest";
import { createTextClip } from "@/lib/text/textClip";
import { CAPTION_MODEL_VERSION, DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { planKineticCaptionApplication } from "../applyKineticCaptionStyle";
import { KINETIC_CAPTION_PRESETS } from "../kineticCaptions";

const style = KINETIC_CAPTION_PRESETS[0];
function makeClip(id: string, startTime: number) {
  return {
    ...createTextClip({
      trackId: "timeline-text", startTime, duration: 1, text: id,
      canvasWidth: 1080, canvasHeight: 1920, textRole: "caption",
    }),
    id,
  };
}
function apply(clips: ReturnType<typeof makeClip>[], tracks: CaptionTrack[], selected: string[]) {
  return planKineticCaptionApplication(clips, tracks, tracks[0]?.id ?? null, new Set(selected),
    [{ id: "video", startTime: 0, duration: 5 }], style, 1080, 1920, 30);
}
describe("applying kinetic captions", () => {
  it("hydrates legacy clips without cue links and shares a caption track", () => {
    const clips = [makeClip("one", 1), makeClip("two", 2)];
    const result = apply(clips, [], []);
    expect(result.updates).toHaveLength(2);
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0].before).toBeUndefined();
    expect(result.tracks[0].after.cues).toHaveLength(2);
    for (const { clip, patch } of result.updates) {
      expect(patch.resolvedChoreography?.beats.length).toBeGreaterThan(0);
      expect(result.tracks[0].after.cues.find((cue) => cue.id === patch.captionCueId)?.text).toBe(clip.text);
      expect(clip.startTime).toBeGreaterThan(0);
    }
  });

  it("updates a selected legacy caption by source overlap without touching other clips", () => {
    const clips = [makeClip("inside", 2), makeClip("outside", 7)];
    expect(apply(clips, [], ["video"]).updates.map(({ clip }) => clip.id)).toEqual(["inside"]);
    expect(apply(clips, [], ["unrelated"]).updates).toHaveLength(0);
  });

  it("uses existing cue identities and respects locked tracks", () => {
    const clip = { ...makeClip("one", 1), captionCueId: "cue" };
    const track: CaptionTrack = {
      id: "track", captionModelVersion: CAPTION_MODEL_VERSION, name: "Captions",
      visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
      cues: [{ id: "cue", startTicks: 1000000, endTicks: 2000000, text: "one", styleVersion: 1 }],
    };
    const result = apply([clip], [track], [clip.id]);
    expect(result.updates[0].patch.captionCueId).toBe("cue");
    expect(result.tracks[0].before).toBe(track);
    expect(apply([clip], [{ ...track, locked: true }], [clip.id]).updates).toHaveLength(0);
  });
});
