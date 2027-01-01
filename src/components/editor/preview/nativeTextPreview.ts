import type {
  EvaluatedScene,
  EvaluatedTextLayer,
  EvaluatedMediaLayer,
  EvaluatedDrawingLayer,
} from "@/core/evaluation/types";
import {
  resolveTextTemplateArtifact,
  getCaptionPreset,
} from "@clypra-studio/engine";
import { renderEditorCaption } from "@/core/captions/renderCaption";
import {
  effectBleed,
  measureTextEffectContentBounds,
  resolveTextEffectDefinition,
} from "@/lib/text/textClip";
import {
  getTextRenderMetrics,
  normalizeFontSize,
} from "@/lib/utils/fixedSizing";
import { rasterizeTextLayer } from "@/core/render/textRasterizer";
import { renderDrawingLayerToCanvas } from "@/core/drawing/drawingGeometry";
import { renderShapeLayerToCanvas } from "@/features/motion-graphics/shapeLayer";
import { getFontLoader } from "@/core/fonts/FontLoader";
import { requestPreviewRepaint } from "@/core/preview/previewRepaintCoordinator";
import { type TextRenderTracePhase } from "@/core/render/nativeRasterBridge";
import { observeInteractiveTextRender } from "@/core/interactions/InteractiveTextRenderCoordinator";
import {
  recordBrowserTextRasterCacheHit,
  recordBrowserTextRasterCacheMiss,
  recordDynamicImport,
} from "@/lib/playback/textMetrics";
import { getNativeAnimatedStickerRenderer } from "./nativeStickerPreview";
import { resolveTextPresentationGeometry } from "@/core/render/textPresentationGeometry";
import { blurCanvasInPlace } from "@/core/render/softwareBlur";
import { resolveEffectiveTextBackdrop } from "./nativeVideoPreview";
import { ExportFontResolutionError } from "@/core/fonts/fontErrors";
import { getTextAnimationPreset } from "@/features/text-animations/animationCatalog";
import { isGlyphAnimatedPreset } from "@/core/animation/glyphAnimator";
import { resolveMotionPhaseDurations } from "@/core/animation/motionPresets";
import { dlog } from "@/lib/devLog";
import { resolveCanonicalFamily } from "@/core/fonts/fontRegistry";
import { createKineticBeatTextLayer } from "@/core/render/kineticCaptionBeatLayer";
import { isKineticV1DevEnabled } from "@/features/text-templates/kineticV1DevFlag";
import { resolveKineticBeatLayersAt, kineticSnapshotsBounds, type KineticBeatLayerSnapshot, type RetainedKineticBeatEntry } from "@/core/render/kineticBeatLayers";

const browserKineticCache = new Map<string, RetainedKineticBeatEntry>();
const browserKineticAssets = new Map<string, NativeTextRasterAsset>();
let lastCaptionLayerDiagnosticMs = 0;

// ─── Module-level worker client singleton ────────────────────────────────────
//
// One TemplateRasterizerWorkerClient is shared across all calls to
// rasterizeTextLayerForNative and paintTextLayersToCanvas in this module.
// It is created lazily on first template render and lives for the process
// lifetime — Worker startup cost (~5ms) is paid once, not per session.
//
// NativeRasterBridge owns its own reference and calls dispose() on session
// end. This module-level instance handles the browser (non-Tauri) canvas
// path where no bridge is involved.
let _templateWorkerClient:
  | import("@/core/render/templateRasterizerWorkerClient").TemplateRasterizerWorkerClient
  | null = null;

function getTemplateWorkerClient():
  | import("@/core/render/templateRasterizerWorkerClient").TemplateRasterizerWorkerClient
  | null {
  if (!_templateWorkerClient) {
    // Dynamic import to avoid a circular dependency at module load time.
    // The void-and-assign fires immediately as a module side-effect so the
    // client is ready well before the first actual template render.
    const importStart =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    void import("@/core/render/templateRasterizerWorkerClient").then((mod) => {
      const dur =
        (typeof performance !== "undefined" ? performance.now() : Date.now()) -
        importStart;
      recordDynamicImport("templateRasterizerWorkerClient", dur);
      _templateWorkerClient = new mod.TemplateRasterizerWorkerClient();
    });
    // Null on the very first synchronous call (only). Callers fall through
    // to the main-thread path for that one frame, then use the worker.
    return null;
  }
  return _templateWorkerClient;
}

/** Exported for testing — resets the module-level worker client. */
export function _resetTemplateWorkerClient(): void {
  _templateWorkerClient?.dispose();
  _templateWorkerClient = null;
}

export interface NativeTextRasterAsset {
  assetId: string;
  /**
   * Raw RGBA pixel data.
   *
   * Kept as Uint8ClampedArray throughout the rasterization and scheduling
   * pipeline to avoid the O(W×H) Array.from() copy that occurred on every
   * animated template frame. Converted to number[] only at the Tauri IPC
   * boundary (registerNativeRasterAsset) where the JSON serializer requires
   * a plain array.
   *
   * Consumers that draw via canvas (paintTextLayersToCanvas) use
   * createImageData which accepts Uint8ClampedArray directly — zero copy.
   */
  layerId?: string;
  rgba: Uint8ClampedArray | number[];
  width: number;
  height: number;
  /** Physical pixels per project-space unit for this raster. */
  rasterScale?: number;
  x: number;
  y: number;
  rotation: number;
  opacity: number;
  zIndex: number;
  blendMode: string;
  isText: true;
  /** Whether rasterization timed out waiting for the font and used system fallback. */
  isFallbackFont?: boolean;
  fontResolved?: boolean;
  /** Cropped template textures use absolute project-space placement. */
  positionMode?: "centered" | "absolute";
  /**
   * Point text whose transient raster exceeds a stale authored box. This is
   * distinct from template cropping, which also uses absolute placement.
   */
  expandedPointText?: boolean;
  /** Internal geometry metadata; not part of the native wire snapshot. */
  bleedX?: number;
  bleedY?: number;
  /**
   * Tight non-transparent content bounds in texture coordinates. Raster
   * safety padding remains part of the texture, but is not selectable.
   */
  visualBounds?: { x: number; y: number; width: number; height: number };
  /**
   * True when the raster itself has been cropped to its selectable content.
   * A full-texture alpha rectangle is not a trustworthy selection box for a
   * plain title because it may still include layout slack from point text.
   */
  selectionBoundsTight?: boolean;
  /** Internal timing carried to the WebView painter / font-wait tests; never sent to Native. */
  timing?: {
    phase: TextRenderTracePhase;
    kind: "plain" | "effect" | "template" | "bubble" | "caption";
    rendererPath: "native-raster" | "webview-canvas";
    fontWaitMs: number;
    rasterMs: number;
    readbackMs: number;
    transferMs?: number;
    totalMs: number;
    outputPixels: number;
    operation?: string;
    contentLength?: number;
    lineCount?: number;
    layoutWidth?: number;
    layoutHeight?: number;
  };
}

export function measureVisibleAlphaBounds(
  rgba: Uint8ClampedArray | number[],
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number } {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] === 0) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  // Preserve a valid selectable target for intentionally transparent or
  // not-yet-populated rasters rather than creating a zero-sized overlay.
  if (maxX < minX || maxY < minY) return { x: 0, y: 0, width, height };
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

/**
 * Presentation geometry shared with selection/hit-testing consumers. Unlike a
 * clip transform, these bounds describe the exact quad painted by a renderer
 * after point-text expansion, raster bleed, and display scaling.
 */
export interface TextVisualSnapshot {
  x: number;
  y: number;
  displayWidth: number;
  displayHeight: number;
  /** Canvas-space pivot used by the canvas renderer for this texture. */
  pivotX: number;
  pivotY: number;
  /** Whether this geometry is known to exclude point-text layout slack. */
  selectionBoundsTight: boolean;
}

/**
 * Browser program-preview bridge for text layers. Desktop uses the native
 * compositor, while localhost/browser preview still needs a real paint path.
 * It intentionally reuses rasterizeTextLayerForNative, so template/effect
 * semantics remain package-owned and only final bitmap placement lives here.
 */
const browserImageCache = new Map<string, HTMLImageElement>();
const browserTextVisualSnapshotsByLayerId = new Map<
  string,
  TextVisualSnapshot
>();
const browserTextVisualSnapshotListenersByLayerId = new Map<
  string,
  Set<() => void>
>();

function setBrowserTextVisualSnapshot(
  layerId: string,
  snapshot: TextVisualSnapshot,
): void {
  const previous = browserTextVisualSnapshotsByLayerId.get(layerId);
  browserTextVisualSnapshotsByLayerId.set(layerId, snapshot);
  if (
    previous?.x === snapshot.x &&
    previous.y === snapshot.y &&
    previous.displayWidth === snapshot.displayWidth &&
    previous.displayHeight === snapshot.displayHeight &&
    previous.pivotX === snapshot.pivotX &&
    previous.pivotY === snapshot.pivotY &&
    previous.selectionBoundsTight === snapshot.selectionBoundsTight
  ) {
    return;
  }
  browserTextVisualSnapshotListenersByLayerId
    .get(layerId)
    ?.forEach((listener) => listener());
}

/**
 * Returns the most recent visual bounds painted by the DOM/canvas presenter.
 * The native presenter exposes the equivalent snapshot through
 * NativeRasterBridge; callers must treat either source as optional.
 */
export function getBrowserTextVisualSnapshot(
  layerId: string,
): TextVisualSnapshot | undefined {
  return browserTextVisualSnapshotsByLayerId.get(layerId);
}

