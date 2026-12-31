/**
 * Text Clip Creation Utilities
 *
 * Helpers for creating text clips with sensible defaults.
 */

import type {
  TextClip,
  TextFinishingConfig,
  TextRun,
  WordTimingConfig,
} from "../../types";
import { chunkIntoSpeechLines } from "../../core/render/wordTimedText";
import {
  DEFAULT_MAX_WORDS_PER_LINE,
  renderTextTemplateToCanvas,
  resolveTextTemplateArtifact,
  type TextEffectDefinition,
  type TextTemplate,
} from "@clypra-studio/engine";
import { generateId } from "../utils/id";
import { useEffectsStore } from "../../features/text-effects/store/effectsStore";
import { resolveTextBackgroundGeometry } from "./backgroundGeometry";
import { useTemplateStore } from "../../features/text-templates/templateStore";
import { deriveFontId } from "../../core/fonts/fontRegistry";
import { resolveTemplateRenderInputs } from "./templateControls";
import { dlog, dspan, nextFlowId } from "@/lib/devLog";

// The Studio panel primitive reserves this fixed inset around the glyph run.
// Keep it in the authored layout contract rather than allowing the raster to
// clip a final glyph (most visibly a trailing R) at the panel edge.
const STUDIO_PANEL_TEXT_INSET_X = 16;

export interface CreateTextClipOptions {
  /** Track ID to place the clip on */
  trackId: string;

  /** Start time on timeline */
  startTime: number;

  /** Duration in seconds */
  duration?: number;

  /** Text content */
  text?: string;

  /** Canvas dimensions for positioning */
  canvasWidth: number;
  canvasHeight: number;

  /** Font size */
  fontSize?: number;

  /** Font family */
  fontFamily?: string;

  /** Font line height multiplier */
  lineHeight?: number;

  /** Letter spacing in pixels */
  letterSpacing?: number;

  /** Text color */
  color?: string;

  /** Bold */
  bold?: boolean;

  /** Italic */
  italic?: boolean;

  /** Position preset */
  position?:
    | "center"
    | "top"
    | "bottom"
    | "top-left"
    | "top-right"
    | "bottom-left"
    | "bottom-right";

  /** Text role: caption for subtitles, title for decorative text */
  textRole?: "caption" | "title";
  /** Canonical CaptionCue projected by this timeline clip. */
  captionCueId?: string;

  /** Word-level timestamps for karaoke-style caption highlighting */
  words?: Array<{
    word: string;
    start: number;
    end: number;
    probability?: number;
  }>;

  /** Resolved cloud caption preset for word-level rendering. */
  captionPreset?: import("@clypra-studio/engine").CaptionPresetDefinition;

  // Additional style parameters for custom presets/effects/templates
  styleId?: string;
  templateId?: string;
  customization?: any;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  textDecoration?: "underline" | "none";
  textTransform?: "uppercase" | "lowercase" | "capitalize" | "none";
  stroke?: { color: string; width: number };
  shadow?: { color: string; blur: number; offsetX: number; offsetY: number };
  background?: {
    color: string;
    padding: number;
    borderRadius: number;
    opacity?: number;
    height?: number;
    width?: number;
    yOffset?: number;
    style?: "rectangle" | "split" | string;
  };

  /** Effect definition for accurate bounding box calculation */
  effectDefinition?: TextEffectDefinition;
  /** Alias for effectDefinition */
  styleDefinition?: TextEffectDefinition;

  /** Effect catalog version to pin on the created clip. */
  styleVersion?: number;
  /** Immutable effect revision to pin on the created clip. */
  styleRevisionId?: string;
  styleContentHash?: string;
  styleSnapshot?: import("@clypra-studio/engine").SceneDocument;

  /** Template definition/data for accurate content-bounds calculation */
  templateDefinition?: TextTemplate;
  /** Explicit control values shared with the template rasterizer. */
  templateControlValues?: Record<string, unknown>;
}

export interface TextEffectBounds {
  contentWidth: number;
  contentHeight: number;
  bleedLeft: number;
  bleedRight: number;
  bleedTop: number;
  bleedBottom: number;
  measuredTextWidth: number;
  measuredTextHeight: number;
  source: "panel" | "ink" | "plain" | "fallback";
  selectionInset: number;
}

export interface TextEffectTypography {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  lineHeight?: number;
  letterSpacing?: number;
}

/**
 * Read runtime typography from the canonical scene first, then from the
 * legacy definition shape. The scene is authoritative for published effects;
 * legacy fields are only a compatibility fallback for old assets.
 */
export function resolveTextEffectTypography(
  definition?: TextEffectDefinition,
): TextEffectTypography {
  const raw = definition as
    | (TextEffectDefinition & {
        fontFamily?: string;
        fontSize?: number;
        fontWeight?: string | number;
        fontStyle?: "normal" | "italic";
        lineHeight?: number;
        letterSpacing?: number;
      })
    | undefined;
  const sceneText = (raw as any)?.scene?.text;
  const font = raw?.font;
  const finitePositive = (value: unknown): number | undefined => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : undefined;
  };

  return {
    fontFamily: sceneText?.fontFamily ?? raw?.fontFamily ?? font?.family,
    fontSize:
      finitePositive(sceneText?.fontSize) ?? finitePositive(raw?.fontSize),
    fontWeight: sceneText?.fontWeight ?? raw?.fontWeight ?? font?.weight,
    fontStyle: sceneText?.fontStyle ?? raw?.fontStyle ?? font?.style,
    lineHeight:
      finitePositive(sceneText?.lineHeight) ??
      finitePositive(raw?.lineHeight) ??
      finitePositive(font?.lineHeight),
    letterSpacing: Number.isFinite(Number(sceneText?.letterSpacing))
      ? Number(sceneText.letterSpacing)
      : Number.isFinite(Number(raw?.letterSpacing))
        ? Number(raw?.letterSpacing)
        : Number.isFinite(Number(font?.letterSpacing))
          ? Number(font?.letterSpacing)
          : undefined,
  };
}

export function applyTextTransform(text: string, transform?: string): string {
  if (transform === "uppercase") return text.toUpperCase();
  if (transform === "lowercase") return text.toLowerCase();
  // capitalize: first char of each word
  if (transform === "capitalize")
    return text.replace(/\b\w/g, (c) => c.toUpperCase());
  return text;
}

