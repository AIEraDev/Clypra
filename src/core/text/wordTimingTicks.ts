/**
 * wordTimingTicks.ts
 *
 * Single canonical word-timing representation at 1 MHz ticks
 * (`TICKS_PER_SECOND = 1_000_000`, matching `NATIVE_CORE_TIME_SCALE` and
 * `src/types/captions.ts`).
 *
 * All external/legacy word-timing shapes convert through explicit-unit adapters
 * with ZERO magnitude-guessing heuristics (fixes the old `wStart < 1000` bug
 * that misclassified sub-second millisecond timestamps like 500 ms as 500 s).
 */

import {
  TICKS_PER_SECOND,
  type CaptionCue as CaptionTrackCue,
  type TranscriptWord,
} from "@/types/captions";
import type { CaptionWord as EngineCaptionWord } from "@clypra-studio/engine";
import type { CaptionWord as TextClipWord } from "@/types";

export interface CanonicalWordTiming {
  readonly id: string;
  readonly text: string;
  /** Inclusive start time in 1 MHz integer ticks (1_000_000 ticks = 1 s). */
  readonly startTicks: number;
  /** Exclusive end time in 1 MHz integer ticks (always >= startTicks). */
  readonly endTicks: number;
  readonly probability?: number;
}

export type TextClipWordInput =
  | TextClipWord
  | {
      id?: string;
      text?: string;
      word?: string;
      startTicks: number;
      endTicks: number;
      probability?: number;
    }
  | {
      id?: string;
      text?: string;
      word?: string;
      startMs: number;
      endMs: number;
      probability?: number;
    };

function toSafeTicks(value: number, multiplier: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value * multiplier));
}

/**
 * Single canonical frame-start rounding helper shared by kinetic choreography
 * and word-timing snapping.
 */
export function roundSecondsToFrameStartTicks(
  seconds: number,
  frameRate: number,
): number {
  const safeRate =
    Number.isFinite(frameRate) && frameRate > 0 ? frameRate : 30;
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  const frameIndex = Math.round(seconds * safeRate);
  return Math.round((frameIndex / safeRate) * TICKS_PER_SECOND);
}

/**
 * Explicit adapter for `Project.transcripts[id].words[]` (`startMs` / `endMs`
 * are unconditionally source-relative milliseconds).
 */
export function fromTranscriptWords(
  words: readonly TranscriptWord[],
  sourceTrimInMs = 0,
): CanonicalWordTiming[] {
  const offsetMs = Number.isFinite(sourceTrimInMs) ? sourceTrimInMs : 0;
  return words.map((word, idx) => {
    const startTicks = toSafeTicks(word.startMs - offsetMs, 1_000);
    const rawEndTicks = toSafeTicks(word.endMs - offsetMs, 1_000);
    return {
      id: word.id || `tw_${idx}`,
      text: word.text,
      startTicks,
      endTicks: Math.max(startTicks, rawEndTicks),
      ...(word.probability !== undefined
        ? { probability: word.probability }
        : {}),
    };
  });
}

/**
 * Explicit adapter for `CaptionTrack.cues[]` (`startTicks` / `endTicks` are
 * unconditionally 1 MHz ticks). If per-word transcript timings exist inside
 * the cue window they are re-anchored relative to the cue start.
 */
export function fromCaptionTrackCue(
  cue: CaptionTrackCue,
  transcriptWords?: readonly TranscriptWord[],
): CanonicalWordTiming[] {
  const cueStart = toSafeTicks(cue.startTicks, 1);
  const cueEnd = Math.max(cueStart, toSafeTicks(cue.endTicks, 1));

  if (transcriptWords && transcriptWords.length > 0) {
    const canonicalTranscript = fromTranscriptWords(transcriptWords);
    const insideCue = canonicalTranscript.filter(
      (w) => w.endTicks > cueStart && w.startTicks < cueEnd,
    );
    if (insideCue.length > 0) {
      return insideCue.map((w) => ({
        ...w,
        startTicks: Math.max(0, w.startTicks - cueStart),
        endTicks: Math.max(
          Math.max(0, w.startTicks - cueStart),
          Math.min(cueEnd, w.endTicks) - cueStart,
        ),
      }));
    }
  }

  return [
    {
      id: `cue_${cue.id}`,
      text: cue.text,
      startTicks: 0,
      endTicks: Math.max(0, cueEnd - cueStart),
    },
  ];
}

/**
 * Explicit-unit adapter for `TextClip.words[]`.
 * Dispatches strictly on property name — NEVER by value magnitude:
 *   - `startTicks` / `endTicks` → 1 MHz ticks
 *   - `startMs` / `endMs`       → milliseconds (× 1,000)
 *   - `start` / `end`           → seconds (× 1,000,000)
 */
export function fromTextClipWords(
  words: readonly TextClipWordInput[],
): CanonicalWordTiming[] {
  return words.map((word, idx) => {
    const raw = word as Record<string, unknown>;
    const text =
      typeof raw.text === "string"
        ? raw.text
        : typeof raw.word === "string"
          ? raw.word
          : "";
    const id = typeof raw.id === "string" && raw.id ? raw.id : `w_${idx}`;
    const probability =
      typeof raw.probability === "number" && Number.isFinite(raw.probability)
        ? raw.probability
        : undefined;

    let startTicks = 0;
    let endTicks = 0;
    if (
      typeof raw.startTicks === "number" &&
      typeof raw.endTicks === "number"
    ) {
      startTicks = toSafeTicks(raw.startTicks, 1);
      endTicks = toSafeTicks(raw.endTicks, 1);
    } else if (
      typeof raw.startMs === "number" &&
      typeof raw.endMs === "number"
    ) {
      startTicks = toSafeTicks(raw.startMs, 1_000);
      endTicks = toSafeTicks(raw.endMs, 1_000);
    } else if (typeof raw.start === "number" && typeof raw.end === "number") {
      startTicks = toSafeTicks(raw.start, TICKS_PER_SECOND);
      endTicks = toSafeTicks(raw.end, TICKS_PER_SECOND);
    }

    return {
      id,
      text,
      startTicks,
      endTicks: Math.max(startTicks, endTicks),
      ...(probability !== undefined ? { probability } : {}),
    };
  });
}

/** Convert canonical 1 MHz ticks into `@clypra-studio/engine` millisecond CaptionWords. */
export function toEngineCaptionWords(
  words: readonly CanonicalWordTiming[],
): EngineCaptionWord[] {
  return words.map((w) => ({
    id: w.id,
    text: w.text,
    startMs: Math.round(w.startTicks / 1_000),
    endMs: Math.round(w.endTicks / 1_000),
  }));
}

/** Convert canonical 1 MHz ticks into clip-local seconds. */
export function toWordTimingSeconds(
  words: readonly CanonicalWordTiming[],
): Array<{
  id: string;
  text: string;
  startSec: number;
  endSec: number;
  probability?: number;
}> {
  return words.map((w) => ({
    id: w.id,
    text: w.text,
    startSec: w.startTicks / TICKS_PER_SECOND,
    endSec: w.endTicks / TICKS_PER_SECOND,
    ...(w.probability !== undefined ? { probability: w.probability } : {}),
  }));
}
