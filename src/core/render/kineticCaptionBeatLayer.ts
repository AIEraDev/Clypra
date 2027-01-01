import { segmentGraphemes, type ResolvedBeat } from "@clypra-studio/engine";
import type { EvaluatedTextLayer } from "@/core/evaluation/types";
import type { TextRun, TextRunStyle } from "@/types";
import type { CaptionHighlightBeat } from "@/features/subtitles/wordHighlightPlan";
import { resolveCanonicalFamily } from "@/core/fonts/fontRegistry";

function highlightRunStyle(beat: CaptionHighlightBeat, start: number, end: number, fontSize: number): TextRunStyle {
  const highlight = beat.captionHighlight;
  if (!highlight || highlight.start !== start || highlight.end !== end) return {};
  const { treatment, progress } = highlight;
  switch (treatment.kind) {
    case "underline":
    case "double-underline":
      return { textDecoration: "underline", underlineColor: treatment.color,
        underlineProgress: progress, underlineDouble: treatment.kind === "double-underline",
        underlineOffsetEm: 0.10, underlineWidthEm: treatment.kind === "double-underline" ? 0.035 : 0.065,
        underlineGapEm: 0.055, underlineBackingColor: "rgba(15, 23, 42, 0.8)" };
    case "marker":
      return { highlightColor: treatment.color, highlightShape: "sweep",
        highlightProgress: progress, highlightRadius: 0, highlightPaddingXEm: 0.12,
        highlightPaddingYEm: 0.035, highlightGapEm: 0.06 };
    case "baseline":
      return { textDecoration: "underline", underlineColor: treatment.color, underlineProgress: progress,
        underlineOffsetEm: 0.12, underlineWidthEm: 0.14, underlineBackingColor: "rgba(15, 23, 42, 0.8)" };
    case "pill":
    case "block":
    case "inverted":
    case "outline":
      return { highlightColor: treatment.color, highlightShape: treatment.kind === "outline" ? "outline" : "fill",
        highlightRadius: treatment.kind === "pill" ? fontSize : treatment.kind === "outline" ? fontSize * 0.09 : 0,
        highlightPaddingXEm: treatment.kind === "pill" ? 0.22 : 0.13,
        highlightPaddingYEm: treatment.kind === "pill" ? 0.10 : 0.07,
        highlightGapEm: 0.06,
        suppressStroke: treatment.textColor === "#0F172A" || treatment.textColor === "#171717" };
    case "glow":
      return { glowColor: treatment.color, glowBlur: fontSize * 0.13 };
  }
}

/** Zero-alpha span colors hide unrevealed words while keeping their layout advance. */
function isTransparentColor(color?: string): boolean {
  if (!color) return false;
  const value = color.trim().toLowerCase();
  if (value === "transparent") return true;
  if (/^#[0-9a-f]{6}00$/u.test(value)) return true;
  const rgba = /^rgba?\(([^)]+)\)$/u.exec(value);
  if (!rgba) return false;
  const parts = rgba[1].split(/[\s,/]+/u).filter(Boolean);
  return parts.length === 4 && Number.parseFloat(parts[3]) === 0;
}

/** Build a plain raster layer from a solved beat, without re-entering caption rendering. */
export function createKineticBeatTextLayer(
  layer: EvaluatedTextLayer,
  beat: ResolvedBeat,
  outputWidth: number,
  outputHeight: number,
  padPx: number,
): EvaluatedTextLayer {
  const fontSize = Math.max(12, Math.round(beat.style.fontSizeFractionOfHeight * outputHeight));
  const graphemes = segmentGraphemes(beat.text);
  const runs: TextRun[] = beat.spans.map((span) => ({
    start: graphemes.slice(0, span.start).join("").length,
    end: graphemes.slice(0, span.end).join("").length,
    style: {
      fontFamily: span.fontFamily ? resolveCanonicalFamily(span.fontFamily) : undefined,
      fontWeight: span.fontWeight,
      fontStyle: span.fontStyle,
      fontSizeScale: span.fontSizeScale,
      color: span.color,
      ...highlightRunStyle(beat as CaptionHighlightBeat, span.start, span.end, fontSize),
      suppressStroke: isTransparentColor(span.color) || undefined,
    },
  }));
  return {
    ...layer,
    layerId: `${layer.layerId}:${beat.beatId}`,
    clipKind: "text",
    preserveRasterBounds: beat.rasterKey.startsWith("wh_") || beat.rasterKey.startsWith("rw_") || undefined,
    text: beat.text,
    width: Math.max(16, Math.round(beat.placement.maxWidth * outputWidth)) + padPx * 2,
    height: Math.max(16, Math.round(beat.placement.maxHeight * outputHeight)) + padPx * 2,
    baseWidth: undefined,
    baseHeight: undefined,
    // The beat layer is not a caption-role layer, so the shared text rasterizer
    // needs an explicit width constraint to wrap long beats instead of painting
    // one unbounded line that gets clipped by the project frame.
    maxWidth: Math.max(16, Math.round(beat.placement.maxWidth * outputWidth)),
    x: 0,
    y: 0,
    fontFamily: resolveCanonicalFamily(beat.style.fontFamily),
    fontWeight: beat.style.fontWeight,
    fontStyle: "normal",
    textTransform: "none",
    textDecoration: "none",
    fontSize,
    color: beat.style.color,
    textAlign: "center",
    textRuns: runs,
    ...((layer.textRole === "caption" || layer.convertedKinetic) ? {
      stroke: { color: "#111827", width: Math.max(1, fontSize * 0.035) },
      shadow: { color: "rgba(0,0,0,0.55)", blur: fontSize * 0.09, offsetX: 0, offsetY: fontSize * 0.04 },
      background: undefined,
    } : {}),
    captionCue: undefined,
    captionPreset: undefined,
    captionTimeMs: undefined,
    activeWordIndex: undefined,
    textRole: undefined,
    wordTiming: undefined,
    motion: undefined,
    motionInProgress: undefined,
    motionOutProgress: undefined,
    motionLoopProgress: undefined,
    textFinishing: undefined,
    cinematicMotion: undefined,
    styleId: undefined,
    templateId: undefined,
    templateSnapshot: undefined,
    templateControlValues: undefined,
  };
}