function measureTextInk(
  text: string,
  fontFamily: string,
  fontSize: number,
  fontWeight: string | number | undefined,
  fontStyle: "normal" | "italic" = "normal",
  letterSpacing = 0,
  lineHeight = 1.2,
  textRuns?: TextRun[],
  wordTimingScale = 1,
): { width: number; height: number; lineWidths: number[] } {
  if (!text) return { width: 0, height: 0, lineWidths: [0] };

  const normalizeWeight = (w: string | number | undefined, fallback: string) =>
    typeof w === "number"
      ? String(w)
      : w === "bold"
        ? "700"
        : w || fallback;
  const resolvedWeight = normalizeWeight(fontWeight, "400");
  const lines = text.split("\n");
  const baseEffectiveFontSize = fontSize * Math.max(1, wordTimingScale);
  const fallbackLineHeight = Math.max(1, baseEffectiveFontSize * 0.82);
  const hasRuns = Array.isArray(textRuns) && textRuns.length > 0;

  // Resolve per-line styled segments when `textRuns` are present so Cinematic
  // Word Emphasis (e.g. Playfair Display Bold Italic + fontSizeScale) measures
  // the exact physical glyph width and height rather than the narrower base font.
  // Matches `richTextRuns.ts`: a run's `fontSizeScale` overrides `wordTimingScale`
  // relative to base `fontSize` (never multiplies both).
  const buildLineSegments = (line: string, lineOffset: number) => {
    if (!hasRuns) {
      return [
        {
          text: line,
          fontFamily,
          fontWeight: resolvedWeight,
          fontStyle,
          fontSize: baseEffectiveFontSize,
          letterSpacing,
        },
      ];
    }
    const lineEnd = lineOffset + line.length;
    const cuts = new Set<number>([lineOffset, lineEnd]);
    for (const run of textRuns!) {
      if (run.end <= lineOffset || run.start >= lineEnd) continue;
      cuts.add(Math.max(lineOffset, run.start));
      cuts.add(Math.min(lineEnd, run.end));
    }
    const sorted = Array.from(cuts).sort((a, b) => a - b);
    const segments: Array<{
      text: string;
      fontFamily: string;
      fontWeight: string;
      fontStyle: "normal" | "italic";
      fontSize: number;
      letterSpacing: number;
    }> = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const segStart = sorted[i];
      const segEnd = sorted[i + 1];
      if (segEnd <= segStart) continue;
      let segFamily = fontFamily;
      let segWeight = resolvedWeight;
      let segStyle: "normal" | "italic" = fontStyle;
      let segSize = baseEffectiveFontSize;
      let segSpacing = letterSpacing;
      let segTransform: string | undefined;
      for (const run of textRuns!) {
        if (run.start <= segStart && run.end >= segEnd) {
          if (run.style.fontFamily) segFamily = run.style.fontFamily;
          if (run.style.fontWeight !== undefined) {
            segWeight = normalizeWeight(run.style.fontWeight, segWeight);
          }
          if (run.style.fontStyle) segStyle = run.style.fontStyle;
          if (typeof run.style.fontSize === "number" && run.style.fontSize > 0) {
            segSize = run.style.fontSize;
          } else if (
            typeof run.style.fontSizeScale === "number" &&
            run.style.fontSizeScale > 0
          ) {
            segSize = fontSize * run.style.fontSizeScale;
          }
          if (typeof run.style.letterSpacing === "number") {
            segSpacing = run.style.letterSpacing;
          }
          if (run.style.textTransform) {
            segTransform = run.style.textTransform;
          }
        }
      }
      const rawSlice = line.slice(segStart - lineOffset, segEnd - lineOffset);
      segments.push({
        text: segTransform ? applyTextTransform(rawSlice, segTransform) : rawSlice,
        fontFamily: segFamily,
        fontWeight: segWeight,
        fontStyle: segStyle,
        fontSize: segSize,
        letterSpacing: segSpacing,
      });
    }
    return segments.length > 0
      ? segments
      : [
          {
            text: line,
            fontFamily,
            fontWeight: resolvedWeight,
            fontStyle,
            fontSize: baseEffectiveFontSize,
            letterSpacing,
          },
        ];
  };

  try {
    // Studio's raster path allocates an OffscreenCanvas whenever the WebView
    // supports one. Bounds must use that same canvas implementation: a DOM
    // canvas and an OffscreenCanvas can resolve a bundled font to different
    // glyph advances, leaving a persisted panel too narrow for its raster.
    // Fall back to a DOM canvas only on platforms without OffscreenCanvas.
    const canvas =
      typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(1, 1)
        : typeof document !== "undefined"
          ? document.createElement("canvas")
          : null;
    if (!canvas) throw new Error("No canvas available for text measurement");
    const ctx = canvas.getContext("2d") as any;
    if (!ctx) {
      let cursor = 0;
      const lineWidths = lines.map((line) => {
        const segs = buildLineSegments(line, cursor);
        cursor += line.length + 1;
        return segs.reduce(
          (sum, seg) =>
            sum +
            seg.text.length * seg.fontSize * 0.6 +
            Math.max(0, seg.text.length - 1) * seg.letterSpacing,
          0,
        );
      });
      const maxWidth = lineWidths.reduce((m, w) => Math.max(m, w), 0);
      return {
        width: maxWidth,
        height:
          fallbackLineHeight +
          Math.max(0, lines.length - 1) * fontSize * lineHeight,
        lineWidths,
      };
    }
    const supportsCanvasLetterSpacing = "letterSpacing" in ctx;
    const previousLetterSpacing = ctx.letterSpacing;
    let width = 0;
    let lineInkHeight = 0;
    const lineWidths: number[] = [];
    let charOffset = 0;
    for (const line of lines) {
      const segments = buildLineSegments(line, charOffset);
      charOffset += line.length + 1;
      let lineWidth = 0;
      for (const seg of segments) {
        // Match Studio's renderer font declaration exactly. In particular,
        // quoting a family with spaces keeps measurement and paint resolution
        // aligned for bundled families such as "Inter Variable".
        ctx.font = `${seg.fontStyle} ${seg.fontWeight} ${seg.fontSize}px "${seg.fontFamily}"`;
        if (supportsCanvasLetterSpacing) {
          ctx.letterSpacing = seg.letterSpacing !== 0 ? `${seg.letterSpacing}px` : "0px";
        }
        const metrics = ctx.measureText(seg.text);
        // `width` is the advance width, not necessarily the physical ink
        // extent. Italic faces commonly overhang both side bearings. The
        // raster canvas clips to its physical extent, so auto-bounds must use
        // the ink width when the browser exposes it.
        const inkWidth =
          Number(metrics.actualBoundingBoxLeft ?? 0) +
          Number(metrics.actualBoundingBoxRight ?? 0);
        const fallbackSpacing = supportsCanvasLetterSpacing
          ? 0
          : Math.max(0, seg.text.length - 1) * seg.letterSpacing;
        lineWidth +=
          Math.max(Number(metrics.width ?? 0), inkWidth) + fallbackSpacing;
        lineInkHeight = Math.max(
          lineInkHeight,
          Number(metrics.actualBoundingBoxAscent ?? 0) +
            Number(metrics.actualBoundingBoxDescent ?? 0),
          Math.max(1, seg.fontSize * 0.82),
        );
      }
      lineWidths.push(lineWidth);
      width = Math.max(width, lineWidth);
    }
    if (supportsCanvasLetterSpacing) {
      ctx.letterSpacing = previousLetterSpacing ?? "0px";
    }
    lineInkHeight = Math.max(lineInkHeight, fallbackLineHeight);
    return {
      width,
      height:
        lineInkHeight + Math.max(0, lines.length - 1) * fontSize * lineHeight,
      lineWidths,
    };
  } catch (e) {
    const longestLine = lines.reduce(
      (longest, line) => Math.max(longest, line.length),
      0,
    );
    const lineWidths = lines.map(
      (line) =>
        line.length * fontSize * 0.6 +
        Math.max(0, line.length - 1) * letterSpacing,
    );
    return {
      width:
        longestLine * fontSize * 0.6 +
        Math.max(0, longestLine - 1) * letterSpacing,
      height:
        fallbackLineHeight +
        Math.max(0, lines.length - 1) * fontSize * lineHeight,
      lineWidths,
    };
  }
}

/**
 * Calculate effect bleed/padding beyond text ink bounds.
 *
 * The effect definition can declare exactly what it needs via boundingBox.
 * Otherwise, we compute based on explicit style properties (stroke, shadow, background).
 *
 * **Backward Compatibility:**
 * - Effects WITH boundingBox: Uses declared padding (accurate)
 * - Effects WITHOUT boundingBox: Falls back to conservative estimates (40px x, 30px y)
 * - Plain text (no styleId): Uses minimal padding based on explicit styles only
 *
 * @returns Padding to add on each side (x = horizontal per side, y = vertical per side)
 */
