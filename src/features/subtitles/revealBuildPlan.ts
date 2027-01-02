import {
  segmentGraphemes,
  solveKineticChoreography,
  type BeatOverrideDelta,
  type CanonicalWordTimingInput,
  type KineticChoreographySpec,
  type ResolvedBeat,
  type ResolvedChoreographyPlan,
} from "@clypra-studio/engine";
import { captionPlanHash } from "@/core/captions/captionOwnership";

const TRANSPARENT = "rgba(0,0,0,0)";
const STORYBOARD_SPRING = { stiffness: 50, damping: 9, mass: 1 } as const;
const RISE_FRACTION = 0.028;
// Compatibility bridge: local @clypra-studio/engine 2.5.0 defines rise-settle
// and text.motion.riseSettle, while the published npm tarball lags behind.
const RISE_SETTLE_CAPABILITY =
  "text.motion.riseSettle" as ResolvedChoreographyPlan["optionalCapabilities"][number];

export interface RevealBuildPage {
  id: string;
  text: string;
  startTicks: number;
  endTicks: number;
  words: readonly CanonicalWordTimingInput[];
}

export interface RevealBuildOptions {
  still: boolean;
  textColor: string;
  fontFamily: string;
}

export interface RevealBuildSchedule {
  starts: number[];
  settles: number[];
  exitStart: number;
  entranceTicks: number;
  staggerTicks: number;
  holdTicks: number;
  exitTicks: number;
}

export interface ScheduleRevealBuildPageInput {
  durationTicks: number;
  wordCount: number;
  fps: number;
  /** Absolute word start ticks within the cue; omitted or misaligned falls back to uniform cadence. */
  wordStarts?: readonly number[];
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/**
 * Storyboard scheduling for one cumulative reveal page. All returned ticks are
 * page-relative and frame-snapped so entrance handoffs land on frame boundaries.
 */
export function scheduleRevealBuildPage(input: ScheduleRevealBuildPageInput): RevealBuildSchedule {
  const fps = Number.isFinite(input.fps) && input.fps > 0 ? input.fps : 30;
  const frame = 1_000_000 / fps;
  const D = Math.max(frame * 2, input.durationTicks);
  const n = Math.max(1, input.wordCount);

  let E = clamp(240_000, 100_000, 0.18 * D);
  let H = clamp(600_000, 250_000, 0.35 * D);
  const L = Math.min(80_000, 0.05 * D);
  let Smin = 120_000;
  let T = clamp(320_000, 160_000, 0.6 * Math.max(0, D - E - H - L));
  const window = () => D - E - H - L - T;

  // Degrade short pages in order: entrance duration, stagger, hold, exit, entrance again, stagger.
  if (window() < (n - 1) * Smin) T = Math.max(160_000, T - ((n - 1) * Smin - window()));
  if (window() < (n - 1) * Smin) Smin = Math.max(frame, Smin - ((n - 1) * Smin - window()) / Math.max(1, n - 1));
  if (window() < (n - 1) * Smin) H = Math.max(0, H - ((n - 1) * Smin - window()));
  if (window() < (n - 1) * Smin) E = Math.max(frame, E - ((n - 1) * Smin - window()));
  if (window() < (n - 1) * Smin) T = Math.max(frame * 2, T - ((n - 1) * Smin - window()));
  if (window() < (n - 1) * Smin) Smin = Math.max(0, window() / Math.max(1, n - 1));

  const maxS = n > 1 ? clamp(window() / (n - 1), Smin, 240_000) : 0;
  const uniform = Array.from({ length: n }, (_, i) => L + i * maxS);

  const starts = new Array<number>(n);
  const timed = input.wordStarts && input.wordStarts.length === n &&
    input.wordStarts.every((value) => Number.isFinite(value));
  if (timed) {
    let previous = -Infinity;
    for (let i = 0; i < n; i++) {
      const latest = Math.max(L, D - E - H - T - frame - (n - 1 - i) * Smin);
      const lower = Math.max(L, i === 0 ? L : previous + Smin);
      const desired = clamp(input.wordStarts![i], 0, D);
      starts[i] = frameRound(clamp(desired, lower, Math.max(lower, latest)), fps);
      previous = starts[i];
    }
  } else {
    for (let i = 0; i < n; i++) starts[i] = frameRound(uniform[i], fps);
  }

  for (let i = 1; i < n; i++) {
    if (starts[i] < starts[i - 1]) starts[i] = starts[i - 1];
  }
  const frameTicks = Math.ceil(1_000_000 / fps);
  const settles = starts.map((start) => {
    const settle = frameCeil(start + T, fps);
    return Math.max(settle, start + frameTicks);
  });
  for (let i = 1; i < n; i++) {
    if (settles[i] < settles[i - 1]) settles[i] = settles[i - 1];
  }
  const exitTicks = Math.max(frame, Math.min(E, D - settles[n - 1]));
  const exitStart = Math.max(settles[n - 1], frameFloor(D - exitTicks, fps));
  return {
    starts,
    settles,
    exitStart,
    entranceTicks: T,
    staggerTicks: maxS,
    holdTicks: Math.max(0, exitStart - settles[n - 1]),
    exitTicks: Math.max(0, D - exitStart),
  };
}

function frameRound(ticks: number, fps: number): number {
  return Math.round((Math.round((ticks * fps) / 1_000_000) * 1_000_000) / fps);
}

function frameFloor(ticks: number, fps: number): number {
  return Math.round(Math.floor((ticks * fps) / 1_000_000 + 1e-9) * 1_000_000 / fps);
}

function frameCeil(ticks: number, fps: number): number {
  return Math.round(Math.ceil((ticks * fps) / 1_000_000 - 1e-9) * 1_000_000 / fps);
}

/** Conservative width estimate used once per page; very long text can still wrap. */
function lineWidthEm(line: string): number {
  return segmentGraphemes(line).reduce((width, char) => width + (
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Extended_Pictographic}]/u.test(char) ? 1 :
    /[ilI.,'!:;| ]/u.test(char) ? 0.35 : /[MW@%]/u.test(char) ? 0.95 : 0.65
  ), 0);
}

