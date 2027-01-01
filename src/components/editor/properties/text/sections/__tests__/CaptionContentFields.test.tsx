import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CaptionContentFields } from "../CaptionContentFields";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { WORD_HIGHLIGHT_STYLE } from "@/features/subtitles/kineticCaptions";
import { rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import type { TextClip } from "@/types";

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));

describe("caption property inputs", () => {
  beforeEach(() => {
    const track: CaptionTrack = { id: "track", timelineTrackId: "lane", captionModelVersion: 2,
      name: "Captions", visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
      cues: [
        { id: "a", startTicks: 0, endTicks: 1_000_000, text: "First line", styleVersion: 1 },
        { id: "b", startTicks: 1_000_000, endTicks: 2_000_000, text: "Second line", styleVersion: 1 },
      ] };
    const run = createKineticCaptionRun(track, ["a", "b"], WORD_HIGHLIGHT_STYLE, 1920, 1080, 30);
    const clips = rebuildCaptionProjections([], [run.track]);
    useTimelineStore.setState({ clips, captionTracks: [run.track] });
    useUIStore.setState({ selectedClipIds: [clips[0].id] });
    useHistoryStore.getState().clear();
  });

  it("edits only the chosen cue live and undoes the typing session together", () => {
    const clip = useTimelineStore.getState().clips[0] as TextClip;
    render(<CaptionContentFields clip={clip} />);
    const fields = screen.getAllByRole("textbox");
    expect(fields).toHaveLength(2);
    fireEvent.change(fields[0], { target: { value: "First\nchanged" } });
    fireEvent.change(fields[0], { target: { value: "First\nupdated" } });
    fireEvent.blur(fields[0]);
    expect(useTimelineStore.getState().captionTracks[0].cues.map((cue) => cue.text))
      .toEqual(["First\nupdated", "Second line"]);
    useHistoryStore.getState().undo();
    expect(useTimelineStore.getState().captionTracks[0].cues.map((cue) => cue.text))
      .toEqual(["First line", "Second line"]);
  });
});