/** Subscribe to one browser-painted layer's visual-geometry changes. */
export function subscribeToBrowserTextVisualSnapshot(
  layerId: string,
  listener: () => void,
): () => void {
  let listeners = browserTextVisualSnapshotListenersByLayerId.get(layerId);
  if (!listeners) {
    listeners = new Set();
    browserTextVisualSnapshotListenersByLayerId.set(layerId, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners?.delete(listener);
    if (listeners?.size === 0) {
      browserTextVisualSnapshotListenersByLayerId.delete(layerId);
    }
  };
}

/** Exported for testing only. */
export function _clearBrowserImageCache(): void {
  browserImageCache.clear();
}

export interface CanvasPaintDiagnostics {
  submittedLayerIds: string[];
  cacheByLayerId: Record<string, "hit" | "miss" | "fallback">;
}

export interface CanvasPaintOptions {
  shouldPaint?: () => boolean;
  /** Keep the already-rendered native video/base pixels under the overlays. */
  preserveExistingPixels?: boolean;
}

export async function paintCanvasLayersToCanvas(
  canvas: HTMLCanvasElement,
  scene: EvaluatedScene,
  phase: TextRenderTracePhase = "visible-playback",
  options: CanvasPaintOptions = {},
): Promise<CanvasPaintDiagnostics> {
  const diagnostics: CanvasPaintDiagnostics = {
    submittedLayerIds: [],
    cacheByLayerId: {},
  };
  const ctx = canvas.getContext("2d");
  if (!ctx) return diagnostics;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!options.preserveExistingPixels) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  const bg = scene.metadata.canvasBackground;
  if (
    !options.preserveExistingPixels &&
    bg &&
    bg.type === "solid" &&
    bg.color &&
    !bg.isTransparent
  ) {
    ctx.fillStyle = bg.color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  const textLayers = scene.visualLayers.filter(
    (layer): layer is EvaluatedTextLayer =>
      layer.layerType === "text" && layer.opacity > 0,
  );
  const mediaLayers = scene.visualLayers.filter(
    (layer): layer is EvaluatedMediaLayer =>
      layer.layerType === "media" &&
      layer.opacity > 0 &&
      layer.mediaType !== "video" &&
      (layer.mediaType === "image" ||
        layer.clipKind === "sticker" ||
        Boolean(layer.stickerFormat) ||
        Boolean(layer.stickerSourceId)),
  );
  const drawingLayers = scene.visualLayers.filter(
    (layer): layer is EvaluatedDrawingLayer =>
      layer.layerType === "drawing" && layer.opacity > 0,
  );

  const activeLayerIds = new Set(textLayers.map((layer) => layer.layerId));
  for (const layerId of browserTextAssetByLayerId.keys()) {
    if (!activeLayerIds.has(layerId)) {
      browserTextAssetByLayerId.delete(layerId);
      browserTextAssetKeyByLayerId.delete(layerId);
      browserTextLayoutKeyByLayerId.delete(layerId);
      if (browserTextVisualSnapshotsByLayerId.delete(layerId)) {
        browserTextVisualSnapshotListenersByLayerId
          .get(layerId)
          ?.forEach((listener) => listener());
      }
    }
  }

  const textResultsByLayerId = new Map<string, NativeTextRasterAsset>();
  const projectWidth = Math.max(1, scene.metadata.canvasWidth || canvas.width || 1920);
  const projectHeight = Math.max(1, scene.metadata.canvasHeight || canvas.height || 1080);
  const kineticSnapshotsByLayerId = new Map<string, KineticBeatLayerSnapshot[]>();
  const kineticLayerIds = new Set<string>();
  {
    for (const layer of textLayers) {
      const plan = (layer as EvaluatedTextLayer & { resolvedChoreography?: import("@clypra-studio/engine").ResolvedChoreographyPlan }).resolvedChoreography;
      if (!plan?.beats?.length || (!isKineticV1DevEnabled() && layer.textRole !== "caption")) continue;
      kineticLayerIds.add(layer.layerId);
      const result = await resolveKineticBeatLayersAt({
        plan,
        tTicks: Math.max(0, Math.round(((layer.time ?? 0) - (layer.clipStartTime ?? 0)) * 1_000_000)),
        fps: plan.fps || 30,
        outputWidthPx: projectWidth,
        outputHeightPx: projectHeight,
        hasBakedMatte: false,
        cache: browserKineticCache,
        rasterizeBeat: async (beat, spec) => {
          const beatLayer = createKineticBeatTextLayer(
            layer, beat, projectWidth, projectHeight, spec.padPx,
          );
          const asset = await rasterizeTextLayerForNative(beatLayer, {
            phase,
            rendererPath: "webview-canvas",
            deferTelemetry: true,
          });
          browserKineticAssets.set(spec.cacheKey, asset);
          return { assetId: spec.cacheKey, widthPx: asset.width, heightPx: asset.height, padPx: spec.padPx };
        },
      });
      kineticSnapshotsByLayerId.set(layer.layerId, result.snapshots);
      const bounds = kineticSnapshotsBounds(result.snapshots, projectWidth, projectHeight);
      if (bounds) {
        setBrowserTextVisualSnapshot(layer.layerId, {
          x: bounds.x,
          y: bounds.y,
          displayWidth: bounds.width,
          displayHeight: bounds.height,
          pivotX: bounds.x + bounds.width / 2,
          pivotY: bounds.y + bounds.height / 2,
          selectionBoundsTight: true,
        });
      }
      dlog.info("text", "kinetic.retained.dispatch", {
        layerId: layer.layerId,
        beatsVisible: result.snapshots.length,
        reRasterCount: result.reRasterCount,
        cacheHitCount: result.cacheHitCount,
        rasterScale: 1,
        path: "retained",
        rendererPath: "webview-canvas",
      });
    }
  }

  if (import.meta.env.DEV) {
    const now = performance.now();
    if (now - lastCaptionLayerDiagnosticMs >= 750) {
      lastCaptionLayerDiagnosticMs = now;
      const visibleLayers = textLayers.flatMap((layer) => {
        const beats = kineticSnapshotsByLayerId.get(layer.layerId) ?? [];
        if (kineticLayerIds.has(layer.layerId) && !beats.length) return [];
        const source = kineticLayerIds.has(layer.layerId) ? "kinetic-beat" as const :
          layer.clipKind === "text-template" || Boolean(layer.templateId) ? "template" as const : "caption-flat" as const;
        const common = { cueId: layer.captionCue?.id ?? null, groupId: layer.captionGroupId ?? null };
        return beats.length
          ? beats.map((beat) => ({ ...common, source, beatId: beat.beatId }))
          : [{ ...common, source }];
      });
      dlog.info("text", "caption.visible_layers", { time: textLayers[0]?.time ?? null, layers: visibleLayers });
    }
  }

  const rasterResults = await Promise.allSettled(
    textLayers.filter((layer) => !kineticLayerIds.has(layer.layerId)).map(async (layer) => {
      const rasterKey = `${buildNativeTextRasterKey(layer)}:web-rs2`;
      const layoutKey = buildNativeTextLayoutKey(layer);
      const previous = browserTextAssetByLayerId.get(layer.layerId);
      if (
        previous &&
        browserTextAssetKeyByLayerId.get(layer.layerId) !== rasterKey &&
        browserTextLayoutKeyByLayerId.get(layer.layerId) === layoutKey
      ) {
        const recolored = recolorPlainTextAsset(previous, layer.color, layer);
        if (recolored) {
          browserTextAssetByLayerId.set(layer.layerId, recolored);
          browserTextAssetKeyByLayerId.set(layer.layerId, rasterKey);
          return { layer, asset: recolored };
        }
      }
      let rasterPromise = browserTextRasterCache.get(rasterKey);
      if (!rasterPromise) {
        diagnostics.cacheByLayerId[layer.layerId] = "miss";
        recordBrowserTextRasterCacheMiss();
        rasterPromise = rasterizeTextLayerForNative(layer, {
          phase,
          rendererPath: "webview-canvas",
          deferTelemetry: true,
          rasterScale: 2,
        });
        browserTextRasterCache.set(rasterKey, rasterPromise);
        while (browserTextRasterCache.size > MAX_BROWSER_TEXT_RASTER_ENTRIES) {
          const oldestKey = browserTextRasterCache.keys().next().value as
            | string
            | undefined;
          if (!oldestKey) break;
          browserTextRasterCache.delete(oldestKey);
        }
        void rasterPromise.catch(() => {
          if (browserTextRasterCache.get(rasterKey) === rasterPromise)
            browserTextRasterCache.delete(rasterKey);
        });
        void rasterPromise.then((asset) => {
          if (asset.isFallbackFont) {
            if (layer.fontFamily) {
              const fontDesc = {
                family: layer.fontFamily,
                weight: layer.fontWeight,
                style: layer.fontStyle,
              };
              void getFontLoader()
                .ensureFont(fontDesc)
                .finally(() => {
                  if (browserTextRasterCache.get(rasterKey) === rasterPromise) {
                    browserTextRasterCache.delete(rasterKey);
                  }
                  browserTextAssetByLayerId.delete(layer.layerId);
                  browserTextAssetKeyByLayerId.delete(layer.layerId);
                  browserTextLayoutKeyByLayerId.delete(layer.layerId);
                });
            } else {
              if (browserTextRasterCache.get(rasterKey) === rasterPromise) {
                browserTextRasterCache.delete(rasterKey);
              }
            }
          }
        });
      } else {
        diagnostics.cacheByLayerId[layer.layerId] = "hit";
        recordBrowserTextRasterCacheHit();
      }

      if (
        phase === "visible-playback" &&
        previous &&
        browserTextAssetKeyByLayerId.get(layer.layerId) !== rasterKey
      ) {
        // A WebView playback frame is also latest-value work. Keep painting
        // the last complete bitmap while a changed font/content/layout is
        // rasterized, instead of blocking the visible loop on Canvas/font
        // work. Paused/interactive renders remain strict below.
        void rasterPromise
          .then((asset) => {
            browserTextAssetByLayerId.set(layer.layerId, asset);
            browserTextAssetKeyByLayerId.set(layer.layerId, rasterKey);
            requestPreviewRepaint();
          })
          .catch(async (error) => {
            try {
              diagnostics.cacheByLayerId[layer.layerId] = "fallback";
              const fallbackLayer = createCanvasTextFallbackLayer(layer);
              const fallbackKey = `${buildNativeTextRasterKey(fallbackLayer)}:web-rs2`;
              let fallbackPromise = browserTextRasterCache.get(fallbackKey);
              if (!fallbackPromise) {
                fallbackPromise = rasterizeTextLayerForNative(fallbackLayer, {
                  phase,
                  rendererPath: "webview-canvas",
                  deferTelemetry: true,
                  rasterScale: 2,
                });
                browserTextRasterCache.set(fallbackKey, fallbackPromise);
              }
              const fallbackAsset = await fallbackPromise;
              browserTextAssetByLayerId.set(layer.layerId, fallbackAsset);
              browserTextAssetKeyByLayerId.set(layer.layerId, fallbackKey);
              dlog.warn("text", "browser-text-raster-fallback", {
                layerId: layer.layerId,
                phase,
                error: error instanceof Error ? error.message : String(error),
              });
              requestPreviewRepaint();
            } catch {
              // The visible previous bitmap remains the safest result when
              // both the styled and plain fallback rasterizers fail.
            }
          });
        return { layer, asset: previous };
      }
      try {
        const asset = await rasterPromise;
        browserTextAssetByLayerId.set(layer.layerId, asset);
        browserTextAssetKeyByLayerId.set(layer.layerId, rasterKey);
        browserTextLayoutKeyByLayerId.set(layer.layerId, layoutKey);
        // Do NOT call requestPreviewRepaint() here: we are currently inside
        // paintCanvasLayersToCanvas and about to paint `asset` immediately below.
        // Calling requestPreviewRepaint() increments the global invalidation
        // generation, causing `options.shouldPaint()` on the very next check to
        // return false and aborting every single canvas paint in an infinite loop.
        return { layer, asset };
      } catch (error) {
        diagnostics.cacheByLayerId[layer.layerId] = "fallback";
        const fallbackLayer = createCanvasTextFallbackLayer(layer);
        const fallbackKey = `${buildNativeTextRasterKey(fallbackLayer)}:web-rs2`;
        let fallbackPromise = browserTextRasterCache.get(fallbackKey);
        if (!fallbackPromise) {
          fallbackPromise = rasterizeCanvasTextWithFallback(
            fallbackLayer,
            phase,
          ).then((result) => result.asset);
          browserTextRasterCache.set(fallbackKey, fallbackPromise);
        }
        const fallbackAsset = await fallbackPromise;
        browserTextAssetByLayerId.set(layer.layerId, fallbackAsset);
        // Keep the styled key retryable so a recovered catalog can restore the
        // authored effect instead of permanently downgrading this layer.
        browserTextAssetKeyByLayerId.set(layer.layerId, fallbackKey);
        browserTextLayoutKeyByLayerId.set(layer.layerId, layoutKey);
        dlog.warn("text", "browser-text-raster-fallback", {
          layerId: layer.layerId,
          phase,
          error: error instanceof Error ? error.message : String(error),
        });
        return { layer, asset: fallbackAsset };
      }
    }),
  );

  for (const result of rasterResults) {
    if (result.status === "fulfilled") {
      textResultsByLayerId.set(result.value.layer.layerId, result.value.asset);
    } else {
      console.error(
        "[browser-preview] text-layer-raster-failed",
        result.reason,
      );
    }
  }

  if (options.shouldPaint && !options.shouldPaint()) return diagnostics;

  const allVisibleLayers = [...textLayers, ...mediaLayers, ...drawingLayers].sort(
    (a, b) => a.zIndex - b.zIndex,
  );
  const effectiveBackdrop = resolveEffectiveTextBackdrop(textLayers);
  let backdropDimDrawn = false;

  const canvasScaleX = canvas.width > 0 ? canvas.width / projectWidth : 1;
  const canvasScaleY = canvas.height > 0 ? canvas.height / projectHeight : 1;

  // Map project-space coordinates (e.g. 1920x1080) cleanly onto the backing
  // canvas pixels (which may be physical display pixels or a 540p/720p scrub
  // readback target) so text, stickers, and drawings align 1:1 with both the
  // native GPU frame and the DOM transform selection box.
  ctx.setTransform(canvasScaleX, 0, 0, canvasScaleY, 0, 0);

  try {
    for (const layer of allVisibleLayers) {
      if (options.shouldPaint && !options.shouldPaint()) return diagnostics;

      if (
        effectiveBackdrop &&
        effectiveBackdrop.dim > 0 &&
        !backdropDimDrawn &&
        (layer.zIndex ?? 0) >= effectiveBackdrop.minTextZ &&
        layer.layerType === "text"
      ) {
        backdropDimDrawn = true;
        ctx.save();
        ctx.fillStyle = `rgba(0, 0, 0, ${effectiveBackdrop.dim})`;
        ctx.fillRect(0, 0, projectWidth, projectHeight);
        ctx.restore();
      }

    if (layer.layerType === "drawing" && layer.shapeSpec) {
      renderShapeLayerToCanvas(
        ctx,
        layer.shapeSpec,
        layer.x,
        layer.y,
        layer.width,
        layer.height,
        layer.rotation,
        layer.opacity,
      );
      diagnostics.submittedLayerIds.push(layer.layerId);
      continue;
    }

    if (layer.layerType === "drawing") {
      renderDrawingLayerToCanvas(
        ctx,
        layer.strokes,
        layer.x,
        layer.y,
        layer.width,
        layer.height,
        layer.rotation,
        layer.opacity,
      );
      diagnostics.submittedLayerIds.push(layer.layerId);
      continue;
    }

    if (layer.layerType === "text") {
      const kineticSnapshots = kineticSnapshotsByLayerId.get(layer.layerId);
      if (kineticSnapshots) {
        for (const snap of kineticSnapshots) {
          const asset = browserKineticAssets.get(snap.cacheKey);
          if (!asset) continue;
          const bitmap = getBrowserTextBitmap(asset);
          if (!bitmap) continue;
          const w = (snap.widthPx / projectWidth) * projectWidth * snap.transform.scaleX;
          const h = (snap.heightPx / projectHeight) * projectHeight * snap.transform.scaleY;
          const x = snap.transform.translateX * projectWidth - w / 2;
          const y = snap.transform.translateY * projectHeight - h / 2;
          ctx.save();
          ctx.globalAlpha = layer.opacity * snap.opacity;
          ctx.translate(x + w / 2, y + h / 2);
          ctx.rotate((snap.transform.rotateDeg * Math.PI) / 180);
          if (snap.blurRadiusPx > 0.25) ctx.filter = `blur(${snap.blurRadiusPx}px)`;
          ctx.drawImage(bitmap.source, -w / 2, -h / 2, w, h);
          ctx.restore();
        }
        diagnostics.submittedLayerIds.push(layer.layerId);
        diagnostics.cacheByLayerId[layer.layerId] = kineticSnapshots.every((snap) => snap.cacheStatus === "hit") ? "hit" : "miss";
        continue;
      }
      const asset = textResultsByLayerId.get(layer.layerId);
      if (!asset) continue;
      const bitmap = getBrowserTextBitmap(asset);
      if (!bitmap) continue;
      const transferMs = bitmap.transferMs;
      const paintStartedAt = performance.now();
      ctx.save();
      ctx.globalAlpha = layer.opacity;
      if (layer.blendMode && layer.blendMode !== "normal") {
        ctx.globalCompositeOperation =
          layer.blendMode === "add"
            ? "lighter"
            : layer.blendMode === "subtract"
              ? "difference"
              : (layer.blendMode as GlobalCompositeOperation);
      }
      const isAbsolute = asset.positionMode === "absolute";
      // When positionMode is "absolute", rasterizeTextLayerForNative has already
      // baked the correct canvas coordinates (accounting for bleed and crop
      // offsets) into asset.x / asset.y. Use them directly — do NOT re-apply
      // bleedX/bleedY here, which would double-count the offset (CLY-BUG-006).
      const posX = isAbsolute ? asset.x : layer.x;
      const posY = isAbsolute ? asset.y : layer.y;
      const assetWidth = asset.width / (asset.rasterScale ?? 1);
      const assetHeight = asset.height / (asset.rasterScale ?? 1);
      const isRichText = Boolean(layer.textRuns && layer.textRuns.length > 0);
      const centerX = isAbsolute
        ? isRichText
          ? layer.x + layer.width / 2
          : posX + assetWidth / 2
        : layer.x + layer.width / 2;
      const centerY = isAbsolute
        ? isRichText
          ? layer.y + layer.height / 2
          : posY + assetHeight / 2
        : layer.y + layer.height / 2;
      const isTemplate =
        !layer.captionCue &&
        (layer.clipKind === "text-template" || Boolean(layer.templateId));
      const isCaption = Boolean(layer.captionCue);
      const isContentBoundedTemplate =
        isTemplate && !asset.bleedX && !asset.bleedY;
      const baseW = isContentBoundedTemplate
        ? (layer as { baseWidth?: number }).baseWidth || assetWidth
        : isRichText
          ? assetWidth
        : (layer as { baseWidth?: number }).baseWidth ?? layer.width;
      const baseH = isContentBoundedTemplate
        ? (layer as { baseHeight?: number }).baseHeight || assetHeight
        : isRichText
          ? assetHeight
        : (layer as { baseHeight?: number }).baseHeight ?? layer.height;
      const scaleX = baseW > 0 ? layer.width / baseW : 1;
      const scaleY = baseH > 0 ? layer.height / baseH : 1;
      const assetX = isCaption && isAbsolute
        ? layer.x + (asset.bleedX ?? asset.x - layer.x) * scaleX
        : centerX - (assetWidth * scaleX) / 2;
      const assetY = isCaption && isAbsolute
        ? layer.y + (asset.bleedY ?? asset.y - layer.y) * scaleY
        : centerY - (assetHeight * scaleY) / 2;
      const presentation = resolveTextPresentationGeometry(
        {
          x: layer.x,
          y: layer.y,
          width: layer.width,
          height: layer.height,
          rotation: layer.rotation,
        },
        {
          x: assetX,
          y: assetY,
          width: assetWidth * scaleX,
          height: assetHeight * scaleY,
        },
      );
      ctx.translate(presentation.pivotX, presentation.pivotY);
      ctx.rotate((layer.rotation * Math.PI) / 180);
      setBrowserTextVisualSnapshot(layer.layerId, {
        x: presentation.layout.x,
        y: presentation.layout.y,
        displayWidth: presentation.layout.width,
        displayHeight: presentation.layout.height,
        pivotX: presentation.pivotX,
        pivotY: presentation.pivotY,
        selectionBoundsTight: false,
      });
      const clipBlur =
        typeof layer.blur === "number" && layer.blur > 0 ? layer.blur : 0;
      if (clipBlur > 0.25 && typeof document !== "undefined") {
        const pad = Math.ceil(clipBlur * 2);
        const scratchW = Math.max(1, Math.ceil(presentation.drawWidth + pad * 2));
        const scratchH = Math.max(1, Math.ceil(presentation.drawHeight + pad * 2));
        const scratch = document.createElement("canvas");
        scratch.width = scratchW;
        scratch.height = scratchH;
        const sCtx = scratch.getContext("2d");
        if (sCtx) {
          sCtx.drawImage(
            bitmap.source,
            pad,
            pad,
            presentation.drawWidth,
            presentation.drawHeight,
          );
          blurCanvasInPlace(sCtx, scratchW, scratchH, clipBlur);
          ctx.drawImage(
            scratch,
            presentation.drawX - presentation.pivotX - pad,
            presentation.drawY - presentation.pivotY - pad,
            scratchW,
            scratchH,
          );
        } else {
          ctx.drawImage(
            bitmap.source,
            presentation.drawX - presentation.pivotX,
            presentation.drawY - presentation.pivotY,
            presentation.drawWidth,
            presentation.drawHeight,
          );
        }
      } else {
        ctx.drawImage(
          bitmap.source,
          presentation.drawX - presentation.pivotX,
          presentation.drawY - presentation.pivotY,
          presentation.drawWidth,
          presentation.drawHeight,
        );
      }
      ctx.restore();
      diagnostics.submittedLayerIds.push(layer.layerId);
    } else if (layer.layerType === "media") {
      const mediaLayer = layer as EvaluatedMediaLayer;
      const isSticker =
        mediaLayer.clipKind === "sticker" ||
        mediaLayer.stickerFormat === "lottie" ||
        Boolean(mediaLayer.stickerSourceId);

      if (isSticker) {
        try {
          const renderer = getNativeAnimatedStickerRenderer();
          await renderer.render(
            mediaLayer,
            phase === "visible-playback"
              ? "visible-playback"
              : "interactive-preview",
          );
          const stickerCanvas = renderer.getCanvas(mediaLayer.layerId);
          if (
            stickerCanvas &&
            stickerCanvas.width > 0 &&
            stickerCanvas.height > 0
          ) {
            ctx.save();
            ctx.globalAlpha = mediaLayer.opacity;
            if (mediaLayer.blendMode && mediaLayer.blendMode !== "normal") {
              ctx.globalCompositeOperation =
                mediaLayer.blendMode === "add"
                  ? "lighter"
                  : mediaLayer.blendMode === "subtract"
                    ? "difference"
                    : (mediaLayer.blendMode as GlobalCompositeOperation);
            }
            const centerX = mediaLayer.x + mediaLayer.width / 2;
            const centerY = mediaLayer.y + mediaLayer.height / 2;
            ctx.translate(centerX, centerY);
            ctx.rotate((mediaLayer.rotation * Math.PI) / 180);
            ctx.drawImage(
              stickerCanvas,
              -mediaLayer.width / 2,
              -mediaLayer.height / 2,
              mediaLayer.width,
              mediaLayer.height,
            );
            ctx.restore();
            diagnostics.submittedLayerIds.push(mediaLayer.layerId);
            continue;
          }
        } catch (err) {
          console.warn("[browser-preview] sticker-render-failed", err);
        }
      }

      const src = mediaLayer.sourcePath || (mediaLayer as any).stickerImagePath;
      if (
        src &&
        typeof Image !== "undefined" &&
        mediaLayer.mediaType !== "video"
      ) {
        let img = browserImageCache.get(src);
        if (!img) {
          img = new Image();
          img.src = src;
          browserImageCache.set(src, img);
        }
        if (!img.complete) {
          await new Promise<void>((resolve) => {
            if (img!.complete) {
              resolve();
              return;
            }
            const onLoad = () => {
              img!.removeEventListener("load", onLoad);
              img!.removeEventListener("error", onError);
              resolve();
            };
            const onError = () => {
              img!.removeEventListener("load", onLoad);
              img!.removeEventListener("error", onError);
              resolve();
            };
            img!.addEventListener("load", onLoad);
            img!.addEventListener("error", onError);
            setTimeout(resolve, 50);
          });
        }
        if (img.complete && (img.naturalWidth > 0 || img.width > 0)) {
          ctx.save();
          ctx.globalAlpha = mediaLayer.opacity;
          if (mediaLayer.blendMode && mediaLayer.blendMode !== "normal") {
            ctx.globalCompositeOperation =
              mediaLayer.blendMode === "add"
                ? "lighter"
                : mediaLayer.blendMode === "subtract"
                  ? "difference"
                  : (mediaLayer.blendMode as GlobalCompositeOperation);
          }
          const centerX = mediaLayer.x + mediaLayer.width / 2;
          const centerY = mediaLayer.y + mediaLayer.height / 2;
          ctx.translate(centerX, centerY);
          ctx.rotate((mediaLayer.rotation * Math.PI) / 180);
          ctx.drawImage(
            img,
            -mediaLayer.width / 2,
            -mediaLayer.height / 2,
            mediaLayer.width,
            mediaLayer.height,
          );
          ctx.restore();
          diagnostics.submittedLayerIds.push(mediaLayer.layerId);
        }
      }
      }
    }
  } finally {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  return diagnostics;
}

/** Compatibility alias for callers and export parity tests. */
export const paintTextLayersToCanvas = paintCanvasLayersToCanvas;

const MAX_BROWSER_TEXT_RASTER_ENTRIES = 96;
const browserTextRasterCache = new Map<
  string,
  Promise<NativeTextRasterAsset>
>();

/** Exported for testing only. */
export function _clearBrowserTextRasterCache(): void {
  browserTextRasterCache.clear();
  browserTextAssetByLayerId.clear();
  browserTextAssetKeyByLayerId.clear();
  browserTextLayoutKeyByLayerId.clear();
  browserTextVisualSnapshotsByLayerId.clear();
  browserTextVisualSnapshotListenersByLayerId.clear();
}

/** Exported for testing only. */
export function _getBrowserTextRasterPromise(
  key: string,
): Promise<NativeTextRasterAsset> | undefined {
  return browserTextRasterCache.get(key);
}

/** Exported for testing only — seeds the raster cache with a pre-built asset. */
export function _seedBrowserTextRasterCache(
  key: string,
  asset: NativeTextRasterAsset,
): void {
  browserTextRasterCache.set(key, Promise.resolve(asset));
}
const browserTextAssetByLayerId = new Map<string, NativeTextRasterAsset>();
const browserTextAssetKeyByLayerId = new Map<string, string>();
const browserTextLayoutKeyByLayerId = new Map<string, string>();
const browserTextBitmapCache = new Map<
  string,
  {
    source: CanvasImageSource;
    transferMs: number;
  }
>();

/** Keep newly-added text visible if its package-backed style raster is unavailable. */
export function createCanvasTextFallbackLayer(
  layer: EvaluatedTextLayer,
): EvaluatedTextLayer {
  return {
    ...layer,
    clipKind: "text",
    styleId: undefined,
    styleVersion: undefined,
    styleRevisionId: undefined,
    styleContentHash: undefined,
    styleSnapshot: undefined,
    styleDefinition: undefined,
    parameterOverrides: undefined,
    templateId: undefined,
    templateRevisionId: undefined,
    templateContentHash: undefined,
    templateSnapshot: undefined,
    templateControlValues: undefined,
    templateDependencySnapshot: undefined,
    templateDependencies: undefined,
    captionCue: undefined,
    captionPreset: undefined,
    activeWordIndex: undefined,
    captionTimeMs: undefined,
    background: undefined,
    stroke: undefined,
    shadow: undefined,
  };
}

export async function rasterizeCanvasTextWithFallback(
  layer: EvaluatedTextLayer,
  phase: TextRenderTracePhase,
  rasterize: typeof rasterizeTextLayerForNative = rasterizeTextLayerForNative,
): Promise<{
  asset: NativeTextRasterAsset;
  usedFallback: boolean;
  originalError?: unknown;
}> {
  try {
    return {
      asset: await rasterize(layer, {
        phase,
        rendererPath: "webview-canvas",
        deferTelemetry: true,
        rasterScale: 2,
      }),
      usedFallback: false,
    };
  } catch (originalError) {
    const fallbackLayer = createCanvasTextFallbackLayer(layer);
    return {
      asset: await rasterize(fallbackLayer, {
        phase,
        rendererPath: "webview-canvas",
        deferTelemetry: true,
        rasterScale: 2,
      }),
      usedFallback: true,
      originalError,
    };
  }
}

function getBrowserTextBitmap(
  asset: NativeTextRasterAsset,
): { source: CanvasImageSource; transferMs: number } | null {
  const cached = browserTextBitmapCache.get(asset.assetId);
  if (cached) return { ...cached, transferMs: 0 };
  const bitmapCanvas =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(asset.width, asset.height)
      : typeof document !== "undefined"
        ? document.createElement("canvas")
        : null;
  if (!bitmapCanvas) return null;
  bitmapCanvas.width = asset.width;
  bitmapCanvas.height = asset.height;
  const bitmapContext = (bitmapCanvas as any).getContext("2d") as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
  if (!bitmapContext) return null;
  const transferStartedAt = performance.now();
  const image = bitmapContext.createImageData(asset.width, asset.height);
  image.data.set(asset.rgba);
  bitmapContext.putImageData(image, 0, 0);
  const value = {
    source: bitmapCanvas as unknown as CanvasImageSource,
    transferMs: performance.now() - transferStartedAt,
  };
  browserTextBitmapCache.set(asset.assetId, value);
  while (browserTextBitmapCache.size > MAX_BROWSER_TEXT_RASTER_ENTRIES) {
    const oldest = browserTextBitmapCache.keys().next().value as
      | string
      | undefined;
    if (!oldest) break;
    browserTextBitmapCache.delete(oldest);
  }
  return value;
}

/**
 * Preview rendering is a real-time stream. Font discovery is a preparation
 * concern and must never hold the frame scheduler indefinitely (particularly
 * for a catalog font that is unavailable offline). The renderer still uses
 * the requested family when the promise completes, but a frame may proceed
 * with the browser's deterministic font fallback after this deadline.
 */
async function boundedPreviewWait<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T | undefined> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timeoutId = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

function hashTextRasterKey(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const objectKeyCache = new WeakMap<object, string>();
function getObjectKey(obj: unknown): string | undefined {
  if (obj === null || obj === undefined) return undefined;
  if (typeof obj !== "object") return String(obj);
  let key = objectKeyCache.get(obj);
  if (!key) {
    key = JSON.stringify(obj);
    objectKeyCache.set(obj, key);
  }
  return key;
}

function getStyleRasterIdentity(layer: EvaluatedTextLayer): string | undefined {
  const definition = layer.styleDefinition as
    | (Record<string, unknown> & {
        revisionId?: string;
        contentHash?: string;
        version?: number;
        revision?: { revisionId?: string; contentHash?: string };
      })
    | undefined;
  if (!definition) return undefined;

  // Evaluating a timeline scene creates a small wrapper object for a style on
  // every frame. Serializing that complete definition here made the cache-key
  // path scale with the entire effect graph and could consume the playback
  // budget. Published effects already have stable revision/content identity;
  // retain a serialized fallback only for legacy definitions without one.
  const revisionId =
    layer.styleRevisionId ??
    definition.revisionId ??
    definition.revision?.revisionId;
  const contentHash =
    layer.styleContentHash ??
    definition.contentHash ??
    definition.revision?.contentHash;
  if (
    revisionId ||
    contentHash ||
    definition.id ||
    definition.version !== undefined
  ) {
    return JSON.stringify({
      id: definition.id,
      version: definition.version,
      revisionId,
      contentHash,
    });
  }
  return getObjectKey(definition);
}

/**
 * This key deliberately follows the inputs consumed by the Clypra Studio
 * text engine. It is used for native upload caching. Layout dimensions affect
 * wrapping and therefore remain in the key; placement and presentation
 * controls are compositor uniforms and deliberately do not.
 */
export function buildNativeTextRasterKey(layer: EvaluatedTextLayer): string {
  return JSON.stringify(buildNativeTextKeyObject(layer, true));
}

function buildNativeTextKeyObject(
  layer: EvaluatedTextLayer,
  includeColor: boolean,
): Record<string, unknown> {
  // templateAnimated is computed once by the evaluator from the embedded
  // templateSnapshot and stored on the layer. Reading it here is O(1) —
  // no artifact parsing, no document traversal, no per-frame allocation.
  //
  // For legacy layers that predate this field (templateAnimated === undefined),
  // we fall back to the old artifact-parse path so old clips are not broken.
  const templateAnimated: boolean =
    layer.templateAnimated !== undefined
      ? layer.templateAnimated
      : Boolean(
          layer.templateId &&
          resolveTextTemplateArtifact(
            layer.templateSnapshot,
          )?.document.nodes.some((node: any) => {
            const a = node.animation;
            return (
              a &&
              ((a.in && a.in !== "none") ||
                (a.out && a.out !== "none") ||
                Boolean(a.propertyKeyframes) ||
                Boolean(node.splitAnimator))
            );
          }),
        );

  const animation = layer.styleDefinition?.animation as
    | { type?: string }
    | undefined;
  const timeDependent = Boolean(
    templateAnimated ||
    layer.wordTiming?.enabled ||
    Boolean(layer.textFinishing?.revealWipe) ||
    Boolean(layer.textFinishing?.animatedTracking) ||
    Boolean(layer.textFinishing?.underlineDrawOn?.enabled) ||
    (animation && animation.type && animation.type !== "none") ||
    Boolean((layer.styleDefinition as any)?.scene?.timeline?.duration),
  );

  return {
    layerId: layer.layerId,
    text: resolvePreviewText(layer.text),
    textRuns: layer.textRuns,
    wordTiming: layer.wordTiming,
    cinematicMotion: layer.cinematicMotion,
    textFinishing: layer.textFinishing,
    textRole: layer.textRole,
    maxWidth: layer.maxWidth,
    // The same progress value can belong to a different preset, duration, or
    // easing after an edit. Include the motion definition so those edits
    // invalidate the animated glyph raster instead of reusing stale pixels.
    motion: getObjectKey(layer.motion),
    time: timeDependent ? layer.time : undefined,
    // Per-glyph motion animation: each progress step produces a unique raster.
    // Keep enough precision to distinguish adjacent animation frames. Two
    // decimal places collapsed valid progress values on longer clips/high-FPS
    // timelines and reused a stale glyph raster. The bridge still bounds the
    // cache, so frame identity must take precedence over coarse quantization.
    motionInProgress:
      layer.motionInProgress !== undefined
        ? Math.round(layer.motionInProgress * 1_000_000) / 1_000_000
        : undefined,
    motionOutProgress:
      layer.motionOutProgress !== undefined
        ? Math.round(layer.motionOutProgress * 1_000_000) / 1_000_000
        : undefined,
    motionLoopProgress:
      layer.motionLoopProgress !== undefined
        ? Math.round(layer.motionLoopProgress * 1_000_000) / 1_000_000
        : undefined,
    width: layer.baseWidth ?? layer.width,
    height: layer.baseHeight ?? layer.height,
    fontId: layer.fontId,
    fontFamily: layer.fontFamily,
    fontSize: layer.fontSize,
    fontWeight: layer.fontWeight,
    fontStyle: layer.fontStyle,
    textDecoration: layer.textDecoration,
    textTransform: layer.textTransform,
    color: includeColor ? layer.color : undefined,
    textAlign: layer.textAlign,
    verticalAlign: layer.verticalAlign,
    lineHeight: layer.lineHeight,
    letterSpacing: layer.letterSpacing,
    styleId: layer.styleId,
    styleVersion: layer.styleVersion,
    styleRevisionId: layer.styleRevisionId,
    styleContentHash: layer.styleContentHash,
    parameterOverrides: getObjectKey(layer.parameterOverrides),
    templateId: layer.templateId,
    templateRevisionId: layer.templateRevisionId,
    templateContentHash: layer.templateContentHash,
    templateControlValues: getObjectKey(layer.templateControlValues),
    templateDependencySnapshot: getObjectKey(layer.templateDependencySnapshot),
    customization: getObjectKey(layer.customization),
    captionCueId: layer.captionCue?.id,
    activeWordIndex: layer.activeWordIndex,
    captionTimeMs: layer.captionTimeMs !== undefined ? Math.round(layer.captionTimeMs / 16.667) * 16.667 : undefined,
    // Caption theme fields affect rendered pixels and line layout. The same
    // preset ID can point to an edited/published revision, so key the resolved
    // preset payload rather than only its stable catalog identity.
    captionPreset: getObjectKey(layer.captionPreset),
    stroke: getObjectKey(layer.stroke),
    shadow: getObjectKey(layer.shadow),
    background: getObjectKey(layer.background),
    styleDefinition: getStyleRasterIdentity(layer),
  };
}

/** Identity for glyph/layout/effect work, excluding a plain fill color. */
export function buildNativeTextLayoutKey(layer: EvaluatedTextLayer): string {
  return JSON.stringify(buildNativeTextKeyObject(layer, false));
}

function parseSolidColor(
  value: string | undefined,
): [number, number, number] | null {
  const match = value?.trim().match(/^#([0-9a-f]{6}|[0-9a-f]{3})$/i);
  if (!match) return null;
  const hex =
    match[1].length === 3
      ? match[1]
          .split("")
          .map((part) => part + part)
          .join("")
      : match[1];
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

function recolorPlainTextAsset(
  previous: NativeTextRasterAsset,
  color: string | undefined,
  layer: EvaluatedTextLayer,
): NativeTextRasterAsset | null {
  if (
    layer.styleId ||
    layer.templateId ||
    layer.stroke ||
    layer.shadow ||
    layer.background ||
    layer.captionCue
  )
    return null;
  const rgb = parseSolidColor(color);
  if (!rgb) return null;
  const rgba = previous.rgba.slice();
  for (let index = 0; index < rgba.length; index += 4) {
    if (rgba[index + 3] === 0) continue;
    rgba[index] = rgb[0];
    rgba[index + 1] = rgb[1];
    rgba[index + 2] = rgb[2];
  }
  return {
    ...previous,
    assetId: `native-text:${layer.layerId}:${hashTextRasterKey(buildNativeTextRasterKey(layer))}`,
    rgba,
    timing: undefined,
  };
}

/** Resolve the immutable clip snapshot before consulting the live catalog. */
export function resolveNativeTextEffectDefinition(layer: EvaluatedTextLayer) {
  return resolveTextEffectDefinition(layer.styleId, layer.styleDefinition);
}

function createCanvas(
  width: number,
  height: number,
): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new Error(
    "Native text rasterization requires a canvas-capable runtime",
  );
}

function get2DContext(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  options?: CanvasRenderingContext2DSettings,
): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  return (canvas as any).getContext("2d", options) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null;
}

/**
 * Template crop geometry cache.
 *
 * The tight bounding box of a template's visible pixels is a property of the
 * template design, not of the frame time. Two facts make it safe to cache:
 *   1. The outer canvas dimensions are fixed (determined by bleed + layer size).
 *   2. Template animations move pixels inside the bounding box — they do not
 *      change the box itself across the clip duration.
 *
 * We scan pixels once on the first rendered frame and store only the geometry
 * (left, top, croppedWidth, croppedHeight). Subsequent frames apply the same
 * crop window to their fresh pixel data without re-scanning.
 *
 * Cache key: templateRevisionId ?? templateContentHash ?? templateId.
 * Invalidated implicitly when the clip is replaced (different key).
 * Bounded to MAX_TEMPLATE_CROP_CACHE_ENTRIES entries; LRU eviction.
 */
interface TemplateCropGeometry {
  left: number;
  top: number;
  croppedWidth: number;
  croppedHeight: number;
  offsetX: number;
  offsetY: number;
}

const MAX_TEMPLATE_CROP_CACHE_ENTRIES = 64;
const templateCropGeometryCache = new Map<
  string,
  TemplateCropGeometry | null
>();

/** Exported for testing only. */
export function _clearTemplateCropGeometryCache(): void {
  templateCropGeometryCache.clear();
}

/** Exported for testing only. */
export function _setTemplateCropGeometry(
  cacheKey: string,
  geo: TemplateCropGeometry | null,
): void {
  templateCropGeometryCache.set(cacheKey, geo);
}

export function getTemplateCropCacheKey(
  layer: EvaluatedTextLayer,
): string | null {
  const baseId =
    layer.templateRevisionId ?? layer.templateContentHash ?? layer.templateId;
  if (!baseId) return null;
  const custKey = JSON.stringify({
    t: layer.text,
    c: layer.customization,
    v: layer.templateControlValues,
    w: layer.width,
    h: layer.height,
  });
  return `${baseId}:${custKey}`;
}

/**
 * Scan the pixel data to find the tight bounding box of visible (alpha > 8)
 * pixels, then add a safety padding margin.
 *
 * This is O(W×H) and should only be called once per template revision.
 * All subsequent calls use `applyCropGeometry` with the cached result.
 */
function computeCropGeometry(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  padding = 8,
): TemplateCropGeometry | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] > 8) {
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
    croppedWidth: right - left + 1,
    croppedHeight: bottom - top + 1,
    offsetX: left,
    offsetY: top,
  };
}