interface TokenRange {
  start: number;
  end: number;
}

/** Cover the whole page text so hidden words and gaps never leak the base color. */
function variantSpans(text: string, tokens: readonly TokenRange[], visible: (index: number) => boolean, color: string) {
  const spans: NonNullable<ResolvedBeat["spans"]> = [];
  let cursor = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.start > cursor) spans.push({ start: cursor, end: token.start, color: TRANSPARENT });
    spans.push({ start: token.start, end: token.end, color: visible(i) ? color : TRANSPARENT });
    cursor = token.end;
  }
  const total = segmentGraphemes(text).length;
  if (cursor < total) spans.push({ start: cursor, end: total, color: TRANSPARENT });
  return spans;
}

function applyPlacementDelta(placement: ResolvedBeat["placement"], delta?: BeatOverrideDelta): ResolvedBeat["placement"] {
  if (!delta) return placement;
  return {
    ...placement,
    x: placement.x + (delta.dx ?? 0),
    y: placement.y + (delta.dy ?? 0),
    rotationDeg: delta.rotationDeg ?? placement.rotationDeg,
    scaleX: delta.scaleX ?? placement.scaleX,
    scaleY: delta.scaleY ?? placement.scaleY,
  };
}

/**
 * Build cumulative reveal pages using the retained beat contract. Every beat
 * raster holds the full phrase; variants only change span colors so word
 * positions never move. Each word is drawn by exactly one opaque beat at any
 * frame: an entrance beat while it rises, then the held base beat.
 */