export function effectBleed(options: {
  styleId?: string;
  effectDefinition?: TextEffectDefinition;
  stroke?: { width: number };
  shadow?: { blur: number; offsetX: number; offsetY: number };
  background?: {
    padding?: number;
    width?: number;
    height?: number;
    color?: string;
    borderRadius?: number;
    bubblePresetId?: string;
  };
}): { x: number; y: number } {
  let x = 0;
  let y = 0;
  const definition = options.effectDefinition as any;

  if (options.stroke) {
    x += options.stroke.width;
    y += options.stroke.width;
  }
  const definitionStrokes = Array.isArray(definition?.strokes)
    ? definition.strokes
    : [];
  for (const stroke of definitionStrokes) {
    const strokeWidth = Number(stroke?.width ?? 0);
    const strokeBlur = Number(stroke?.blur ?? 0);
    if (strokeWidth > 0 || strokeBlur > 0) {
      x = Math.max(x, strokeWidth + strokeBlur);
      y = Math.max(y, strokeWidth + strokeBlur);
    }
  }
  if (options.shadow) {
    x += Math.abs(options.shadow.offsetX) + options.shadow.blur;
    y += Math.abs(options.shadow.offsetY) + options.shadow.blur;
  }
  const definitionShadows = Array.isArray(definition?.shadows)
    ? definition.shadows
    : [];
  for (const shadow of definitionShadows) {
    const shadowBlur = Number(shadow?.blur ?? 0);
    const offsetX = Number(shadow?.offset?.x ?? shadow?.offsetX ?? 0);
    const offsetY = Number(shadow?.offset?.y ?? shadow?.offsetY ?? 0);
    x = Math.max(x, Math.abs(offsetX) + shadowBlur);
    y = Math.max(y, Math.abs(offsetY) + shadowBlur);
  }
  const glows = Array.isArray(definition?.glows)
    ? definition.glows
    : Array.isArray(definition?.glowLayers)
      ? definition.glowLayers
      : definition?.glow
        ? [definition.glow]
        : [];
  for (const glow of glows) {
    if (glow?.enabled === false) continue;
    const glowPadding = Number(glow?.blur ?? 0) + Number(glow?.spread ?? 0);
    x = Math.max(x, glowPadding);
    y = Math.max(y, glowPadding);
  }
  const bevelDepth = Number(
    definition?.bevel?.depth ?? definition?.bevelDepth ?? 0,
  );
  const bevelBlur = Number(
    definition?.bevel?.blur ?? definition?.bevelBlur ?? 0,
  );
  if (bevelDepth > 0 || bevelBlur > 0) {
    x = Math.max(x, bevelDepth + bevelBlur);
    y = Math.max(y, bevelDepth + bevelBlur);
  }
  const stack = definition?.stack;
  const stackEnabled = stack
    ? stack.enabled !== false
    : !!definition?.stackEnabled;
  const stackCount = Number(stack?.count ?? definition?.stackCount ?? 0);
  if (stackEnabled && stackCount > 0) {
    const offsetX = Number(stack?.offsetX ?? definition?.stackOffsetX ?? 0);
    const offsetY = Number(stack?.offsetY ?? definition?.stackOffsetY ?? 0);
    x = Math.max(x, Math.abs(offsetX * stackCount));
    y = Math.max(y, Math.abs(offsetY * stackCount));
  }

  if (options.background) {
    const background = resolveTextBackgroundGeometry(options.background);
    if (background) {
      x = Math.max(x, background.paddingX);
      y = Math.max(y, background.paddingY);
    }
    const bubbleId = options.background.bubblePresetId;
    if (bubbleId && bubbleId !== "none") {
      // Speech bubble pointers, comic bursts, and ribbons protrude outside standard padding
      x = Math.max(x, (background?.paddingX ?? 0) + 16);
      y = Math.max(y, (background?.paddingY ?? 0) + 20);
    }
  }

  const mode = options.effectDefinition?.boundingBox?.mode;
  if (options.effectDefinition?.boundingBox && mode !== "panel") {
    const bbox = options.effectDefinition.boundingBox;
    x = Math.max(x, bbox.paddingX);
    y = Math.max(y, bbox.paddingY);
  } else if (options.styleId) {
    // Fallback for legacy effects without boundingBox declared yet
    // Reduced padding for tighter bounding boxes - most text effects (glow, shadow)
    // need 15-20px padding, not 40px. Users can manually resize if needed.
    x = Math.max(x, 20);
    y = Math.max(y, 15);
  }

  const hasDeclaredInkBounds =
    !!options.effectDefinition?.boundingBox && mode !== "panel";
  if (!hasDeclaredInkBounds && (x > 0 || y > 0)) {
    x = Math.ceil(x * 1.15);
    y = Math.ceil(y * 1.15);
  }

  return { x, y };
}

function getPanelContentPadding(
  effectDefinition?: TextEffectDefinition,
  background?: {
    padding?: number;
    width?: number;
    height?: number;
    color?: string;
    borderRadius?: number;
    bubblePresetId?: string;
  },
  fontSize = 100,
): { x: number; y: number } {
  const panel = effectDefinition?.panel as
    | { paddingX?: number; paddingY?: number; stroke?: { width?: number } }
    | undefined;
  const ratio = fontSize / 100;
  const backgroundGeometry = resolveTextBackgroundGeometry(background);
  const backgroundPaddingX = backgroundGeometry?.paddingX ?? 0;
  const backgroundPaddingY = backgroundGeometry?.paddingY ?? 0;
  if (panel) {
    const strokeWidth = (panel.stroke?.width ?? 0) * ratio;
    return {
      x:
        Math.max(Math.max(0, panel.paddingX ?? 0) * ratio, backgroundPaddingX) +
        strokeWidth,
      y:
        Math.max(Math.max(0, panel.paddingY ?? 0) * ratio, backgroundPaddingY) +
        strokeWidth,
    };
  }
  if (background) return { x: backgroundPaddingX, y: backgroundPaddingY };
  return { x: 0, y: 0 };
}

function getPanelTrace(
  effectDefinition?: TextEffectDefinition,
  background?: {
    padding?: number;
    width?: number;
    height?: number;
    color?: string;
    borderRadius?: number;
    bubblePresetId?: string;
  },
  fontSize = 100,
): Record<string, unknown> {
  const panel = effectDefinition?.panel as
    | { paddingX?: number; paddingY?: number; stroke?: { width?: number } }
    | undefined;
  const ratio = fontSize / 100;
  return {
    effectId: effectDefinition?.id,
    hasPanel: !!panel,
    ratio,
    definitionPanel: panel
      ? {
          paddingX: panel.paddingX,
          paddingY: panel.paddingY,
          strokeWidth: panel.stroke?.width,
          scaledPaddingX: Math.max(0, panel.paddingX ?? 0) * ratio,
          scaledPaddingY: Math.max(0, panel.paddingY ?? 0) * ratio,
          scaledStrokeWidth: (panel.stroke?.width ?? 0) * ratio,
        }
      : null,
    background,
  };
}

