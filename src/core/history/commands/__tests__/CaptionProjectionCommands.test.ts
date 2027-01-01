import { describe, expect, it } from "vitest";
import type { CaptionTrack } from "@/types/captions";
import type { TextClip } from "@/types";
import { captionOwnedCommand } from "@/core/captions/captionBarEdits";
import type { Command } from "@/core/history/Command";
import { UpdateClipCommand } from "../UpdateClipCommand";
import { MoveClipCommand } from "../MoveClipCommand";
import { TrimClipCommand } from "../TrimClipCommand";

const cueTrack: CaptionTrack = {
  id: "track-captions",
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
  cues: [{ id: "cue-1", startTicks: 1_000_000, endTicks: 3_000_000, text: "Before", styleVersion: 1 }],
};

const caption = {
  id: "clip-caption",
  kind: "text",
  trackId: "track-timeline",
  mediaId: "",
  startTime: 1,
  duration: 2,
  trimIn: 0,
  trimOut: 2,
  x: 0,
  y: 0,
  width: 600,
  height: 100,
  opacity: 1,
  rotation: 0,
  text: "Before",
  textRole: "caption",
  captionCueId: "cue-1",
} as TextClip;

const baseState = () => ({ clips: [caption], captionTracks: [cueTrack], epoch: 0 });
function applyOwned(command: Command) {
  const state = baseState();
  return captionOwnedCommand(command, state, { width: 1920, height: 1080, fps: 30 }).apply(state) as typeof state;
}

describe("caption projection timeline commands", () => {
  it("updates canonical cue text in the same undoable clip command", () => {
    const next = applyOwned(new UpdateClipCommand("clip-caption", {}, { text: "After" } as Partial<TextClip>));
    expect(next.clips[0]).toMatchObject({ text: "After" });
    expect(next.captionTracks?.[0].cues[0].text).toBe("After");
  });

  it("moves the cue with its timeline projection", () => {
    const next = applyOwned(new MoveClipCommand("clip-caption", "track-timeline", "track-timeline", 1, 4));
    expect(next.captionTracks?.[0].cues[0]).toMatchObject({ startTicks: 4_000_000, endTicks: 6_000_000 });
  });

  it("trims the cue end with its timeline projection", () => {
    const next = applyOwned(new TrimClipCommand("clip-caption", 0, 2, 2, 0, 1.25, 1.25));
    expect(next.captionTracks?.[0].cues[0]).toMatchObject({ startTicks: 1_000_000, endTicks: 2_250_000 });
  });
});
