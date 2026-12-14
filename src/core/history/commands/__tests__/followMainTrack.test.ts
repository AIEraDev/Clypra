import { describe, it, expect } from "vitest";
import { RippleDeleteRangeCommand } from "../RippleDeleteRangeCommand";
import { RemoveGapCommand } from "../GapCommands";
import { followRippleTrim } from "@/lib/timeline/followMainTrack";
import type { Clip, Track } from "@/types";
import type { Gap } from "@/types/gap";

const track = (id: string, type: Track["type"], locked = false): Track => ({
  id, name: id, type, muted: false, locked, visible: true, height: 52,
});

const clip = (id: string, trackId: string, startTime: number, duration: number): Clip => ({
  id, trackId, mediaId: id, name: id, kind: trackId.startsWith("a") ? "audio" : "video",
  startTime, duration, trimIn: 0, trimOut: duration,
  x: 0, y: 0, width: 0, height: 0, opacity: 1, rotation: 0,
});

const state = (clips: Clip[], gaps: Gap[] = [], locked = false) => ({
  tracks: [track("v1", "video"), track("a1", "audio", locked), track("a2", "audio")],
  mainVideoTrackId: "v1",
  clips,
  gaps,
  epoch: 1,
});

const starts = (clips: Clip[]) => Object.fromEntries(clips.map((c) => [c.id, c.startTime]));

/** A-roll split at 10s, voiceover recorded from the split point. */
const voiceover = () => [clip("intro", "v1", 0, 10), clip("body", "v1", 10, 30), clip("vo", "a1", 10, 8)];

describe("other tracks follow the main video track", () => {
  it("keeps a voiceover on its footage when the A-roll before it is deleted, and undoes", () => {
    const before = state(voiceover());
    const command = new RippleDeleteRangeCommand(["intro"]);
    const next = command.apply(before);

    expect(starts(next.clips)).toEqual({ body: 0, vo: 0 });
    const undone = command.invert().apply(next);
    expect(starts(undone.clips)).toEqual({ intro: 0, body: 10, vo: 10 });
  });

  it("moves a clip that started just before the cut to the cut point", () => {
    const next = new RippleDeleteRangeCommand(["intro"]).apply(
      state([clip("intro", "v1", 5, 5), clip("body", "v1", 10, 30), clip("vo", "a1", 9.8, 8)]),
    );
    expect(starts(next.clips).vo).toBeCloseTo(5);
  });

  it("leaves earlier clips and locked tracks alone", () => {
    const music = clip("music", "a2", 0, 60);
    const next = new RippleDeleteRangeCommand(["intro"]).apply(state([...voiceover(), music], [], true));
    expect(starts(next.clips)).toEqual({ body: 0, vo: 10, music: 0 });
  });

  it("does not move other tracks when the deletion is not on the main track", () => {
    const next = new RippleDeleteRangeCommand(["vo"]).apply(
      state([...voiceover(), clip("later", "a2", 25, 5)]),
    );
    expect(starts(next.clips)).toEqual({ intro: 0, body: 10, later: 25 });
  });

  it("never shifts twice when both tracks lose the same span, or overlaps clips", () => {
    const next = new RippleDeleteRangeCommand(["intro", "head"]).apply(
      state([...voiceover().slice(0, 2), clip("head", "a1", 0, 10), clip("tail", "a1", 10, 8)]),
    );
    expect(starts(next.clips)).toEqual({ body: 0, tail: 0 });

    const blocked = new RippleDeleteRangeCommand(["intro"]).apply(
      state([...voiceover().slice(0, 2), clip("head", "a1", 0, 10), clip("tail", "a1", 10, 8)]),
    );
    expect(starts(blocked.clips)).toEqual({ body: 0, head: 0, tail: 10 });
  });

  it("follows when a gap on the main track is closed, and undoes", () => {
    const gap: Gap = { id: "g", trackId: "v1", startTime: 0, duration: 10, protected: false, type: "auto", metadata: {} } as Gap;
    const before = state([clip("body", "v1", 10, 30), clip("vo", "a1", 10, 8)], [gap]);
    const command = new RemoveGapCommand("g");
    const next = command.apply(before);
    expect(starts(next.clips)).toEqual({ body: 0, vo: 0 });
    expect(starts(command.invert().apply(next).clips)).toEqual({ body: 10, vo: 10 });
  });

  it("follows a ripple trim in both directions", () => {
    const full = clip("body", "v1", 0, 30);
    const short = { ...full, duration: 20 };
    const trim = (before: Clip, after: Clip, side: "left" | "right", voStart: number) =>
      starts(
        followRippleTrim({
          ...state([after, clip("vo", "a1", voStart, 4)]),
          mainTrackId: "v1",
          before,
          after,
          side,
        }).clips,
      ).vo;

    expect(trim(full, short, "left", 10)).toBe(0); // 10s trimmed off the head
    expect(trim(short, full, "left", 0)).toBe(10); // and restored
    expect(trim(full, short, "right", 25)).toBe(20); // tail trimmed
    expect(trim(full, short, "right", 8)).toBe(8); // before the trimmed tail
  });
});