export function measureTextEffectContentBounds(options: {
  text: string;
  fontFamily: string;
  fontSize: number;
  bold?: boolean;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  letterSpacing?: number;
  lineHeight?: number;
  styleId?: string;
  effectDefinition?: TextEffectDefinition;
  stroke?: { width: number };
  shadow?: { blur: number; offsetX: number; offsetY: number };
  background?: {
    padding?: number;
    width?: number;
    height?: number;
    color?: string;
    borderRadius?: number;
    bubblePresetId?: string;
  };
  canvasWidth: number;
  textRole?: "caption" | "title";
  maxWidth?: number;
  textTransform?: string;
  textRuns?: TextRun[];
  wordTiming?: WordTimingConfig;
  textFinishing?: TextFinishingConfig;
}): TextEffectBounds {
  const isBold =
    options.bold ||
    options.fontWeight === "bold" ||
    (typeof options.fontWeight === "number" && options.fontWeight >= 700);
  const baseLetterSpacing =
    options.letterSpacing ?? options.effectDefinition?.font?.letterSpacing ?? 0;
  const animatedTracking = options.textFinishing?.animatedTracking;
  const letterSpacing = animatedTracking
    ? Math.max(
        baseLetterSpacing,
        Number(animatedTracking.from) || 0,
        Number(animatedTracking.to) || 0,
      )
    : baseLetterSpacing;
  const lineHeight =
    options.lineHeight ?? options.effectDefinition?.font?.lineHeight ?? 1.2;

  const wordTimedActive = options.wordTiming?.enabled ? options.wordTiming : undefined;
  const wordTimingScale =
    wordTimedActive &&
    typeof wordTimedActive.active?.scale === "number" &&
    wordTimedActive.active.scale > 1
      ? wordTimedActive.active.scale
      : 1;
  const effectiveFontWeight =
    wordTimedActive?.active?.fontWeight ??
    options.fontWeight ??
    (isBold ? "700" : "400");
  const rawText =
    (wordTimedActive &&
    typeof wordTimedActive.maxWordsPerLine === "number" &&
    wordTimedActive.maxWordsPerLine > 0
      ? chunkIntoSpeechLines(options.text, wordTimedActive.maxWordsPerLine)
      : options.text);
  const displayText = applyTextTransform(rawText, options.textTransform);

  const measured = measureTextInk(
    displayText,
    options.fontFamily,
    options.fontSize,
    effectiveFontWeight,
    options.fontStyle ?? options.effectDefinition?.font?.style ?? "normal",
    letterSpacing,
    lineHeight,
    options.textRuns,
    wordTimingScale,
  );
  const renderBleed = effectBleed(options);
  const hasDeclaredBounds = !!options.effectDefinition?.boundingBox;
  const isPanelEffect = options.effectDefinition?.boundingBox?.mode === "panel";
  const isStyled = !!options.styleId;

  // Dynamic maxWidth based on text role:
  // - Captions (subtitles) should wrap within screen safe area (95% of canvas width)
  // - Titles and text effects can overflow beyond screen (10x canvas width for point text behavior)
  const defaultMaxWidth =
    options.textRole === "caption"
      ? options.canvasWidth * 0.95
      : options.canvasWidth * 10.0;
  const maxWidth = options.maxWidth ?? defaultMaxWidth;

  let source: TextEffectBounds["source"] = options.background
    ? "panel"
    : "plain";
  // Content padding belongs to the authored editable box. The native raster
  // owns any additional safety inset as transient visual bleed; persisting
  // that raster padding here makes point text boxes jump and grow on edits.
  let contentPaddingX = Math.max(8, options.fontSize * 0.14);
  let contentPaddingY = Math.max(4, options.fontSize * 0.08);

  if (isPanelEffect) {
    source = "panel";
    const panelPadding = getPanelContentPadding(
      options.effectDefinition,
      options.background,
      options.fontSize,
    );
    contentPaddingX = panelPadding.x;
    contentPaddingY = panelPadding.y;
  } else if (options.background) {
    const backgroundPadding = getPanelContentPadding(
      undefined,
      options.background,
      options.fontSize,
    );
    contentPaddingX = backgroundPadding.x;
    contentPaddingY = backgroundPadding.y;
    // Studio constrains panel text to a safe rectangle with a fixed 16px
    // horizontal inset. Persist that exact renderer contract so the panel
    // cannot clip a trailing glyph, but do not add Clypra-specific raster
    // bleed: it would make left/right selection space asymmetric.
    contentPaddingX += STUDIO_PANEL_TEXT_INSET_X;
  } else if (hasDeclaredBounds || isStyled) {
    source = hasDeclaredBounds ? "ink" : "fallback";
    contentPaddingX = Math.max(8, options.fontSize * 0.12);
    contentPaddingY = Math.max(6, options.fontSize * 0.08);
  }

  // Include stroke width in authored bounds for both plain text and
  // background panels so a stroked text clip and its selection box match.
  if (options.stroke?.width) {
    const strokeInset = Math.max(0, options.stroke.width);
    contentPaddingX += strokeInset;
    contentPaddingY += strokeInset;
  }

  // A user-authored text background is part of the visible panel itself, so
  // adding a selection-only inset here makes the editable box visibly wider
  // and taller than its background. Effect-owned panels retain their small
  // safety inset because their renderer may add its own decoration bleed.
  const selectionInset =
    source === "panel" && !options.background
      ? Math.max(6, Math.min(12, options.fontSize * 0.04))
      : 0;
  const singleLineWidth =
    measured.width + contentPaddingX * 2 + selectionInset * 2;
  const width = Math.min(maxWidth, Math.max(48, singleLineWidth));
  const contentInnerWidth = Math.max(
    1,
    width - contentPaddingX * 2 - selectionInset * 2,
  );
  // Match the renderer's paragraph-by-paragraph wrapping. Using the total
  // measured width here under-counts/over-counts multiline text because it
  // treats every explicit line as one long line. That makes the box height
  // disagree with the actual raster and causes vertical alignment to drift
  // when font, spacing, or content changes.
  const explicitLines = options.text.split("\n");
  const explicitLineCount = Math.max(1, explicitLines.length);
  const canvasWrappedLineCount = measured.lineWidths.reduce(
    (count, lineWidth) =>
      count +
      Math.max(
        1,
        Math.ceil(
          lineWidth /
            (options.textRole === "caption"
              ? Math.max(200, width * 0.85)
              : contentInnerWidth),
        ),
      ),
    0,
  );
  const captionWordLineCount =
    options.textRole === "caption"
      ? explicitLines.reduce(
          (count, line) =>
            count +
            Math.max(
              1,
              Math.ceil(
                line.trim().split(/\s+/).filter(Boolean).length /
                  DEFAULT_MAX_WORDS_PER_LINE,
              ),
            ),
          0,
        )
      : 0;
  const wrappedLineCount = Math.max(
    canvasWrappedLineCount,
    explicitLineCount,
    captionWordLineCount,
  );
  const textHeight =
    source === "panel"
      ? options.fontSize * lineHeight * wrappedLineCount
      : measured.height +
        Math.max(0, wrappedLineCount - explicitLineCount) *
          options.fontSize *
          lineHeight;
  const minTextHeight = Math.min(
    24,
    Math.max(10, Math.round(options.fontSize * 1.15)),
  );
  const height = Math.max(
    minTextHeight,
    textHeight + contentPaddingY * 2 + selectionInset * 2,
  );

  return {
    contentWidth: width,
    contentHeight: height,
    bleedLeft: renderBleed.x,
    bleedRight: renderBleed.x,
    bleedTop: renderBleed.y,
    bleedBottom: renderBleed.y,
    measuredTextWidth: measured.width,
    measuredTextHeight: measured.height,
    source,
    selectionInset,
  };
}

export function calculateTextClipSize(options: {
  text: string;
  fontFamily: string;
  fontSize: number;
  bold?: boolean;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  letterSpacing?: number;
  lineHeight?: number;
  styleId?: string;
  effectDefinition?: TextEffectDefinition;
  stroke?: { width: number };
  shadow?: { blur: number; offsetX: number; offsetY: number };
  background?: {
    padding?: number;
    width?: number;
    height?: number;
    color?: string;
    borderRadius?: number;
    bubblePresetId?: string;
  };
  canvasWidth: number;
  textRole?: "caption" | "title";
  maxWidth?: number;
  /** Must match the evaluated renderer text before measuring its layout. */
  textTransform?: string;
  textRuns?: TextRun[];
  wordTiming?: WordTimingConfig;
  textFinishing?: TextFinishingConfig;
}): {
  width: number;
  height: number;
  bleed: { x: number; y: number };
  measuredWidth: number;
  bounds: TextEffectBounds;
} {
  const bounds = measureTextEffectContentBounds(options);

  return {
    width: bounds.contentWidth,
    height: bounds.contentHeight,
    bleed: {
      x: Math.max(bounds.bleedLeft, bounds.bleedRight),
      y: Math.max(bounds.bleedTop, bounds.bleedBottom),
    },
    measuredWidth: bounds.measuredTextWidth,
    bounds,
  };
}

