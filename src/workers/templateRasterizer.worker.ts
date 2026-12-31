/**
 * Text Rasterizer Worker
 *
 * Renders text templates and styled text effects entirely off the main thread
 * using OffscreenCanvas. Eliminates the main-thread stalls that caused Program
 * Preview to freeze during animated text playback.
 *
 * Rendering paths handled here:
 *   RENDER_TEMPLATE — renderTextTemplateToCanvas (animated text templates)
 *   RENDER_EFFECT   — renderTextEffectToCanvas   (styled text effects with animations)
 *
 * Plain text (no templateId, no styleId) is NOT routed here — it is static,
 * rasterizes once, and costs <2ms. The main-thread overhead of a Worker
 * round-trip would exceed the savings.
 *
 * Architecture (same for both types):
 *   Main thread          →  Worker
 *   RENDER_* msg         →  render on OffscreenCanvas
 *                              ↓
 *   FRAME_READY msg      ←  transferToImageBitmap()   [zero-copy GPU transfer]
 *
 * The worker is stateless between frames — each message is independent.
 * The LatestTextPreparationScheduler on the main thread enforces
 * at most one active + one pending job, preventing queue buildup.
 *
 * ── Message protocol ─────────────────────────────────────────────────────────
 *
 * Main → Worker:
 *   RENDER_TEMPLATE  { id, artifact, localTime, clipDuration, canvasWidth,
 *                      canvasHeight, controlValues }
 *   RENDER_EFFECT    { id, sceneDocument, time, canvasWidth, canvasHeight }
 *   DISPOSE
 *
 * Worker → Main:
 *   FRAME_READY      { id, bitmap, canvasWidth, canvasHeight }
 *   FRAME_FAILED     { id, error }
 */

import {
  renderTextTemplateToCanvas,
  renderTextEffectToCanvas,
  type TextTemplateArtifact,
  type CaptionCue,
  type CaptionPresetDefinition,
} from "@clypra-studio/engine";
import { renderEditorCaption } from "../core/captions/renderCaption";
import {
  calculateOptimalTemplateLayout,
  measureTemplateContentBounds,
} from "../core/render/templateScale";
import { BUNDLED_FONT_ASSETS } from "../core/fonts/bundledFontAssets";
import { SYSTEM_FONT_NAME_SET, resolveCanonicalFamily } from "../core/fonts/fontRegistry";

const BUNDLED_FONTS = BUNDLED_FONT_ASSETS;

const fontUrlByAlias = new Map<string, string>();
for (const font of BUNDLED_FONTS) {
  for (const alias of font.aliases) {
    fontUrlByAlias.set(alias.toLowerCase(), font.url);
  }
}

const loadedWorkerFonts = new Set<string>();

