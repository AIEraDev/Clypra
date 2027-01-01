import { describe, expect, it } from "vitest";
import { evaluatePlanAt } from "@clypra-studio/engine";
import { createTextClip } from "@/lib/text/textClip";
import { createKineticCaptionRun } from "@/features/subtitles/kineticCaptionGroups";
import { KINETIC_CAPTION_PACK } from "@/features/subtitles/kineticCaptions";
import { DEFAULT_CAPTION_STYLE, type CaptionTrack } from "@/types/captions";
import type { Track, TextClip } from "@/types";
import { evaluateTimelineScene } from "@/core/evaluation/evaluator";
import { migrateCaptionOwnership, rebuildCaptionProjections } from "../captionOwnership";

describe("legacy Spring Pop ownership", () => {
  it("keeps the stored plan and sampled motion identical after migration", () => {
    const track: CaptionTrack = {
      id: "captions", timelineTrackId: "lane", name: "Captions", captionModelVersion: 2,
      visible: true, locked: false, defaultStyle: DEFAULT_CAPTION_STYLE,
      cues: [{ id: "cue", startTicks: 1_000_000, endTicks: 3_000_000, text: "Make every word count", styleVersion: 1 }],
    };
    const run = createKineticCaptionRun(track, ["cue"], KINETIC_CAPTION_PACK[0], 1080, 1920, 30);
    const legacy: TextClip = {
      ...createTextClip({ trackId: "lane", startTime: 1, duration: 2, text: track.cues[0].text,
        canvasWidth: 1080, canvasHeight: 1920, textRole: "caption", captionCueId: "cue" }),
      captionGroupId: run.group.id, presetId: run.group.presetId,
      resolvedChoreography: run.group.resolvedChoreography,
      kineticOverrides: run.group.kineticOverrides,
    };
    const migrated = migrateCaptionOwnership([legacy], [track]);
    const bars = rebuildCaptionProjections(migrated.clips, migrated.tracks, 1080, 1920);
    const lane: Track = { id: "lane", name: "Captions", type: "text", visible: true, locked: false, muted: false, height: 40 };
    const detached = { ...legacy, captionDetached: true };
    for (const time of [1.05, 1.4, 2.2, 2.9]) {
      const oldScene = evaluateTimelineScene(time, [detached], [lane], [], null, []);
      const newScene = evaluateTimelineScene(time, bars, [lane], [], null, migrated.tracks, [], undefined, undefined);
      const oldLayer = oldScene.visualLayers.find((layer) => layer.layerType === "text");
      const newLayer = newScene.visualLayers.find((layer) => layer.layerType === "text");
      expect(newLayer?.resolvedChoreography).toEqual(oldLayer?.resolvedChoreography);
      expect(newLayer?.resolvedChoreography).toBeDefined();
      const ticks = Math.round((time - 1) * 1_000_000);
      expect(evaluatePlanAt(newLayer!.resolvedChoreography!, ticks, 30))
        .toEqual(evaluatePlanAt(oldLayer!.resolvedChoreography!, ticks, 30));
    }
  });
});
