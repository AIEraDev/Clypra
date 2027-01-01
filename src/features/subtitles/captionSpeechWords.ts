import type { Clip, Project, TextClip } from "@/types";
import { transcriptTimelineWords } from "./transcriptTimelineWords";

export interface CaptionSpeechWord {
  id: string; text: string; startTicks: number; endTicks: number; cueIds: string[];
}
export function speechWordsForCue(words: readonly CaptionSpeechWord[] | undefined, cue: {
  id: string; startTicks: number; endTicks: number;
}) {
  return words?.filter((word) => word.cueIds.includes(cue.id) &&
    word.endTicks > cue.startTicks && word.startTicks < cue.endTicks) ?? [];
}

/** Convert linked source transcript times to timeline ticks for the caption solver. */
export function captionSpeechWords(clips: Clip[], project: Pick<Project, "transcripts"> | null | undefined) {
  const result = new Map<string, CaptionSpeechWord>();
  for (const clip of clips) {
    if (clip.kind !== "text") continue;
    const caption = clip as TextClip;
    if (caption.textRole !== "caption" || !caption.transcriptId) continue;
    const transcript = project?.transcripts?.[caption.transcriptId];
    if (!transcript) continue;
    const source = clips.find((item) => item.id === caption.linkedClipId);
    const start = caption.startTime * 1_000_000;
    const end = (caption.startTime + caption.duration) * 1_000_000;
    const words = source ? transcriptTimelineWords(source, transcript) :
      transcript.words.map((word) => ({ word, start: word.startMs / 1000, end: word.endMs / 1000 }));
    for (const { word, ...range } of words) {
      const a = Math.round((range?.start ?? word.startMs / 1000) * 1_000_000);
      const b = Math.round((range?.end ?? word.endMs / 1000) * 1_000_000);
      if (b <= start || a >= end) continue;
      const id = `${caption.linkedClipId ?? caption.transcriptId}:${word.id}`;
      const cueIds = caption.captionCueIds?.length ? caption.captionCueIds : caption.captionCueId ? [caption.captionCueId] : [];
      const existing = result.get(id);
      result.set(id, { id, text: word.text, startTicks: Math.min(existing?.startTicks ?? Infinity, Math.max(start, a)),
        endTicks: Math.max(existing?.endTicks ?? -Infinity, Math.min(end, b)),
        cueIds: [...new Set([...(existing?.cueIds ?? []), ...cueIds])] });
    }
  }
  return [...result.values()].sort((a, b) => a.startTicks - b.startTicks || a.id.localeCompare(b.id));
}
