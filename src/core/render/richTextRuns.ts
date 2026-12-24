/**
 * richTextRuns.ts
 *
 * Release 8b: Mixed-style phrases (per-word size, weight, italic, font, color,
 * letter-spacing, and transform in one text clip, baseline-aligned on each line).
 *
 * Designed as a pure, deterministic layout + Canvas 2D renderer so preview,
 * native rasterization, and export produce identical frames.
 */

import type { TextRun, TextRunStyle } from "@/types";
import type { EvaluatedTextLayer } from "../evaluation/types";
import type { TextEffectConfig } from "@clypra-studio/engine";

export interface ResolvedRunStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: string | number;
  fontStyle: "normal" | "italic";
  color: string;
  letterSpacing: number;
  textTransform: "uppercase" | "lowercase" | "capitalize" | "none";
  textDecoration: "underline" | "none";
  opacity: number;
  blur: number;
  highlightColor?: string;
  highlightRadius: number;
  underlineProgress: number;
}

export interface ResolvedTextSegment {
  text: string;
  start: number;
  end: number;
  style: ResolvedRunStyle;
}

export interface LaidOutRun {
  text: string;
  style: ResolvedRunStyle;
  x: number;
  width: number;
  ascent: number;
  descent: number;
}

export interface LaidOutRichLine {
  runs: LaidOutRun[];
  width: number;
  maxAscent: number;
  maxDescent: number;
  lineHeightPx: number;
  baselineY: number;
}

export function applyRunTextTransform(
  text: string,
  transform: ResolvedRunStyle["textTransform"],
): string {
  switch (transform) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "capitalize":
      return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
    default:
      return text;
  }
}

export function formatCanvasFont(style: ResolvedRunStyle): string {
  const weight =
    typeof style.fontWeight === "number"
      ? String(style.fontWeight)
      : style.fontWeight || "400";
  const fontStyle = style.fontStyle === "italic" ? "italic" : "normal";
  const family = style.fontFamily.includes(" ")
    ? `"${style.fontFamily}"`
    : style.fontFamily;
  return `${fontStyle} ${weight} ${style.fontSize}px ${family}`;
}

/**
 * Split `text` into non-overlapping resolved segments by merging `runs` over `baseStyle`.
 * Overlapping runs use last-write-wins semantics per character range.
 */
export function resolveTextSegments(
  text: string,
  runs: readonly TextRun[] | undefined,
  baseStyle: ResolvedRunStyle,
): ResolvedTextSegment[] {
  if (!text) return [];
  if (!runs || runs.length === 0) {
    return [{ text, start: 0, end: text.length, style: { ...baseStyle } }];
  }

  // Collect all unique boundary points within [0, text.length]
  const points = new Set<number>([0, text.length]);
  for (const run of runs) {
    const s = Math.max(0, Math.min(text.length, Math.floor(run.start)));
    const e = Math.max(0, Math.min(text.length, Math.floor(run.end)));
    if (e > s) {
      points.add(s);
      points.add(e);
    }
  }

  const sortedPoints = Array.from(points).sort((a, b) => a - b);
  const segments: ResolvedTextSegment[] = [];

  for (let i = 0; i < sortedPoints.length - 1; i++) {
    const segStart = sortedPoints[i];
    const segEnd = sortedPoints[i + 1];
    if (segEnd <= segStart) continue;

    const merged: ResolvedRunStyle = { ...baseStyle };
    for (const run of runs) {
      if (run.start <= segStart && run.end >= segEnd) {
        const st: TextRunStyle = run.style;
        if (st.fontFamily !== undefined) merged.fontFamily = st.fontFamily;
        if (st.fontSize !== undefined && Number.isFinite(st.fontSize) && st.fontSize > 0) {
          merged.fontSize = st.fontSize;
        } else if (
          st.fontSizeScale !== undefined &&
          Number.isFinite(st.fontSizeScale) &&
          st.fontSizeScale > 0
        ) {
          merged.fontSize = baseStyle.fontSize * st.fontSizeScale;
        }
        if (st.fontWeight !== undefined) merged.fontWeight = st.fontWeight;
        if (st.fontStyle !== undefined) merged.fontStyle = st.fontStyle;
        if (st.color !== undefined) merged.color = st.color;
        if (st.letterSpacing !== undefined) merged.letterSpacing = st.letterSpacing;
        if (st.textTransform !== undefined) merged.textTransform = st.textTransform;
        if (st.textDecoration !== undefined) merged.textDecoration = st.textDecoration;
        if (st.opacity !== undefined && Number.isFinite(st.opacity)) {
          merged.opacity = Math.max(0, Math.min(1, st.opacity));
        }
        if (st.blur !== undefined && Number.isFinite(st.blur)) {
          merged.blur = Math.max(0, st.blur);
        }
        if (st.highlightColor !== undefined) {
          merged.highlightColor = st.highlightColor;
        }
        if (st.highlightRadius !== undefined && Number.isFinite(st.highlightRadius)) {
          merged.highlightRadius = Math.max(0, st.highlightRadius);
        }
        if (st.underlineProgress !== undefined && Number.isFinite(st.underlineProgress)) {
          merged.underlineProgress = Math.max(0, Math.min(1, st.underlineProgress));
        }
      }
    }

    segments.push({
      text: text.slice(segStart, segEnd),
      start: segStart,
      end: segEnd,
      style: merged,
    });
  }

  return segments;
}