/**
 * Apply a cached crop geometry to a fresh pixel buffer.
 * No pixel scanning — just a typed-array slice using the pre-computed bounds.
 * O(croppedWidth × croppedHeight) copy — much smaller than O(W×H) scan.
 */
function applyCropGeometry(
  rgba: Uint8ClampedArray,
  srcWidth: number,
  geo: TemplateCropGeometry,
): Uint8ClampedArray {
  const { left, top, croppedWidth, croppedHeight } = geo;
  const cropped = new Uint8ClampedArray(croppedWidth * croppedHeight * 4);
  for (let y = 0; y < croppedHeight; y += 1) {
    const sourceStart = ((top + y) * srcWidth + left) * 4;
    const targetStart = y * croppedWidth * 4;
    cropped.set(
      rgba.subarray(sourceStart, sourceStart + croppedWidth * 4),
      targetStart,
    );
  }
  return cropped;
}

/**
 * Crop the transparent margins from a template raster asset.
 *
 * Uses the geometry cache to avoid the O(W×H) pixel scan on every frame.
 * Falls back to a fresh scan (and caches the result) on first render.
 */
export function cropTemplateAsset(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  cacheKey: string,
): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
} | null {
  let geo = templateCropGeometryCache.get(cacheKey);
  if (geo === undefined) {
    // First render for this template revision — scan and cache.
    geo = computeCropGeometry(rgba, width, height);
    if (templateCropGeometryCache.size >= MAX_TEMPLATE_CROP_CACHE_ENTRIES) {
      const oldest = templateCropGeometryCache.keys().next().value as
        | string
        | undefined;
      if (oldest) templateCropGeometryCache.delete(oldest);
    }
    templateCropGeometryCache.set(cacheKey, geo);
  }
  if (!geo) return null;
  return {
    rgba: applyCropGeometry(rgba, width, geo),
    width: geo.croppedWidth,
    height: geo.croppedHeight,
    offsetX: geo.offsetX,
    offsetY: geo.offsetY,
  };
}