/**
 * Returns the unscaled authored layout bounds for a text clip after applying
 * a property patch. Display width and height are intentionally not involved:
 * they express a compositor transform and may differ from the fit-content
 * text panel's natural bounds.
 */
export function calculateTextClipAuthoredSize(
  clip: TextClip,
  canvasWidth: number,
  updates: Partial<TextClip> = {},
): ReturnType<typeof calculateTextClipSize> {
  const merged = { ...clip, ...updates };
  const effectDefinition = resolveTextEffectDefinition(
    merged.styleId,
    merged.styleDefinition,
    merged.styleRevisionId,
    merged.styleContentHash,
  );

  return calculateTextClipSize({
    text: merged.text ?? "Text",
    fontFamily: merged.fontFamily ?? effectDefinition?.font?.family ?? "Inter Variable",
    fontSize: merged.fontSize ?? 48,
    fontWeight: merged.fontWeight ?? effectDefinition?.font?.weight,
    fontStyle: merged.fontStyle ?? effectDefinition?.font?.style,
    letterSpacing: merged.letterSpacing,
    lineHeight: merged.lineHeight,
    styleId: merged.styleId,
    effectDefinition,
    stroke: merged.stroke,
    shadow: merged.shadow,
    background: merged.background,
    maxWidth: merged.maxWidth,
    canvasWidth,
    textRole: merged.textRole,
    textTransform: merged.textTransform,
    textRuns: merged.textRuns,
    wordTiming: merged.wordTiming,
    textFinishing: merged.textFinishing,
  });
}

/**
 * Resolve a text effect without allowing a live catalog entry to override a
 * definition pinned to the clip. The live store fallback is retained only for
 * legacy clips that predate pinned effect snapshots.
 */
export function resolveTextEffectDefinition(
  styleId?: string,
  effectDefinition?: TextEffectDefinition,
  revisionId?: string,
  contentHash?: string,
): TextEffectDefinition | undefined {
  if (effectDefinition) return effectDefinition;
  if (!styleId) return undefined;
  const definition = useEffectsStore.getState().definitions[styleId] as
    | TextEffectDefinition
    | undefined;
  if (!definition) return undefined;
  const identity = useEffectsStore.getState().definitionRevisions?.[
    styleId
  ] ?? {
    revisionId:
      (definition as any).revisionId ??
      (definition as any).revision?.revisionId,
    contentHash:
      (definition as any).contentHash ??
      (definition as any).revision?.contentHash,
  };
  if (revisionId && identity.revisionId !== revisionId) return undefined;
  if (contentHash && identity.contentHash !== contentHash) return undefined;
  return definition;
}

export interface TextTemplateContentSize {
  width: number;
  height: number;
  aspectRatio: number;
  bounds: { x: number; y: number; width: number; height: number } | null;
  source: "template" | "fallback";
}

function resolveTextTemplateDefinition(
  templateId?: string,
  templateDefinition?: TextTemplate,
): unknown | undefined {
  const direct = resolveTextTemplateArtifact(templateDefinition);
  if (direct) return direct;
  if (!templateId) return undefined;
  const rawTemplate = useTemplateStore
    .getState()
    .templates.find((template) => template.id === templateId);
  const templateData = rawTemplate?.templateData || rawTemplate?.lottieData;
  const loaded = resolveTextTemplateArtifact(templateData || rawTemplate);
  if (loaded) return loaded;
  return undefined;
}

function createMeasurementCanvas(
  width: number,
  height: number,
): HTMLCanvasElement | OffscreenCanvas | null {
  try {
    if (typeof OffscreenCanvas !== "undefined")
      return new OffscreenCanvas(width, height);
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      return canvas;
    }
  } catch {
    return null;
  }
  return null;
}

function templateRenderInputs(
  artifact: ReturnType<typeof resolveTextTemplateArtifact>,
  text: string,
  customization?: any,
  explicitControlValues?: Record<string, unknown>,
) {
  return resolveTemplateRenderInputs(artifact!, {
    customization,
    templateControlValues: explicitControlValues,
    fallbackText: text,
  });
}

function alphaBounds(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
) {
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] <= 8) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return maxX < 0
    ? null
    : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function measureTextTemplateContentSize(options: {
  templateId?: string;
  templateDefinition?: TextTemplate;
  text?: string;
  customization?: any;
  templateControlValues?: Record<string, unknown>;
}): TextTemplateContentSize | null {
  const template = resolveTextTemplateDefinition(
    options.templateId,
    options.templateDefinition,
  );
  const artifact = resolveTextTemplateArtifact(template);
  if (!artifact) {
    return null;
  }

  const legacyTemplate = template as TextTemplate & {
    width?: number;
    height?: number;
  };
  const templateWidth = Math.max(
    1,
    Number(
      artifact.document.canvas.width ??
        legacyTemplate.canvasWidth ??
        legacyTemplate.width ??
        800,
    ),
  );
  const templateHeight = Math.max(
    1,
    Number(
      artifact.document.canvas.height ??
        legacyTemplate.canvasHeight ??
        legacyTemplate.height ??
        450,
    ),
  );
  const fallbackAspect = templateWidth / templateHeight;

  try {
    const canvas = createMeasurementCanvas(templateWidth, templateHeight);
    const ctx = canvas?.getContext("2d") as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) {
      return {
        width: templateWidth,
        height: templateHeight,
        aspectRatio: fallbackAspect,
        bounds: null,
        source: "fallback",
      };
    }

    const timing = (artifact as { timing?: { defaultDuration?: number; inDuration?: number } }).timing;
    const defaultDuration = Math.max(0, Number(timing?.defaultDuration ?? 3));
    const inDuration = Math.max(0, Number(timing?.inDuration ?? 0));
    // Measure at the settled resting frame rather than t=0 so templates with
    // intro fade/scale/slide animations do not report empty or collapsed bounds.
    const settledTime =
      inDuration > 0 && inDuration < defaultDuration
        ? Math.min(defaultDuration * 0.5, inDuration + 0.1)
        : Math.min(defaultDuration * 0.5, 1.0);

    const renderInputs = templateRenderInputs(
      artifact,
      options.text ?? "Text",
      options.customization,
      options.templateControlValues,
    );
    renderTextTemplateToCanvas(ctx, {
      artifact: renderInputs.artifact,
      context: {
        environment: "editor",
        time: settledTime,
        width: templateWidth,
        height: templateHeight,
        controlValues: renderInputs.controlValues,
      },
    });

    const bounds = alphaBounds(ctx, templateWidth, templateHeight);

    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      return {
        width: templateWidth,
        height: templateHeight,
        aspectRatio: fallbackAspect,
        bounds: null,
        source: "fallback",
      };
    }

    // Calculate bounds position relative to template canvas
    const boundsOffsetX = bounds.x;
    const boundsOffsetY = bounds.y;
    const boundsEndX = bounds.x + bounds.width;
    const boundsEndY = bounds.y + bounds.height;
    const boundsRelativeToCanvas = {
      offsetX: boundsOffsetX,
      offsetY: boundsOffsetY,
      offsetXPercent: (boundsOffsetX / templateWidth) * 100,
      offsetYPercent: (boundsOffsetY / templateHeight) * 100,
      coverageXPercent: (bounds.width / templateWidth) * 100,
      coverageYPercent: (bounds.height / templateHeight) * 100,
    };

    return {
      width: bounds.width,
      height: bounds.height,
      aspectRatio: bounds.width / bounds.height,
      bounds,
      source: "template",
    };
  } catch (error) {
    return {
      width: templateWidth,
      height: templateHeight,
      aspectRatio: fallbackAspect,
      bounds: null,
      source: "fallback",
    };
  }
}