async function ensureWorkerFontLoaded(fontFamily?: string, fontWeight: string | number = 400): Promise<void> {
  if (!fontFamily) return;
  if (typeof self === "undefined" || !("fonts" in self)) {
    throw new Error(
      `FontResolutionError: Worker FontFaceSet is unavailable for "${fontFamily}"`,
    );
  }
  const canonicalFamily = resolveCanonicalFamily(fontFamily);
  const key = canonicalFamily.trim().toLowerCase();
  if (loadedWorkerFonts.has(key)) return;
  if (SYSTEM_FONT_NAME_SET.has(key)) {
    await (self as any).fonts.load(`normal ${fontWeight} 16px "${canonicalFamily}"`);
    loadedWorkerFonts.add(key);
    return;
  }

  const url =
    fontUrlByAlias.get(key) ||
    fontUrlByAlias.get(key.replace(/\s+variable$/i, ""));
  if (!url) {
    throw new Error(
      `FontResolutionError: Font "${fontFamily}" is not bundled in worker`,
    );
  }

  try {
    const isVariable = /wght/i.test(url);
    const descriptors: FontFaceDescriptors = isVariable
      ? { weight: "100 900", style: "normal" }
      : { weight: "400", style: "normal" };
    const face = new FontFace(canonicalFamily, `url(${url})`, descriptors);
    const loadedFace = await face.load();
    if (loadedFace.status !== "loaded") {
      throw new Error(`FontFace status is ${loadedFace.status}`);
    }
    (self as any).fonts.add(loadedFace);
    await (self as any).fonts.load(`normal ${fontWeight} 16px "${canonicalFamily}"`);
    loadedWorkerFonts.add(key);
  } catch (err) {
    throw new Error(
      `FontResolutionError: Failed to load font "${fontFamily}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

// ─── Message types ────────────────────────────────────────────────────────────

export interface WorkerRenderTemplateMessage {
  type: "RENDER_TEMPLATE";
  id: string;
  artifact: TextTemplateArtifact;
  localTime: number;
  clipDuration: number | undefined;
  layerWidth: number;
  layerHeight: number;
  controlValues: Record<string, unknown>;
  rasterScale?: number;
  phase?: string;
}

export interface WorkerRenderEffectMessage {
  type: "RENDER_EFFECT";
  id: string;
  sceneDocument: Record<string, unknown>;
  time: number;
  evalWidth: number;
  evalHeight: number;
  rasterScale?: number;
  phase?: string;
}

export interface WorkerRenderCaptionMessage {
  type: "RENDER_CAPTION";
  id: string;
  cue: CaptionCue;
  activeWordIndex: number;
  preset: CaptionPresetDefinition;
  canvasWidth: number;
  canvasHeight: number;
  scale?: number;
  rasterScale?: number;
  positionYRatio?: number;
  timeMs?: number;
  fontFamily?: string;
  phase?: string;
}

const MAX_WORKER_RASTER_DIMENSION = 8192;

function resolveWorkerRasterScale(
  requested: number | undefined,
  logicalWidth: number,
  logicalHeight: number,
): number {
  const base =
    typeof requested === "number" && Number.isFinite(requested) && requested > 0
      ? Math.min(4, Math.max(1, requested))
      : 1;
  const maxDim = Math.max(1, logicalWidth, logicalHeight);
  return Math.max(1, Math.min(base, MAX_WORKER_RASTER_DIMENSION / maxDim));
}

export interface WorkerDisposeMessage {
  type: "DISPOSE";
}

export type WorkerInboundMessage =
  | WorkerRenderTemplateMessage
  | WorkerRenderEffectMessage
  | WorkerRenderCaptionMessage
  | WorkerDisposeMessage;

export interface WorkerFrameReadyMessage {
  type: "FRAME_READY";
  id: string;
  bitmap: ImageBitmap;
  offsetX: number;
  offsetY: number;
  croppedWidth: number;
  croppedHeight: number;
  /** How long renderTextTemplateToCanvas / renderTextEffectToCanvas + cropping took inside the worker (ms). */
  workerRasterMs: number;
}

export interface WorkerFrameFailedMessage {
  type: "FRAME_FAILED";
  id: string;
  error: string;
}

export type WorkerOutboundMessage =
  | WorkerFrameReadyMessage
  | WorkerFrameFailedMessage;

// ─── Worker implementation ────────────────────────────────────────────────────

function findVisibleBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  padding = 8,
): { left: number; top: number; width: number; height: number } | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (rgba[rowOffset + x * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const left = Math.max(0, minX - padding);
  const top = Math.max(0, minY - padding);
  const right = Math.min(width - 1, maxX + padding);
  const bottom = Math.min(height - 1, maxY + padding);

  return {
    left,
    top,
    width: right - left + 1,
    height: bottom - top + 1,
  };
}

function createBlankBitmap(): ImageBitmap {
  const blank = new OffscreenCanvas(1, 1);
  const ctx = blank.getContext("2d", { alpha: true });
  ctx?.clearRect(0, 0, 1, 1);
  return blank.transferToImageBitmap();
}

interface VisibleBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

const MAX_WORKER_BOUNDS_CACHE = 64;
const staticBoundsCache = new Map<string, VisibleBounds | null>();

function isArtifactAnimated(
  artifact: TextTemplateArtifact | null | undefined,
): boolean {
  if (!artifact?.document?.nodes) return false;
  return artifact.document.nodes.some((node: any) => {
    const a = node.animation;
    return Boolean(
      a &&
      ((a.in && a.in !== "none") ||
        (a.out && a.out !== "none") ||
        Boolean(a.propertyKeyframes) ||
        Boolean(node.splitAnimator)),
    );
  });
}

async function handleRenderTemplate(
  msg: WorkerRenderTemplateMessage,
): Promise<void> {
  const {
    id,
    artifact,
    localTime,
    clipDuration,
    layerWidth,
    layerHeight,
    controlValues,
  } = msg;

  const logicalWidth = Math.max(1, Math.round(layerWidth));
  const logicalHeight = Math.max(1, Math.round(layerHeight));
  const scale = resolveWorkerRasterScale(
    msg.rasterScale,
    logicalWidth,
    logicalHeight,
  );
  const width = Math.max(1, Math.round(logicalWidth * scale));
  const height = Math.max(1, Math.round(logicalHeight * scale));

  // Ensure all fonts used by text nodes in the template are loaded in worker
  if (artifact?.document?.nodes) {
    const textNodes = artifact.document.nodes.filter(
      (n: any) => n.type === "text",
    );
    await Promise.all(
      textNodes.map((n: any) => {
        const overriddenFont =
          (controlValues && typeof controlValues[`font-${n.id}`] === "string"
            ? (controlValues[`font-${n.id}`] as string)
            : undefined) || n.style?.fontFamily;
        return ensureWorkerFontLoaded(overriddenFont, n.style?.fontWeight ?? 400);
      }),
    );
  }

  const offscreen = new OffscreenCanvas(width, height);
  const ctx = offscreen.getContext("2d", { alpha: true });
  if (!ctx) throw new Error("OffscreenCanvas 2D context not available");

  ctx.clearRect(0, 0, width, height);

  const contentBounds = measureTemplateContentBounds(artifact, controlValues);
  const docWidth = Math.max(
    1,
    Math.round(Number(artifact?.document?.canvas?.width) || 1920),
  );
  const docHeight = Math.max(
    1,
    Math.round(Number(artifact?.document?.canvas?.height) || 1080),
  );

  // If layer is sized to content bounds, render directly into layer dimensions with exact offset translation.
  const isContentBounded =
    logicalWidth < docWidth * 0.85 &&
    logicalHeight < docHeight * 0.85 &&
    contentBounds.width > 0 &&
    contentBounds.height > 0;

  const rasterStart = performance.now();
  let bitmap: ImageBitmap;
  let offsetX = 0;
  let offsetY = 0;
  let croppedWidth = width;
  let croppedHeight = height;

  if (isContentBounded) {
    const contentScale = logicalWidth / Math.max(1, contentBounds.width);
    const uniformWidth = Math.max(1, Math.round(docWidth * contentScale));
    const uniformHeight = Math.max(1, Math.round(docHeight * contentScale));
    const offsetX0 = -Math.round(contentBounds.minX * contentScale);
    const offsetY0 = -Math.round(contentBounds.minY * contentScale);

    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(offsetX0, offsetY0);
    renderTextTemplateToCanvas(ctx, {
      artifact,
      context: {
        environment: "editor",
        time: localTime,
        clipDuration,
        width: uniformWidth,
        height: uniformHeight,
        controlValues,
      },
    });
    ctx.restore();

    bitmap = offscreen.transferToImageBitmap();
  } else {
    const layout = calculateOptimalTemplateLayout(
      artifact,
      logicalWidth,
      logicalHeight,
      controlValues,
    );
    const uniformWidth = layout.uniformWidth;
    const uniformHeight = layout.uniformHeight;
    const offsetX0 = layout.offsetX;
    const offsetY0 = layout.offsetY;

    ctx.save();
    ctx.scale(scale, scale);
    ctx.translate(offsetX0, offsetY0);
    renderTextTemplateToCanvas(ctx, {
      artifact,
      context: {
        environment: "editor",
        time: localTime,
        clipDuration,
        width: uniformWidth,
        height: uniformHeight,
        controlValues,
      },
    });
    ctx.restore();

    const isAnimated = isArtifactAnimated(artifact);
    const staticCacheKey = !isAnimated
      ? `${(artifact as any)?.id ?? id}:${width}x${height}:${JSON.stringify(controlValues)}`
      : null;

    let bounds: VisibleBounds | null = null;
    if (staticCacheKey && staticBoundsCache.has(staticCacheKey)) {
      bounds = staticBoundsCache.get(staticCacheKey) ?? null;
    } else {
      const imgData = ctx.getImageData(0, 0, width, height);
      bounds = findVisibleBounds(imgData.data, width, height, Math.round(8 * scale));
      if (staticCacheKey) {
        if (staticBoundsCache.size >= MAX_WORKER_BOUNDS_CACHE) {
          const oldest = staticBoundsCache.keys().next().value;
          if (oldest) staticBoundsCache.delete(oldest);
        }
        staticBoundsCache.set(staticCacheKey, bounds);
      }
    }

    if (!bounds) {
      bitmap = createBlankBitmap();
    } else {
      // Crop window stays in texture pixels; returned offsetX/offsetY are in
      // logical canvas units so compositor placement matches 1x preview.
      const cropX = bounds.left;
      const cropY = bounds.top;
      offsetX = cropX / scale;
      offsetY = cropY / scale;
      croppedWidth = Math.max(1, bounds.width);
      croppedHeight = Math.max(1, bounds.height);

      const cropped = new OffscreenCanvas(croppedWidth, croppedHeight);
      const croppedCtx = cropped.getContext("2d", { alpha: true });
      if (croppedCtx) {
        croppedCtx.drawImage(
          offscreen,
          cropX,
          cropY,
          croppedWidth,
          croppedHeight,
          0,
          0,
          croppedWidth,
          croppedHeight,
        );
        bitmap = cropped.transferToImageBitmap();
      } else {
        bitmap = offscreen.transferToImageBitmap();
      }
    }
  }

  const workerRasterMs = performance.now() - rasterStart;
  // console.log(`[TextRasterizerWorker] Template frame rendered (id=${id}, time=${localTime.toFixed(3)}s, cropped=${croppedWidth}x${croppedHeight}, offset=(${offsetX},${offsetY}), workerMs=${workerRasterMs.toFixed(2)}ms)`);

  (self as unknown as Worker).postMessage(
    {
      type: "FRAME_READY",
      id,
      bitmap,
      offsetX,
      offsetY,
      croppedWidth,
      croppedHeight,
      workerRasterMs,
    } satisfies WorkerFrameReadyMessage,
    [bitmap],
  );
}

export function computeStaticEffectKey(
  sceneDocument: any,
  width: number,
  height: number,
): string | null {
  const isEffectAnimated = Boolean(
    sceneDocument?.animation &&
    sceneDocument?.animation?.type &&
    sceneDocument?.animation?.type !== "none",
  );
  if (isEffectAnimated) return null;
  const sceneText = sceneDocument?.text;
  const effectId = sceneDocument?.id || "effect";
  return JSON.stringify([
    effectId,
    width,
    height,
    sceneText?.content ?? "",
    sceneText?.fontFamily ?? "",
    sceneText?.fontSize ?? "",
    sceneText?.fontWeight ?? "",
    sceneText?.fontStyle ?? "",
    sceneText?.letterSpacing ?? "",
    sceneText?.lineHeight ?? "",
    sceneText?.textPosX ?? "",
    sceneText?.textPosY ?? "",
    sceneText?.color ?? "",
    sceneDocument?.effectLayers ?? null,
  ]);
}

async function handleRenderEffect(
  msg: WorkerRenderEffectMessage,
): Promise<void> {
  const { id, sceneDocument, time, evalWidth, evalHeight } = msg;

  const logicalWidth = Math.max(1, Math.round(evalWidth));
  const logicalHeight = Math.max(1, Math.round(evalHeight));
  const scale = resolveWorkerRasterScale(
    msg.rasterScale,
    logicalWidth,
    logicalHeight,
  );
  const width = Math.max(1, Math.round(logicalWidth * scale));
  const height = Math.max(1, Math.round(logicalHeight * scale));

  // Ensure font in scene document is loaded in worker
  const sceneText = (sceneDocument as any)?.text;
  if (sceneText?.fontFamily) {
    await ensureWorkerFontLoaded(sceneText.fontFamily);
  }

  const rasterStart = performance.now();
  const evalCanvas = new OffscreenCanvas(width, height);
  const evalCtx = evalCanvas.getContext("2d", { alpha: true });
  if (!evalCtx) throw new Error("OffscreenCanvas 2D context not available");
  evalCtx.clearRect(0, 0, width, height);

  evalCtx.save();
  evalCtx.scale(scale, scale);
  renderTextEffectToCanvas(evalCtx, {
    source: sceneDocument as any,
    context: {
      environment: "editor",
      time,
      width: logicalWidth,
      height: logicalHeight,
    },
  });
  evalCtx.restore();

  const staticEffectKey = computeStaticEffectKey(sceneDocument, width, height);

  let bounds: VisibleBounds | null = null;
  if (staticEffectKey && staticBoundsCache.has(staticEffectKey)) {
    bounds = staticBoundsCache.get(staticEffectKey) ?? null;
  } else {
    const imgData = evalCtx.getImageData(0, 0, width, height);
    bounds = findVisibleBounds(imgData.data, width, height, Math.round(16 * scale));
    if (staticEffectKey) {
      if (staticBoundsCache.size >= MAX_WORKER_BOUNDS_CACHE) {
        const oldest = staticBoundsCache.keys().next().value;
        if (oldest) staticBoundsCache.delete(oldest);
      }
      staticBoundsCache.set(staticEffectKey, bounds);
    }
  }

  let bitmap: ImageBitmap;
  let offsetX = 0;
  let offsetY = 0;
  let croppedWidth = 1;
  let croppedHeight = 1;

  if (!bounds) {
    bitmap = createBlankBitmap();
    offsetX = Math.round(logicalWidth / 2);
    offsetY = Math.round(logicalHeight / 2);
  } else {
    const cropX = bounds.left;
    const cropY = bounds.top;
    offsetX = cropX / scale;
    offsetY = cropY / scale;
    croppedWidth = Math.max(1, bounds.width);
    croppedHeight = Math.max(1, bounds.height);

    const cropped = new OffscreenCanvas(croppedWidth, croppedHeight);
    const croppedCtx = cropped.getContext("2d", { alpha: true });
    if (croppedCtx) {
      croppedCtx.drawImage(
        evalCanvas,
        cropX,
        cropY,
        croppedWidth,
        croppedHeight,
        0,
        0,
        croppedWidth,
        croppedHeight,
      );
      bitmap = cropped.transferToImageBitmap();
    } else {
      bitmap = evalCanvas.transferToImageBitmap();
    }
  }

  const workerRasterMs = performance.now() - rasterStart;
  // console.log(`[TextRasterizerWorker] Effect frame rendered (id=${id}, time=${time.toFixed(3)}s, cropped=${croppedWidth}x${croppedHeight}, offset=(${offsetX},${offsetY}), workerMs=${workerRasterMs.toFixed(2)}ms)`);

  (self as unknown as Worker).postMessage(
    {
      type: "FRAME_READY",
      id,
      bitmap,
      offsetX,
      offsetY,
      croppedWidth,
      croppedHeight,
      workerRasterMs,
    } satisfies WorkerFrameReadyMessage,
    [bitmap],
  );
}

async function handleRenderCaption(
  msg: WorkerRenderCaptionMessage,
): Promise<void> {
  const {
    id,
    cue,
    activeWordIndex,
    preset,
    canvasWidth,
    canvasHeight,
    scale = 1.0,
    positionYRatio = 0.85,
    timeMs,
    fontFamily,
  } = msg;

  // Every worker render must use a registered bundled font. Falling back to a
  // system face would make previews, thumbnails and exports disagree.
  if (fontFamily) {
    await ensureWorkerFontLoaded(fontFamily);
  }

  const rasterStart = performance.now();
  const logicalWidth = Math.max(1, Math.round(canvasWidth));
  const logicalHeight = Math.max(1, Math.round(canvasHeight));
  const rScale = resolveWorkerRasterScale(
    msg.rasterScale,
    logicalWidth,
    logicalHeight,
  );
  const width = Math.max(1, Math.round(logicalWidth * rScale));
  const height = Math.max(1, Math.round(logicalHeight * rScale));

  const offscreen = new OffscreenCanvas(width, height);
  const ctx = offscreen.getContext("2d", { alpha: true });
  if (!ctx) throw new Error("OffscreenCanvas 2D context not available");

  ctx.clearRect(0, 0, width, height);

  ctx.save();
  ctx.scale(rScale, rScale);
  const result = renderEditorCaption(ctx, {
    cue,
    activeWordIndex,
    preset,
    canvasWidth: logicalWidth,
    canvasHeight: logicalHeight,
    scale,
    positionYRatio,
    timeMs,
  });
  ctx.restore();

  const bounds = result.bounds;
  const cropX = Math.max(0, Math.round(bounds.x * rScale));
  const cropY = Math.max(0, Math.round(bounds.y * rScale));
  const croppedWidth = Math.max(1, Math.round(bounds.width * rScale));
  const croppedHeight = Math.max(1, Math.round(bounds.height * rScale));

  let bitmap: ImageBitmap;
  const cropped = new OffscreenCanvas(croppedWidth, croppedHeight);
  const croppedCtx = cropped.getContext("2d", { alpha: true });
  if (croppedCtx) {
    croppedCtx.drawImage(
      offscreen,
      cropX,
      cropY,
      croppedWidth,
      croppedHeight,
      0,
      0,
      croppedWidth,
      croppedHeight,
    );
    bitmap = cropped.transferToImageBitmap();
  } else {
    bitmap = offscreen.transferToImageBitmap();
  }

  const workerRasterMs = performance.now() - rasterStart;

  (self as unknown as Worker).postMessage(
    {
      type: "FRAME_READY",
      id,
      bitmap,
      // canvasWidth/canvasHeight are not part of WorkerFrameReadyMessage;
      // the receiver uses offsetX/offsetY + croppedWidth/croppedHeight instead.
      offsetX: bounds.x,
      offsetY: bounds.y,
      croppedWidth,
      croppedHeight,
      workerRasterMs,
    } satisfies WorkerFrameReadyMessage,
    [bitmap],
  );
}

self.onmessage = async (
  event: MessageEvent<WorkerInboundMessage>,
): Promise<void> => {
  const msg = event.data;

  if (msg.type === "DISPOSE") {
    console.log("[TextRasterizerWorker] Disposing worker");
    self.close();
    return;
  }

  try {
    if (msg.type === "RENDER_TEMPLATE") {
      await handleRenderTemplate(msg);
    } else if (msg.type === "RENDER_EFFECT") {
      await handleRenderEffect(msg);
    } else if (msg.type === "RENDER_CAPTION") {
      await handleRenderCaption(msg);
    }
  } catch (error) {
    console.error(
      `[TextRasterizerWorker] Render failed for ${msg.type} (id=${(msg as { id: string }).id}):`,
      error,
    );
    (self as unknown as Worker).postMessage({
      type: "FRAME_FAILED",
      id: (msg as { id: string }).id,
      error: error instanceof Error ? error.message : String(error),
    } satisfies WorkerFrameFailedMessage);
  }
};
