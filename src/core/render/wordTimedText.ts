/**
 * wordTimedText.ts
 *
 * Release 8c: Word-timed text (coming / active / past word states from
 * transcript timing, short speech-sized lines, and stacked lines where earlier
 * lines shrink, fade, and blur).
 *
 * Outputs standard TextRun[] so it composes seamlessly with Release 8b mixed-
 * style runs in the shared richTextRuns renderer.
 */

import type {
  CaptionWord,
  CinematicMotionConfig,
  TextRun,
  TextRunStyle,
  WordStateStyle,
  WordTimingConfig,
} from "@/types";
import { extractWordSpans, type WordSpan } from "@/lib/text/mixedStylePresets";
import {
  applyCinematicEasing,
  resolveCinematicMotion,
  scaleCinematicDuration,
} from "@/lib/text/cinematicMotion";
import { chunkIntoSpeechLines } from "@/lib/text/speechLines";

export { chunkIntoSpeechLines } from "@/lib/text/speechLines";

export type WordTimingState = "coming" | "active" | "past";

export interface TimedWordSpan extends WordSpan {
  startTime: number;
  endTime: number;
  lineIndex: number;
}

export interface WordTimingPreset {
  id: string;
  name: string;
  description: string;
  config: WordTimingConfig;
}

export interface WordTimingStatus {
  mode: "transcript" | "estimated";
  wordCount: number;
  timedCount: number;
  coverage: number;
}

/**
 * Inspect whether a text clip has full transcript word timing or is falling
 * back to evenly distributed timing across clip duration.
 */
export function getWordTimingStatus(
  text: string,
  words: readonly CaptionWord[] | undefined,
): WordTimingStatus {
  const spans = extractWordSpans(text);
  const wordCount = spans.length;
  const timedCount = words ? Math.min(wordCount, words.length) : 0;
  if (wordCount === 0) {
    return { mode: "estimated", wordCount: 0, timedCount: 0, coverage: 0 };
  }
  const hasTranscript = Boolean(words && words.length > 0);
  return {
    mode: hasTranscript ? "transcript" : "estimated",
    wordCount,
    timedCount,
    coverage: hasTranscript ? timedCount / wordCount : 0,
  };
}

/**
 * Reduce-motion transform for any WordTimingConfig (shared by both captions
 * and manual/AI text clips): swaps scale, blur, and stacked-line movement for
 * a crisp, readable color/weight highlight.
 */
export function applyReduceMotionToWordTiming(
  config: WordTimingConfig,
): WordTimingConfig {
  return {
    ...config,
    enabled: true,
    reduceMotion: true,
    coming: { opacity: 0.65, scale: 1, blur: 0 },
    active: {
      opacity: 1,
      scale: 1,
      blur: 0,
      fontWeight: 700,
      color: config.active?.color ?? "#FACC15",
    },
    past: { opacity: 0.85, scale: 1, blur: 0 },
    stackedLines: false,
  };
}

/**
 * Group text into short speech-sized lines by inserting newlines every
 * `maxWordsPerLine` words (preserving any existing explicit newlines).
 */
/**
 * Resolve per-word start/end timestamps in clip-local seconds.
 * Uses transcript `words` when available; otherwise distributes words evenly
 * across `clipDuration` so manual text clips can use word-timed states too.
 */
export function resolveWordTimings(
  text: string,
  words: readonly CaptionWord[] | undefined,
  clipDuration: number,
  clipStartTime = 0,
): TimedWordSpan[] {
  const spans = extractWordSpans(text);
  if (spans.length === 0) return [];

  // Compute line index for each word based on newlines in `text`
  const lineIndices: number[] = [];
  let currentLine = 0;
  let cursor = 0;
  for (const span of spans) {
    while (cursor < span.start) {
      if (text[cursor] === "\n") currentLine++;
      cursor++;
    }
    lineIndices.push(currentLine);
  }

  const safeDuration = Math.max(0.1, clipDuration || 3);

  if (words && words.length > 0) {
    // Detect whether word timestamps are clip-local or timeline-absolute
    const firstStart = words[0].start;
    const isAbsolute =
      clipStartTime > 0 &&
      firstStart >= clipStartTime - 0.05 &&
      firstStart > safeDuration;

    return spans.map((span, idx) => {
      const w = words[Math.min(idx, words.length - 1)];
      const rawStart = isAbsolute ? w.start - clipStartTime : w.start;
      const rawEnd = isAbsolute ? w.end - clipStartTime : w.end;
      const startTime = Math.max(0, rawStart);
      const endTime = Math.max(startTime + 0.04, rawEnd);
      return {
        ...span,
        startTime,
        endTime,
        lineIndex: lineIndices[idx],
      };
    });
  }

  // Fallback: distribute evenly across the clip's duration
  const step = safeDuration / spans.length;
  return spans.map((span, idx) => ({
    ...span,
    startTime: idx * step,
    endTime: (idx + 1) * step,
    lineIndex: lineIndices[idx],
  }));
}

