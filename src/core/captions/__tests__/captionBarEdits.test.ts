import { describe, expect, it } from "vitest";
import type { TextClip } from "@/types";
import { createTextClip } from "@/lib/text/textClip";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { MoveClipCommand } from "@/core/history/commands/MoveClipCommand";
import { TrimClipCommand } from "@/core/history/commands/TrimClipCommand";
import { SplitClipCommand } from "@/core/history/commands/SplitClipCommand";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { DeleteClipCommand } from "@/core/history/commands/DeleteClipCommand";
import { CommandJournal } from "@/core/history/CommandJournal";
import { captionOwnedCommand, legacyCaptionSynchronizedCommand } from "../captionBarEdits";
import { rebuildCaptionProjections } from "../captionOwnership";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { WORD_HIGHLIGHT_STYLE } from "@/features/subtitles/kineticCaptions";

const dimensions = { width: 1080, height: 1920, fps: 30 };
function fixture() {
  const track: CaptionTrack = {
    id: "captions", timelineTrackId: "lane", name: "Captions", captionModelVersion: 2,
    visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: [{ id: "cue", startTicks: 1_000_000, endTicks: 3_000_000,
      text: "one two three four", styleVersion: 1, timingSource: "typed" }],
  };
  const clips = rebuildCaptionProjections([], [track]);
  return { clips, captionTracks: [track], epoch: 0 };
}

describe("caption bar commands", () => {
  it("writes a chosen font through the cue and kinetic plan with undo and redo", () => {
    const initial = fixture();
    const run = createKineticCaptionRun(initial.captionTracks[0], ["cue"], WORD_HIGHLIGHT_STYLE, 1080, 1920, 30);
    initial.captionTracks = [run.track];
    initial.clips = rebuildCaptionProjections(initial.clips, initial.captionTracks);
    const clip = initial.clips[0];
    const command = captionOwnedCommand(new UpdateClipCommand(clip.id, clip,
      { fontFamily: "Montserrat" } as Partial<TextClip>), initial, dimensions);
    const edited = command.apply(initial);
    expect(edited.captionTracks[0].cues[0].styleOverride.fontFamily).toBe("Montserrat");
    expect(edited.captionTracks[0].kineticGroups[0].resolvedChoreography.beats[0].style.fontFamily).toBe("Montserrat");
    expect(edited.clips[0].fontFamily).toBe("Montserrat");
    expect(command.invert().apply(edited).captionTracks).toEqual(initial.captionTracks);
    expect(command.apply(initial).captionTracks).toEqual(edited.captionTracks);
  });
  it("keeps legacy clip-to-cue synchronization reversible while ownership is disabled", () => {
    const initial = fixture();
    const clip = initial.clips[0] as TextClip;
    const command = legacyCaptionSynchronizedCommand(
      new MoveClipCommand(clip.id, "lane", "lane", 1, 2),
    );
    const moved = command.apply(initial);
    expect(moved.captionTracks[0].cues[0].startTicks).toBe(2_000_000);
    const restored = command.invert().apply(moved);
    expect(restored.captionTracks).toEqual(initial.captionTracks);
    expect(restored.clips).toEqual(initial.clips);
  });

  it("records a split as one journal entry with stable redo IDs", () => {
    const initial = fixture();
    const journal = new CommandJournal();
    const command = captionOwnedCommand(new SplitClipCommand(initial.clips[0].id, 2, 30, initial.clips[0]),
      initial, dimensions);
    const edited = journal.execute(command, initial);
    const undone = journal.undo(edited);
    expect(undone.captionTracks).toEqual(initial.captionTracks);
    expect(journal.canUndo()).toBe(false);
    const redone = journal.redo(undone);
    expect(redone.captionTracks).toEqual(edited.captionTracks);
    expect(redone.clips).toEqual(edited.clips);
  });

  it.each(["move", "trim", "text", "split", "delete"] as const)(
    "%s writes the track and survives undo/redo", (action) => {
      const initial = fixture();
      const clip = initial.clips[0];
      const command = action === "move" ? new MoveClipCommand(clip.id, "lane", "lane", 1, 4)
        : action === "trim" ? new TrimClipCommand(clip.id, 0, 2, 2, 0.5, 2, 1.5)
        : action === "text" ? new UpdateClipCommand(clip.id, clip, { text: "new words" } as Partial<TextClip>)
        : action === "split" ? new SplitClipCommand(clip.id, 2, 30, clip)
        : new DeleteClipCommand(clip.id);
      const owned = captionOwnedCommand(command, initial, dimensions);
      const edited = owned.apply(initial);
      if (action === "move") expect(edited.captionTracks[0].cues[0].startTicks).toBe(4_000_000);
      if (action === "trim") expect(edited.captionTracks[0].cues[0].startTicks).toBe(1_500_000);
      if (action === "text") expect(edited.captionTracks[0].cues[0].text).toBe("new words");
      if (action === "split") expect(edited.captionTracks[0].cues.map((c: { text: string }) => c.text)).toEqual(["one two", "three four"]);
      if (action === "delete") expect(edited.captionTracks[0].cues).toHaveLength(0);
      const undone = owned.invert().apply(edited);
      expect(undone.captionTracks).toEqual(initial.captionTracks);
      expect(undone.clips).toEqual(initial.clips);
      const redone = owned.apply(undone);
      expect(redone.captionTracks).toEqual(edited.captionTracks);
      expect(redone.clips).toEqual(edited.clips);
    },
  );
});