function measureRunWidth(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  style: ResolvedRunStyle,
): { width: number; ascent: number; descent: number } {
  ctx.font = formatCanvasFont(style);
  const metrics = ctx.measureText(text);
  const extraSpacing =
    style.letterSpacing !== 0 && text.length > 1
      ? style.letterSpacing * (text.length - 1)
      : 0;
  const ascent =
    typeof metrics.actualBoundingBoxAscent === "number" &&
    metrics.actualBoundingBoxAscent > 0
      ? metrics.actualBoundingBoxAscent
      : style.fontSize * 0.78;
  const descent =
    typeof metrics.actualBoundingBoxDescent === "number" &&
    metrics.actualBoundingBoxDescent > 0
      ? metrics.actualBoundingBoxDescent
      : style.fontSize * 0.22;

  return {
    width: metrics.width + extraSpacing,
    ascent,
    descent,
  };
}

/**
 * Tokenize resolved segments into word/whitespace/newline tokens for wrapping,
 * then lay out lines with shared alphabetic baseline per line.
 */
export function layoutRichTextLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  runs: readonly TextRun[] | undefined,
  baseStyle: ResolvedRunStyle,
  options: {
    maxWidth: number;
    lineHeight: number;
    align: "left" | "center" | "right";
    valign: "top" | "middle" | "bottom";
    canvasWidth: number;
    canvasHeight: number;
    paddingX: number;
    paddingY: number;
  },
): LaidOutRichLine[] {
  const segments = resolveTextSegments(text, runs, baseStyle);
  if (segments.length === 0) return [];

  // Tokenize each segment into explicit newlines, spaces, and words
  interface Token {
    text: string;
    style: ResolvedRunStyle;
    isNewline: boolean;
    isSpace: boolean;
  }

  const tokens: Token[] = [];
  for (const seg of segments) {
    const transformed = applyRunTextTransform(seg.text, seg.style.textTransform);
    const parts = transformed.split(/(\n|[ \t]+)/);
    for (const part of parts) {
      if (!part) continue;
      if (part === "\n") {
        tokens.push({ text: "\n", style: seg.style, isNewline: true, isSpace: false });
      } else if (/^[ \t]+$/.test(part)) {
        tokens.push({ text: part, style: seg.style, isNewline: false, isSpace: true });
      } else {
        tokens.push({ text: part, style: seg.style, isNewline: false, isSpace: false });
      }
    }
  }

  const wrapLimit = Math.max(40, options.maxWidth);
  const rawLines: LaidOutRun[][] = [[]];
  let currentLineWidth = 0;

  for (const tok of tokens) {
    if (tok.isNewline) {
      rawLines.push([]);
      currentLineWidth = 0;
      continue;
    }

    const measured = measureRunWidth(ctx, tok.text, tok.style);
    const currentLine = rawLines[rawLines.length - 1];

    // Skip leading whitespace on wrapped lines
    if (tok.isSpace && currentLine.length === 0) {
      continue;
    }

    if (
      !tok.isSpace &&
      currentLine.length > 0 &&
      currentLineWidth + measured.width > wrapLimit
    ) {
      // Trim trailing space on previous line
      while (
        currentLine.length > 0 &&
        /^[ \t]+$/.test(currentLine[currentLine.length - 1].text)
      ) {
        currentLine.pop();
      }
      rawLines.push([
        {
          text: tok.text,
          style: tok.style,
          x: 0,
          width: measured.width,
          ascent: measured.ascent,
          descent: measured.descent,
        },
      ]);
      currentLineWidth = measured.width;
    } else {
      currentLine.push({
        text: tok.text,
        style: tok.style,
        x: currentLineWidth,
        width: measured.width,
        ascent: measured.ascent,
        descent: measured.descent,
      });
      currentLineWidth += measured.width;
    }
  }

  // Compute per-line metrics (maxAscent, maxDescent, total width)
  const lines: LaidOutRichLine[] = rawLines.map((lineRuns) => {
    // Trim trailing spaces
    while (
      lineRuns.length > 0 &&
      /^[ \t]+$/.test(lineRuns[lineRuns.length - 1].text)
    ) {
      lineRuns.pop();
    }

    let width = 0;
    let maxAscent = 0;
    let maxDescent = 0;
    let maxFontSize = baseStyle.fontSize;

    for (const run of lineRuns) {
      run.x = width;
      width += run.width;
      if (run.ascent > maxAscent) maxAscent = run.ascent;
      if (run.descent > maxDescent) maxDescent = run.descent;
      if (run.style.fontSize > maxFontSize) maxFontSize = run.style.fontSize;
    }

    // Only fall back to typographic defaults when the line is empty or the
    // canvas implementation didn't expose actualBoundingBox metrics. Initializing
    // maxDescent to 0.22 * fontSize for all-caps / descender-free lines pushes
    // the visible glyphs upward against the top of the bounding box.
    if (lineRuns.length === 0 || (maxAscent === 0 && maxDescent === 0)) {
      maxAscent = baseStyle.fontSize * 0.78;
      maxDescent = baseStyle.fontSize * 0.22;
    }

    const lineHeightPx = Math.max(
      maxAscent + maxDescent,
      maxFontSize * options.lineHeight,
    );

    return {
      runs: lineRuns,
      width,
      maxAscent,
      maxDescent,
      lineHeightPx,
      baselineY: 0,
    };
  });

  // Compute vertical positioning
  const totalHeight = lines.reduce((sum, l) => sum + l.lineHeightPx, 0);
  let cursorY: number;
  if (options.valign === "top") {
    cursorY = options.paddingY;
  } else if (options.valign === "bottom") {
    cursorY = options.canvasHeight - options.paddingY - totalHeight;
  } else {
    cursorY = (options.canvasHeight - totalHeight) / 2;
  }

  // Assign horizontal alignment + shared baselineY per line
  for (const line of lines) {
    let startX: number;
    if (options.align === "left") {
      startX = options.paddingX;
    } else if (options.align === "right") {
      startX = options.canvasWidth - options.paddingX - line.width;
    } else {
      startX = (options.canvasWidth - line.width) / 2;
    }

    const leading = Math.max(0, line.lineHeightPx - (line.maxAscent + line.maxDescent));
    line.baselineY = cursorY + leading / 2 + line.maxAscent;

    for (const run of line.runs) {
      run.x += startX;
    }
    cursorY += line.lineHeightPx;
  }

  return lines;
}