export function calculateTextTemplateClipSize(options: {
  canvasWidth: number;
  canvasHeight: number;
  templateId?: string;
  templateDefinition?: TextTemplate;
  text?: string;
  customization?: any;
  templateControlValues?: Record<string, unknown>;
}): { width: number; height: number; content: TextTemplateContentSize | null } {
  const content = measureTextTemplateContentSize(options);

  // If we successfully measured content bounds, use them
  if (
    content?.source === "template" &&
    content.bounds &&
    content.bounds.width > 0 &&
    content.bounds.height > 0
  ) {
    // Use the actual content bounds dimensions - this is the tight bounding box
    // of visible text content from the template renderer
    const contentWidth = content.bounds.width;
    const contentHeight = content.bounds.height;
    const contentAspect = contentWidth / contentHeight;

    // For text templates, we want to use the actual measured content size
    // to ensure the transform overlay wraps tightly around visible text.
    // Only scale down if the content is unreasonably large for the canvas.
    const maxWidth = options.canvasWidth * 0.95; // Allow up to 95% of canvas width
    const maxHeight = options.canvasHeight * 0.8; // Allow up to 80% of canvas height

    let width: number;
    let height: number;

    // Determine if we need to scale down
    if (contentWidth > maxWidth || contentHeight > maxHeight) {
      // Content is larger than max, scale it down proportionally
      const widthScale = maxWidth / contentWidth;
      const heightScale = maxHeight / contentHeight;
      const scale = Math.min(widthScale, heightScale);

      width = contentWidth * scale;
      height = contentHeight * scale;
    } else {
      // Content fits within constraints - use actual content bounds size!
      // This ensures the transform overlay is exactly the size of visible content
      width = contentWidth;
      height = contentHeight;
    }

    return { width, height, content };
  }

  // Fallback to aspect-based sizing if measurement failed or returned fallback
  const templateAspect =
    content?.aspectRatio &&
    Number.isFinite(content.aspectRatio) &&
    content.aspectRatio > 0
      ? content.aspectRatio
      : 16 / 9;
  const maxWidth = options.canvasWidth * 0.5;
  const maxHeight = options.canvasHeight * 0.25;

  let width: number;
  let height: number;
  if (maxWidth / maxHeight > templateAspect) {
    height = maxHeight;
    width = height * templateAspect;
  } else {
    width = maxWidth;
    height = width / templateAspect;
  }

  return { width, height, content };
}

/**
 * Create a text clip with sensible defaults.
 */
export function createTextClip(options: CreateTextClipOptions): TextClip {
  const {
    trackId,
    startTime,
    duration = 5.0,
    text = "Text",
    canvasWidth,
    canvasHeight,
    color = "#ffffff",
    bold = false,
    italic = false,
    position = "center",
    textRole,
    captionCueId,
    words,
    styleId,
    styleVersion,
    styleRevisionId,
    styleContentHash,
    styleSnapshot,
    templateId,
    customization,
    templateControlValues,
    stroke,
    shadow,
    background,
    effectDefinition: explicitEffectDefinition,
    styleDefinition,
    templateDefinition,
    captionPreset,
  } = options;

  const resolvedEffectDefinition = resolveTextEffectDefinition(
    styleId,
    explicitEffectDefinition || styleDefinition,
  );
  const effectTypography = resolveTextEffectTypography(
    resolvedEffectDefinition,
  );

  // For templates, calculate dimensions based on template's native aspect ratio
  // instead of text measurements to ensure professional full-canvas rendering
  let x: number, y: number, width: number, height: number, sizing: any;
  let sourceAspectRatio: number | undefined;

  if (templateId && textRole !== "caption") {
    const templateSizing = calculateTextTemplateClipSize({
      canvasWidth,
      canvasHeight,
      templateId,
      templateDefinition,
      text,
      customization,
      templateControlValues,
    });
    width = templateSizing.width;
    height = templateSizing.height;
    sourceAspectRatio = width / Math.max(1, height);

    // Position based on preset
    const templatePosition = calculateTextPosition(
      position,
      canvasWidth,
      canvasHeight,
      width,
      height,
    );
    x = templatePosition.x;
    y = templatePosition.y;

    // Create synthetic sizing for consistency
    sizing = {
      width,
      height,
      bleed: { x: 0, y: 0 },
      measuredWidth: width,
      bounds: {
        contentWidth: width,
        contentHeight: height,
        bleedLeft: 0,
        bleedRight: 0,
        bleedTop: 0,
        bleedBottom: 0,
        measuredTextWidth: width,
        measuredTextHeight: height,
        source: "plain",
        selectionInset: 0,
      },
      templateContent: templateSizing.content,
    };
  } else {
    // Regular text clips use text measurement
    const defaultFontSize =
      effectTypography.fontSize ?? (options.styleId ? 96 : 100);
    const fontSize = options.fontSize ?? defaultFontSize;
    const fontFamily =
      options.fontFamily ?? effectTypography.fontFamily ?? "Inter Variable";
    const fontWeight = options.fontWeight ?? effectTypography.fontWeight;
    const fontStyle = options.fontStyle ?? effectTypography.fontStyle;
    const lineHeight = options.lineHeight ?? effectTypography.lineHeight ?? 1.2;
    const letterSpacing =
      options.letterSpacing ?? effectTypography.letterSpacing ?? 0;

    sizing = calculateTextClipSize({
      text,
      fontFamily,
      fontSize,
      bold,
      fontWeight,
      fontStyle,
      letterSpacing,
      lineHeight,
      styleId,
      effectDefinition: resolvedEffectDefinition,
      stroke,
      shadow,
      background,
      canvasWidth,
      textRole,
      textTransform: options.textTransform,
    });

    if (textRole === "caption") {
      // Keep the authored caption layout capped at the safe width in
      // calculateTextClipSize, but expose the measured width to the
      // transform overlay. A fixed 95% box makes every short caption look
      // like a full-canvas selection even though its panel is fit-content.
      // Long captions still use the 95% cap and retain the existing wrapping.
      const captionWidth = sizing.width;
      const captionX = Math.round((canvasWidth - captionWidth) / 2);
      const captionY = calculateTextPosition(
        position,
        canvasWidth,
        canvasHeight,
        captionWidth,
        sizing.height,
      ).y;
      x = captionX;
      y = captionY;
      width = captionWidth;
      height = sizing.height;
    } else {
      // Regular text clips use the measured text width
      const textPosition = calculateTextPosition(
        position,
        canvasWidth,
        canvasHeight,
        sizing.width,
        sizing.height,
      );
      x = textPosition.x;
      y = textPosition.y;
      width = textPosition.width;
      height = textPosition.height;
    }
  }

  const defaultFontSize =
    effectTypography.fontSize ?? (options.styleId ? 96 : 100);
  const fontSize = options.fontSize ?? defaultFontSize;
  const fontFamily =
    options.fontFamily ?? effectTypography.fontFamily ?? "Inter Variable";
  const fontWeight = options.fontWeight ?? effectTypography.fontWeight;
  const fontStyle = options.fontStyle ?? effectTypography.fontStyle;
  const lineHeight = options.lineHeight ?? effectTypography.lineHeight ?? 1.2;
  const letterSpacing =
    options.letterSpacing ?? effectTypography.letterSpacing ?? 0;
  const resolvedStyleVersion =
    styleVersion ?? (Number(resolvedEffectDefinition?.version) || 1);
  const resolvedStyleRevisionId =
    styleRevisionId ??
    (resolvedEffectDefinition as any)?.revisionId ??
    (resolvedEffectDefinition as any)?.revision?.revisionId;
  const resolvedStyleContentHash =
    styleContentHash ??
    (resolvedEffectDefinition as any)?.contentHash ??
    (resolvedEffectDefinition as any)?.revision?.contentHash;
  const resolvedStyleSnapshot =
    styleSnapshot ?? (resolvedEffectDefinition as any)?.scene;

  const clip: TextClip = {
    id: generateId("text-clip"),
    kind: "text",
    trackId,
    mediaId: "", // Text clips don't have media assets
    startTime,
    duration,
    trimIn: 0,
    trimOut: duration,
    x,
    y,
    width,
    height,
    opacity: 1.0,
    rotation: 0,
    aspectRatioLocked: templateId ? true : false,
    text,
    fontSize,
    fontFamily,
    // Derive a stable fontId from the registry so future lookups are O(1)
    // and independent of alias normalisation.
    fontId: deriveFontId(fontFamily),
    color,
    fontWeight: fontWeight || (bold ? "bold" : "normal"),
    fontStyle: fontStyle || (italic ? "italic" : "normal"),
    textDecoration: options.textDecoration ?? "none",
    textTransform: options.textTransform,
    align: "center",
    valign: "middle",
    lineHeight,
    letterSpacing,
    paddingX: 16,
    paddingY: 16,
    textRole,
    captionCueId,
    words, // Include word-level timestamps for karaoke-style highlighting
    captionPreset,
    styleId,
    styleVersion: resolvedStyleVersion,
    styleRevisionId: resolvedStyleRevisionId,
    styleContentHash: resolvedStyleContentHash,
    styleSnapshot: resolvedStyleSnapshot,
    styleDefinition: resolvedEffectDefinition,
    templateId,
    templateDefinition,
    customization,
    templateControlValues,
    stroke,
    shadow,
    background,
    sourceAspectRatio,
  };

  return clip;
}

