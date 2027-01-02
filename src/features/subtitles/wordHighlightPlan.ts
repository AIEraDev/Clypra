import {
  segmentGraphemes, solveKineticChoreography,
  type BeatOverrideDelta, type CanonicalWordTimingInput, type KineticChoreographySpec,
  type ResolvedBeat, type ResolvedChoreographyPlan,
} from "@clypra-studio/engine";
import { captionPlanHash } from "@/core/captions/captionOwnership";
import type { CaptionHighlightTreatment } from "./kineticCaptions";

export type CaptionHighlightBeat = ResolvedBeat & {
  captionHighlight?: { treatment: CaptionHighlightTreatment; start: number; end: number; progress: number };
};

/** Draw-on treatments use a small set of retained rasters at word boundaries. */
function decorateBeat(beat: ResolvedBeat, span: { start: number; end: number },
  treatment?: CaptionHighlightTreatment, reducedMotion = false): CaptionHighlightBeat[] {
  if (!treatment) return [beat];
  const animated = ["underline", "double-underline", "marker", "baseline"].includes(treatment.kind);
  const duration = beat.endTicks - beat.startTicks;
  const steps = animated && !reducedMotion ? Math.min(4, Math.max(1, Math.floor(duration / 16_667))) : 1;
  const drawDuration = Math.min(duration, 180_000);
  return Array.from({ length: steps }, (_, i) => {
    const startTicks = beat.startTicks + Math.floor(drawDuration * i / steps);
    const endTicks = i === steps - 1 ? beat.endTicks :
      beat.startTicks + Math.floor(drawDuration * (i + 1) / steps);
    const progress = reducedMotion ? 1 : (i + 1) / steps;
    return { ...beat, beatId: i ? `${beat.beatId}:draw:${i}` : beat.beatId,
      startTicks, endTicks, inDurationTicks: i ? 0 : Math.min(beat.inDurationTicks, endTicks - startTicks),
      captionHighlight: { treatment, start: span.start, end: span.end, progress },
      rasterKey: `wh_${captionPlanHash({ base: beat.rasterKey, treatment, progress })}` };
  });
}

function activeSpanColor(color: string, treatment?: CaptionHighlightTreatment): string | undefined {
  return treatment ? treatment.textColor ?? (treatment.kind === "glow" ? treatment.color : undefined) : color;
}

interface HighlightPage {
  id: string;
  text: string;
  startTicks: number;
  endTicks: number;
  words: readonly CanonicalWordTimingInput[];
}

/** Conservative width estimate used once per page; very long text can still
 * wrap at the retained renderer's minimum readable size.
 */
function lineWidthEm(line: string): number {
  return segmentGraphemes(line).reduce((width, char) => width + (
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Extended_Pictographic}]/u.test(char) ? 1 :
    /[ilI.,'!:;| ]/u.test(char) ? 0.35 : /[MW@%]/u.test(char) ? 0.95 : 0.65
  ), 0);
}

/** Solve stationary pages using the retained renderer's normal beat contract.
 * Each active-word variant has its own raster key. Only one full-page raster
 * is visible at a time.
 */
export function solveWordHighlightPages(
  base: ResolvedChoreographyPlan,
  spec: KineticChoreographySpec,
  pages: readonly HighlightPage[],
  highlightColor: string,
  fontFamily: string,
  overrides: Record<string, BeatOverrideDelta>,
  reduceMotion = false,
  treatment?: CaptionHighlightTreatment,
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
      canvasHeight: base.aspectHeight, fps: base.fps, fontFamily,
      placementMode: "lower-thirds", behindSubjectEnabled: false,
    }, { templateId: base.templateId, requiredCapabilities: base.requiredCapabilities,
      optionalCapabilities: base.optionalCapabilities });
    const template = pagePlan.beats[0];
    if (!template) continue;
    // Keep fontSize consistent across all caption clips instead of shrinking longer cues.
    // Only shrink as a last resort when a single unbreakable word exceeds the box width.
    const longestWord = Math.max(1, ...tokens.map(lineWidthEm));
    const pageStyle = { ...template.style, fontSizeFractionOfHeight: Math.min(template.style.fontSizeFractionOfHeight,
      Math.max(0.025, template.placement.maxWidth * base.aspectWidth * 0.9 / (base.aspectHeight * longestWord))) };
    const words = matches.map((match) => {
      const token = match[0];
      const start = segmentGraphemes(text.slice(0, match.index)).length;
      return { start, end: start + segmentGraphemes(token).length };
    });
    const timed = page.words.length === tokens.length &&
      page.words.every((word, i) => word.text.trim() === tokens[i] &&
        Number.isFinite(word.startTicks) && word.startTicks >= page.startTicks &&
        word.startTicks < page.endTicks);
    const starts = tokens.map((_, i) => i === 0 ? 0 : timed
      ? Math.max(0, page.words[i].startTicks - page.startTicks)
      : Math.floor(duration * i / tokens.length));
    for (let i = 0; i < tokens.length; i++) {
      const start = starts[i];
      const next = starts[i + 1] ?? duration;
      if (next <= start) continue;
      const beatId = `highlight:${page.id}:${i}`;
      const delta = overrides[beatId];
      const span = { ...words[i], color: activeSpanColor(highlightColor, treatment), fontWeight: treatment ? undefined : 800,
        fontSizeScale: reduceMotion || treatment ? 1 : 1.04 };
      const beat: ResolvedBeat = {
        ...template, beatId, ordinal: beats.length, text, style: pageStyle,
        wordRange: [wordOffset, wordOffset + tokens.length],
        startTicks: page.startTicks + start,
        endTicks: page.startTicks + next,
        inDurationTicks: 0, outDurationTicks: 0, fitPolicy: "shrink",
        placement: { ...template.placement,
          x: template.placement.x + (delta?.dx ?? 0), y: template.placement.y + (delta?.dy ?? 0),
          scaleX: delta?.scaleX ?? template.placement.scaleX,
          scaleY: delta?.scaleY ?? template.placement.scaleY,
          rotationDeg: delta?.rotationDeg ?? 0 },
        spans: [span],
        motion: { ...template.motion, inStyle: "fade", blurInFraction: 0, maxBlurPaddingFraction: 0 },
        rasterKey: `wh_${captionPlanHash({ text, style: pageStyle, placement: template.placement, span,
          width: base.aspectWidth, height: base.aspectHeight })}`,
      };
      beats.push(...decorateBeat(beat, span, treatment, reduceMotion));
    }
    wordOffset += tokens.length;
  }
  return { ...base, beats };
}