// Crop a plain-text raster after it has been measured. Point text routinely
// carries invisible layout slack (especially after font fallback/overflow
// expansion); keeping that slack in the texture makes a selection box much
// larger than the glyphs. The crop is deliberately padding-free so the
// transform target represents the rendered content, not safety pixels.
export function cropTransparentBounds(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  padding = 0,
): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
} | null {
  const geo = computeCropGeometry(rgba, width, height, padding);
  if (!geo) return null;
  return {
    rgba: applyCropGeometry(rgba, width, geo),
    width: geo.croppedWidth,
    height: geo.croppedHeight,
    offsetX: geo.offsetX,
    offsetY: geo.offsetY,
  };
}

// ─── Text layout/metrics cache ────────────────────────────────────────────────
//
// Computing effectDefinition + bleed + metrics is deterministic for a given
// set of styling inputs and does not depend on time, color, or opacity.
// Cache it keyed on `buildNativeTextLayoutKey` (excludes color) to avoid
// redundant object allocations and function calls on every rasterize call
// for static text layers during playback.
//
// The cache is intentionally small (32 entries). Static text layers hit
// the same key on every frame, so a tiny cache is sufficient.

interface TextLayoutMetrics {
  bleedX: number;
  bleedY: number;
  baseWidth: number;
  baseHeight: number;
  originOffsetX: number;
  originOffsetY: number;
  rasterWidth: number;
  rasterHeight: number;
  effectDefinition: ReturnType<typeof resolveNativeTextEffectDefinition>;
}

