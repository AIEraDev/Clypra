import type { TextClip } from "@/types";
import {
  CAPTION_MODEL_VERSION, DEFAULT_CAPTION_STYLE, secondsToTicks,
  type CaptionTrack,
} from "@/types/captions";
import { generateId } from "@/lib/utils/id";
import { createKineticCaptionRun } from "./kineticCaptionGroups";
import type { KineticCaptionStyle } from "./kineticCaptions";

/** Resolve timeline captions, including older clips without caption-track links. */
export function planKineticCaptionApplication(
  clips: TextClip[],
  tracks: CaptionTrack[],
  activeTrackId: string | null,
  selectedIds: ReadonlySet<string>,
  media: { id: string; startTime: number; duration: number }[],
  style: KineticCaptionStyle,
  width: number,
  height: number,
  fps: number,
) {
  const selectedMedia = media.filter((clip) => selectedIds.has(clip.id));
  const selectedCaptions = clips.filter((clip) => selectedIds.has(clip.id));
  const targets = selectedIds.size === 0 ? clips : selectedCaptions.length
    ? selectedCaptions
    : clips.filter((clip) => selectedMedia.some((source) =>
        clip.linkedClipId ? clip.linkedClipId === source.id :
          clip.startTime < source.startTime + source.duration &&
          clip.startTime + clip.duration > source.startTime));
  const working = new Map(tracks.map((track) => [track.id, track]));
  const changed = new Set<string>();
  const updates: { clip: TextClip; patch: Partial<TextClip> }[] = [];
  for (const clip of targets) {
    if (clip.duration <= 0 || !clip.text?.trim()) continue;
    const ids = [...new Set([clip.captionCueId, ...(clip.captionCueIds ?? [])]
      .filter((id): id is string => Boolean(id)))];
    const owner = [...working.values()].find((track) =>
      ids.some((id) => track.cues.some((cue) => cue.id === id)));
    if (selectedIds.size === 0 && owner && activeTrackId && owner.id !== activeTrackId) continue;
    let track: CaptionTrack | undefined = owner ?? working.get(activeTrackId ?? "") ?? working.values().next().value;
    if (track?.locked) continue;
    if (!track) {
      track = {
        id: generateId("caption-track"), captionModelVersion: CAPTION_MODEL_VERSION, name: "Captions",
        visible: true, locked: false, defaultStyle: { ...DEFAULT_CAPTION_STYLE }, cues: [],
      };
    }
    let cueIds = track.cues.filter((cue) => ids.includes(cue.id)).map((cue) => cue.id);
    if (!cueIds.length) {
      const cueId = generateId("caption");
      const startTicks = secondsToTicks(clip.startTime);
      const endTicks = secondsToTicks(clip.startTime + clip.duration);
      if (endTicks <= startTicks) continue;
      track = { ...track, cues: [...track.cues, {
        id: cueId, startTicks, endTicks, text: clip.text, styleVersion: 1, timingSource: "typed" as const,
      }].sort((a, b) => a.startTicks - b.startTicks) };
      cueIds = [cueId];
    }
    // A projection may contain multiple cues, which must remain contiguous.
    const run = createKineticCaptionRun(track, cueIds, style, width, height, fps);
    working.set(track.id, run.track);
    changed.add(track.id);
    updates.push({ clip, patch: {
      textRole: "caption", captionCueId: run.cueIds[0], captionCueIds: run.cueIds,
      captionGroupId: run.group.id, presetId: style.id,
      templateId: run.templateSnapshot.metadata.id, templateSnapshot: run.templateSnapshot,
      resolvedChoreography: run.group.resolvedChoreography,
      kineticOverrides: run.group.kineticOverrides,
      wordTiming: { ...style.wordTiming, enabled: true },
    } });
  }
  return {
    updates,
    tracks: [...changed].map((id) => ({ before: tracks.find((track) => track.id === id), after: working.get(id)! })),
  };
}
