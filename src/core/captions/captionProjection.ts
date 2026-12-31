import type { CaptionTrack } from "@/types/captions";
import type { TextClip } from "@/types";
import { createSyntheticWordTicks, secondsToTicks } from "@/types/captions";

/** Keep canonical cue text/timing aligned with its derived timeline projection. */
export function syncCaptionProjection(
  tracks: CaptionTrack[] | undefined,
  clip: TextClip,
): CaptionTrack[] | undefined {
  if (!tracks || clip.textRole !== "caption" || !clip.captionCueId) return tracks;

  let changed = false;
  const next = tracks.map((track) => {
    const group = clip.captionGroupId
      ? track.kineticGroups?.find((candidate) => candidate.id === clip.captionGroupId)
      : undefined;
    if (group) {
      const members = group.cueIds
        .map((id) => track.cues.find((cue) => cue.id === id))
        .filter((cue): cue is NonNullable<typeof cue> => Boolean(cue))
        .sort((a, b) => a.startTicks - b.startTicks);
      if (!members.length) return track;
      const oldStart = members[0].startTicks;
      const oldEnd = members[members.length - 1].endTicks;
      const newStart = secondsToTicks(clip.startTime);
      const newEnd = secondsToTicks(clip.startTime + clip.duration);
      const scale = (newEnd - newStart) / Math.max(1, oldEnd - oldStart);
      const words = clip.text.trim().split(/\s+/u).filter(Boolean);
      let wordOffset = 0;
      const cues = track.cues.map((cue) => {
        if (!group.cueIds.includes(cue.id)) return cue;
        const member = members.find((candidate) => candidate.id === cue.id)!;
        const isFirst = cue.id === members[0].id;
        const isLast = cue.id === members[members.length - 1].id;
        const startTicks = isFirst ? newStart : Math.round(newStart + (member.startTicks - oldStart) * scale);
        const endTicks = isLast ? newEnd : Math.round(newStart + (member.endTicks - oldStart) * scale);
        const share = isLast ? words.length - wordOffset : Math.round(words.length * (member.text.trim().split(/\s+/u).filter(Boolean).length / Math.max(1, members.reduce((sum, item) => sum + item.text.trim().split(/\s+/u).filter(Boolean).length, 0))));
        const text = words.slice(wordOffset, wordOffset + Math.max(0, share)).join(" ");
        wordOffset += Math.max(0, share);
        return { ...cue, startTicks, endTicks, text };
      }).sort((a, b) => a.startTicks - b.startTicks);
      const syntheticWordTicksByCueId = { ...track.syntheticWordTicksByCueId };
      for (const cue of cues) {
        if (group.cueIds.includes(cue.id) && cue.timingSource === "typed") {
          syntheticWordTicksByCueId[cue.id] = createSyntheticWordTicks(cue.id, cue.text, cue.startTicks, cue.endTicks);
        }
      }
      changed = true;
      return { ...track, cues, syntheticWordTicksByCueId };
    }

    const cueIndex = track.cues.findIndex((cue) => cue.id === clip.captionCueId);
    if (cueIndex < 0) return track;

    const cue = track.cues[cueIndex];
    const startTicks = secondsToTicks(clip.startTime);
    const endTicks = secondsToTicks(clip.startTime + clip.duration);
    if (cue.text === clip.text && cue.startTicks === startTicks && cue.endTicks === endTicks) {
      return track;
    }

    changed = true;
    const cues = [...track.cues];
    cues[cueIndex] = { ...cue, text: clip.text, startTicks, endTicks };
    cues.sort((a, b) => a.startTicks - b.startTicks);
    return { ...track, cues };
  });

  return changed ? next : tracks;
}