/**
 * Calculate text position based on preset.
 */
function calculateTextPosition(
  position:
    | "center"
    | "top"
    | "bottom"
    | "top-left"
    | "top-right"
    | "bottom-left"
    | "bottom-right",
  canvasWidth: number,
  canvasHeight: number,
  boxWidth: number,
  boxHeight: number,
): { x: number; y: number; width: number; height: number } {
  const margin = 40; // Margin from edges

  switch (position) {
    case "center":
      return {
        x: (canvasWidth - boxWidth) / 2,
        y: (canvasHeight - boxHeight) / 2,
        width: boxWidth,
        height: boxHeight,
      };

    case "top":
      return {
        x: (canvasWidth - boxWidth) / 2,
        y: margin,
        width: boxWidth,
        height: boxHeight,
      };

    case "bottom":
      return {
        x: (canvasWidth - boxWidth) / 2,
        y: canvasHeight - boxHeight - margin,
        width: boxWidth,
        height: boxHeight,
      };

    case "top-left":
      return {
        x: margin,
        y: margin,
        width: boxWidth,
        height: boxHeight,
      };

    case "top-right":
      return {
        x: canvasWidth - boxWidth - margin,
        y: margin,
        width: boxWidth,
        height: boxHeight,
      };

    case "bottom-left":
      return {
        x: margin,
        y: canvasHeight - boxHeight - margin,
        width: boxWidth,
        height: boxHeight,
      };

    case "bottom-right":
      return {
        x: canvasWidth - boxWidth - margin,
        y: canvasHeight - boxHeight - margin,
        width: boxWidth,
        height: boxHeight,
      };

    default:
      return {
        x: (canvasWidth - boxWidth) / 2,
        y: (canvasHeight - boxHeight) / 2,
        width: boxWidth,
        height: boxHeight,
      };
  }
}

/**
 * Text preset configurations.
 */
export const TEXT_PRESETS = {
  title: {
    fontSize: 72,
    bold: true,
    position: "center" as const,
  },
  subtitle: {
    fontSize: 48,
    bold: false,
    position: "center" as const,
  },
  lowerThird: {
    fontSize: 32,
    bold: false,
    position: "bottom-left" as const,
  },
  caption: {
    fontSize: 24,
    bold: false,
    position: "bottom" as const,
  },
  headline: {
    fontSize: 64,
    bold: true,
    position: "top" as const,
  },
  quote: {
    fontSize: 36,
    italic: true,
    position: "center" as const,
  },
} as const;

function calculateTextClipContentTransform(
  clip: TextClip,
  updates: Partial<TextClip>,
  canvasWidth: number,
  canvasHeight: number,
): {
  merged: TextClip;
  sizing: any;
  transform: Pick<
    TextClip,
    | "x"
    | "y"
    | "width"
    | "height"
    | "baseWidth"
    | "baseHeight"
    | "sourceAspectRatio"
  >;
} {
  const merged = { ...clip, ...updates };
  const {
    text = "Text",
    fontSize = 48,
    styleId,
    stroke,
    shadow,
    background,
    textTransform,
  } = merged;
  const anchorX = updates.x ?? clip.x;
  const anchorY = updates.y ?? clip.y;
  const oldCenterX = anchorX + clip.width / 2;
  const oldCenterY = anchorY + clip.height / 2;
  // `baseWidth`/`baseHeight` describe the unscaled authored layout. The
  // rendered dimensions may be larger or non-uniform after a transform. A
  // content/style edit must replace the authored layout while preserving that
  // transform, otherwise changing a background or font silently resets scale.
  const priorBaseWidth = Math.max(1, clip.baseWidth ?? clip.width);
  const priorBaseHeight = Math.max(1, clip.baseHeight ?? clip.height);
  const scaleX = clip.width / priorBaseWidth;
  const scaleY = clip.height / priorBaseHeight;

  // Template transforms are user-scaled authored geometry. When the template
  // artifact is available, refit content edits against the same measured
  // bounds used at creation, while preserving that authored scale and center.
  // Legacy clips without a resolvable artifact keep their existing geometry.
  if (merged.templateId && merged.textRole !== "caption") {
    const hasManualTransform =
      updates.x !== undefined ||
      updates.y !== undefined ||
      updates.width !== undefined ||
      updates.height !== undefined;

    const templateDefinition =
      merged.templateDefinition ?? merged.templateSnapshot;
    const sizing = calculateTextTemplateClipSize({
      canvasWidth,
      canvasHeight,
      templateId: merged.templateId,
      templateDefinition: templateDefinition as TextTemplate | undefined,
      text: merged.text,
      customization: merged.customization,
      templateControlValues: merged.templateControlValues,
    });
    const hasMeasuredTemplateBounds =
      sizing.content?.source === "template" &&
      sizing.width > 0 &&
      sizing.height > 0;

    if (!hasManualTransform && hasMeasuredTemplateBounds) {
      const oldCenterX = clip.x + clip.width / 2;
      const oldCenterY = clip.y + clip.height / 2;
      const priorBaseWidth = Math.max(1, clip.baseWidth ?? clip.width);
      const priorBaseHeight = Math.max(1, clip.baseHeight ?? clip.height);
      const scaleX = clip.width / priorBaseWidth;
      const scaleY = clip.height / priorBaseHeight;
      const width = sizing.width * scaleX;
      const height = sizing.height * scaleY;

      return {
        merged,
        sizing,
        transform: {
          x: oldCenterX - width / 2,
          y: oldCenterY - height / 2,
          width,
          height,
          baseWidth: sizing.width,
          baseHeight: sizing.height,
          sourceAspectRatio: sizing.width / Math.max(1, sizing.height),
        },
      };
    }

    return {
      merged,
      sizing: {
        width: merged.width,
        height: merged.height,
        bounds: null,
      },
      transform: {
        // If manual transform is happening, use merged values (which include updates)
        // Otherwise, return original clip values to prevent automatic recalculation
        x: hasManualTransform ? merged.x : clip.x,
        y: hasManualTransform ? merged.y : clip.y,
        width: hasManualTransform ? merged.width : clip.width,
        height: hasManualTransform ? merged.height : clip.height,
        baseWidth: clip.baseWidth,
        baseHeight: clip.baseHeight,
        sourceAspectRatio:
          clip.sourceAspectRatio ?? clip.width / Math.max(1, clip.height),
      },
    };
  }

  const sizing = calculateTextClipAuthoredSize(merged, canvasWidth);

  return {
    merged,
    sizing,
    transform: {
      x: oldCenterX - (sizing.width * scaleX) / 2,
      y: oldCenterY - (sizing.height * scaleY) / 2,
      width: sizing.width * scaleX,
      height: sizing.height * scaleY,
      baseWidth: sizing.width,
      baseHeight: sizing.height,
      sourceAspectRatio: sizing.width / Math.max(1, sizing.height),
    },
  };
}