/**
 * Classify a word's timing state at `localTime`.
 */
export function classifyWordState(
  localTime: number,
  startTime: number,
  endTime: number,
): WordTimingState {
  if (localTime < startTime) return "coming";
  if (localTime <= endTime) return "active";
  return "past";
}

function wordStateToRunStyle(stateStyle: WordStateStyle | undefined): TextRunStyle {
  if (!stateStyle) return {};
  const out: TextRunStyle = {};
  if (stateStyle.opacity !== undefined) out.opacity = stateStyle.opacity;
  if (stateStyle.scale !== undefined) out.fontSizeScale = stateStyle.scale;
  if (stateStyle.blur !== undefined) out.blur = stateStyle.blur;
  if (stateStyle.color !== undefined) out.color = stateStyle.color;
  if (stateStyle.fontWeight !== undefined) out.fontWeight = stateStyle.fontWeight;
  return out;
}

function interpolateWordStyles(
  from: TextRunStyle,
  to: TextRunStyle,
  progress: number,
): TextRunStyle {
  const t = Math.max(0, Math.min(1, progress));
  const out: TextRunStyle = {};
  const numericKeys = ["opacity", "fontSizeScale", "blur"] as const;
  for (const key of numericKeys) {
    const fromValue = from[key];
    const toValue = to[key];
    if (typeof fromValue === "number" && typeof toValue === "number") {
      out[key] = fromValue + (toValue - fromValue) * t;
    } else if (typeof fromValue === "number" || typeof toValue === "number") {
      out[key] = (t < 0.5 ? fromValue : toValue) as number;
    }
  }

  const discreteKeys = [
    "fontFamily",
    "fontId",
    "fontWeight",
    "fontStyle",
    "color",
    "textTransform",
    "textDecoration",
    "highlightColor",
    "highlightRadius",
    "underlineProgress",
  ] as const;
  for (const key of discreteKeys) {
    const value = t < 0.5 ? from[key] : to[key];
    if (value !== undefined) out[key] = value as never;
  }
  return out;
}

function resolveTimedWordStyle(
  localTime: number,
  word: TimedWordSpan,
  config: WordTimingConfig,
  motion: ReturnType<typeof resolveCinematicMotion>,
): TextRunStyle {
  const coming = wordStateToRunStyle(config.coming);
  const active = wordStateToRunStyle(config.active);
  const past = wordStateToRunStyle(config.past);
  const transition = scaleCinematicDuration(
    motion.wordTransitionDuration,
    motion,
  );

  if (localTime < word.startTime) return coming;
  if (transition <= 0) return active;
  if (localTime < word.startTime + transition) {
    return interpolateWordStyles(
      coming,
      active,
      applyCinematicEasing(
        (localTime - word.startTime) / transition,
        motion.easing,
      ),
    );
  }
  if (localTime <= word.endTime) return active;
  if (localTime < word.endTime + transition) {
    return interpolateWordStyles(
      active,
      past,
      applyCinematicEasing(
        (localTime - word.endTime) / transition,
        motion.easing,
      ),
    );
  }
  return past;
}

/**
 * Build dynamic TextRun[] for `localTime` from `WordTimingConfig`, optionally
 * composing with existing manual 8b `baseRuns` (manual runs take precedence
 * on font/color while word timing drives state opacity/scale/blur).
 */