export function solveRevealBuildPages(
  base: ResolvedChoreographyPlan,
  spec: KineticChoreographySpec,
  pages: readonly RevealBuildPage[],
  options: RevealBuildOptions,
  overrides: Record<string, BeatOverrideDelta>,
): ResolvedChoreographyPlan {
  const beats: ResolvedBeat[] = [];
  let wordOffset = 0;
  for (const page of pages) {
    const text = page.text.trim().replace(/\r\n?/gu, "\n").replace(/[^\S\n]+/gu, " ");
    const matches = [...text.matchAll(/\S+/gu)];
    const tokens = matches.map((match) => match[0]);
    const duration = page.endTicks - page.startTicks;
    if (!tokens.length || duration <= 0) continue;
    const pagePlan = solveKineticChoreography({
      ...spec,
      segmentation: { ...spec.segmentation, granularity: "phrase", locale: "und",
        maxWordsPerBeat: Math.max(1, tokens.length), preservePunctuationBreaks: false },
      timing: { ...spec.timing, inDurationTicks: 0, outDurationTicks: 0 },
      emphasis: { ...spec.emphasis, enabled: false },
    }, {
      text, targetDurationTicks: duration, canvasWidth: base.aspectWidth,
      canvasHeight: base.aspectHeight, fps: base.fps, fontFamily: options.fontFamily,
      placementMode: "lower-thirds", behindSubjectEnabled: false,
    }, { templateId: base.templateId, requiredCapabilities: base.requiredCapabilities,
      optionalCapabilities: base.optionalCapabilities });
    const template = pagePlan.beats[0];
    if (!template) continue;
    const longestLine = Math.max(1, ...text.split("\n").map(lineWidthEm));
    const pageStyle = { ...template.style, fontSizeFractionOfHeight: Math.min(template.style.fontSizeFractionOfHeight,
      Math.max(0.025, template.placement.maxWidth * base.aspectWidth * 0.9 / (base.aspectHeight * longestLine))) };
    const ranges: TokenRange[] = matches.map((match) => {
      const start = segmentGraphemes(text.slice(0, match.index)).length;
      return { start, end: start + segmentGraphemes(match[0]).length };
    });
    const timed = page.words.length === tokens.length &&
      page.words.every((word, i) => word.text.trim() === tokens[i] &&
        Number.isFinite(word.startTicks) && word.startTicks >= page.startTicks &&
        word.startTicks < page.endTicks);
    const schedule = scheduleRevealBuildPage({
      durationTicks: duration,
      wordCount: tokens.length,
      fps: base.fps,
      wordStarts: timed ? page.words.map((word) => word.startTicks - page.startTicks) : undefined,
    });
    const fadeMotion = { ...template.motion, inStyle: "fade" as const, outStyle: "fade" as const,
      blurInFraction: 0, maxBlurPaddingFraction: 0 };
    const riseMotion = {
      ...template.motion,
      inStyle: "rise-settle",
      outStyle: "fade",
      spring: { ...STORYBOARD_SPRING },
      riseFraction: RISE_FRACTION,
      blurInFraction: 0,
      maxBlurPaddingFraction: 0,
    } as unknown as ResolvedBeat["motion"];
    const makeBeat = (beatId: string, spans: ResolvedBeat["spans"],
      startTicks: number, endTicks: number, inDurationTicks: number, outDurationTicks: number,
      motion: ResolvedBeat["motion"], wordRange: [number, number]): ResolvedBeat => {
      const delta = overrides[beatId];
      const placement = applyPlacementDelta(template.placement, delta);
      return {
        ...template, beatId, ordinal: beats.length, text, style: pageStyle,
        wordRange, startTicks, endTicks, inDurationTicks, outDurationTicks, fitPolicy: "shrink",
        placement, spans, motion,
        rasterKey: `rw_${captionPlanHash({ text, style: pageStyle, placement: template.placement, spans,
          width: base.aspectWidth, height: base.aspectHeight })}`,
      };
    };
    if (options.still) {
      const spans = variantSpans(text, ranges, () => true, options.textColor);
      beats.push(makeBeat(
        `reveal:${page.id}:still`, spans, page.startTicks, page.endTicks, 0, 0, fadeMotion,
        [wordOffset, wordOffset + tokens.length],
      ));
      wordOffset += tokens.length;
      continue;
    }
    for (let i = 0; i < tokens.length; i++) {
      const incomingId = `reveal:${page.id}:${i}:in`;
      const baseId = `reveal:${page.id}:${i}:base`;
      const incomingStart = page.startTicks + schedule.starts[i];
      const settle = page.startTicks + schedule.settles[i];
      const nextSettle = i + 1 < tokens.length
        ? page.startTicks + schedule.settles[i + 1]
        : page.startTicks + schedule.exitStart;
      const inDuration = Math.max(0, settle - incomingStart - Math.ceil(1_000_000 / base.fps));
      beats.push(makeBeat(
        incomingId,
        variantSpans(text, ranges, (index) => index === i, options.textColor),
        incomingStart, settle, inDuration, 0, riseMotion,
        [wordOffset + i, wordOffset + i + 1],
      ));
      const isLast = i === tokens.length - 1;
      const baseEnd = isLast ? page.endTicks : nextSettle;
      const outDuration = isLast ? Math.max(0, page.endTicks - (page.startTicks + schedule.exitStart)) : 0;
      if (baseEnd > settle) {
        beats.push(makeBeat(
          baseId,
          variantSpans(text, ranges, (index) => index <= i, options.textColor),
          settle, baseEnd, 0, outDuration, fadeMotion,
          [wordOffset, wordOffset + i + 1],
        ));
      }
    }
    wordOffset += tokens.length;
  }
  const optionalCapabilities = base.optionalCapabilities.includes(RISE_SETTLE_CAPABILITY)
    ? base.optionalCapabilities
    : [...base.optionalCapabilities, RISE_SETTLE_CAPABILITY];
  return { ...base, beats, optionalCapabilities };
}
