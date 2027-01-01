import type { TextClip } from "@/types";
import { DEFAULT_CAPTION_STYLE, TICKS_PER_SECOND, type CaptionTrack } from "@/types/captions";
import { KINETIC_CAPTION_PACK } from "./kineticCaptions";
import { createKineticCaptionRun } from "./kineticCaptionGroups";

/** Re-solve an independent layer after text edits, without consulting caption tracks. */
export function updateConvertedKineticText(clip: TextClip, text: string): TextClip {
  const plan = clip.resolvedChoreography;
  const style = KINETIC_CAPTION_PACK.find((preset) => preset.id === clip.presetId);
  if (!clip.convertedKinetic || !plan || !style) return { ...clip, text };
  if (!text.trim()) return { ...clip, text, resolvedChoreography: { ...plan, beats: [] } };
  const cueId = "independent-text";
  const track: CaptionTrack = {
    id: "independent-track", name: "", captionModelVersion: 2, visible: true, locked: false,
    defaultStyle: DEFAULT_CAPTION_STYLE,
    cues: [{ id: cueId, text, startTicks: 0, endTicks: Math.max(1, Math.round(clip.duration * TICKS_PER_SECOND)), styleVersion: 1 }],
  };
  const previous = {
    id: "independent-group", cueIds: [cueId], packId: "kinetic-captions-v1", presetId: style.id,
    rendererVersion: plan.rendererVersion, resolvedChoreography: plan,
    kineticOverrides: clip.kineticOverrides ?? {}, renderMode: "choreography" as const,
  };
  const run = createKineticCaptionRun(track, [cueId], style, plan.aspectWidth, plan.aspectHeight, plan.fps, previous);
  return { ...clip, text, resolvedChoreography: run.group.resolvedChoreography,
    kineticOverrides: run.group.kineticOverrides };
}