export function buildWordTimedRuns(
  text: string,
  localTime: number,
  config: WordTimingConfig,
  options: {
    words?: readonly CaptionWord[];
    clipDuration?: number;
    clipStartTime?: number;
    baseRuns?: readonly TextRun[];
    cinematicMotion?: CinematicMotionConfig;
  } = {},
): { text: string; runs: TextRun[] } {
  const effectiveConfig = config.reduceMotion
    ? applyReduceMotionToWordTiming(config)
    : config;

  const formattedText =
    effectiveConfig.maxWordsPerLine && effectiveConfig.maxWordsPerLine > 0
      ? chunkIntoSpeechLines(text, effectiveConfig.maxWordsPerLine)
      : text;

  const timedWords = resolveWordTimings(
    formattedText,
    options.words,
    options.clipDuration ?? 3,
    options.clipStartTime ?? 0,
  );

  // Determine the currently active line index (for stackedLines mode)
  let activeLineIndex = 0;
  for (const tw of timedWords) {
    const state = classifyWordState(localTime, tw.startTime, tw.endTime);
    if (state === "active" || state === "past") {
      activeLineIndex = Math.max(activeLineIndex, tw.lineIndex);
    }
  }

  const pastLineScale = effectiveConfig.pastLineScale ?? 0.85;
  const pastLineOpacity = effectiveConfig.pastLineOpacity ?? 0.5;
  const pastLineBlur = effectiveConfig.pastLineBlur ?? 2;
  const cinematicMotion = resolveCinematicMotion(
    effectiveConfig.reduceMotion
      ? { ...options.cinematicMotion, wordTransitionDuration: 0 }
      : options.cinematicMotion,
  );

  const wordRuns: TextRun[] = [];
  for (const tw of timedWords) {
    const state = classifyWordState(localTime, tw.startTime, tw.endTime);
    const style: TextRunStyle = resolveTimedWordStyle(
      localTime,
      tw,
      effectiveConfig,
      cinematicMotion,
    );

    // Stacked lines: earlier lines shrink, fade, and blur relative to active line
    if (effectiveConfig.stackedLines && tw.lineIndex < activeLineIndex) {
      const lineAge = activeLineIndex - tw.lineIndex;
      const lineScale = Math.pow(pastLineScale, lineAge);
      const lineOpacity = Math.pow(pastLineOpacity, lineAge);
      const lineBlur = pastLineBlur * lineAge;

      style.fontSizeScale = (style.fontSizeScale ?? 1) * lineScale;
      style.opacity = (style.opacity ?? 1) * lineOpacity;
      style.blur = Math.max(style.blur ?? 0, lineBlur);
    }

    wordRuns.push({
      start: tw.start,
      end: tw.end,
      style,
    });
  }

  // Compose: word-timing runs first, then manual 8b emphasis runs.
  // Remap baseRun offsets onto formattedText by matching non-whitespace
  // characters in order so trailing spaces or speech-line re-chunking never
  // silently drop Word Emphasis styles while bounds still measure them.
  let composedBaseRuns: TextRun[] = [];
  if (options.baseRuns && options.baseRuns.length > 0) {
    if (formattedText === text) {
      composedBaseRuns = [...options.baseRuns];
    } else {
      const charMap: number[] = [];
      let fmtIdx = 0;
      for (let origIdx = 0; origIdx < text.length; origIdx++) {
        const ch = text[origIdx];
        if (!/\s/.test(ch)) {
          while (fmtIdx < formattedText.length && /\s/.test(formattedText[fmtIdx])) {
            fmtIdx++;
          }
          if (fmtIdx < formattedText.length && formattedText[fmtIdx] === ch) {
            charMap[origIdx] = fmtIdx;
            fmtIdx++;
          } else {
            charMap[origIdx] = -1;
          }
        } else {
          charMap[origIdx] = -1;
        }
      }
      for (const run of options.baseRuns) {
        let mappedStart = -1;
        let mappedEnd = -1;
        for (let i = Math.max(0, run.start); i < Math.min(text.length, run.end); i++) {
          const m = charMap[i];
          if (m !== undefined && m >= 0) {
            if (mappedStart === -1) mappedStart = m;
            mappedEnd = m + 1;
          }
        }
        if (mappedStart >= 0 && mappedEnd > mappedStart) {
          composedBaseRuns.push({
            start: mappedStart,
            end: mappedEnd,
            style: run.style,
          });
        }
      }
    }
  }

  return {
    text: formattedText,
    runs: composedBaseRuns.length > 0 ? [...wordRuns, ...composedBaseRuns] : wordRuns,
  };
}

/**
 * Release 8c built-in word-timed presets.
 */
export const WORD_TIMING_PRESETS: readonly WordTimingPreset[] = [
  {
    id: "reveal-fade-past",
    name: "Reveal & Fade",
    description: "Words appear as spoken; earlier words softly fade",
    config: {
      enabled: true,
      presetId: "reveal-fade-past",
      coming: { opacity: 0 },
      active: { opacity: 1, scale: 1.06, fontWeight: 700 },
      past: { opacity: 0.55, scale: 1 },
      maxWordsPerLine: 4,
      stackedLines: false,
    },
  },
  {
    id: "stacked-focus",
    name: "Stacked Focus",
    description: "Short speech lines where earlier lines shrink, fade, and blur",
    config: {
      enabled: true,
      presetId: "stacked-focus",
      coming: { opacity: 0 },
      active: { opacity: 1, scale: 1.04, fontWeight: 700 },
      past: { opacity: 0.85 },
      maxWordsPerLine: 4,
      stackedLines: true,
      pastLineScale: 0.84,
      pastLineOpacity: 0.48,
      pastLineBlur: 2.5,
    },
  },
  {
    id: "soft-focus-trail",
    name: "Focus Trail",
    description: "Upcoming words stay softly blurred until the speaker hits them",
    config: {
      enabled: true,
      presetId: "soft-focus-trail",
      coming: { opacity: 0.25, blur: 3 },
      active: { opacity: 1, scale: 1.08, color: "#FACC15", fontWeight: 800 },
      past: { opacity: 0.65, blur: 0 },
      maxWordsPerLine: 5,
      stackedLines: false,
    },
  },
  {
    id: "editorial-karaoke",
    name: "Editorial Highlight",
    description: "All words visible at low opacity; active word pops crisp white",
    config: {
      enabled: true,
      presetId: "editorial-karaoke",
      coming: { opacity: 0.4 },
      active: { opacity: 1, scale: 1.08, fontWeight: 800 },
      past: { opacity: 0.85 },
      maxWordsPerLine: 5,
      stackedLines: false,
    },
  },
];