/** Add word emphasis to a reveal plan while retaining its page placement and
 * entrance/exit motion. Word variants share the same retained raster pipeline.
 */
export function composeWordHighlight(
  plan: ResolvedChoreographyPlan, words: readonly CanonicalWordTimingInput[],
  color: string, reducedMotion: boolean, overrides: Record<string, BeatOverrideDelta>,
  treatment?: CaptionHighlightTreatment,
): ResolvedChoreographyPlan {
  const beats: ResolvedBeat[] = [];
  for (const beat of plan.beats) {
    const tokens = beat.text.match(/\S+/gu) ?? [];
    if (!tokens.length) { beats.push(beat); continue; }
    const variants = tokens.map((token, i) => {
      const prefix = tokens.slice(0, i).join(" ") + (i ? " " : "");
      const start = segmentGraphemes(prefix).length;
      const word = words[beat.wordRange[0] + i];
      const tick = i === 0 ? beat.startTicks : word?.startTicks ??
        beat.startTicks + Math.round((beat.endTicks - beat.startTicks) * i / tokens.length);
      return { start, end: start + segmentGraphemes(token).length,
        tick: Math.max(beat.startTicks, Math.min(beat.endTicks, tick)) };
    }).filter((variant, i) => i === 0 || (variant.tick > beat.startTicks && variant.tick < beat.endTicks));
    for (const [i, variant] of variants.entries()) {
      const beatId = i === 0 ? beat.beatId : `${beat.beatId}:highlight:${i}`;
      const span = { start: variant.start, end: variant.end, color: activeSpanColor(color, treatment), fontWeight: treatment ? undefined : 800,
        fontSizeScale: reducedMotion || treatment ? 1 : 1.04 };
      const spans = [...beat.spans.filter((s) => s.end <= span.start || s.start >= span.end), span]
        .sort((a, b) => a.start - b.start);
      const delta = i ? overrides[beatId] : undefined;
      const highlighted: ResolvedBeat = { ...beat, beatId, ordinal: beats.length, spans,
        startTicks: variant.tick,
        endTicks: variants[i + 1]?.tick ?? beat.endTicks,
        inDurationTicks: i === 0 ? beat.inDurationTicks : 0,
        outDurationTicks: i === variants.length - 1 ? beat.outDurationTicks : 0,
        motion: i === 0 ? beat.motion : { ...beat.motion, inStyle: "fade", blurInFraction: 0 },
        placement: delta ? { ...beat.placement, x: beat.placement.x + (delta.dx ?? 0),
          y: beat.placement.y + (delta.dy ?? 0), rotationDeg: delta.rotationDeg ?? beat.placement.rotationDeg,
          scaleX: delta.scaleX ?? beat.placement.scaleX, scaleY: delta.scaleY ?? beat.placement.scaleY } : beat.placement,
        rasterKey: `wh_${captionPlanHash({ base: beat.rasterKey, spans, width: plan.aspectWidth, height: plan.aspectHeight })}`,
      };
      beats.push(...decorateBeat(highlighted, span, treatment, reducedMotion));
    }
  }
  return { ...plan, beats };
}