/**
 * Recalculate the bounding box of a text clip when text content or styling changes.
 * Keeps the center of the clip fixed on the canvas.
 */
export function recalculateTextClipBounds(
  clip: TextClip,
  updates: Partial<TextClip>,
  canvasWidth: number,
  _canvasHeight: number,
): TextClip {
  const cleanUpdates = { ...updates } as Partial<TextClip> & {
    _boundsReason?: string;
  };
  delete cleanUpdates._boundsReason;
  const { merged, transform } = calculateTextClipContentTransform(
    clip,
    cleanUpdates,
    canvasWidth,
    _canvasHeight,
  );

  return {
    ...merged,
    ...transform,
  };
}

// These properties participate in the authored layout contract. Keep this
// list aligned with calculateTextClipAuthoredSize and the text fields exposed
// by the evaluator; otherwise a property edit can change rendered pixels while
// leaving the persisted selection geometry stale.
const TEXT_STYLE_KEYS: (keyof TextClip)[] = [
  "text",
  "fontId",
  "fontSize",
  "fontFamily",
  "fontWeight",
  "fontStyle",
  "textDecoration",
  "textTransform",
  "textRole",
  "maxWidth",
  "styleId",
  "styleVersion",
  "styleRevisionId",
  "styleContentHash",
  "styleSnapshot",
  "styleDefinition",
  "templateId",
  "templateDefinition",
  "templateSnapshot",
  "templateControlValues",
  "customization",
  "parameterOverrides",
  "stroke",
  "shadow",
  "background",
  "letterSpacing",
  "lineHeight",
  "textRuns",
  "wordTiming",
  "textFinishing",
  "captionPreset",
  "presetId",
  "presetOverrides",
];
// Only explicit size overrides (`width` / `height`) suppress automatic bounds
// recalculation. Combined style + placement patches (e.g. Cinematic Style Pack
// setting fontFamily + fontSize + textRuns + wordTiming + x + y) must still
// recalculate `width` / `height` around the new placement anchor.
const MANUAL_SIZE_KEYS: (keyof TextClip)[] = ["width", "height"];

export function shouldRecalculateTextClipBounds(
  clip: TextClip,
  updates: Partial<TextClip>,
): boolean {
  const merged = { ...clip, ...updates };

  // Use the resulting clip rather than the old clip so removing a template
  // immediately returns to the fit-content text contract. A template only
  // participates when its artifact is resolvable; this preserves legacy
  // clips whose catalog entry is unavailable during project hydration.
  if (merged.templateId) {
    const templateDefinition =
      merged.templateDefinition ?? merged.templateSnapshot;
    if (
      !resolveTextTemplateDefinition(
        merged.templateId,
        templateDefinition as TextTemplate | undefined,
      )
    ) {
      return false;
    }
  }

  const hasManualSize = MANUAL_SIZE_KEYS.some((key) => key in updates);
  const hasStyleChange = TEXT_STYLE_KEYS.some((key) => key in updates);
  return hasStyleChange && !hasManualSize;
}

export function resolveTextClipStyleUpdate(
  clip: TextClip,
  updates: Partial<TextClip>,
  canvasWidth: number,
  canvasHeight: number,
): Partial<TextClip> {
  const previewOnly = Boolean(
    (updates as Record<string, unknown>)._skipTextBoundsRecalculation,
  );
  const cleanUpdates = { ...updates } as Partial<TextClip> & {
    _skipTextBoundsRecalculation?: boolean;
  };
  delete cleanUpdates._skipTextBoundsRecalculation;
  const updateKeys = Object.keys(cleanUpdates).sort();
  const sharedFields = {
    clipId: clip.id,
    isTemplate: Boolean(
      clip.templateId || clip.templateDefinition || clip.templateSnapshot,
    ),
    contentLength:
      typeof cleanUpdates.text === "string"
        ? cleanUpdates.text.length
        : clip.text.length,
    updateKeys,
  };
  if (previewOnly) {
    dlog.trace("text", "bounds-preview-skip", {
      ...sharedFields,
      reason: "live-preview",
      width: clip.width,
      height: clip.height,
    });
    return cleanUpdates;
  }
  const shouldRecalculate = shouldRecalculateTextClipBounds(clip, cleanUpdates);
  if (!shouldRecalculate) {
    dlog.debug("text", "bounds-no-recalc", {
      ...sharedFields,
      reason: "manual-bounds-or-unresolved-style",
    });
    return cleanUpdates;
  }
  const flow = nextFlowId();
  const span = dspan(
    "text",
    "text.bounds.recalculate",
    {
      ...sharedFields,
      oldWidth: clip.width,
      oldHeight: clip.height,
      oldBaseWidth: clip.baseWidth,
      oldBaseHeight: clip.baseHeight,
    },
    flow,
  );
  const recalculated = recalculateTextClipBounds(
    clip,
    cleanUpdates,
    canvasWidth,
    canvasHeight,
  );
  span.end({
    outcome: "recalculated",
    newWidth: recalculated.width,
    newHeight: recalculated.height,
    newBaseWidth: recalculated.baseWidth,
    newBaseHeight: recalculated.baseHeight,
    centerPreserved:
      Math.abs(
        clip.x + clip.width / 2 - (recalculated.x + recalculated.width / 2),
      ) < 0.5 &&
      Math.abs(
        clip.y + clip.height / 2 - (recalculated.y + recalculated.height / 2),
      ) < 0.5,
  });

  return {
    ...cleanUpdates, // spread the sanitized copy
    x: recalculated.x,
    y: recalculated.y,
    width: recalculated.width,
    height: recalculated.height,
    baseWidth: recalculated.baseWidth,
    baseHeight: recalculated.baseHeight,
    sourceAspectRatio: recalculated.sourceAspectRatio,
  };
}

export function resolveTextClipContentTransform(
  clip: TextClip,
  canvasWidth: number,
  canvasHeight: number,
  reason = "content-transform",
): Pick<
  TextClip,
  "x" | "y" | "width" | "height" | "baseWidth" | "baseHeight" | "sourceAspectRatio"
> {
  const recalculated = recalculateTextClipBounds(
    clip,
    { _boundsReason: reason } as Partial<TextClip>,
    canvasWidth,
    canvasHeight,
  );
  return {
    x: recalculated.x,
    y: recalculated.y,
    width: recalculated.width,
    height: recalculated.height,
    baseWidth: recalculated.baseWidth,
    baseHeight: recalculated.baseHeight,
    sourceAspectRatio: recalculated.sourceAspectRatio,
  };
}

export function hasTextClipContentTransformDrift(
  clip: TextClip,
  canvasWidth: number,
  _canvasHeight: number,
  epsilon = 1,
): boolean {
  const resolved = calculateTextClipContentTransform(
    clip,
    {},
    canvasWidth,
    _canvasHeight,
  ).transform;
  return (
    Math.abs(resolved.x - clip.x) > epsilon ||
    Math.abs(resolved.y - clip.y) > epsilon ||
    Math.abs(resolved.width - clip.width) > epsilon ||
    Math.abs(resolved.height - clip.height) > epsilon
  );
}
