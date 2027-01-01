import type { Clip } from "@/types";
import type { Transcript, TranscriptWord } from "@/types/captions";
import { sourceRangeToClipTimeline } from "@/core/timeline/sourceTime";

type TimedWord = { word: TranscriptWord; start: number; end: number };
const cache = new WeakMap<Clip, WeakMap<Transcript, TimedWord[]>>();

/** Reuse source-to-timeline conversions until the clip or transcript changes. */
export function transcriptTimelineWords(clip: Clip, transcript: Transcript): TimedWord[] {
  let byTranscript = cache.get(clip);
  if (!byTranscript) { byTranscript = new WeakMap(); cache.set(clip, byTranscript); }
  const cached = byTranscript.get(transcript);
  if (cached) return cached;
  const words = transcript.words.flatMap((word) => {
    const range = sourceRangeToClipTimeline(clip, word.startMs / 1000, word.endMs / 1000);
    return range ? [{ word, ...range }] : [];
  }).sort((a, b) => a.start - b.start);
  byTranscript.set(transcript, words);
  return words;
}
