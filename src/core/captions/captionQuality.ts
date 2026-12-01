/**
 * Deterministic quality metrics for local caption generation.
 *
 * These functions deliberately operate on plain words and millisecond
 * timings, so fixture tests can evaluate a model output without invoking
 * Whisper or depending on a particular machine's model cache.
 */

export interface CaptionQualityWord {
  word: string;
  startMs: number;
  endMs: number;
}

export interface CaptionActiveWordSample {
  timeMs: number;
  expectedWordIndex: number;
}

export interface CaptionWordAlignment {
  referenceIndex: number;
  hypothesisIndex: number;
  referenceWord: string;
  hypothesisWord: string;
  operation: "match" | "substitution" | "deletion" | "insertion";
}

export interface WordErrorRateResult {
  substitutions: number;
  deletions: number;
  insertions: number;
  referenceWords: number;
  hypothesisWords: number;
  editDistance: number;
  wer: number;
  alignment: CaptionWordAlignment[];
}

export interface TimestampQualityResult {
  matchedWords: number;
  meanOnsetErrorMs: number;
  medianOnsetErrorMs: number;
  p95OnsetErrorMs: number;
  meanEndErrorMs: number;
  onsetErrorsMs: number[];
  endErrorsMs: number[];
}

export interface ActiveWordQualityResult {
  samples: number;
  correct: number;
  accuracy: number;
  mismatches: Array<CaptionActiveWordSample & { actualWordIndex: number }>;
}

export function normalizeCaptionWord(word: string): string {
  return word
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, "")
    .trim();
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1);
  return sorted[Math.max(0, index)];
}

/** Calculates standard word-level Levenshtein error metrics. */
export function calculateWordErrorRate(
  referenceWords: readonly string[],
  hypothesisWords: readonly string[],
): WordErrorRateResult {
  const reference = referenceWords.map(normalizeCaptionWord);
  const hypothesis = hypothesisWords.map(normalizeCaptionWord);
  const rows = reference.length + 1;
  const cols = hypothesis.length + 1;
  const distance = Array.from({ length: rows }, () => Array<number>(cols).fill(0));

  for (let i = 0; i < rows; i++) distance[i][0] = i;
  for (let j = 0; j < cols; j++) distance[0][j] = j;

  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const substitutionCost = reference[i - 1] === hypothesis[j - 1] ? 0 : 1;
      distance[i][j] = Math.min(
        distance[i - 1][j] + 1,
        distance[i][j - 1] + 1,
        distance[i - 1][j - 1] + substitutionCost,
      );
    }
  }

  const alignment: CaptionWordAlignment[] = [];
  let i = reference.length;
  let j = hypothesis.length;
  let substitutions = 0;
  let deletions = 0;
  let insertions = 0;

  while (i > 0 || j > 0) {
    if (
      i > 0 &&
      j > 0 &&
      distance[i][j] === distance[i - 1][j - 1] + (reference[i - 1] === hypothesis[j - 1] ? 0 : 1)
    ) {
      const isMatch = reference[i - 1] === hypothesis[j - 1];
      alignment.push({
        referenceIndex: i - 1,
        hypothesisIndex: j - 1,
        referenceWord: referenceWords[i - 1] ?? "",
        hypothesisWord: hypothesisWords[j - 1] ?? "",
        operation: isMatch ? "match" : "substitution",
      });
      if (!isMatch) substitutions++;
      i--;
      j--;
    } else if (i > 0 && distance[i][j] === distance[i - 1][j] + 1) {
      alignment.push({
        referenceIndex: i - 1,
        hypothesisIndex: -1,
        referenceWord: referenceWords[i - 1] ?? "",
        hypothesisWord: "",
        operation: "deletion",
      });
      deletions++;
      i--;
    } else {
      alignment.push({
        referenceIndex: -1,
        hypothesisIndex: j - 1,
        referenceWord: "",
        hypothesisWord: hypothesisWords[j - 1] ?? "",
        operation: "insertion",
      });
      insertions++;
      j--;
    }
  }

  alignment.reverse();
  const editDistance = substitutions + deletions + insertions;
  return {
    substitutions,
    deletions,
    insertions,
    referenceWords: reference.length,
    hypothesisWords: hypothesis.length,
    editDistance,
    wer: reference.length === 0 ? (hypothesis.length === 0 ? 0 : 1) : editDistance / reference.length,
    alignment,
  };
}

/** Compares timings for words aligned by the WER dynamic-programming result. */
export function calculateTimestampQuality(
  reference: readonly CaptionQualityWord[],
  hypothesis: readonly CaptionQualityWord[],
): TimestampQualityResult {
  const alignment = calculateWordErrorRate(
    reference.map((word) => word.word),
    hypothesis.map((word) => word.word),
  ).alignment;
  const onsetErrorsMs: number[] = [];
  const endErrorsMs: number[] = [];

  for (const pair of alignment) {
    if (pair.operation !== "match") continue;
    const referenceWord = reference[pair.referenceIndex];
    const hypothesisWord = hypothesis[pair.hypothesisIndex];
    if (!referenceWord || !hypothesisWord) continue;
    onsetErrorsMs.push(Math.abs(hypothesisWord.startMs - referenceWord.startMs));
    endErrorsMs.push(Math.abs(hypothesisWord.endMs - referenceWord.endMs));
  }

  return {
    matchedWords: onsetErrorsMs.length,
    meanOnsetErrorMs: onsetErrorsMs.length
      ? onsetErrorsMs.reduce((sum, value) => sum + value, 0) / onsetErrorsMs.length
      : 0,
    medianOnsetErrorMs: median(onsetErrorsMs),
    p95OnsetErrorMs: percentile(onsetErrorsMs, 0.95),
    meanEndErrorMs: endErrorsMs.length
      ? endErrorsMs.reduce((sum, value) => sum + value, 0) / endErrorsMs.length
      : 0,
    onsetErrorsMs,
    endErrorsMs,
  };
}

/** Checks whether the renderer would highlight the expected word at samples. */
export function calculateActiveWordQuality(
  words: readonly CaptionQualityWord[],
  samples: readonly CaptionActiveWordSample[],
): ActiveWordQualityResult {
  const mismatches: ActiveWordQualityResult["mismatches"] = [];
  for (const sample of samples) {
    const actualWordIndex = words.findIndex(
      (word) => sample.timeMs >= word.startMs && sample.timeMs < word.endMs,
    );
    if (actualWordIndex !== sample.expectedWordIndex) {
      mismatches.push({ ...sample, actualWordIndex });
    }
  }
  return {
    samples: samples.length,
    correct: samples.length - mismatches.length,
    accuracy: samples.length === 0 ? 1 : (samples.length - mismatches.length) / samples.length,
    mismatches,
  };
}