const MAX_LAYOUT_CACHE_ENTRIES = 32;
const textLayoutMetricsCache = new Map<string, TextLayoutMetrics>();

export const EMPTY_TEXT_PREVIEW_FALLBACK = "CLYPRA";

export function resolvePreviewText(text: string | null | undefined): string {
  return text && text.trim().length > 0 ? text : EMPTY_TEXT_PREVIEW_FALLBACK;
}

export function getCachedLayoutMetrics(
  layer: EvaluatedTextLayer,
  layoutKey: string,
): TextLayoutMetrics {
  const cached = textLayoutMetricsCache.get(layoutKey);
  if (cached) return cached;

  const measureStartedAt = performance.now();

  const effectDefinition = resolveNativeTextEffectDefinition(layer);
  const normalizedFontSize = normalizeFontSize(layer.fontSize);
  const metrics = getTextRenderMetrics(normalizedFontSize);
  const bleed = effectBleed({
    styleId: layer.styleId,
    effectDefinition,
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
  const bleedX = Math.max(metrics.paddingX, bleed.x);
  const bleedY = Math.max(metrics.paddingY, bleed.y);
  const authoredWidth = layer.baseWidth ?? layer.width;
  const authoredHeight = layer.baseHeight ?? layer.height;
  const isUnconstrainedPointText =
    layer.textRole !== "caption" &&
    !(typeof layer.maxWidth === "number" && layer.maxWidth > 0);
  const contentBounds = isUnconstrainedPointText
    ? measureTextEffectContentBounds({
        text: resolvePreviewText(layer.text),
        fontFamily: layer.fontFamily,
        fontSize: normalizedFontSize,
        fontWeight: layer.fontWeight,
        fontStyle: layer.fontStyle,
        letterSpacing: layer.letterSpacing,
        lineHeight: layer.lineHeight,
        styleId: layer.styleId,
        effectDefinition,
        stroke: layer.stroke,
        shadow: layer.shadow,
        background: layer.background,
        textTransform: layer.textTransform,
        textRuns: layer.textRuns,
        wordTiming: layer.wordTiming,
        textFinishing: layer.textFinishing,
        // Titles are point text; do not let a stale, narrow layer box become
        // an implicit wrap/crop constraint while recovering its raster.
        canvasWidth: Math.max(1920, authoredWidth),
        textRole: layer.textRole,
      })
    : undefined;
  // Never allow a stale persisted panel to crop the raster. Text bounds and
  // Studio's renderer now measure through the same canvas implementation, so
  // this expansion is the exact content-layout contract rather than a
  // selection-only safety margin. The transform reconciler persists the same
  // geometry for a selected clip; this rendering guard keeps unselected and
  // legacy clips visible until that reconciliation completes.
  const baseWidth = Math.max(authoredWidth, contentBounds?.contentWidth ?? 0);
  const baseHeight = Math.max(authoredHeight, contentBounds?.contentHeight ?? 0);
  const widthDelta = baseWidth - authoredWidth;
  const heightDelta = baseHeight - authoredHeight;
  const originOffsetX =
    layer.textAlign === "left"
      ? 0
      : layer.textAlign === "right"
        ? -widthDelta
        : -widthDelta / 2;
  const originOffsetY =
    layer.verticalAlign === "top"
      ? 0
      : layer.verticalAlign === "bottom"
        ? -heightDelta
        : -heightDelta / 2;
  const rasterWidth = Math.max(1, Math.ceil(baseWidth + bleedX * 2));
  const rasterHeight = Math.max(1, Math.ceil(baseHeight + bleedY * 2));

  const result: TextLayoutMetrics = {
    bleedX,
    bleedY,
    baseWidth,
    baseHeight,
    originOffsetX,
    originOffsetY,
    rasterWidth,
    rasterHeight,
    effectDefinition,
  };

  const sharedFields = {
    layerId: layer.layerId,
    kind: getTextRenderKind(layer),
    authoredWidth,
    authoredHeight,
    baseWidth,
    baseHeight,
    overflowX: widthDelta,
    overflowY: heightDelta,
    rasterWidth,
    rasterHeight,
    measureMs: performance.now() - measureStartedAt,
    textLength: layer.text.length,
    lineCount: layer.text.split(/\r?\n/).length,
  };
  dlog.debug("text", "layout-metrics", { cache: "miss", ...sharedFields });
  if (widthDelta > 0 || heightDelta > 0) {
    dlog.warn("text", "layout-overflow", sharedFields);
  }

  // LRU eviction: remove the oldest entry if at capacity.
  if (textLayoutMetricsCache.size >= MAX_LAYOUT_CACHE_ENTRIES) {
    const oldest = textLayoutMetricsCache.keys().next().value as
      | string
      | undefined;
    if (oldest) textLayoutMetricsCache.delete(oldest);
  }
  textLayoutMetricsCache.set(layoutKey, result);
  return result;
}

/** Exported for testing only — clears the layout metrics cache. */
export function _clearTextLayoutMetricsCache(): void {
  textLayoutMetricsCache.clear();
}

/**
 * Rasterize one evaluated text layer through the exact Clypra Studio engine
 * path used by the native text bridge. The returned bitmap is positioned in
 * project space including the same effect bleed as the browser renderer.
 */
const _lastTextAnimState = new Map<
  string,
  { progress: number; timelineTime: number; wallMs: number }
>();
const _MAX_TEXT_ANIM_TRACKED = 64;

function emitTextAnimationTelemetry(
  layer: EvaluatedTextLayer,
  metrics: {
    rasterPhase: string;
    rendererPath: string;
    rasterMs: number;
    readbackMs: number;
    totalMs: number;
  },
): void {
  const motion = layer.motion;
  if (!motion) return;

  let phase: "in" | "out" | "loop" | null = null;
  let presetId: string | undefined;
  let progress: number | undefined;
  let expectedDurationSec: number | undefined;

  const resolvedDurations = resolveMotionPhaseDurations(motion);
  if (layer.motionInProgress !== undefined && resolvedDurations.hasIn) {
    phase = "in";
    presetId = motion.inPreset;
    progress = layer.motionInProgress;
    expectedDurationSec = resolvedDurations.inDuration;
  } else if (layer.motionOutProgress !== undefined && resolvedDurations.hasOut) {
    phase = "out";
    presetId = motion.outPreset;
    progress = layer.motionOutProgress;
    expectedDurationSec = resolvedDurations.outDuration;
  } else if (layer.motionLoopProgress !== undefined && motion.loopPreset && motion.loopPreset !== "none") {
    phase = "loop";
    presetId = motion.loopPreset;
    progress = layer.motionLoopProgress;
    const loopPreset = getTextAnimationPreset(presetId);
    expectedDurationSec =
      Math.max(0.1, loopPreset?.defaultDuration ?? 1.2) /
      Math.max(0.1, motion.loopSpeed ?? 1);
  }

  if (!phase || !presetId || progress === undefined) return;

  const preset = getTextAnimationPreset(presetId);
  const path = preset && isGlyphAnimatedPreset(preset) ? "glyph" : "clip";
  const now = performance.now();
  const timelineTime = Number((layer.time ?? 0).toFixed(4));
  const key = `${layer.layerId}:${phase}:${presetId}`;
  const prev = _lastTextAnimState.get(key);

  let frameGapMs: number | null = null;
  let progressDelta: number | null = null;
  let sequential = true;

  if (prev) {
    frameGapMs = Number((now - prev.wallMs).toFixed(2));
    progressDelta = Number((progress - prev.progress).toFixed(5));
    const timelineAdvanced = timelineTime > prev.timelineTime + 1e-4;
    if (timelineAdvanced && frameGapMs < 1000) {
      if (phase === "loop") {
        const wrappedForward = prev.progress > 0.7 && progress < 0.3;
        sequential = progress >= prev.progress - 1e-4 || wrappedForward;
      } else {
        sequential = progress >= prev.progress - 1e-4;
      }
    }
  }

  if (_lastTextAnimState.size >= _MAX_TEXT_ANIM_TRACKED && !prev) {
    const oldestKey = _lastTextAnimState.keys().next().value;
    if (oldestKey) _lastTextAnimState.delete(oldestKey);
  }
  _lastTextAnimState.set(key, { progress, timelineTime, wallMs: now });

  const fields = {
    layerId: layer.layerId,
    clipId: layer.clipId,
    presetId,
    phase,
    path,
    rendererPath: metrics.rendererPath,
    rasterPhase: metrics.rasterPhase,
    expectedProgress: Number(progress.toFixed(5)),
    progressDelta,
    timelineTime,
    expectedDurationSec: Number((expectedDurationSec ?? 0).toFixed(3)),
    sequential,
    frameGapMs,
    rasterMs: Number(metrics.rasterMs.toFixed(2)),
    readbackMs: Number(metrics.readbackMs.toFixed(2)),
    totalMs: Number(metrics.totalMs.toFixed(2)),
    blur: Number((layer.blur ?? 0).toFixed(2)),
    letterSpacing: Number((layer.letterSpacing ?? 0).toFixed(2)),
    staggerUnit: preset?.stagger?.unit ?? "none",
    staggerOrder: preset?.stagger?.order ?? "left-to-right",
  };

  dlog.info("text", "text.animation.frame", fields);

  if (metrics.totalMs > 33.3) {
    dlog.warn("text", "text.animation.anomaly", {
      code: "SLOW_TEXT_ANIM_RASTER",
      ...fields,
    });
  } else if (frameGapMs !== null && frameGapMs > 50 && frameGapMs < 1000) {
    dlog.warn("text", "text.animation.anomaly", {
      code: "TEXT_ANIM_JANK",
      ...fields,
    });
  }
  if (!sequential) {
    dlog.warn("text", "text.animation.anomaly", {
      code: "NON_SEQUENTIAL_PROGRESS",
      ...fields,
    });
  }
}

export async function rasterizeTextLayerForNative(
  layer: EvaluatedTextLayer,
  options: {
    phase?: TextRenderTracePhase;
    rendererPath?: "native-raster" | "webview-canvas";
    deferTelemetry?: boolean;
    rasterScale?: number;
    skipWorker?: boolean;
  } = {},
): Promise<NativeTextRasterAsset> {
  const safeRasterScale =
    typeof options.rasterScale === "number" &&
    Number.isFinite(options.rasterScale) &&
    options.rasterScale > 0
      ? Math.min(4, Math.max(1, options.rasterScale))
      : 1;
  // Preserve the authored empty value in project state, but keep the preview
  // geometry valid while the user is clearing or replacing text.
  if (resolvePreviewText(layer.text) !== layer.text) {
    layer = { ...layer, text: resolvePreviewText(layer.text) };
  }
  const totalStartedAt = performance.now();
  let fontWaitMs = 0;
  let isFallbackFont = false;
  // The raster must use the same font variant as Studio/source preview before
  // any glyph metrics or effect bounds are computed, including any fonts
  // referenced by mixed-style `textRuns` (e.g. Cinematic Word Emphasis).
  const fontDescriptorsToEnsure: Array<{
    family: string;
    weight?: string | number;
    style?: "normal" | "italic";
  }> = [];
  if (layer.fontFamily) {
    fontDescriptorsToEnsure.push({
      family: layer.fontFamily,
      weight: layer.fontWeight,
      style: layer.fontStyle,
    });
  }
  if (Array.isArray(layer.textRuns)) {
    for (const run of layer.textRuns) {
      const runFamily = run.style?.fontFamily || layer.fontFamily;
      if (!runFamily) continue;
      const runWeight = run.style?.fontWeight ?? layer.fontWeight;
      const runStyle = run.style?.fontStyle ?? layer.fontStyle;
      if (
        !fontDescriptorsToEnsure.some(
          (d) =>
            d.family === runFamily &&
            d.weight === runWeight &&
            d.style === runStyle,
        )
      ) {
        fontDescriptorsToEnsure.push({
          family: runFamily,
          weight: runWeight,
          style: runStyle,
        });
      }
    }
  }
  for (const fontDescriptor of fontDescriptorsToEnsure) {
    // Fast path: system fonts and all prewarmed project fonts are already
    // loaded — skip both boundedPreviewWait calls so fontWaitMs stays 0.
    if (!getFontLoader().isLoaded(fontDescriptor)) {
      const fontStartedAt = performance.now();
      // CLY-PERF-003: During active continuous playback, do not block the hot
      // render loop for 1000ms if a font is loading; use a bounded budget (25ms)
      // and fall back to browser font so playback continues smoothly at 60fps.
      const fontWaitBudgetMs = options.phase === "visible-playback" ? 25 : 750;
      const fontsReadyBudgetMs =
        options.phase === "visible-playback" ? 15 : 250;
      try {
        const loadResult = await boundedPreviewWait(
          getFontLoader().ensureFont(fontDescriptor),
          fontWaitBudgetMs,
          `font "${fontDescriptor.family}"`,
        );
        if (typeof document !== "undefined" && document.fonts) {
          const style = fontDescriptor.style ?? "normal";
          const weight = fontDescriptor.weight ?? 400;
          const canonicalFamily = resolveCanonicalFamily(fontDescriptor.family);
          await boundedPreviewWait(
            document.fonts.load(`${style} ${weight} 16px "${canonicalFamily}"`),
            fontWaitBudgetMs,
            `document.fonts.load(${canonicalFamily}, ${weight})`,
          );
          await boundedPreviewWait(
            document.fonts.ready,
            fontsReadyBudgetMs,
            "document.fonts.ready",
          );
        }
        if (!loadResult?.loaded && !getFontLoader().isLoaded(fontDescriptor)) {
          if (options.phase === "export") {
            throw new ExportFontResolutionError(
              fontDescriptor.family,
              loadResult?.error || "Font could not be loaded for export",
            );
          }
          isFallbackFont = true;
        }
      } catch (err) {
        if (err instanceof ExportFontResolutionError) throw err;
        if (options.phase === "export") {
          throw new ExportFontResolutionError(
            fontDescriptor.family,
            err instanceof Error ? err.message : String(err),
          );
        }
        isFallbackFont = true;
        // The rasterizer continues with the browser fallback font. The failure
        // is intentionally represented by telemetry rather than console noise.
      }
      fontWaitMs += performance.now() - fontStartedAt;
    }
  }

  const layoutKey = buildNativeTextLayoutKey(layer);
  const {
    bleedX,
    bleedY,
    baseWidth,
    baseHeight,
    originOffsetX,
    originOffsetY,
    rasterWidth: width,
    rasterHeight: height,
    effectDefinition,
  } = getCachedLayoutMetrics(layer, layoutKey);

  // ── Template fast-path: delegate to OffscreenCanvas Worker ────────────────
  // For text-template clips the render work (renderTextTemplateToCanvas +
  // getImageData) happens in the Worker, not on this thread. This is the
  // browser canvas path; the Tauri/native path already routes through
  // NativeRasterBridge.getTextRaster → TemplateRasterizerWorkerClient.
  if (
    !layer.captionCue &&
    (layer.templateId || layer.clipKind === "text-template")
  ) {
    const rasterKey = `${buildNativeTextRasterKey(layer)}:rs${safeRasterScale}`;
    const workerClient = options.skipWorker ? null : getTemplateWorkerClient();
    if (workerClient) {
      try {
        return await workerClient.rasterize(
          layer,
          rasterKey,
          options.phase ?? "visible-playback",
          safeRasterScale,
        );
      } catch (err) {
        console.warn(
          `[nativeTextPreview] Worker template rasterize failed for ${layer.layerId}, falling back to main-thread:`,
          err,
        );
      }
    }
    // Worker not yet ready or failed — fall through to main thread.
  }

  // ── Canonical effect fast-path: delegate to OffscreenCanvas Worker ─────────
  // Only the canonical scene path (effectDef.scene.effectLayers) is routed
  // off-thread. Legacy _buildConfig effects are CPU-light and stay on main thread.
  if (
    layer.styleId &&
    layer.textDecoration !== "underline" &&
    (layer.styleDefinition as any)?.scene?.effectLayers
  ) {
    const rasterKey = `${buildNativeTextRasterKey(layer)}:rs${safeRasterScale}`;
    const workerClient = options.skipWorker ? null : getTemplateWorkerClient();
    if (workerClient) {
      try {
        const effectDef = layer.styleDefinition as any;
        const canonicalScene = JSON.parse(
          JSON.stringify(effectDef.scene),
        ) as Record<string, unknown>;
        const canvas = canonicalScene.canvas as any;
        const authoredWidth = Math.max(
          1,
          Math.ceil(Number(canvas?.width) || 800),
        );
        const authoredHeight = Math.max(
          1,
          Math.ceil(Number(canvas?.height) || 200),
        );
        const unscaledFontSize = normalizeFontSize(layer.fontSize);
        const evalWidth = Math.max(authoredWidth, Math.ceil(baseWidth + 400));
        const evalHeight = Math.max(
          authoredHeight,
          Math.ceil(baseHeight + 200),
        );
        const sceneText = canonicalScene.text as any;
        if (sceneText) {
          sceneText.content = layer.text;
          sceneText.fontSize = unscaledFontSize;
          sceneText.fontFamily = layer.fontFamily || sceneText.fontFamily;
          sceneText.fontWeight = layer.fontWeight ?? sceneText.fontWeight;
          sceneText.fontStyle = layer.fontStyle ?? sceneText.fontStyle;
          sceneText.letterSpacing =
            layer.letterSpacing ?? sceneText.letterSpacing;
          sceneText.lineHeight = layer.lineHeight ?? sceneText.lineHeight;
          sceneText.textPosX = layer.textAlign || sceneText.textPosX;
          sceneText.textPosY =
            layer.verticalAlign === "middle"
              ? "middle"
              : layer.verticalAlign || sceneText.textPosY;
        }
        (canonicalScene.canvas as any) = {
          ...canvas,
          width: evalWidth,
          height: evalHeight,
        };
        return await workerClient.rasterizeEffect(
          layer,
          canonicalScene,
          evalWidth,
          evalHeight,
          rasterKey,
          options.phase ?? "visible-playback",
          safeRasterScale,
        );
      } catch (err) {
        console.warn(
          `[nativeTextPreview] Worker effect rasterize failed for ${layer.layerId}, falling back to main-thread:`,
          err,
        );
      }
    }
  }

  // ── Caption fast-path: delegate to OffscreenCanvas Worker ─────────────────
  if (layer.captionCue) {
    const rasterKey = `${buildNativeTextRasterKey(layer)}:rs${safeRasterScale}`;
    const workerClient = options.skipWorker ? null : getTemplateWorkerClient();
    if (workerClient) {
      try {
        return await workerClient.rasterizeCaption(
          layer,
          rasterKey,
          options.phase ?? "visible-playback",
          safeRasterScale,
        );
      } catch (err) {
        if (err instanceof ExportFontResolutionError) throw err;
        console.warn(
          `[nativeTextPreview] Worker caption rasterize failed for ${layer.layerId}, falling back to main-thread:`,
          err,
        );
      }
    }

    // ── Main-thread caption fallback ──
    const cue = layer.captionCue;
    const preset = layer.captionPreset ?? getCaptionPreset(undefined);
    const fullCanvasWidth = Math.max(1, Math.round(layer.baseWidth ?? layer.width ?? 1920));
    const fullCanvasHeight = Math.max(1, Math.round(layer.baseHeight ?? layer.height ?? 1080));

    const effectiveScale = Math.max(1, Math.min(safeRasterScale, 8192 / Math.max(fullCanvasWidth, fullCanvasHeight)));
    const fullCanvas = createCanvas(
      Math.round(fullCanvasWidth * effectiveScale),
      Math.round(fullCanvasHeight * effectiveScale),
    );
    const fullCtx = get2DContext(fullCanvas, { alpha: true });
    if (!fullCtx) throw new Error("Unable to create a 2D context for caption rasterization");

    fullCtx.setTransform(effectiveScale, 0, 0, effectiveScale, 0, 0);
    fullCtx.clearRect(0, 0, fullCanvasWidth, fullCanvasHeight);
    const rasterStartedAt = performance.now();
    const result = renderEditorCaption(fullCtx, {
      cue,
      activeWordIndex: layer.activeWordIndex ?? -1,
      preset,
      canvasWidth: fullCanvasWidth,
      canvasHeight: fullCanvasHeight,
      // This raster canvas is local to the clip's selection box. The 0.85
      // default is a full-frame subtitle anchor and pushes pixels below the
      // clip-local box when used here.
      positionYRatio: 0.5,
      timeMs: layer.captionTimeMs,
    });
    const rasterMs = performance.now() - rasterStartedAt;

    const bounds = result.bounds;
    const croppedWidth = Math.max(1, Math.round(bounds.width * effectiveScale));
    const croppedHeight = Math.max(1, Math.round(bounds.height * effectiveScale));

    const croppedCanvas = createCanvas(croppedWidth, croppedHeight);
    const croppedCtx = get2DContext(croppedCanvas, { alpha: true });
    if (!croppedCtx) throw new Error("Unable to create cropped canvas context");

    const readbackStartedAt = performance.now();
    croppedCtx.drawImage(
      fullCanvas,
      Math.round(bounds.x * effectiveScale),
      Math.round(bounds.y * effectiveScale),
      croppedWidth,
      croppedHeight,
      0,
      0,
      croppedWidth,
      croppedHeight,
    );
    const rgba = croppedCtx.getImageData(0, 0, croppedWidth, croppedHeight).data;
    const readbackMs = performance.now() - readbackStartedAt;

    const totalMs = performance.now() - totalStartedAt;

    if (options.phase === "interactive-preview") {
      observeInteractiveTextRender({
        fontWaitMs,
        rasterMs,
        readbackMs,
        totalMs,
      });
    }

    return {
      assetId: `native-caption:${layer.layerId}:${hashTextRasterKey(rasterKey)}`,
      layerId: layer.layerId,
      rgba,
      width: croppedWidth,
      height: croppedHeight,
      rasterScale: effectiveScale,
      x: layer.x + bounds.x,
      y: layer.y + bounds.y,
      bleedX: bounds.x,
      bleedY: bounds.y,
      rotation: layer.rotation,
      opacity: layer.opacity,
      zIndex: layer.zIndex,
      blendMode: layer.blendMode,
      isText: true,
      isFallbackFont,
      fontResolved: !isFallbackFont,
      positionMode: "absolute",
    };
  }

  const effectiveScale = Math.max(
    1,
    Math.min(safeRasterScale, 8192 / Math.max(1, width, height)),
  );
  const scaledWidth = Math.max(1, Math.round(width * effectiveScale));
  const scaledHeight = Math.max(1, Math.round(height * effectiveScale));
  const canvas = createCanvas(scaledWidth, scaledHeight);
  const ctx = get2DContext(canvas, { alpha: true });
  if (!ctx)
    throw new Error(
      "Unable to create a 2D context for native text rasterization",
    );

  ctx.setTransform(effectiveScale, 0, 0, effectiveScale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const rasterLayer =
    baseWidth === layer.width && baseHeight === layer.height
      ? layer
      : { ...layer, width: baseWidth, height: baseHeight, baseWidth, baseHeight };
  ctx.save();
  ctx.translate(baseWidth / 2 + bleedX, baseHeight / 2 + bleedY);
  const rasterStartedAt = performance.now();
  await rasterizeTextLayer(ctx, rasterLayer, baseWidth, baseHeight, 1, 1);
  const rasterMs = performance.now() - rasterStartedAt;
  ctx.restore();

  const readbackStartedAt = performance.now();
  // Keep the raw Uint8ClampedArray from getImageData — do NOT call Array.from().
  // The O(W×H) array copy was the dominant main-thread hotspot for animated
  // template frames. Uint8ClampedArray is accepted directly by createImageData
  // (browser canvas path) and converted to number[] only at the Tauri IPC
  // boundary where the JSON serializer actually requires it.
  const rgba = ctx.getImageData(0, 0, scaledWidth, scaledHeight).data;
  const readbackMs = performance.now() - readbackStartedAt;
  const cropKey = getTemplateCropCacheKey(layer);
  const baseCropKey =
    cropKey && effectiveScale !== 1
      ? `${cropKey}:rs${effectiveScale.toFixed(3)}`
      : cropKey;
  const effectiveCropKey =
    baseCropKey && layer.templateAnimated
      ? `${baseCropKey}:t${Math.round((layer.time ?? 0) * 30)}`
      : baseCropKey;
  const croppedTemplate = effectiveCropKey
    ? cropTemplateAsset(rgba, scaledWidth, scaledHeight, effectiveCropKey)
    : null;
  const hasActiveMotionPhase =
    layer.motionInProgress !== undefined ||
    layer.motionOutProgress !== undefined ||
    layer.motionLoopProgress !== undefined;
  const croppedPlainText =
    !croppedTemplate &&
    !hasActiveMotionPhase &&
    getTextRenderKind(layer) === "plain" &&
    !layer.background &&
    !(layer as { backgroundColor?: string }).backgroundColor
      ? cropTransparentBounds(rgba, scaledWidth, scaledHeight)
      : null;
  const croppedAsset = croppedTemplate ?? croppedPlainText;
  const cacheKey = `${buildNativeTextRasterKey(layer)}:rs${effectiveScale}`;
  const totalMs = performance.now() - totalStartedAt;
  emitTextAnimationTelemetry(layer, {
    rasterPhase: options.phase ?? "visible-playback",
    rendererPath: options.rendererPath ?? "native-surface",
    rasterMs,
    readbackMs,
    totalMs,
  });
  const timing = {
    phase: options.phase ?? "visible-playback",
    kind: getTextRenderKind(layer),
    rendererPath: options.rendererPath ?? "native-raster",
    fontWaitMs,
    rasterMs,
    readbackMs:
      (options.rendererPath ?? "native-raster") === "webview-canvas"
        ? readbackMs
        : 0,
    outputPixels: scaledWidth * scaledHeight,
    totalMs,
    operation:
      layer.animationOperation ??
      (options.phase === "session-prewarm" || options.phase === "text-prefetch"
        ? "prefetch"
        : "render"),
    contentLength: layer.text.length,
    lineCount: Math.max(1, layer.text.split("\n").length),
    layoutWidth: baseWidth,
    layoutHeight: baseHeight,
  };
  if (options.phase === "interactive-preview") {
    observeInteractiveTextRender({
      fontWaitMs,
      rasterMs,
      readbackMs: timing.readbackMs,
      totalMs,
    });
  }

  const resolvedX = croppedAsset
    ? layer.x + originOffsetX - bleedX + croppedAsset.offsetX / effectiveScale
    : layer.x + originOffsetX - bleedX;
  const resolvedY = croppedAsset
    ? layer.y + originOffsetY - bleedY + croppedAsset.offsetY / effectiveScale
    : layer.y + originOffsetY - bleedY;
  const resolvedBleedX = resolvedX - layer.x;
  const resolvedBleedY = resolvedY - layer.y;
  const expandedLayout =
    baseWidth > (layer.baseWidth ?? layer.width) ||
    baseHeight > (layer.baseHeight ?? layer.height);
  const outputRgba = croppedAsset?.rgba ?? rgba;
  const outputWidth = croppedAsset?.width ?? scaledWidth;
  const outputHeight = croppedAsset?.height ?? scaledHeight;

  return {
    layerId: layer.layerId,
    assetId: `native-text:${layer.layerId}:${hashTextRasterKey(cacheKey)}`,
    rgba: outputRgba,
    width: outputWidth,
    height: outputHeight,
    rasterScale: effectiveScale,
    x: resolvedX,
    y: resolvedY,
    rotation: layer.rotation,
    opacity: layer.opacity,
    zIndex: layer.zIndex,
    blendMode: layer.blendMode,
    isText: true,
    fontResolved: !isFallbackFont,
    ...(isFallbackFont ? { isFallbackFont: true } : {}),
    ...(croppedAsset || expandedLayout
      ? { positionMode: "absolute" as const }
      : {}),
    ...(croppedAsset || expandedLayout
      ? { expandedPointText: true }
      : {}),
    bleedX: resolvedBleedX,
    bleedY: resolvedBleedY,
    visualBounds: measureVisibleAlphaBounds(outputRgba, outputWidth, outputHeight),
    selectionBoundsTight: Boolean(croppedAsset),
    timing,
  };
}

function getTextRenderKind(
  layer: EvaluatedTextLayer,
): "template" | "effect" | "bubble" | "plain" | "caption" {
  if (layer.captionCue) return "caption";
  if (layer.templateId || layer.clipKind === "text-template") return "template";
  if (layer.styleId) return "effect";
  if (layer.background?.bubblePresetId || (layer as any).bubblePresetId)
    return "bubble";
  return "plain";
}
