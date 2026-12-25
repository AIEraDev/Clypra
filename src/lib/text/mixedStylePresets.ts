/**
 * mixedStylePresets.ts
 *
 * Release 8b: Word tokenization helpers and sans-plus-serif emphasis presets
 * for mixed-style phrases (e.g., "so this COULD be the nail?").
 */

import type { TextRun, TextRunStyle } from "@/types";

export interface WordSpan {
  index: number;
  word: string;
  start: number;
  end: number;
}

export interface MixedStyleEmphasisPreset {
  id: string;
  name: string;
  description: string;
  /** Style applied to emphasized words */
  emphasisStyle: TextRunStyle;
  /** Optional base style updates applied to the clip when choosing this preset */
  baseStyle?: {
    fontFamily?: string;
    fontWeight?: string | number;
    fontStyle?: "normal" | "italic";
  };
}

/**
 * Extract 0-based word spans (start inclusive, end exclusive) from text.
 */
export function extractWordSpans(text: string): WordSpan[] {
  const spans: WordSpan[] = [];
  const regex = /\S+/g;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = regex.exec(text)) !== null) {
    spans.push({
      index,
      word: match[0],
      start: match.index,
      end: match.index + match[0].length,
    });
    index++;
  }
  return spans;
}

function runStylesEqual(a: TextRunStyle, b: TextRunStyle): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof TextRunStyle>;
  for (const key of keys) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

/**
 * Normalize text runs: drop empty/invalid ranges, sort by start offset, and
 * merge adjacent/overlapping runs that share identical style properties.
 */
export function mergeAdjacentTextRuns(runs: readonly TextRun[]): TextRun[] {
  const valid = runs
    .filter(
      (r) =>
        Number.isFinite(r.start) &&
        Number.isFinite(r.end) &&
        r.end > r.start &&
        r.style &&
        typeof r.style === "object",
    )
    .map((r) => ({ start: Math.floor(r.start), end: Math.floor(r.end), style: { ...r.style } }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: TextRun[] = [];
  for (const run of valid) {
    const prev = merged[merged.length - 1];
    if (prev && run.start <= prev.end && runStylesEqual(prev.style, run.style)) {
      prev.end = Math.max(prev.end, run.end);
    } else {
      merged.push(run);
    }
  }
  return merged;
}

/**
 * Build TextRun[] for the given 0-based word indices using `style`.
 */
export function buildWordEmphasisRuns(
  text: string,
  wordIndices: readonly number[],
  style: TextRunStyle,
): TextRun[] {
  if (!text || wordIndices.length === 0) return [];
  const spans = extractWordSpans(text);
  const indexSet = new Set(wordIndices);
  const runs: TextRun[] = [];
  for (const span of spans) {
    if (indexSet.has(span.index)) {
      runs.push({
        start: span.start,
        end: span.end,
        style: { ...style },
      });
    }
  }
  return mergeAdjacentTextRuns(runs);
}

/**
 * Release 8b built-in sans-plus-serif and editorial emphasis presets.
 */
export const MIXED_STYLE_EMPHASIS_PRESETS: readonly MixedStyleEmphasisPreset[] = [
  {
    id: "editorial-serif-italic",
    name: "Editorial Serif Italic",
    description: "Clean sans base with a larger italic serif key word",
    baseStyle: { fontFamily: "Inter", fontWeight: 500, fontStyle: "normal" },
    emphasisStyle: {
      fontFamily: "Playfair Display",
      fontStyle: "italic",
      fontWeight: 600,
      fontSizeScale: 1.24,
    },
  },
  {
    id: "bold-gold-punch",
    name: "Bold Gold Punch",
    description: "Uppercase heavy key word in warm gold",
    baseStyle: { fontFamily: "Inter", fontWeight: 500, fontStyle: "normal" },
    emphasisStyle: {
      fontWeight: 900,
      fontSizeScale: 1.22,
      textTransform: "uppercase",
      color: "#FACC15",
    },
  },
  {
    id: "classic-serif-accent",
    name: "Classic Serif Accent",
    description: "Georgia italic emphasis with subtle warm ivory tint",
    baseStyle: { fontFamily: "Inter", fontWeight: 400, fontStyle: "normal" },
    emphasisStyle: {
      fontFamily: "Georgia",
      fontStyle: "italic",
      fontWeight: 700,
      fontSizeScale: 1.2,
      color: "#FEF08A",
    },
  },
  {
    id: "cyan-focus",
    name: "Cyan Focus",
    description: "Bold cyan highlight for technical or creator callouts",
    baseStyle: { fontFamily: "Inter", fontWeight: 500, fontStyle: "normal" },
    emphasisStyle: {
      fontWeight: 800,
      fontSizeScale: 1.18,
      color: "#38BDF8",
    },
  },
  {
    id: "highlight-box",
    name: "Highlight Box",
    description: "A focused word with a warm rounded highlight behind it",
    emphasisStyle: {
      color: "#111827",
      fontWeight: 800,
      highlightColor: "#FACC15",
      highlightRadius: 6,
    },
  },
];
