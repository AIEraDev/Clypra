import { describe, expect, it } from "vitest";
import { toRustProject, validateAndMigrateProjectPayload } from "@/types/serialization";
import type { Project, Track } from "@/types";
import { createTextClip } from "@/lib/text/textClip";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { migrateCaptionOwnership, rebuildCaptionProjections, resolveCaptionRenderClip } from "../captionOwnership";

const track: CaptionTrack = {
  id: "captions", captionModelVersion: 2, name: "Captions", timelineTrackId: "lane",
  visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
  cues: [{ id: "cue", startTicks: 1_000_000, endTicks: 3_000_000, text: "Original", styleVersion: 1 }],
};
function legacy(text: string, startTime: number) {
  return createTextClip({ trackId: "lane", startTime, duration: 2, text,
    canvasWidth: 1920, canvasHeight: 1080, textRole: "caption" });
}

describe("caption ownership", () => {
  it("rebuilds idempotently from the track, ignoring stale bar payload", () => {
    const stale = { ...legacy("Wrong", 7), captionCueId: "cue" };
    const rebuilt = rebuildCaptionProjections([stale], [track]);
    expect(rebuilt[0]).toMatchObject({ id: "caption-projection-cue", text: "Original", startTime: 1, duration: 2 });
    expect(rebuildCaptionProjections(rebuilt, [track])).toEqual(rebuilt);
    expect(resolveCaptionRenderClip(stale, [track]).text).toBe("Original");
  });
  it("links unique legacy matches and preserves unmatched or ambiguous bars as detached", () => {
    const match = legacy(" original ", 1);
    const unmatched = legacy("Different", 1);
    const result = migrateCaptionOwnership([match, unmatched], [track]);
    expect(result.counts).toEqual({ linked: 0, healed: 1, detached: 1 });
    expect(result.clips[1]).toMatchObject({ captionDetached: true });
    const ambiguous = migrateCaptionOwnership([match], [{ ...track, cues: [...track.cues, { ...track.cues[0], id: "other" }] }]);
    expect(ambiguous.counts.detached).toBe(1);
    expect(rebuildCaptionProjections(result.clips, result.tracks)).toHaveLength(2);
  });
  it("round-trips through the project serializer with stable bar IDs and renamed lanes", () => {
    const project: Project = { id: "project", name: "Test", createdAt: 1, updatedAt: 2,
      aspectRatio: "16:9", canvasWidth: 1920, canvasHeight: 1080, frameRate: 30, duration: 5,
      captionModelVersion: 2 };
    const lane: Track = { id: "lane", type: "text", name: "Renamed", muted: false, locked: false, visible: true, height: 40 };
    const bars = rebuildCaptionProjections([], [track]);
    const saved = toRustProject(project, { tracks: [lane], clips: bars, captionTracks: [track], updateModifiedTime: false });
    const loaded = validateAndMigrateProjectPayload(JSON.parse(JSON.stringify(saved)));
    const migrated = migrateCaptionOwnership(loaded.clips, loaded.captionTracks ?? []);
    expect(migrated.tracks).toEqual([track]);
    const reopenedBars = rebuildCaptionProjections(migrated.clips, migrated.tracks);
    expect(JSON.parse(JSON.stringify(reopenedBars))).toEqual(JSON.parse(JSON.stringify(bars)));
    expect(loaded.tracks[0].name).toBe("Renamed");
  });

  it("preserves canonical captions through serialization and track renaming", () => {
    const bars = rebuildCaptionProjections([], [track]);
    const saved = JSON.parse(JSON.stringify({ tracks: [{ ...track, name: "French" }], bars }));
    const loaded = migrateCaptionOwnership(saved.bars, saved.tracks);
    expect(loaded.counts).toEqual({ linked: 1, healed: 0, detached: 0 });
    expect(rebuildCaptionProjections(loaded.clips, loaded.tracks)).toEqual(bars);
  });
});