function drawRunTextWithSpacing(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  letterSpacing: number,
  mode: "fill" | "stroke",
): void {
  if (letterSpacing === 0 || text.length <= 1) {
    if (mode === "stroke") {
      ctx.strokeText(text, x, y);
    } else {
      ctx.fillText(text, x, y);
    }
    return;
  }

  let cursorX = x;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (mode === "stroke") {
      ctx.strokeText(ch, cursorX, y);
    } else {
      ctx.fillText(ch, cursorX, y);
    }
    cursorX += ctx.measureText(ch).width + letterSpacing;
  }
}

/**
 * Build the base ResolvedRunStyle from an evaluated text layer and engine config.
 * Shared by both static rich-text rendering and per-glyph animation rendering.
 */
export function buildBaseRunStyle(
  layer: EvaluatedTextLayer,
  engineConfig: TextEffectConfig,
): ResolvedRunStyle {
  return {
    fontFamily: engineConfig.fontFamily || layer.fontFamily || "Inter",
    fontSize: engineConfig.fontSize || layer.fontSize || 48,
    fontWeight: engineConfig.fontWeight ?? layer.fontWeight ?? 400,
    fontStyle: engineConfig.fontStyle ?? layer.fontStyle ?? "normal",
    color: engineConfig.fillColor || layer.color || "#ffffff",
    letterSpacing: engineConfig.letterSpacing ?? layer.letterSpacing ?? 0,
    textTransform: layer.textTransform ?? "none",
    textDecoration: layer.textDecoration ?? "none",
    opacity: 1,
    blur: 0,
    highlightRadius: 6,
    underlineProgress: 1,
  };
}

/**
 * Render a TextLayer with Release 8b `textRuns` onto a 2D canvas context.
 * All runs on the same line share one alphabetic baseline.
 */
