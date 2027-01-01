import { test, expect } from "@playwright/test";
import { installTauriMock } from "./mocks/tauriMock";

test("grouped captions expose independent property inputs", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/");
  await page.getByRole("button", { name: "New Project" }).click();
  await expect(page.locator('[data-testid="program-preview-canvas"]')).toBeVisible({ timeout: 15000 });
  await page.evaluate(async () => {
    const { useTimelineStore } = await import("/src/store/timelineStore.ts");
    const { useUIStore } = await import("/src/store/uiStore.ts");
    const { createKineticCaptionRun } = await import("/src/features/subtitles/kineticCaptionGroups.ts");
    const { WORD_HIGHLIGHT_STYLE } = await import("/src/features/subtitles/kineticCaptions.ts");
    const { DEFAULT_CAPTION_STYLE } = await import("/src/types/captions.ts");
    const { rebuildCaptionProjections } = await import("/src/core/captions/captionOwnership.ts");
    const lane = { id: "caption-test-lane", type: "text" as const, name: "Captions", visible: true, locked: false, muted: false, height: 48 };
    const track = { id: "caption-test-track", timelineTrackId: lane.id, captionModelVersion: 2, name: "Captions",
      visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE, cues: [
        { id: "caption-test-a", startTicks: 0, endTicks: 1000000, text: "First cue", styleVersion: 1 },
        { id: "caption-test-b", startTicks: 1000000, endTicks: 2000000, text: "Second cue", styleVersion: 1 },
      ] };
    const run = createKineticCaptionRun(track, track.cues.map((cue) => cue.id), WORD_HIGHLIGHT_STYLE, 1920, 1080, 30);
    const state = useTimelineStore.getState();
    const clips = rebuildCaptionProjections(state.clips, [run.track]);
    useTimelineStore.setState({ clips, tracks: [...state.tracks, lane], captionTracks: [run.track] });
    useUIStore.getState().selectClip(clips.find((clip) => clip.id === "caption-projection-caption-test-a")!.id);
  });
  const panel = page.locator('[data-properties-panel="true"]');
  const inputs = panel.getByRole("textbox");
  await expect(inputs).toHaveCount(2);
  await inputs.nth(0).fill("Updated first cue");
  await inputs.nth(0).blur();
  await expect(inputs.nth(1)).toHaveValue("Second cue");
  await page.waitForFunction(async () => {
    const { useTimelineStore } = await import("/src/store/timelineStore.ts");
    return useTimelineStore.getState().captionTracks[0].cues[0].text === "Updated first cue";
  });
});
