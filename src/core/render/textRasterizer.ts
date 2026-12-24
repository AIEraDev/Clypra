import type { EvaluatedTextLayer } from "../evaluation/types";
import { textEffectConfigToScene, type TextEffectConfig, layerToTextEffectConfig, CanvasDevice, defaultConfig as engineDefaultConfig, _buildConfig, renderTextTemplateToCanvas, renderTextEffectToCanvas, resolveTextTemplateArtifact } from "@clypra-studio/engine";
import { useEffectsStore } from "../../features/text-effects/store/effectsStore";
import { invalidateEvaluationCache } from "../evaluation/evaluator";
import { useTimelineStore } from "../../store/timelineStore";
import { effectBleed, resolveTextEffectDefinition } from "../../lib/text/textClip";
import { getTextRenderMetrics, normalizeFontSize } from "../../lib/utils/fixedSizing";
import { resolveTemplateRenderInputs } from "../../lib/text/templateControls";
import {
  calculateOptimalTemplateLayout,
  measureTemplateContentBounds,
} from "./templateScale";
import { renderBubbleBackground } from "./bubbleRenderer";
import { resolveTextBackgroundGeometry } from "../../lib/text/backgroundGeometry";
import {
  evaluateGlyphTransform,
  isGlyphAnimatedPreset,
} from "../animation/glyphAnimator";
import { getTextAnimationPreset } from "../../features/text-animations/animationCatalog";
import { applySoftwareBlurRGBA, quantizeBlurRadius } from "./softwareBlur";
import {
  applyRunTextTransform,
  buildBaseRunStyle,
  formatCanvasFont,
  renderRichTextRuns,
  resolveTextSegments,
  type ResolvedRunStyle,
} from "./richTextRuns";
import { buildWordTimedRuns } from "./wordTimedText";
import { evaluateTextFinishing } from "./textFinishing";



/**
 * Per-key cache for hasVisibleAlpha results.
 * The synchronous getImageData + pixel scan is expensive on constrained GPUs
 * (Intel HD 520 class). Because the rendered output is deterministic for a
 * given raster key we only need to scan once per unique layer state.
 * Capped at 256 entries — text layers are few and keys are reused heavily.
 */
const _alphaCheckCache = new Map<string, boolean>();
const _ALPHA_CACHE_MAX = 256;

function alphaCacheKeyPart(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Build the identity for the styled-alpha probe and its plain-text fallback.
 * This must include every input that can change whether the styled renderer
 * produces visible pixels; a stale false result incorrectly forces the plain
 * fallback on subsequent edits.
 */
export function _buildTextAlphaCacheKey(
  layer: EvaluatedTextLayer,
  width: number,
  height: number,
): string {
  return JSON.stringify([
    layer.layerId,
    layer.styleId,
    layer.styleVersion,
    layer.styleRevisionId,
    layer.styleContentHash,
    layer.fontId,
    layer.fontFamily,
    layer.fontSize,
    layer.fontWeight,
    layer.fontStyle,
    layer.text,
    layer.textRuns,
    layer.wordTiming,
    layer.textFinishing,
    layer.cinematicMotion,
    layer.textTransform,
    layer.textDecoration,
    layer.textRole,
    layer.maxWidth,
    layer.letterSpacing,
    layer.lineHeight,
    layer.stroke,
    layer.shadow,
    layer.background,
    layer.customization,
    layer.parameterOverrides,
    layer.captionPreset?.id,
    width,
    height,
  ].map(alphaCacheKeyPart));
}

function hasVisibleAlpha(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, width: number, height: number): boolean | null {
  try {
    const sampleWidth = Math.max(1, Math.floor(width));
    const sampleHeight = Math.max(1, Math.floor(height));
    const image = ctx.getImageData(0, 0, sampleWidth, sampleHeight);
    const step = Math.max(4, Math.floor(image.data.length / 4096 / 4) * 4);

    for (let i = 3; i < image.data.length; i += step) {
      if (image.data[i] > 8) return true;
    }

    return false;
  } catch {
    return null;
  }
}

/**
 * Cached variant of hasVisibleAlpha.
 * Returns the cached result for the given raster key if available,
 * otherwise runs the scan and stores the result.
 */
function hasVisibleAlphaCached(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  rasterKey: string,
): boolean | null {
  const cached = _alphaCheckCache.get(rasterKey);
  if (cached !== undefined) return cached;

  const result = hasVisibleAlpha(ctx, width, height);
  if (result !== null) {
    // Evict oldest entry when at capacity (insertion-order Map)
    if (_alphaCheckCache.size >= _ALPHA_CACHE_MAX) {
      const oldest = _alphaCheckCache.keys().next().value;
      if (oldest !== undefined) _alphaCheckCache.delete(oldest);
    }
    _alphaCheckCache.set(rasterKey, result);
  }
  return result;
}

interface PixelBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function alphaBounds(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
): PixelBounds | null {
  try {
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (pixels[(y * width + x) * 4 + 3] <= 8) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
    return maxX < 0
      ? null
      : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  } catch {
    return null;
  }
}

function alphaLineBounds(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
): PixelBounds[] {
  try {
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const rows: number[] = [];
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (pixels[(y * width + x) * 4 + 3] > 8) {
          rows.push(y);
          break;
        }
      }
    }
    const groups: Array<{ start: number; end: number }> = [];
    for (const row of rows) {
      const last = groups[groups.length - 1];
      if (!last || row > last.end + 1) groups.push({ start: row, end: row });
      else last.end = row;
    }
    return groups.map(({ start, end }) => {
      let minX = width;
      let maxX = -1;
      for (let y = start; y <= end; y += 1) {
        for (let x = 0; x < width; x += 1) {
          if (pixels[(y * width + x) * 4 + 3] <= 8) continue;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
        }
      }
      return { x: minX, y: start, width: maxX - minX + 1, height: end - start + 1 };
    }).filter((bounds) => bounds.width > 0);
  } catch {
    return [];
  }
}

function roundedRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(Math.max(0, radius), width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/**
 * The Studio engine has a single panel primitive. Split-line panels and the
 * inspector's Y offset are Clypra presentation details, so render them from
 * the exact text alpha bounds before compositing the text pixels above them.
 */
function drawCustomBackgroundPanel(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  textCanvas: OffscreenCanvas | HTMLCanvasElement,
  width: number,
  height: number,
  geometry: NonNullable<ReturnType<typeof resolveTextBackgroundGeometry>>,
  color: string,
  borderRadius: number,
  drawText = true,
): void {
  const textCtx = textCanvas.getContext("2d", { alpha: true }) as OffscreenCanvasRenderingContext2D | null;
  if (!textCtx) return;
  const bounds = alphaBounds(textCtx, width, height);
  if (!bounds) return;

  // 50% means the panel is centred on the text. Keep the full adjustment
  // within its own vertical padding so it remains inside the authored layout.
  const offsetY = ((geometry.yOffset - 50) / 50) * geometry.paddingY;
  const panels = geometry.style === "split"
    ? alphaLineBounds(textCtx, width, height)
    : [bounds];
  ctx.save();
  ctx.globalAlpha = geometry.opacity / 100;
  ctx.fillStyle = color;
  for (const panelBounds of panels) {
    const panel = {
      x: panelBounds.x - geometry.paddingX,
      y: panelBounds.y - geometry.paddingY + offsetY,
      width: panelBounds.width + geometry.paddingX * 2,
      height: panelBounds.height + geometry.paddingY * 2,
    };
    roundedRect(ctx, panel.x, panel.y, panel.width, panel.height, borderRadius);
    ctx.fill();
  }
  ctx.restore();
  if (drawText) {
    ctx.drawImage(textCanvas, 0, 0);
  }
}

export function buildPlainTextEffectConfig(layer: EvaluatedTextLayer, offW: number, offH: number, fontSize: number, scaleX: number, scaleY: number): TextEffectConfig {
  const plainConfig = layerToTextEffectConfig(layer);
  const background = resolveTextBackgroundGeometry(layer.background);
  const hasExplicitWidthConstraint =
    typeof layer.maxWidth === "number" &&
    Number.isFinite(layer.maxWidth) &&
    layer.maxWidth > 0;
  return {
    ...plainConfig,
    canvasWidth: offW,
    canvasHeight: offH,
    fontSize,
    fontFamily: layer.fontFamily,
    letterSpacing: (layer.letterSpacing ?? plainConfig.letterSpacing ?? 0) * scaleX,
    strokeWidth: layer.stroke ? layer.stroke.width * scaleY : plainConfig.strokeWidth * scaleY,
    shadowBlur: layer.shadow ? layer.shadow.blur * scaleY : plainConfig.shadowBlur * scaleY,
    shadowOffsetX: layer.shadow ? layer.shadow.offsetX * scaleX : plainConfig.shadowOffsetX * scaleX,
    shadowOffsetY: layer.shadow ? layer.shadow.offsetY * scaleY : plainConfig.shadowOffsetY * scaleY,
    panelEnabled: Boolean(background),
    panelColor: layer.background?.color ?? plainConfig.panelColor,
    panelOpacity: background?.opacity ?? plainConfig.panelOpacity,
    panelRadius: layer.background ? layer.background.borderRadius * scaleY : plainConfig.panelRadius * scaleY,
    panelPaddingX: background ? background.paddingX * scaleX : plainConfig.panelPaddingX * scaleX,
    panelPaddingY: background ? background.paddingY * scaleY : plainConfig.panelPaddingY * scaleY,
    // Normal title text is point text: only authored newlines create lines.
    // Captions and explicitly constrained text retain automatic wrapping.
    wrapText: layer.textRole === "caption" || hasExplicitWidthConstraint,
  } as TextEffectConfig;
}

/**
 * The Studio engine owns glyph drawing but does not currently model text
 * decoration. Keep decoration in this shared raster path so native preview,
 * browser preview, and export receive identical pixels.
 */
export function renderTextUnderline(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  layer: EvaluatedTextLayer,
  config: TextEffectConfig,
): void {
  if (layer.textDecoration !== "underline") return;

  const canvasWidth = Math.max(1, Number(config.canvasWidth) || 1);
  const canvasHeight = Math.max(1, Number(config.canvasHeight) || 1);
  const panelEnabled = Boolean(config.panelEnabled);
  const safeX = panelEnabled
    ? Math.max(0, Number(config.panelPaddingX) || 0) + 16
    : Math.min(48, canvasWidth * 0.06);
  const safeY = panelEnabled
    ? Math.max(0, Number(config.panelPaddingY) || 0) + 16
    : Math.min(40, canvasHeight * 0.1);
  const safeWidth = Math.max(40, canvasWidth - safeX * 2);
  const safeHeight = Math.max(24, canvasHeight - safeY * 2);
  const fontSize = Math.max(1, Number(config.fontSize) || layer.fontSize);
  const lineHeight = Number(config.lineHeight) || 1.2;
  const letterSpacing = Number(config.letterSpacing) || 0;
  const lines = layer.text.split("\n");
  const textBlockHeight =
    lines.length === 1
      ? fontSize
      : (lines.length - 1) * fontSize * lineHeight + fontSize;
  const vertical = config.textPosY === "top"
    ? safeY + fontSize * 0.85
    : config.textPosY === "bottom"
      ? safeY + safeHeight - textBlockHeight + fontSize * 0.85
      : safeY + (safeHeight - textBlockHeight) / 2 + fontSize * 0.85;
  const align = config.textPosX === "left"
    ? "left"
    : config.textPosX === "right"
      ? "right"
      : "center";
  const anchorX = align === "left"
    ? safeX
    : align === "right"
      ? safeX + safeWidth
      : safeX + safeWidth / 2;

  ctx.save();
  ctx.font = `${config.fontStyle ?? "normal"} ${config.fontWeight ?? "400"} ${fontSize}px "${config.fontFamily ?? layer.fontFamily}"`;
  ctx.strokeStyle = layer.color;
  ctx.lineWidth = Math.max(1, fontSize * 0.055);
  ctx.lineCap = "butt";
  for (const [index, line] of lines.entries()) {
    const lineWidth =
      ctx.measureText(line).width + Math.max(0, line.length - 1) * letterSpacing;
    const startX = align === "left"
      ? anchorX
      : align === "right"
        ? anchorX - lineWidth
        : anchorX - lineWidth / 2;
    const y = vertical + index * fontSize * lineHeight + Math.max(1, fontSize * 0.08);
    ctx.beginPath();
    ctx.moveTo(startX, y);
    ctx.lineTo(startX + lineWidth, y);
    ctx.stroke();
  }
  ctx.restore();
}

function templateRenderInputs(layer: EvaluatedTextLayer, artifact: ReturnType<typeof resolveTextTemplateArtifact>) {
  return resolveTemplateRenderInputs(artifact!, {
    customization: layer.customization,
    templateControlValues: layer.templateControlValues,
    fallbackText: layer.text,
  });
}

function renderTemplateArtifact(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  layer: EvaluatedTextLayer,
  artifact: ReturnType<typeof resolveTextTemplateArtifact>,
  width: number,
  height: number,
): boolean {
  if (!artifact) return false;
  const localTime =
    layer.time !== undefined && layer.clipStartTime !== undefined
      ? layer.time - layer.clipStartTime
      : 0;
  const renderInputs = templateRenderInputs(layer, artifact);
  const renderArtifact = renderInputs.artifact;
  const controlValues = renderInputs.controlValues;
  const contentBounds = measureTemplateContentBounds(renderArtifact, controlValues);
  const docWidth = Math.max(
    1,
    Math.round(Number(renderArtifact.document?.canvas?.width) || 1920),
  );
  const docHeight = Math.max(
    1,
    Math.round(Number(renderArtifact.document?.canvas?.height) || 1080),
  );

  const isContentBounded =
    width < docWidth * 0.85 &&
    height < docHeight * 0.85 &&
    contentBounds.width > 0 &&
    contentBounds.height > 0;

  let uniformWidth: number;
  let uniformHeight: number;
  let offsetX0: number;
  let offsetY0: number;

  if (isContentBounded) {
    const scale = width / Math.max(1, contentBounds.width);
    uniformWidth = Math.max(1, Math.round(docWidth * scale));
    uniformHeight = Math.max(1, Math.round(docHeight * scale));
    offsetX0 = -Math.round(contentBounds.minX * scale);
    offsetY0 = -Math.round(contentBounds.minY * scale);
  } else {
    const layout = calculateOptimalTemplateLayout(
      renderArtifact,
      width,
      height,
      controlValues,
    );
    uniformWidth = layout.uniformWidth;
    uniformHeight = layout.uniformHeight;
    offsetX0 = layout.offsetX;
    offsetY0 = layout.offsetY;
  }

  ctx.save();
  // Native text raster assets are centered around the evaluated layer origin.
  // The package renderer uses composition-space coordinates from (0, 0).
  ctx.translate(-width / 2 + offsetX0, -height / 2 + offsetY0);
  renderTextTemplateToCanvas(ctx, {
    artifact: renderArtifact,
    context: {
      environment: "editor",
      time: localTime,
      clipDuration: layer.clipDuration,
      width: uniformWidth,
      height: uniformHeight,
      controlValues,
    },
  });
  ctx.restore();
  return true;
}

function resolveActiveGlyphPreset(layer: EvaluatedTextLayer): {
  preset: NonNullable<ReturnType<typeof getTextAnimationPreset>>;
  progress: number;
  intensity: number;
} | null {
  if (!layer.motion) {
    return null;
  }

  if (layer.motionInProgress !== undefined) {
    const preset = getTextAnimationPreset(layer.motion.inPreset);
    if (preset && isGlyphAnimatedPreset(preset)) {
      return { preset, progress: layer.motionInProgress, intensity: 1 };
    }
  }

  if (layer.motionOutProgress !== undefined) {
    const preset = getTextAnimationPreset(layer.motion.outPreset);
    if (preset && isGlyphAnimatedPreset(preset)) {
      return { preset, progress: layer.motionOutProgress, intensity: 1 };
    }
  }

  if (
    layer.motionLoopProgress !== undefined &&
    layer.motion.loopPreset &&
    layer.motion.loopPreset !== "none"
  ) {
    const preset = getTextAnimationPreset(layer.motion.loopPreset);
    if (preset && preset.phase === "loop" && isGlyphAnimatedPreset(preset)) {
      return {
        preset,
        progress: layer.motionLoopProgress,
        intensity: layer.motion.loopIntensity ?? 1,
      };
    }
  }

  return null;
}

function applyTextTransformCase(
  text: string,
  transform: EvaluatedTextLayer["textTransform"],
): string {
  if (transform === "uppercase") return text.toUpperCase();
  if (transform === "lowercase") return text.toLowerCase();
  if (transform === "capitalize") {
    return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return text;
}

function wrapGlyphLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  letterSpacing: number,
  wrapText: boolean,
): string[] {
  const paragraphs = text.split("\n");
  if (!wrapText) return paragraphs;

  const lines: string[] = [];
  const measure = (s: string) =>
    ctx.measureText(s || " ").width + Math.max(0, s.length - 1) * letterSpacing;

  for (const para of paragraphs) {
    if (para === "") {
      lines.push("");
      continue;
    }
    let current = "";
    for (const char of para) {
      const tryLine = current + char;
      if (measure(tryLine) <= maxWidth || current === "") {
        current = tryLine;
      } else {
        lines.push(current);
        current = char;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [""];
}

const _BLURRED_GLYPH_CACHE_MAX = 256;
interface CachedBlurredGlyph {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  pad: number;
  baselineOffset: number;
}
const _blurredGlyphCache = new Map<string, CachedBlurredGlyph>();

function createGlyphScratchCanvas(
  width: number,
  height: number,
): OffscreenCanvas | HTMLCanvasElement | null {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    return c;
  }
  return null;
}

function drawStyledGlyphUnit(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  unit: string,
  x: number,
  y: number,
  halfAdvance: number,
  fontSize: number,
  fillColor: string,
  strokeWidth: number,
  strokeColor: string,
  hasShadow: boolean,
  shadowColor: string | undefined,
  shadowBlur: number,
  shadowOffsetX: number,
  shadowOffsetY: number,
  underline: boolean,
): void {
  if (hasShadow && shadowColor) {
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetX = shadowOffsetX;
    ctx.shadowOffsetY = shadowOffsetY;
  }

  if (strokeWidth > 0) {
    ctx.lineWidth = strokeWidth;
    ctx.strokeStyle = strokeColor;
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.strokeText(unit, x, y);
    if (hasShadow) {
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
    }
  }

  ctx.fillStyle = fillColor;
  ctx.fillText(unit, x, y);

  if (underline && unit.trim().length > 0) {
    ctx.strokeStyle = fillColor;
    ctx.lineWidth = Math.max(1, fontSize * 0.055);
    ctx.lineCap = "butt";
    const underlineY = y + Math.max(1, fontSize * 0.08);
    ctx.beginPath();
    ctx.moveTo(x, underlineY);
    ctx.lineTo(x + halfAdvance * 2, underlineY);
    ctx.stroke();
  }
}

function getOrCreateBlurredGlyph(
  unit: string,
  advance: number,
  fontSpec: string,
  fontSize: number,
  fillColor: string,
  strokeWidth: number,
  strokeColor: string,
  hasShadow: boolean,
  shadowColor: string | undefined,
  shadowBlur: number,
  shadowOffsetX: number,
  shadowOffsetY: number,
  underline: boolean,
  qBlur: number,
): CachedBlurredGlyph | null {
  const key = [
    unit,
    fontSpec,
    fillColor,
    strokeWidth,
    strokeColor,
    hasShadow ? shadowColor : "",
    shadowBlur,
    shadowOffsetX,
    shadowOffsetY,
    underline ? 1 : 0,
    qBlur,
  ].join("|");

  const existing = _blurredGlyphCache.get(key);
  if (existing) return existing;

  const pad = Math.ceil(qBlur * 2 + strokeWidth + Math.abs(shadowBlur) + Math.max(Math.abs(shadowOffsetX), Math.abs(shadowOffsetY)) + 4);
  const w = Math.max(1, Math.ceil(advance + pad * 2));
  const baselineOffset = Math.ceil(fontSize * 1.05);
  const h = Math.max(1, Math.ceil(fontSize * 1.5 + pad * 2));

  const scratch = createGlyphScratchCanvas(w, h);
  const sCtx = scratch?.getContext("2d", { alpha: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!scratch || !sCtx) return null;

  sCtx.font = fontSpec;
  sCtx.textAlign = "left";
  sCtx.textBaseline = "alphabetic";
  drawStyledGlyphUnit(
    sCtx,
    unit,
    pad,
    pad + baselineOffset,
    advance / 2,
    fontSize,
    fillColor,
    strokeWidth,
    strokeColor,
    hasShadow,
    shadowColor,
    shadowBlur,
    shadowOffsetX,
    shadowOffsetY,
    underline,
  );

  if (typeof sCtx.getImageData === "function" && typeof sCtx.putImageData === "function") {
    const img = sCtx.getImageData(0, 0, w, h);
    applySoftwareBlurRGBA(img.data, w, h, qBlur);
    sCtx.putImageData(img, 0, 0);
  }

  const entry: CachedBlurredGlyph = { canvas: scratch, pad, baselineOffset };
  if (_blurredGlyphCache.size >= _BLURRED_GLYPH_CACHE_MAX) {
    const oldest = _blurredGlyphCache.keys().next().value;
    if (oldest !== undefined) _blurredGlyphCache.delete(oldest);
  }
  _blurredGlyphCache.set(key, entry);
  return entry;
}

/**
 * Per-glyph canvas rendering for character/word/line-staggered text animation presets.
 *
 * Renders into the same unscaled offscreen canvas as `renderTextEffectToCanvas`
 * and preserves wrapping, line height, letter spacing, stroke, shadow/glow,
 * and underline so styled text never pops when the animation settles.
 */
async function renderGlyphAnimatedText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  layer: EvaluatedTextLayer,
  engineConfig: TextEffectConfig,
  preset: NonNullable<ReturnType<typeof getTextAnimationPreset>>,
  progress: number,
  width: number,
  height: number,
  intensity = 1,
): Promise<void> {
  const rawText = applyTextTransformCase(
    layer.text ?? "",
    layer.textTransform,
  );
  if (!rawText) return;

  const fontSize = Math.max(1, Number(engineConfig.fontSize) || layer.fontSize);
  const fontWeight = engineConfig.fontWeight ?? layer.fontWeight ?? "normal";
  const fontStyle = engineConfig.fontStyle ?? layer.fontStyle ?? "normal";
  const fontFamily = engineConfig.fontFamily ?? layer.fontFamily ?? "sans-serif";
  const lineHeight = Number(engineConfig.lineHeight) || layer.lineHeight || 1.2;
  const letterSpacing = Number(engineConfig.letterSpacing) || 0;
  const wrapText = engineConfig.wrapText !== false;

  ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px "${fontFamily}"`;
  // Pooled offscreen canvases retain prior context state (renderTextEffectToCanvas
  // leaves textAlign = "center"). Force left alignment because drawStyledGlyphUnit
  // places each unit's left edge at -halfAdvance relative to its center pivot.
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  const panelEnabled = Boolean(engineConfig.panelEnabled);
  const safeX = panelEnabled
    ? Math.max(0, Number(engineConfig.panelPaddingX) || 0) + 16
    : Math.min(48, width * 0.06);
  const safeY = panelEnabled
    ? Math.max(0, Number(engineConfig.panelPaddingY) || 0) + 16
    : Math.min(40, height * 0.1);
  const safeWidth = Math.max(40, width - safeX * 2);
  const safeHeight = Math.max(24, height - safeY * 2);

  const lines = wrapGlyphLines(ctx, rawText, safeWidth, letterSpacing, wrapText);
  const staggerUnit = preset.stagger?.unit ?? "character";

  const lineUnits: string[][] = lines.map((line) => {
    if (staggerUnit === "word") {
      return line.split(/(\s+)/).filter(Boolean);
    }
    if (staggerUnit === "line") {
      return [line];
    }
    return Array.from(line);
  });

  const totalUnits = lineUnits.reduce((sum, u) => sum + u.length, 0);
  if (totalUnits === 0) return;

  const textBlockHeight =
    lines.length === 1
      ? fontSize
      : (lines.length - 1) * fontSize * lineHeight + fontSize;
  const verticalAnchor =
    engineConfig.textPosY === "top"
      ? safeY + fontSize * 0.85
      : engineConfig.textPosY === "bottom"
        ? safeY + safeHeight - textBlockHeight + fontSize * 0.85
        : safeY + (safeHeight - textBlockHeight) / 2 + fontSize * 0.85;

  const align =
    engineConfig.textPosX === "left"
      ? "left"
      : engineConfig.textPosX === "right"
        ? "right"
        : "center";
  const anchorX =
    align === "left"
      ? safeX
      : align === "right"
        ? safeX + safeWidth
        : safeX + safeWidth / 2;

  const strokeWidth = Number(engineConfig.strokeWidth ?? layer.stroke?.width ?? 0);
  const strokeColor = engineConfig.strokeColor ?? layer.stroke?.color ?? "#000000";
  const fillColor = engineConfig.fillColor ?? layer.color ?? "#ffffff";
  const firstGlow = engineConfig.glowLayers?.find((g) => g.enabled);
  const glowEnabled = Boolean(firstGlow && firstGlow.color);
  const shadowBlur = glowEnabled
    ? Number(firstGlow?.blur ?? 16)
    : Number(engineConfig.shadowBlur ?? layer.shadow?.blur ?? 0);
  const shadowColor = glowEnabled
    ? firstGlow?.color
    : (engineConfig.shadowColor ?? layer.shadow?.color);
  const shadowOffsetX = glowEnabled
    ? 0
    : Number(engineConfig.shadowOffsetX ?? layer.shadow?.offsetX ?? 0);
  const shadowOffsetY = glowEnabled
    ? 0
    : Number(engineConfig.shadowOffsetY ?? layer.shadow?.offsetY ?? 0);
  const hasShadow =
    Boolean(shadowColor) &&
    (shadowBlur > 0 || shadowOffsetX !== 0 || shadowOffsetY !== 0);

  const hasTextRuns = Boolean(layer.textRuns && layer.textRuns.length > 0);
  const baseRunStyle = hasTextRuns
    ? buildBaseRunStyle(layer, engineConfig)
    : null;
  const resolvedSegments =
    hasTextRuns && baseRunStyle
      ? resolveTextSegments(layer.text ?? "", layer.textRuns, baseRunStyle)
      : [];
  const resolveUnitStyle = (charStart: number): ResolvedRunStyle | null => {
    if (!baseRunStyle || resolvedSegments.length === 0) return null;
    for (const seg of resolvedSegments) {
      if (charStart >= seg.start && charStart < seg.end) {
        return seg.style;
      }
    }
    return baseRunStyle;
  };

  let globalUnitIndex = 0;
  let lineCharOffset = 0;
  const sourceText = layer.text ?? "";

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const units = lineUnits[lineIdx];
    const unitMeta: Array<{
      text: string;
      style: ResolvedRunStyle | null;
      fontSpec: string;
      fontSize: number;
      fillColor: string;
      letterSpacing: number;
      underline: boolean;
      advance: number;
    }> = [];

    let unitCharCursor = lineCharOffset;
    const baseFontSpec = `${fontStyle} ${fontWeight} ${fontSize}px "${fontFamily}"`;

    for (const unit of units) {
      const style = hasTextRuns ? resolveUnitStyle(unitCharCursor) : null;
      unitCharCursor += unit.length;
      const unitFontSpec = style ? formatCanvasFont(style) : baseFontSpec;
      const unitText = style
        ? applyRunTextTransform(unit, style.textTransform)
        : unit;
      const unitFontSize = style ? style.fontSize : fontSize;
      const unitFill = style ? style.color : fillColor;
      const unitLetterSpacing = style ? style.letterSpacing : letterSpacing;
      const unitUnderline = style
        ? style.textDecoration === "underline"
        : layer.textDecoration === "underline";

      ctx.font = unitFontSpec;
      const advance =
        ctx.measureText(unitText).width +
        Math.max(0, unitText.length - 1) * unitLetterSpacing;

      unitMeta.push({
        text: unitText,
        style,
        fontSpec: unitFontSpec,
        fontSize: unitFontSize,
        fillColor: unitFill,
        letterSpacing: unitLetterSpacing,
        underline: unitUnderline,
        advance,
      });
    }
    // Advance past the newline separator in the source text if present.
    lineCharOffset = unitCharCursor;
    if (lineCharOffset < sourceText.length && sourceText[lineCharOffset] === "\n") {
      lineCharOffset += 1;
    }

    const lineWidth =
      unitMeta.reduce((a, m) => a + m.advance, 0) +
      Math.max(0, unitMeta.length - 1) * letterSpacing;

    let cursorX =
      align === "left"
        ? anchorX
        : align === "right"
          ? anchorX - lineWidth
          : anchorX - lineWidth / 2;
    const cursorY = verticalAnchor + lineIdx * fontSize * lineHeight;

    for (let uIdx = 0; uIdx < unitMeta.length; uIdx++) {
      const meta = unitMeta[uIdx];
      const unit = meta.text;
      const advance = meta.advance;
      const halfAdvance = advance / 2;

      const rawTransform = evaluateGlyphTransform(
        preset,
        progress,
        globalUnitIndex,
        totalUnits,
      );
      const transform =
        intensity !== 1
          ? {
              ...rawTransform,
              opacity: 1 + (rawTransform.opacity - 1) * intensity,
              scaleX: 1 + (rawTransform.scaleX - 1) * intensity,
              scaleY: 1 + (rawTransform.scaleY - 1) * intensity,
              translateX: rawTransform.translateX * intensity,
              translateY: rawTransform.translateY * intensity,
              rotation: rawTransform.rotation * intensity,
              skewX: rawTransform.skewX * intensity,
              blur: Math.max(0, rawTransform.blur * intensity),
              tracking: rawTransform.tracking * intensity,
            }
          : rawTransform;
      globalUnitIndex++;

      const glyphCenterX = cursorX + halfAdvance;

      ctx.save();
      ctx.font = meta.fontSpec;

      ctx.translate(
        glyphCenterX + transform.translateX,
        cursorY + transform.translateY,
      );
      if (transform.rotation !== 0) {
        ctx.rotate((transform.rotation * Math.PI) / 180);
      }
      if (transform.scaleX !== 1 || transform.scaleY !== 1) {
        ctx.scale(transform.scaleX, transform.scaleY);
      }
      if (transform.skewX !== 0) {
        ctx.transform(1, 0, Math.tan((transform.skewX * Math.PI) / 180), 1, 0, 0);
      }

      const unitOpacity = meta.style ? meta.style.opacity : 1;
      ctx.globalAlpha = Math.max(0, Math.min(1, transform.opacity * unitOpacity));

      const qBlur = quantizeBlurRadius(transform.blur + (meta.style?.blur ?? 0));
      const blurred =
        qBlur > 0
          ? getOrCreateBlurredGlyph(
              unit,
              advance,
              meta.fontSpec,
              meta.fontSize,
              meta.fillColor,
              strokeWidth,
              strokeColor,
              hasShadow,
              shadowColor,
              shadowBlur,
              shadowOffsetX,
              shadowOffsetY,
              meta.underline,
              qBlur,
            )
          : null;

      if (blurred) {
        ctx.drawImage(
          blurred.canvas as CanvasImageSource,
          -halfAdvance - blurred.pad,
          -blurred.baselineOffset - blurred.pad,
        );
      } else {
        drawStyledGlyphUnit(
          ctx,
          unit,
          -halfAdvance,
          0,
          halfAdvance,
          meta.fontSize,
          meta.fillColor,
          strokeWidth,
          strokeColor,
          hasShadow,
          shadowColor,
          shadowBlur,
          shadowOffsetX,
          shadowOffsetY,
          meta.underline,
        );
      }

      ctx.restore();

      cursorX += advance + meta.letterSpacing + transform.tracking;
    }
  }
}

/**
 * Rasterize a text layer.
 *
 * CRITICAL: This is the canonical text rendering path.
 * Preview and export MUST use the same code path.
 *
 * Styled layers (styleId present) always go through the package effect facade,
 * which is the authoritative pipeline for stroke-blur, glow, bevel, and
 * all post-fx. When ctx.filter is unsupported (WKWebView on macOS),
 * rendering is routed through the native compositor so visual
 * output is consistent across platforms.
 *
 * Plain text layers (no styleId) use a minimal Canvas 2D path that
 * respects the same baseline alignment as the engine (fontSize * 0.82).
 */
export async function rasterizeTextLayer(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, layer: EvaluatedTextLayer, width: number, height: number, scaleX: number, scaleY: number): Promise<void> {
  if (layer.templateId) {
    const pinnedArtifact = resolveTextTemplateArtifact(layer.templateSnapshot);
    if (renderTemplateArtifact(ctx, layer, pinnedArtifact, width, height)) return;
    const { useTemplateStore } = await import("@/features/text-templates/templateStore");
    let templates = useTemplateStore.getState().templates;
    if (templates.length === 0) {
      try {
        await useTemplateStore.getState().loadTemplates();
        templates = useTemplateStore.getState().templates;
      } catch (e) {
        console.error("[Clypra:Rasterizer] Failed to load templates index:", e);
      }
    }
    const rawTemplate = templates.find((t) => t.id === layer.templateId);
    // Existing timeline instances are immutable snapshots. Resolve them
    // before consulting the live catalog so a Studio republish cannot change
    // the appearance of an already-created clip.
    let template = ((layer.templateSnapshot as any)?.layers?.length || (layer.templateSnapshot as any)?.elements?.length)
      ? layer.templateSnapshot
      : undefined;

    const requestedRevisionId = layer.templateRevisionId;
    const catalogRevisionId = (rawTemplate as any)?.revisionId ?? (rawTemplate as any)?.revision?.revisionId;
    if (!template && rawTemplate && (!requestedRevisionId || requestedRevisionId === catalogRevisionId)) {
      template = rawTemplate.templateData || rawTemplate.lottieData;
    }

    if (rawTemplate && !template) {
      try {
        const { TextEffectsApi } = await import("@/features/text-effects/api/textEffectsApi");
        const templateData = await TextEffectsApi.getTemplateData(
          rawTemplate.category,
          rawTemplate.id,
          requestedRevisionId ? { revisionId: requestedRevisionId } : {},
        );
        useTemplateStore.setState((state) => ({
          templates: state.templates.map((t) => (t.id === rawTemplate.id ? { ...t, templateData, lottieData: templateData } : t)),
        }));
        template = templateData;
        const { useTimelineStore } = await import("@/store/timelineStore");
        useTimelineStore.getState().incrementEpoch();
      } catch (err) {
        console.error(`[Clypra:Rasterizer] Failed to lazy-load template data for template ${rawTemplate.id}:`, err);
      }
    }

    const resolvedArtifact = resolveTextTemplateArtifact(template);
    if (renderTemplateArtifact(ctx, layer, resolvedArtifact, width, height)) return;

    if (layer.clipKind === "text-template") {
      // A pinned revision is part of the clip contract. Never substitute a
      // newer catalog revision or silently turn a missing template into plain
      // text; show a deterministic, actionable placeholder instead.
      ctx.save();
      ctx.translate(-width / 2, -height / 2);
      ctx.strokeStyle = "rgba(255, 92, 92, 0.95)";
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, Math.max(1, width - 2), Math.max(1, height - 2));
      ctx.fillStyle = "rgba(255, 92, 92, 0.95)";
      ctx.font = "600 16px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Template unavailable", width / 2, height / 2 - 10);
      ctx.font = "12px sans-serif";
      ctx.fillText(layer.templateRevisionId ? `Revision ${layer.templateRevisionId.slice(0, 12)}…` : "Pinned revision missing", width / 2, height / 2 + 14);
      ctx.restore();
      return;
    }

  }

  // Resolve stagger-based glyph animation (rendered on offCtx below so
  // background panels, bubbles, stroke, shadow, wrapping, and quality scaling
  // are preserved throughout the animation — no style pop on settle).
  const activeGlyphAnimation = resolveActiveGlyphPreset(layer);

  // CRITICAL: For text clips, fontSize is explicitly managed by the transform system
  // and already reflects the user's resize operations. scaleX/scaleY are preview quality
  // scales (e.g., 50% vs 100% preview), NOT text resize scales.
  // DO NOT apply preview scale to fontSize - it causes double-scaling bugs where
  // text renders at wrong size after resize operations.
  // We DO apply scale to geometric properties (bleed, stroke, shadow) for quality independence.
  const fontSize = layer.fontSize; // Use fontSize directly from layer state
  const resolvedEffectDef = resolveTextEffectDefinition(
    layer.styleId,
    layer.styleDefinition,
    layer.styleRevisionId,
    layer.styleContentHash,
  );
  const effectDef = resolvedEffectDef && layer.styleSnapshot
    ? ({ ...resolvedEffectDef, scene: layer.styleSnapshot } as any)
    : resolvedEffectDef;
  const declaredBleed = effectBleed({
    styleId: layer.styleId,
    effectDefinition: effectDef,
    stroke: layer.stroke,
    shadow: layer.shadow
      ? {
          blur: layer.shadow.blur,
          offsetX: layer.shadow.offsetX,
          offsetY: layer.shadow.offsetY,
        }
      : undefined,
    background: layer.background,
  });

  // CRITICAL: Calculate UNSCALED dimensions for _buildConfig()
  // The effect must be rendered at original canvas resolution, then scaled for preview quality.
  // Otherwise text appears at wrong size during playback (e.g., 50% quality makes text 2x larger).
  const unscaledFontSize = normalizeFontSize(layer.fontSize);
  const textMetrics = getTextRenderMetrics(unscaledFontSize);
  const unscaledBleed = effectBleed({
    styleId: layer.styleId,
    effectDefinition: effectDef,
    stroke: layer.stroke,
    shadow: layer.shadow,
    background: layer.background,
  });
  // Background panels own the Studio renderer's horizontal gutter in their
  // persisted layout bounds (see calculateTextClipSize). Do not add it again
  // as raster-only bleed or the native texture becomes wider than the
  // transform overlay and clips the last glyph against the authored edge.
  const ownsHorizontalPanelGutter = Boolean(
    layer.background && !layer.background.bubblePresetId,
  );
  const unscaledPaddingX = ownsHorizontalPanelGutter
    ? 0
    : Math.max(textMetrics.paddingX, unscaledBleed.x);
  const unscaledPaddingY = Math.max(textMetrics.paddingY, unscaledBleed.y);

  const effectPaddingX = unscaledPaddingX * scaleX;
  const effectPaddingY = unscaledPaddingY * scaleY;
  const offW = Math.max(1, Math.ceil(width + effectPaddingX * 2));
  const offH = Math.max(1, Math.ceil(height + effectPaddingY * 2));
  // Defensive checks: Ensure dimensions are valid positive numbers to prevent rendering crashes
  const safeWidth = Number.isFinite(layer.width) && layer.width > 0 ? layer.width : 100;
  const safeHeight = Number.isFinite(layer.height) && layer.height > 0 ? layer.height : 100;
  const unscaledOffW = Math.max(1, Math.ceil(safeWidth + unscaledPaddingX * 2));
  const unscaledOffH = Math.max(1, Math.ceil(safeHeight + unscaledPaddingY * 2));

  let engineConfig: TextEffectConfig;

  if (layer.styleId) {
    if (effectDef) {
      // New published effects carry the canonical scene snapshot. Render it
      // directly so the editor never reconstructs visual state from a second
      // flat/nested representation.
      if ((effectDef as any).scene?.effectLayers) {
        const canonicalScene = JSON.parse(JSON.stringify((effectDef as any).scene));
        const authoredWidth = Math.max(1, Math.ceil(Number(canonicalScene.canvas?.width) || 800));
        const authoredHeight = Math.max(1, Math.ceil(Number(canonicalScene.canvas?.height) || 200));
        canonicalScene.text.content = layer.text;
        canonicalScene.text.fontSize = unscaledFontSize;
        canonicalScene.text.fontFamily = layer.fontFamily || canonicalScene.text.fontFamily;
        canonicalScene.text.fontWeight = layer.fontWeight ?? canonicalScene.text.fontWeight;
        canonicalScene.text.fontStyle = layer.fontStyle ?? canonicalScene.text.fontStyle;
        canonicalScene.text.letterSpacing = layer.letterSpacing ?? canonicalScene.text.letterSpacing;
        canonicalScene.text.lineHeight = layer.lineHeight ?? canonicalScene.text.lineHeight;
        canonicalScene.text.textPosX = layer.textAlign || canonicalScene.text.textPosX;
        canonicalScene.text.textPosY = layer.verticalAlign === "middle" ? "middle" : layer.verticalAlign || canonicalScene.text.textPosY;

        const evalWidth = Math.max(authoredWidth, Math.ceil(width + 200));
        const evalHeight = Math.max(authoredHeight, Math.ceil(height + 100));
        canonicalScene.canvas.width = evalWidth;
        canonicalScene.canvas.height = evalHeight;

        const offscreen = CanvasDevice.acquire(evalWidth, evalHeight);
        const offCtx = offscreen.getContext("2d", { alpha: true }) as OffscreenCanvasRenderingContext2D | null;
        if (offCtx) {
          offCtx.setTransform(1, 0, 0, 1, 0, 0);
          offCtx.clearRect(0, 0, evalWidth, evalHeight);
          renderTextEffectToCanvas(offCtx, {
            source: canonicalScene,
            context: { environment: "editor", time: layer.time ?? 0, width: evalWidth, height: evalHeight },
          });
          ctx.drawImage(
            offscreen,
            -evalWidth / 2,
            -evalHeight / 2,
          );
        }
        Promise.resolve().then(() => CanvasDevice.release(offscreen));
        return;
      }

      // Use _buildConfig (single source of truth) instead of TextEffectBuilder
      // This properly handles effect native dimensions and scales all effect
      // parameters (stroke width, glow blur, bevel depth) correctly.
      // CRITICAL: Pass unscaled dimensions to _buildConfig() so text renders at
      // correct size regardless of preview quality. _buildConfig calculates layout
      // based on these dimensions, then we override canvasWidth/canvasHeight for
      // the actual render resolution.
      const builtCfg = _buildConfig(effectDef, layer.text, unscaledFontSize, unscaledOffW, unscaledOffH, layer.time, layer.clipStartTime, layer.clipDuration);

      // Override canvas dimensions to match scaled render resolution while preserving
      // the layout calculated at unscaled dimensions
      // CRITICAL: Also override fontSize to ensure user's resize operations are respected
      // _buildConfig may recalculate fontSize based on native effect bounds - we must
      // override it with the user's explicit fontSize from the transform system
      engineConfig = {
        ...engineDefaultConfig,
        ...builtCfg,
        fontFamily: layer.fontFamily || builtCfg.fontFamily || engineDefaultConfig.fontFamily,
        fontWeight: layer.fontWeight ?? builtCfg.fontWeight,
        fontStyle: layer.fontStyle ?? builtCfg.fontStyle,
        fontSize: unscaledFontSize, // Force user's fontSize, don't let _buildConfig override it
        canvasWidth: unscaledOffW,
        canvasHeight: unscaledOffH,
        textPosX: layer.textAlign || "center",
        textPosY: layer.verticalAlign === "middle" ? "middle" : layer.verticalAlign || "middle",
      } as TextEffectConfig;
    } else {
      // styleId present but definition not yet in cache — trigger fetch in background
      // and fall back to plain text until it resolves and redraws.
      const store = useEffectsStore.getState();
      if (!store.prefetchingIds.has(layer.styleId)) {
        // Mark as prefetching to prevent duplicate network requests
        useEffectsStore.setState((s) => {
          const next = new Set(s.prefetchingIds);
          next.add(layer.styleId!);
          return { prefetchingIds: next };
        });

        store
          .fetchDefinitionOnlyById(layer.styleId)
          .then(() => {
            // Once resolved, remove from prefetchingIds (definitions cache is now populated)
            useEffectsStore.setState((s) => {
              const next = new Set(s.prefetchingIds);
              next.delete(layer.styleId!);
              return { prefetchingIds: next };
            });

            // Invalidate evaluated scene cache for current epoch and trigger redraw
            const currentEpoch = useTimelineStore.getState().epoch;
            invalidateEvaluationCache(currentEpoch);
            useTimelineStore.getState().incrementEpoch();
          })
          .catch((err) => {
            useEffectsStore.setState((s) => {
              const next = new Set(s.prefetchingIds);
              next.delete(layer.styleId!);
              return { prefetchingIds: next };
            });
            console.error(`[Rasterizer] Failed to load text effect ${layer.styleId}:`, err);
          });
      }

      engineConfig = buildPlainTextEffectConfig(layer, unscaledOffW, unscaledOffH, unscaledFontSize, 1.0, 1.0);
    }
  } else {
    // Plain text: build configuration from evaluated layer properties
    // CRITICAL: Use unscaled dimensions and fontSize (same as styled effect path)
    // to ensure text renders at correct size regardless of preview quality
    engineConfig = buildPlainTextEffectConfig(layer, unscaledOffW, unscaledOffH, unscaledFontSize, 1.0, 1.0);
  }

  const sceneDoc = textEffectConfigToScene(engineConfig);

  // Acquire canvas context from the unified CanvasDevice pool
  // CRITICAL: Use UNSCALED dimensions for text rendering to ensure consistent layout
  // regardless of preview quality. The result is then scaled during drawImage.
  const offscreen = CanvasDevice.acquire(unscaledOffW, unscaledOffH);
  const offCtx = offscreen.getContext("2d", { alpha: true }) as OffscreenCanvasRenderingContext2D | null;
  if (offCtx) {
    // Always reset transform state (remove conditional guard to prevent accumulated transforms)
    offCtx.setTransform(1, 0, 0, 1, 0, 0);

    // Force synchronous canvas clear before drawing
    offCtx.clearRect(0, 0, unscaledOffW, unscaledOffH);

    // Render bubble decoration behind the text if a bubble preset is selected
    if (layer.background?.bubblePresetId) {
      renderBubbleBackground(
        offCtx,
        layer.background.bubblePresetId,
        unscaledPaddingX,
        unscaledPaddingY,
        safeWidth,
        safeHeight,
        {
          color: layer.background.color,
          opacity: layer.background.opacity,
          borderRadius: layer.background.borderRadius,
        },
      );
    }

    const backgroundGeometry = resolveTextBackgroundGeometry(layer.background);
    let decorationConfig = engineConfig;
    const needsCustomBackground = Boolean(
      backgroundGeometry &&
        !layer.background?.bubblePresetId &&
        (backgroundGeometry.style === "split" || backgroundGeometry.yOffset !== 50),
    );
    // Release 8k: Apply animated letter spacing & reveal wipe clip if configured
    const evaluatedFinishing = evaluateTextFinishing(
      layer.textFinishing,
      typeof layer.time === "number" && Number.isFinite(layer.time) ? layer.time : 0,
      layer.cinematicMotion,
    );
    const effectiveEngineConfig =
      evaluatedFinishing.letterSpacing !== undefined
        ? { ...engineConfig, letterSpacing: evaluatedFinishing.letterSpacing }
        : engineConfig;
    const hasWipeClip = Boolean(evaluatedFinishing.wipeClip);
    if (hasWipeClip && evaluatedFinishing.wipeClip) {
      offCtx.save();
      offCtx.beginPath();
      offCtx.rect(
        evaluatedFinishing.wipeClip.x * unscaledOffW,
        evaluatedFinishing.wipeClip.y * unscaledOffH,
        evaluatedFinishing.wipeClip.width * unscaledOffW,
        evaluatedFinishing.wipeClip.height * unscaledOffH,
      );
      offCtx.clip();
    }

    if (activeGlyphAnimation) {
      if (backgroundGeometry && layer.background && !layer.background.bubblePresetId) {
        const textOnlyCanvas = CanvasDevice.acquire(unscaledOffW, unscaledOffH);
        const textOnlyCtx = textOnlyCanvas.getContext("2d", { alpha: true }) as OffscreenCanvasRenderingContext2D | null;
        if (textOnlyCtx) {
          textOnlyCtx.setTransform(1, 0, 0, 1, 0, 0);
          textOnlyCtx.clearRect(0, 0, unscaledOffW, unscaledOffH);
          const textOnlyConfig = { ...engineConfig, panelEnabled: false } as TextEffectConfig;
          const textOnlyScene = textEffectConfigToScene(textOnlyConfig);
          renderTextEffectToCanvas(textOnlyCtx, {
            source: textOnlyScene,
            context: { environment: "editor", time: layer.time ?? 0, width: unscaledOffW, height: unscaledOffH },
          });
          drawCustomBackgroundPanel(
            offCtx,
            textOnlyCanvas,
            unscaledOffW,
            unscaledOffH,
            backgroundGeometry,
            layer.background.color,
            engineConfig.panelRadius,
            false,
          );
        }
        Promise.resolve().then(() => CanvasDevice.release(textOnlyCanvas));
      }
      await renderGlyphAnimatedText(
        offCtx,
        layer,
        engineConfig,
        activeGlyphAnimation.preset,
        activeGlyphAnimation.progress,
        unscaledOffW,
        unscaledOffH,
        activeGlyphAnimation.intensity,
      );
    } else if (needsCustomBackground && backgroundGeometry && layer.background) {
      const textOnlyCanvas = CanvasDevice.acquire(unscaledOffW, unscaledOffH);
      const textOnlyCtx = textOnlyCanvas.getContext("2d", { alpha: true }) as OffscreenCanvasRenderingContext2D | null;
      if (textOnlyCtx) {
        textOnlyCtx.setTransform(1, 0, 0, 1, 0, 0);
        textOnlyCtx.clearRect(0, 0, unscaledOffW, unscaledOffH);
        const textOnlyConfig = { ...engineConfig, panelEnabled: false } as TextEffectConfig;
        decorationConfig = textOnlyConfig;
        const textOnlyScene = textEffectConfigToScene(textOnlyConfig);
        renderTextEffectToCanvas(textOnlyCtx, {
          source: textOnlyScene,
          context: { environment: "editor", time: layer.time ?? 0, width: unscaledOffW, height: unscaledOffH },
        });
        drawCustomBackgroundPanel(
          offCtx,
          textOnlyCanvas,
          unscaledOffW,
          unscaledOffH,
          backgroundGeometry,
          layer.background.color,
          engineConfig.panelRadius,
        );
      } else {
        // CanvasDevice can fall back to a canvas implementation without a 2D
        // context in constrained environments. Preserve the standard panel
        // rather than producing an invisible title.
        renderTextEffectToCanvas(offCtx, {
          source: sceneDoc,
          context: { environment: "editor", time: layer.time ?? 0, width: unscaledOffW, height: unscaledOffH },
        });
      }
      Promise.resolve().then(() => CanvasDevice.release(textOnlyCanvas));
    } else if (layer.wordTiming?.enabled) {
      const localTime =
        typeof layer.time === "number" && Number.isFinite(layer.time)
          ? layer.time
          : 0;
      const resolved = buildWordTimedRuns(
        layer.text || "",
        localTime,
        layer.wordTiming,
        {
          words: (layer as any).words,
          clipDuration: layer.clipDuration,
          clipStartTime: layer.clipStartTime,
          baseRuns: layer.textRuns,
          cinematicMotion: layer.cinematicMotion,
        },
      );
      renderRichTextRuns(
        offCtx,
        {
          ...layer,
          text: resolved.text,
          textRuns: resolved.runs,
        },
        effectiveEngineConfig,
        unscaledOffW,
        unscaledOffH,
      );
    } else if (layer.textRuns && layer.textRuns.length > 0) {
      renderRichTextRuns(
        offCtx,
        layer,
        effectiveEngineConfig,
        unscaledOffW,
        unscaledOffH,
      );
    } else {
      renderTextEffectToCanvas(offCtx, {
        source: sceneDoc,
        context: { environment: "editor", time: layer.time ?? 0, width: unscaledOffW, height: unscaledOffH },
      });
    }
    renderTextUnderline(offCtx, layer, decorationConfig);
    if (hasWipeClip) {
      offCtx.restore();
    }

    // Build a compact key from the inputs that determine rendered pixels.
    // Avoids importing buildNativeTextRasterKey (cycle risk) while still
    // being stable across identical frames — the dominant repeated case.
    const alphaKey = _buildTextAlphaCacheKey(
      layer,
      unscaledOffW,
      unscaledOffH,
    );
    const visibleAlpha = hasVisibleAlphaCached(offCtx, unscaledOffW, unscaledOffH, alphaKey);

    if (!activeGlyphAnimation && layer.styleId && visibleAlpha === false) {
      const fallbackConfig = buildPlainTextEffectConfig(layer, unscaledOffW, unscaledOffH, unscaledFontSize, 1.0, 1.0);
      const fallbackSceneDoc = textEffectConfigToScene(fallbackConfig);
      offCtx.clearRect(0, 0, unscaledOffW, unscaledOffH);
      if (layer.background?.bubblePresetId) {
        renderBubbleBackground(
          offCtx,
          layer.background.bubblePresetId,
          unscaledPaddingX,
          unscaledPaddingY,
          safeWidth,
          safeHeight,
          {
            color: layer.background.color,
            opacity: layer.background.opacity,
            borderRadius: layer.background.borderRadius,
          },
        );
      }
      if (needsCustomBackground && backgroundGeometry && layer.background) {
        const textOnlyCanvas = CanvasDevice.acquire(unscaledOffW, unscaledOffH);
        const textOnlyCtx = textOnlyCanvas.getContext("2d", { alpha: true }) as OffscreenCanvasRenderingContext2D | null;
        if (textOnlyCtx) {
          textOnlyCtx.setTransform(1, 0, 0, 1, 0, 0);
          textOnlyCtx.clearRect(0, 0, unscaledOffW, unscaledOffH);
          const textOnlyConfig = { ...fallbackConfig, panelEnabled: false } as TextEffectConfig;
          const textOnlyScene = textEffectConfigToScene(textOnlyConfig);
          renderTextEffectToCanvas(textOnlyCtx, {
            source: textOnlyScene,
            context: { environment: "editor", time: layer.time ?? 0, width: unscaledOffW, height: unscaledOffH },
          });
          drawCustomBackgroundPanel(
            offCtx,
            textOnlyCanvas,
            unscaledOffW,
            unscaledOffH,
            backgroundGeometry,
            layer.background.color,
            fallbackConfig.panelRadius,
          );
          renderTextUnderline(offCtx, layer, textOnlyConfig);
        } else {
          renderTextEffectToCanvas(offCtx, {
            source: fallbackSceneDoc,
            context: { environment: "editor", time: layer.time ?? 0, width: unscaledOffW, height: unscaledOffH },
          });
          renderTextUnderline(offCtx, layer, fallbackConfig);
        }
        Promise.resolve().then(() => CanvasDevice.release(textOnlyCanvas));
      } else {
        renderTextEffectToCanvas(offCtx, {
          source: fallbackSceneDoc,
          context: { environment: "editor", time: layer.time ?? 0, width: unscaledOffW, height: unscaledOffH },
        });
        renderTextUnderline(offCtx, layer, fallbackConfig);
      }
    }
    // Draw the unscaled offscreen canvas scaled down to the preview resolution.
    // Source rect: full unscaled canvas
    // Dest rect: scaled position and size for preview quality
    ctx.drawImage(
      offscreen,
      0,
      0,
      unscaledOffW,
      unscaledOffH, // source
      -width / 2 - effectPaddingX,
      -height / 2 - effectPaddingY,
      offW,
      offH, // destination
    );
  }

  // Defer canvas release to prevent premature reuse during rapid state transitions
  // Use microtask to ensure GPU has finished compositing
  Promise.resolve().then(() => {
    CanvasDevice.release(offscreen);
  });
}

/**
 * Measure text dimensions (for layout validation).
 */
export function measureText(text: string, fontFamily: string, fontSize: number, fontWeight: string | number, fontStyle: string): { width: number; height: number } {
  // Create temporary canvas for measurement
  const canvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(1, 1) : document.createElement("canvas");

  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) {
    return { width: 0, height: 0 };
  }

  const weight = typeof fontWeight === "number" ? fontWeight : fontWeight === "bold" ? "700" : "400";
  ctx.font = `${fontStyle} ${weight} ${fontSize}px "${fontFamily}"`;

  const metrics = ctx.measureText(text);

  return {
    width: metrics.width,
    height: fontSize * 1.2, // Approximate height
  };
}
