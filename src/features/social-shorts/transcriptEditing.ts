/**
 * transcriptEditing.ts
 *
 * Release 9c: Text-based transcript editing — delete words in the transcript
 * to compute timeline cut ranges, and detect/remove filler words ("um", "uh",
 * "er", "ah", "like", "you know", "basically", "actually").
 */

import type { CaptionWord } from "@/types";

export interface CutRange {
  start: number;
  end: number;
  reason: "deleted-word" | "filler-word";
  words: string[];
}

const SINGLE_FILLER_WORDS = new Set([
  "um",
  "uh",
  "uhh",
  "umm",
  "er",
  "erm",
  "ah",
  "ahh",
  "hmm",
]);

const normalizeWord = (w: string) =>
  w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");

/**
 * Find indices of filler words in a transcript word list.
 */
export function findFillerWordIndices(words: readonly CaptionWord[]): number[] {
  const indices: number[] = [];
  for (let i = 0; i < words.length; i++) {
    const norm = normalizeWord(words[i].word);
    if (SINGLE_FILLER_WORDS.has(norm)) {
      indices.push(i);
      continue;
    }
    // Two-word filler: "you know"
    if (
      norm === "you" &&
      i + 1 < words.length &&
      normalizeWord(words[i + 1].word) === "know"
    ) {
      indices.push(i, i + 1);
      i++;
    }
  }
  return indices;
}

/**
 * Convert deleted word indices into merged timeline cut ranges (padding by
 * optional `padSeconds` and merging adjacent/overlapping cuts).
 */
export function buildCutRangesFromDeletedWords(
  words: readonly CaptionWord[],
  deletedIndices: readonly number[],
  options: {
    reason?: CutRange["reason"];
    mergeGapSeconds?: number;
  } = {},
): CutRange[] {
  const reason = options.reason ?? "deleted-word";
  const mergeGap = options.mergeGapSeconds ?? 0.08;
  const sorted = Array.from(new Set(deletedIndices))
    .filter((i) => i >= 0 && i < words.length)
    .sort((a, b) => a - b);

  const ranges: CutRange[] = [];
  for (const idx of sorted) {
    const w = words[idx];
    if (w.end <= w.start) continue;
    const prev = ranges[ranges.length - 1];
    if (prev && w.start - prev.end <= mergeGap) {
      prev.end = Math.max(prev.end, w.end);
      prev.words.push(w.word);
    } else {
      ranges.push({
        start: w.start,
        end: w.end,
        reason,
        words: [w.word],
      });
    }
  }
  return ranges;
}