export function renderRichTextRuns(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  layer: EvaluatedTextLayer,
  engineConfig: TextEffectConfig,
  canvasWidth: number,
  canvasHeight: number,
): LaidOutRichLine[] {
  const baseStyle = buildBaseRunStyle(layer, engineConfig);

  const paddingX = engineConfig.panelPaddingX ?? 16;
  const paddingY = engineConfig.panelPaddingY ?? 16;
  const maxWidth = Math.max(40, canvasWidth - paddingX * 2);

  const lines = layoutRichTextLines(ctx, layer.text || "", layer.textRuns, baseStyle, {
    maxWidth,
    lineHeight: engineConfig.lineHeight ?? layer.lineHeight ?? 1.2,
    align: layer.textAlign ?? "center",
    valign: "middle",
    canvasWidth,
    canvasHeight,
    paddingX,
    paddingY,
  });

  ctx.save();
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";

  // Draw optional background panel behind all lines
  if (engineConfig.panelEnabled && lines.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const line of lines) {
      if (line.runs.length === 0) continue;
      const lineStart = line.runs[0].x;
      const lineEnd = lineStart + line.width;
      minX = Math.min(minX, lineStart);
      maxX = Math.max(maxX, lineEnd);
      minY = Math.min(minY, line.baselineY - line.maxAscent);
      maxY = Math.max(maxY, line.baselineY + line.maxDescent);
    }
    if (Number.isFinite(minX)) {
      const rx = minX - paddingX;
      const ry = minY - paddingY;
      const rw = maxX - minX + paddingX * 2;
      const rh = maxY - minY + paddingY * 2;
      const radius = Math.min(engineConfig.panelRadius ?? 0, rw / 2, rh / 2);

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, (engineConfig.panelOpacity ?? 100) / 100));
      ctx.fillStyle = engineConfig.panelColor || "#000000";
      ctx.beginPath();
      if (typeof (ctx as any).roundRect === "function") {
        (ctx as any).roundRect(rx, ry, rw, rh, radius);
      } else {
        ctx.rect(rx, ry, rw, rh);
      }
      ctx.fill();
      ctx.restore();
    }
  }

  for (const line of lines) {
    for (const run of line.runs) {
      if (run.style.opacity <= 0.001) continue;
      ctx.save();
      ctx.font = formatCanvasFont(run.style);
      if (run.style.opacity < 1) {
        ctx.globalAlpha = ctx.globalAlpha * run.style.opacity;
      }
      if (run.style.blur > 0 && "filter" in ctx) {
        (ctx as CanvasRenderingContext2D).filter = `blur(${run.style.blur}px)`;
      }

      // Release 8k: Highlight box behind a word/run
      if (run.style.highlightColor) {
        const padX = Math.max(4, run.style.fontSize * 0.14);
        const padY = Math.max(2, run.style.fontSize * 0.1);
        const hx = run.x - padX;
        const hy = line.baselineY - run.ascent - padY;
        const hw = run.width + padX * 2;
        const hh = run.ascent + run.descent + padY * 2;
        const hr = Math.min(run.style.highlightRadius, hw / 2, hh / 2);
        ctx.save();
        ctx.fillStyle = run.style.highlightColor;
        ctx.beginPath();
        if (typeof (ctx as any).roundRect === "function") {
          (ctx as any).roundRect(hx, hy, hw, hh, hr);
        } else {
          ctx.rect(hx, hy, hw, hh);
        }
        ctx.fill();
        ctx.restore();
      }

      // Shadow
      if (engineConfig.shadowEnabled && engineConfig.shadowOpacity > 0) {
        ctx.shadowColor = engineConfig.shadowColor || "rgba(0,0,0,0.6)";
        ctx.shadowBlur = engineConfig.shadowBlur ?? 0;
        ctx.shadowOffsetX = engineConfig.shadowOffsetX ?? 0;
        ctx.shadowOffsetY = engineConfig.shadowOffsetY ?? 0;
      }

      // Stroke
      if (engineConfig.strokeEnabled && engineConfig.strokeWidth > 0) {
        ctx.strokeStyle = engineConfig.strokeColor || "#000000";
        ctx.lineWidth = engineConfig.strokeWidth * 2;
        ctx.lineJoin = engineConfig.strokeLineJoin || "round";
        drawRunTextWithSpacing(
          ctx,
          run.text,
          run.x,
          line.baselineY,
          run.style.letterSpacing,
          "stroke",
        );
      }

      // Fill
      ctx.fillStyle = run.style.color;
      drawRunTextWithSpacing(
        ctx,
        run.text,
        run.x,
        line.baselineY,
        run.style.letterSpacing,
        "fill",
      );

      // Per-run underline (with 8k draw-on progress support)
      if (run.style.textDecoration === "underline" && run.style.underlineProgress > 0) {
        const underlineY = line.baselineY + Math.max(2, run.style.fontSize * 0.1);
        ctx.strokeStyle = run.style.color;
        ctx.lineWidth = Math.max(1.5, run.style.fontSize * 0.06);
        ctx.beginPath();
        ctx.moveTo(run.x, underlineY);
        ctx.lineTo(run.x + run.width * run.style.underlineProgress, underlineY);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  ctx.restore();
  return lines;
}
