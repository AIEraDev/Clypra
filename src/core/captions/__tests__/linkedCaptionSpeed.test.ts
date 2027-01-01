import { describe, expect, it } from "vitest";
import type { Clip } from "@/types";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { createTextClip } from "@/lib/text/textClip";
import { rebuildCaptionProjections } from "../captionOwnership";
import { LinkedCaptionSpeedCommand } from "../retimeLinkedCaptions";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { CommandJournal } from "@/core/history/CommandJournal";
import { sourceRangeToClipTimeline } from "@/core/timeline/sourceTime";
import { resolveClipSourceTime } from "@/core/timeline/sourceTime";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { WORD_HIGHLIGHT_STYLE } from "@/features/subtitles/kineticCaptions";
import { useTimelineStore } from "@/store/timelineStore";
import { useHistoryStore } from "@/store/historyStore";

const dimensions = { width: 1920, height: 1080, fps: 30 };
function fixture() {
  const media: Clip = { id: "media", kind: "video", trackId: "video", mediaId: "asset",
    startTime: 10, duration: 8, trimIn: 2, trimOut: 10, x: 0, y: 0, width: 1920,
    height: 1080, opacity: 1, rotation: 0, playbackMapping: { kind: "normal", speed: 1 } };
  const track: CaptionTrack = { id: "track", timelineTrackId: "lane", captionModelVersion: 2,
    name: "Captions", visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: [{ id: "cue", startTicks: 12_000_000, endTicks: 14_000_000, text: "hello world", styleVersion: 1 }],
    syntheticWordTicksByCueId: { cue: [
      { id: "w1", cueId: "cue", text: "hello", startTicks: 12_000_000, endTicks: 13_000_000 },
      { id: "w2", cueId: "cue", text: "world", startTicks: 13_000_000, endTicks: 14_000_000 },
    ] } };
  const bar = { ...createTextClip({ trackId: "lane", startTime: 12, duration: 2, text: "hello world",
    canvasWidth: 1920, canvasHeight: 1080, textRole: "caption" }), captionCueId: "cue", linkedClipId: media.id };
  return { clips: rebuildCaptionProjections([media, bar], [track]), captionTracks: [track], epoch: 0 };
}

describe("linked caption speed changes", () => {
  it("routes a speed edit through history and restores linked cues on undo", () => {
    const initial = fixture();
    useHistoryStore.getState().clear();
    useTimelineStore.setState(initial);
    useHistoryStore.getState().execute(new UpdateClipCommand("media", {},
      { speed: 2, duration: 4, playbackMapping: { kind: "normal", speed: 2 } }));
    expect(useTimelineStore.getState().captionTracks[0].cues[0].startTicks).toBe(11_000_000);
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().captionTracks).toEqual(initial.captionTracks);
    useHistoryStore.getState().redo();
    expect(useTimelineStore.getState().captionTracks[0].cues[0].endTicks).toBe(12_000_000);
    useHistoryStore.getState().clear();
  });

  it("retimes cues and word ticks with the media in one undo/redo step", () => {
    const initial = fixture();
    const journal = new CommandJournal();
    const inner = new UpdateClipCommand("media", { speed: 1, duration: 8, playbackMapping: { kind: "normal", speed: 1 } },
      { speed: 2, duration: 4, playbackMapping: { kind: "normal", speed: 2 } });
    const sped = journal.execute(new LinkedCaptionSpeedCommand(inner, "media", dimensions), initial);
    expect(sped.captionTracks[0].cues[0]).toMatchObject({ startTicks: 11_000_000, endTicks: 12_000_000 });
    expect(sped.captionTracks[0].syntheticWordTicksByCueId?.cue[1]).toMatchObject({ startTicks: 11_500_000, endTicks: 12_000_000 });
    expect(sped.clips.find((clip) => clip.id === "caption-projection-cue")).toMatchObject({ startTime: 11, duration: 1 });
    const undone = journal.undo(sped);
    expect(undone.captionTracks).toEqual(initial.captionTracks);
    expect(undone.clips).toEqual(initial.clips);
    expect(journal.redo(undone).captionTracks).toEqual(sped.captionTracks);
  });

  it("maps source intervals through slow, reversed and trimmed playback", () => {
    const media = fixture().clips.find((clip) => clip.id === "media")!;
    expect(sourceRangeToClipTimeline({ ...media, duration: 16, playbackMapping: { kind: "normal", speed: 0.5 } }, 4, 6))
      .toEqual({ start: 14, end: 18 });
    expect(sourceRangeToClipTimeline({ ...media, playbackMapping: { kind: "reverse", speed: 1 } }, 4, 6))
      .toEqual({ start: 14, end: 16 });
    expect(sourceRangeToClipTimeline(media, 0, 1)).toBeNull();
    expect(sourceRangeToClipTimeline(media, 1, 4)).toEqual({ start: 10, end: 12 });
    expect(sourceRangeToClipTimeline({ ...media, playbackMapping: { kind: "freeze", atSourceTime: 4 } }, 4, 6)).toBeNull();
  });

  it("leaves unrelated captions alone", () => {
    const initial = fixture();
    const command = new LinkedCaptionSpeedCommand(new UpdateClipCommand("media", {},
      { speed: 2, duration: 4, playbackMapping: { kind: "normal", speed: 2 } }), "different", dimensions);
    expect(command.apply(initial).captionTracks).toEqual(initial.captionTracks);
  });

  it("re-solves grouped captions after a speed change without losing word timing", () => {
    const initial = fixture();
    const run = createKineticCaptionRun(initial.captionTracks[0], ["cue"], WORD_HIGHLIGHT_STYLE, 1920, 1080, 30);
    initial.captionTracks = [run.track];
    initial.clips = rebuildCaptionProjections(initial.clips, initial.captionTracks);
    const command = new LinkedCaptionSpeedCommand(new UpdateClipCommand("media", {},
      { speed: 0.5, duration: 16, playbackMapping: { kind: "normal", speed: 0.5 } }), "media", dimensions);
    const next = command.apply(initial);
    expect(next.captionTracks[0].cues[0]).toMatchObject({ startTicks: 14_000_000, endTicks: 18_000_000 });
    expect(next.captionTracks[0].kineticGroups?.[0].id).toBe(run.group.id);
    expect(next.captionTracks[0].kineticGroups?.[0].resolvedChoreography).not.toEqual(run.group.resolvedChoreography);
    expect(command.invert().apply(next).captionTracks).toEqual(initial.captionTracks);
  });

  it("maps ramped source intervals through the playback resolver", () => {
    const media = fixture().clips[0];
    const ramp: Clip = { ...media, playbackMapping: { kind: "speed_ramp",
      keyframes: [{ time: 0, speed: 1 }, { time: 8, speed: 2 }] } };
    const a = resolveClipSourceTime(ramp, 12).sourceTime;
    const b = resolveClipSourceTime(ramp, 15).sourceTime;
    const range = sourceRangeToClipTimeline(ramp, a, b);
    expect(range?.start).toBeCloseTo(12, 4);
    expect(range?.end).toBeCloseTo(15, 4);
  });
});
