import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
const history = vi.hoisted(() => ({
  execute: vi.fn(), beginTransaction: vi.fn(), commitTransaction: vi.fn(), rollbackTransaction: vi.fn(),
}));
vi.mock("@/store/historyStore", () => ({ useHistoryStore: { getState: () => history } }));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (key: string) => key }) }));
import { KineticSelectionActions } from "../KineticSelectionActions";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useCaptionKineticPreviewStore } from "@/store/captionKineticPreviewStore";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import { KINETIC_CAPTION_PACK } from "@/features/subtitles/kineticCaptions";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { rebuildCaptionProjections } from "@/core/captions/captionOwnership";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });
describe("kinetic selection controls", () => {
  it("previews real cues, allows narrowing, and cancels without history", () => {
    vi.stubGlobal("__CLYPRA_KINETIC_V1", true);
    const track: CaptionTrack = { id: "captions", timelineTrackId: "lane", name: "Captions",
      captionModelVersion: 2, visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
      cues: [
        { id: "a", text: "First", startTicks: 0, endTicks: 1_000_000, styleVersion: 1 },
        { id: "b", text: "Second", startTicks: 1_000_000, endTicks: 2_000_000, styleVersion: 1 },
      ] };
    const grouped = createKineticCaptionRun(track, ["a", "b"], KINETIC_CAPTION_PACK[0], 1080, 1920, 30).track;
    const clips = rebuildCaptionProjections([], [grouped]);
    useTimelineStore.setState({ captionTracks: [grouped], clips, activeCaptionTrackId: grouped.id });
    useUIStore.setState({ selectedClipIds: [clips[0].id] });
    const close = vi.fn();
    const view = render(<KineticSelectionActions style={KINETIC_CAPTION_PACK[0]} reduceMotion={false}
      onClose={close} onApplied={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "First" }));
    const preview = useCaptionKineticPreviewStore.getState();
    expect(preview.tracks?.[0].kineticGroups?.some((group) => group.cueIds.length === 1 && group.cueIds[0] === "b")).toBe(true);
    expect(useTimelineStore.getState().captionTracks[0]).toBe(grouped);
    expect(history.execute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "common.actions.cancel" }));
    expect(useCaptionKineticPreviewStore.getState().tracks).toBeNull();
    expect(close).toHaveBeenCalledOnce();
    view.unmount();
    expect(history.beginTransaction).not.toHaveBeenCalled();
  });
});
