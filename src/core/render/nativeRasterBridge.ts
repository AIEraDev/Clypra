/**
 * Native raster bridge
 *
 * The native compositor is the rendering authority. Some editor constructs
 * (Studio text, gradient/shader backgrounds, and Lottie stickers) still need a
 * DOM-compatible evaluator to produce pixels. This bridge makes those pixels
 * immutable native raster assets that both preview and export reference by id.
 * It is deliberately instance-scoped: preview and each export job own a
 * bounded cache and dispose any Lottie DOM resources when their work ends.
 */

import type {
  EvaluatedDrawingLayer,
  EvaluatedMediaLayer,
  EvaluatedScene,
} from "@/core/evaluation/types";
import {
  hashDrawingStrokes,
  renderDrawingStrokesToCanvas,
} from "@/core/drawing/drawingGeometry";
import {
  hashShapeSpec,
  renderShapeToCanvas,
} from "@/features/motion-graphics/shapeLayer";
import { drawCanvasBackground } from "@/core/render/canvasBackground";
import { SmartOverlayRenderer } from "@/features/smart-overlays/renderer/SmartOverlayRenderer";
import type { SmartOverlayClip } from "@/types/smartOverlay";
import {
  isTauriRuntime,
  registerNativeImageAsset,
  registerNativeRasterAsset,
  unregisterNativeRasterAsset,
} from "@/lib/platform/tauri";
import type { NativeRasterLayerSnapshot } from "@/lib/platform/nativeCore";
import {
  buildBlurBackgroundColorGrade,
  getNativeColorGrade,
} from "@/components/editor/preview/nativeVideoPreview";
import { buildNativeImageAssetId } from "@/core/render/nativeRasterAssetIds";
import {
  buildNativeTextRasterKey,
  rasterizeTextLayerForNative,
  type NativeTextRasterAsset,
} from "@/components/editor/preview/nativeTextPreview";
import { normalizeFontSize } from "@/lib/utils/fixedSizing";
import { createKineticBeatTextLayer } from "@/core/render/kineticCaptionBeatLayer";
export type TextRenderTracePhase =
  | "session-prewarm"
  | "text-prefetch"
  | "visible-playback"
  | "interactive-preview"
  | "export";
import type { TelemetryStickerPhase } from "@/components/editor/preview/nativeStickerPreview";
import { LatestTextPreparationScheduler } from "@/core/render/latestTextPreparationScheduler";
import type { NativeAnimatedStickerRaster } from "@/components/editor/preview/nativeStickerPreview";
import { StickerRasterizerWorkerClient } from "@/core/render/stickerRasterizerWorkerClient";
import {
  recordRendererByClipKind,
  recordAnimationAchievedFrame,
} from "@/lib/playback/textMetrics";
import { TemplateRasterizerWorkerClient } from "@/core/render/templateRasterizerWorkerClient";
import { getFontLoader } from "@/core/fonts/FontLoader";
import { resolveTextPresentationGeometry } from "@/core/render/textPresentationGeometry";
import { dlog, dspan, nextFlowId } from "@/lib/devLog";
import type { TextRenderConsumer } from "@/core/render/textRenderSourcePolicy";
import {
  getCachedClymatteFrame,
  getClymatteInvalidationVersion,
  readClymatteFrame,
} from "@/features/body-effects/bake/clymatteClient";
import { isSubjectMatteTimeCovered } from "@/features/body-effects/bake/matteArtifact";
import {
  clearRetainedKineticCache,
  resolveKineticBeatLayersAt,
  transformConvertedKineticBeat,
  orderKineticBeatsWithSubjectMatte,
  kineticSnapshotsBounds,
  type RetainedKineticBeatEntry,
  type KineticBeatLayerSnapshot,
} from "@/core/render/kineticBeatLayers";
import type { ResolvedChoreographyPlan } from "@clypra-studio/engine";
import { resolveDrawableTextSources } from "@/core/render/textRenderSourcePolicy";
import {
  isBakedBodyEffectRenderer,
  isUsableSubjectMatteStatus,
} from "@/core/render/subjectMatteLayering";

type UploadableNativeRaster = NativeRasterLayerSnapshot & {
  /**
   * Pixel data as Uint8ClampedArray (from rasterizeTextLayerForNative) or
   * number[] (from Canvas image data / gradient rasterizer).
   */
  rgba?: Uint8ClampedArray | number[];
  /** Text-only metadata used to reapply current compositor placement. */
  bleedX?: number;
  bleedY?: number;
  positionMode?: "centered" | "absolute";
  expandedPointText?: boolean;
  visualBounds?: NonNullable<NativeTextRasterAsset["visualBounds"]>;
  selectionBoundsTight?: boolean;
  fontResolved?: boolean;
  timing?: NativeTextRasterAsset["timing"];
};

export interface NativeTextVisualSnapshot {
  x: number;
  y: number;
  displayWidth: number;
  displayHeight: number;
  /**
   * Canvas-space center of the complete raster texture. The compositor rotates
   * around this point; a tight alpha selection must use the identical pivot.
   */
  pivotX: number;
  pivotY: number;
  /** Whether the visual rectangle is backed by a content-cropped texture. */
  selectionBoundsTight: boolean;
}

export interface NativeRasterBridgeOptions {
  frameKey: number;
  phase?: TextRenderTracePhase;
  textRenderConsumer?: TextRenderConsumer;
  stickerPhase?: TelemetryStickerPhase;
  /**
   * Playback is a real-time stream. Cold text assets must never make the
   * visible frame wait for font loading, Canvas rasterization, or readback.
   * Paused/seeked renders leave this false so the requested frame is exact.
   */
  nonBlockingText?: boolean;
  /**
   * Playback must not block on sticker Lottie evaluation or worker rasterization.
   * When true, uses latest prepared snapshot while worker computes in background.
   */
  nonBlockingStickers?: boolean;
  /**
   * Playback must not block waiting for still-image native registration.
   * When true, returns the last-known snapshot with updated animated transforms
   * while the registration promise settles in the background. On the first frame
   * (no cached snapshot yet) the registration is awaited regardless so the image
   * appears immediately on clip entry.
   */
  nonBlockingImages?: boolean;
  /**
   * Optional output-to-canvas scale factor (e.g. 2.0 for 4K export of a 1080p
   * timeline) so vector stickers rasterize at target output resolution up to 1024px.
   */
  rasterScale?: number;
  /**
   * Playback and scrubbing must not block waiting for cold baked subject
   * mattes. When true, exact cache hits return immediately; cold misses warm
   * in the background while reusing the last valid matte (or rendering text
   * in front temporarily).
   */
  nonBlockingSubjectMattes?: boolean;
  /**
   * Export must fail loudly when a ready subject-cutout cannot provide its
   * authoritative baked frame. Preview may omit the mask while it recovers;
   * export must never silently produce text in front.
   */
  requireSubjectMattes?: boolean;
}

export type NativeRasterCacheStatus = "hit" | "miss" | "reuse" | "queued";

const MAX_TEXT_CACHE_ENTRIES = 96;
const MAX_REGISTERED_ASSETS = 256;
const PLAYBACK_TEXT_OBSERVATION_INTERVAL_MS = 250;
// Animated templates and effect scenes can be far more expensive than a frame
// budget on integrated GPUs. During live playback retain the newest completed
// raster and refresh it at most ten times per second, rather than keeping a
// worker fully saturated with revisions viewers can never see.
const PLAYBACK_TEXT_PREPARATION_COOLDOWN_MS = 100;

function evictOldest<TKey, TValue>(
  cache: Map<TKey, TValue>,
  maxEntries: number,
): void {
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value as TKey | undefined;
    if (oldestKey === undefined) return;
    cache.delete(oldestKey);
  }
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function snapshot(asset: UploadableNativeRaster): NativeRasterLayerSnapshot {
  const {
    rgba: _rgba,
    bleedX: _bleedX,
    bleedY: _bleedY,
    positionMode: _positionMode,
    expandedPointText: _expandedPointText,
    visualBounds: _visualBounds,
    fontResolved: _fontResolved,
    timing: _timing,
    ...reference
  } = asset;
  return reference;
}

type NativeTextLayer = Parameters<typeof buildNativeTextRasterKey>[0];
type TextPreparationInput = {
  layer: NativeTextLayer;
  key: string;
  phase: TextRenderTracePhase;
  generation: number;
};

type StickerPreparationInput = {
  layer: EvaluatedMediaLayer;
  key: string;
  phase: TelemetryStickerPhase;
};

function textKind(
  layer: NativeTextLayer,
): "plain" | "bubble" | "effect" | "template" | "caption" {
  if (layer.captionCue) return "caption";
  if (layer.templateId || layer.clipKind === "text-template") return "template";
  if (layer.styleId) return "effect";
  if (layer.background?.bubblePresetId || (layer as any).bubblePresetId)
    return "bubble";
  return "plain";
}

/**
 * Keep a cropped texture's placement in the text object's transform space.
 * Native raster layers rotate around their own center, so offset the draw quad
 * around the stable evaluated layout pivot before passing it to the compositor.
 */
function positionTextRasterForLayout(
  layer: NativeTextLayer,
  raster: NativeRasterLayerSnapshot,
): NativeRasterLayerSnapshot {
  const displayWidth = raster.displayWidth ?? raster.width;
  const displayHeight = raster.displayHeight ?? raster.height;
  const geometry = resolveTextPresentationGeometry(
    {
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      rotation: layer.rotation ?? raster.rotation,
    },
    {
      x: raster.x,
      y: raster.y,
      width: displayWidth,
      height: displayHeight,
    },
  );
  return {
    ...raster,
    x: geometry.drawX,
    y: geometry.drawY,
    rotation: geometry.layout.rotation,
  };
}

/**
 * Produces and registers all raster assets that can be derived from an
 * EvaluatedScene alone. Unsupported raster sources remain explicit native
 * contract failures rather than falling back to the browser compositor.
 */
export class NativeRasterBridge {
  private readonly textCache = new Map<
    string,
    Promise<NativeTextRasterAsset>
  >();
  /** Last registered frame per layer, used as a non-blocking playback fallback. */
  private readonly textSnapshotsByLayerId = new Map<
    string,
    NativeRasterLayerSnapshot
  >();
  /** Tight non-transparent bounds for the corresponding native text texture. */
  private readonly textVisualSnapshotsByLayerId = new Map<
    string,
    NativeTextVisualSnapshot
  >();
  private readonly textVisualBoundsByLayerId = new Map<
    string,
    NonNullable<NativeTextRasterAsset["visualBounds"]>
  >();
  private readonly textSnapshotListenersByLayerId = new Map<
    string,
    Set<() => void>
  >();
  private readonly textSnapshotKeysByLayerId = new Map<string, string>();
  private lastTextRasterDiagnostics: Record<string, NativeRasterCacheStatus> = {};
  private readonly lastTextPlaybackObservationAtByLayerId = new Map<
    string,
    number
  >();
  /**
   * Bleed and position-mode metadata stripped by snapshot() but needed to
   * recompute placement from current layer coordinates in the non-blocking path.
   */
  private readonly textSnapshotBleedByLayerId = new Map<
    string,
    {
      bleedX: number;
      bleedY: number;
      positionMode: "centered" | "absolute";
      expandedPointText?: boolean;
      baseWidth?: number;
      baseHeight?: number;
      rasterScale?: number;
    }
  >();
  private readonly imageCache = new Map<string, Promise<void>>();
  private readonly imageSourcesById = new Map<
    string,
    { sourcePath: string; width: number; height: number }
  >();
  /**
   * Last registered snapshot per image layer, used as a non-blocking playback
   * fallback — mirrors stickerSnapshotsByLayerId. Keyed by layerId so animated
   * transform values (x, y, width, height, opacity) are refreshed every frame
   * without re-uploading the source texture.
   */
  private readonly imageSnapshotsByLayerId = new Map<
    string,
    NativeRasterLayerSnapshot
  >();
  /** Last registered baked matte snapshot per layer (non-blocking fallback). */
  private readonly matteSnapshotsByLayerId = new Map<
    string,
    NativeRasterLayerSnapshot
  >();
  /** Exact assetId -> registered matte snapshot (skips repeat RGBA conversion & IPC). */
  private readonly matteSnapshotByAssetId = new Map<
    string,
    NativeRasterLayerSnapshot
  >();
  /** Deduplicated in-flight matte reads/registrations. */
  private readonly matteInFlightByAssetId = new Map<
    string,
    Promise<NativeRasterLayerSnapshot | null>
  >();
  /** Instance-scoped retained kinetic beat cache (3b-i; keyed by rasterKey + scale). */
  private readonly retainedKineticBeatCache = new Map<
    string,
    RetainedKineticBeatEntry
  >();
  /** Latest-request token per source clipId to cancel obsolete scrub reads. */
  private readonly matteLatestTokenByClip = new Map<string, number>();
  private matteRequestSeq = 0;
  private observedMatteInvalidationVersion = getClymatteInvalidationVersion();
  private readonly assetsById = new Map<string, UploadableNativeRaster>();
  private readonly textAssetsById = new Map<string, UploadableNativeRaster>();
  private readonly registeredAssetIds = new Set<string>();
  /**
   * Reference-equality cache for smart-overlay stableSerialize.
   * stableSerialize does a full recursive deep serialization on every call.
   * Since Zustand updates are immutable, the activeClips array reference only
   * changes when the user edits a clip — not on every playback frame. Caching
   * the last serialized string against the last array reference avoids O(fields)
   * string concatenation every frame when clips haven't changed.
   */
  private _lastSmartOverlayClipsRef: readonly unknown[] | null = null;
  private _lastSmartOverlayClipsSerial = "";
  private _animatedStickerRenderer: StickerRasterizerWorkerClient | null = null;
  private get animatedStickerRenderer(): StickerRasterizerWorkerClient {
    if (!this._animatedStickerRenderer) {
      this._animatedStickerRenderer = new StickerRasterizerWorkerClient();
    }
    return this._animatedStickerRenderer;
  }
  private readonly stickerSnapshotsByLayerId = new Map<
    string,
    NativeRasterLayerSnapshot
  >();
  private readonly stickerSnapshotKeysByLayerId = new Map<string, string>();
  private readonly stickerPreparationScheduler =
    new LatestTextPreparationScheduler<StickerPreparationInput>(
      (input) => this.prepareStickerAsset(input),
      (error, input) =>
        console.error("[NativeRasterBridge] background sticker frame failed", {
          layerId: input.layer.layerId,
          error: error instanceof Error ? error.message : String(error),
        }),
    );
  private textPreparationGeneration = 0;
  private readonly textSnapshotTimeByLayerId = new Map<string, number>();
  private readonly textFreshnessAgeSamplesMs: number[] = [];
  private readonly textPresentedAssetsInWindow = new Set<string>();
  private textTelemetryWindowStartMs = 0;
  private textTelemetryCacheHits = 0;
  private textTelemetryCacheMisses = 0;
  private textTelemetryUploadJobs = 0;
  private textTelemetryUploadBytes = 0;
  /** One active raster plus one latest replacement for real-time playback. */
  private readonly textPreparationScheduler =
    new LatestTextPreparationScheduler<TextPreparationInput>(
      (input) => this.prepareTextAsset(input),
      (error, input) => {
        dlog.error(
          "text",
          "caption.preview.prepare_failed",
          {
            layerId: input.layer.layerId,
            phase: input.phase,
            textRole: input.layer.textRole ?? null,
            hasCaptionCue: Boolean(input.layer.captionCue),
            captionWordCount: input.layer.captionCue?.words?.length ?? 0,
            captionPresetId: input.layer.captionPreset?.id ?? null,
            hasTemplateId: Boolean(input.layer.templateId),
            errorName: error instanceof Error ? error.name : "unknown",
            timedOut: /timed out/i.test(
              error instanceof Error ? error.message : String(error),
            ),
          },
          nextFlowId(),
        );
        console.error("[NativeRasterBridge] background text frame failed", {
          layerId: input.layer.layerId,
          templateId: input.layer.templateId,
          revisionId: input.layer.templateRevisionId,
          error: error instanceof Error ? error.message : String(error),
        });
      },
      { cooldownMs: PLAYBACK_TEXT_PREPARATION_COOLDOWN_MS },
    );
  /**
   * Off-thread renderer for animated text templates.
   * Routes renderTextTemplateToCanvas to a Worker via OffscreenCanvas so the
   * main JS thread is never blocked by template pixel generation.
   */
  private readonly templateRasterizerWorkerClient =
    new TemplateRasterizerWorkerClient();

  async rasterize(
    scene: EvaluatedScene,
    options: NativeRasterBridgeOptions,
  ): Promise<NativeRasterLayerSnapshot[]> {
    if (!isTauriRuntime()) return [];

    const hasVisualLayers =
      Array.isArray(scene.visualLayers) && scene.visualLayers.length > 0;
    const bg = scene.metadata?.canvasBackground;
    const hasComplexBg = Boolean(
      bg &&
      !bg.isTransparent &&
      bg.type !== "solid" &&
      (bg.type === "gradient" || bg.type === "shader"),
    );

    if (!hasVisualLayers && !hasComplexBg) {
      return [];
    }

    // Studio text effects are authored and evaluated by the shared Canvas engine.
    // Keep those pixels intact and let native own only final composition; the
    // native SDF path remains a compatibility fallback for frames that cannot
    // be rasterized in the WebView.
    const [text, background, animatedStickers, images, drawings, subjectMattes] = await Promise.all([
      hasVisualLayers
        ? this.rasterizeText(
            scene,
            options.phase ?? "visible-playback",
            options.nonBlockingText === true,
            options.rasterScale,
            options.textRenderConsumer,
          )
        : Promise.resolve([]),
      hasComplexBg
        ? this.rasterizeBackground(scene, options.frameKey)
        : Promise.resolve([]),
      hasVisualLayers
        ? this.rasterizeAnimatedStickers(
            scene,
            options.stickerPhase ??
              (options.phase as unknown as TelemetryStickerPhase) ??
              "visible-playback",
            options.nonBlockingStickers ?? options.nonBlockingText ?? false,
            options.rasterScale,
          )
        : Promise.resolve([]),
      hasVisualLayers
        ? this.rasterizeImages(
            scene,
            options.nonBlockingImages ?? options.nonBlockingText ?? false,
          )
        : Promise.resolve([]),
      hasVisualLayers
        ? this.rasterizeDrawings(scene, options.rasterScale)
        : Promise.resolve([]),
      hasVisualLayers
        ? this.rasterizeBakedSubjectMattes(scene, options)
        : Promise.resolve([]),
    ]);
    return [
      ...background,
      ...text,
      ...animatedStickers,
      ...images,
      ...drawings,
      ...subjectMattes,
    ];
  }

  /**
   * Register the exact baked R8 matte frame required by native composition.
   * The synthesized cutout effect carries the source clip and artifact hash;
   * this keeps preview and export on the same timestamped matte contract.
   */
  private async rasterizeBakedSubjectMattes(
    scene: EvaluatedScene,
    options: NativeRasterBridgeOptions,
  ): Promise<NativeRasterLayerSnapshot[]> {
    const currentMatteVersion = getClymatteInvalidationVersion();
    if (this.observedMatteInvalidationVersion !== currentMatteVersion) {
      this.observedMatteInvalidationVersion = currentMatteVersion;
      this.matteSnapshotsByLayerId.clear();
      this.matteSnapshotByAssetId.clear();
      this.matteInFlightByAssetId.clear();
      this.matteLatestTokenByClip.clear();
    }
    const results: NativeRasterLayerSnapshot[] = [];
    const layers = (scene.visualLayers ?? []).filter(
      (layer): layer is EvaluatedMediaLayer =>
        layer.layerType === "media" &&
        (layer.effects ?? []).some((effect) =>
          isBakedBodyEffectRenderer(effect.renderer || effect.effectId),
        ),
    );

    const registerMatteFrame = async (
      layerId: string,
      assetId: string,
      frame: { width: number; height: number; r8Data: Uint8Array },
    ): Promise<NativeRasterLayerSnapshot> => {
      const existing = this.matteSnapshotByAssetId.get(assetId);
      if (existing) {
        this.matteSnapshotsByLayerId.set(layerId, existing);
        return existing;
      }
      const rgba = new Uint8ClampedArray(frame.r8Data.length * 4);
      for (let index = 0; index < frame.r8Data.length; index += 1) {
        const offset = index * 4;
        rgba[offset] = 255;
        rgba[offset + 1] = 255;
        rgba[offset + 2] = 255;
        rgba[offset + 3] = frame.r8Data[index] ?? 0;
      }
      const asset: UploadableNativeRaster = {
        layerId,
        assetId,
        rgba,
        width: frame.width,
        height: frame.height,
        x: 0,
        y: 0,
        rotation: 0,
        opacity: 1,
        zIndex: -2_147_483_648,
        blendMode: "normal",
        isMask: true,
        isText: false,
      };
      await this.register(asset);
      const snap = snapshot(asset);
      this.matteSnapshotByAssetId.set(assetId, snap);
      this.matteSnapshotsByLayerId.set(layerId, snap);
      evictOldest(this.matteSnapshotByAssetId, 64);
      return snap;
    };

    for (const layer of layers) {
      const effect = (layer.effects ?? []).find((candidate) =>
        isBakedBodyEffectRenderer(candidate.renderer || candidate.effectId),
      );
      if (!effect) continue;

      const parameters = effect.parameters ?? {};
      const artifact = parameters.matteArtifact;
      const clipId = parameters.matteSourceClipId;
      const timestampUs = Math.max(0, Math.round(layer.sourceTime * 1_000_000));
      const hasUsableArtifact =
        Boolean(artifact) &&
        typeof artifact === "object" &&
        isUsableSubjectMatteStatus((artifact as { status?: unknown }).status) &&
        typeof (artifact as { clipHash?: unknown }).clipHash === "string" &&
        typeof clipId === "string" &&
        clipId.length > 0;
      if (!hasUsableArtifact) {
        if (options.requireSubjectMattes === true) {
          dlog("export", "export.body-effect-mask", {
            frameKey: options.frameKey,
            layerId: layer.layerId,
            renderer: effect.renderer || effect.effectId,
            timestampUs,
            maskSource: "none",
            reason: "missing-artifact",
          });
          throw new Error(
            `[NativeRasterBridge] Export blocked: body effect "${effect.renderer || effect.effectId}" ` +
              `on layer "${layer.layerId}" requires a baked subject matte (.clymatte). Bake the clip before exporting.`,
          );
        }
        continue;
      }

      const clipHash = (artifact as { clipHash: string }).clipHash;
      if (
        typeof (artifact as { startUs?: unknown }).startUs === "number" &&
        typeof (artifact as { endUs?: unknown }).endUs === "number" &&
        !isSubjectMatteTimeCovered(
          artifact as { startUs: number; endUs: number },
          layer.sourceTime,
        )
      ) {
        dlog("export", "clymatte:not-baked-here", {
          clipId,
          layerId: layer.layerId,
          requestedTimestampUs: timestampUs,
          bakedStartUs: (artifact as { startUs: number }).startUs,
          bakedEndUs: (artifact as { endUs: number }).endUs,
        });
        if (options.requireSubjectMattes === true) {
          dlog("export", "export.body-effect-mask", {
            frameKey: options.frameKey,
            layerId: layer.layerId,
            renderer: effect.renderer || effect.effectId,
            timestampUs,
            maskSource: "none",
            reason: "range-not-covered",
          });
          throw new Error(
            `[NativeRasterBridge] Export blocked: baked subject matte for "${effect.renderer || effect.effectId}" ` +
              `on layer "${layer.layerId}" does not cover ${timestampUs}us. Re-bake the required range before exporting.`,
          );
        }
        continue;
      }
      if (options.phase === "export") {
        dlog("export", "export.body-effect-mask", {
          frameKey: options.frameKey,
          layerId: layer.layerId,
          renderer: effect.renderer || effect.effectId,
          timestampUs,
          maskSource: "baked-clymatte",
          clipHash,
        });
      }
      const defaultMaskId = `${layer.layerId}_${effect.effectId}`;
      const assetId = `${defaultMaskId}:matte:${clipHash}:${timestampUs}`;
      const nonBlocking =
        options.nonBlockingSubjectMattes === true &&
        options.requireSubjectMattes !== true;

      // Forward-prefetch the next 3 frames during steady playback so each
      // upcoming frame hits matteSnapshotByAssetId (exact matte, 0 ms lag)
      // instead of falling back to the previous frame's mask.
      const scheduleForwardPrefetch = (): void => {
        if (!nonBlocking || options.phase !== "visible-playback") return;
        const fps =
          typeof scene.metadata?.frameRate === "number" &&
          Number.isFinite(scene.metadata.frameRate) &&
          scene.metadata.frameRate > 0
            ? scene.metadata.frameRate
            : 30;
        const frameDurationSec = 1 / fps;
        const prefetchVersion = this.observedMatteInvalidationVersion;
        for (let offset = 1; offset <= 3; offset += 1) {
          const nextTimeUs = Math.max(
            0,
            Math.round((layer.sourceTime + frameDurationSec * offset) * 1_000_000),
          );
          const nextAssetId = `${defaultMaskId}:matte:${clipHash}:${nextTimeUs}`;
          if (
            this.matteSnapshotByAssetId.has(nextAssetId) ||
            this.matteInFlightByAssetId.has(nextAssetId)
          ) {
            continue;
          }
          const prefetchPromise = (async () => {
            try {
              const cached = getCachedClymatteFrame(clipId, nextTimeUs, {
                clipHash,
                generation: null,
              });
              const frame =
                cached ??
                (await readClymatteFrame(clipId, nextTimeUs, {
                  clipHash,
                  generation: null,
                  isStale: () =>
                    getClymatteInvalidationVersion() !== prefetchVersion,
                }));
              if (!frame || getClymatteInvalidationVersion() !== prefetchVersion) {
                return null;
              }
              return await registerMatteFrame(layer.layerId, nextAssetId, frame);
            } catch {
              return null;
            } finally {
              this.matteInFlightByAssetId.delete(nextAssetId);
            }
          })();
          this.matteInFlightByAssetId.set(nextAssetId, prefetchPromise);
        }
      };

      // Fast path 1: exact matte snapshot already registered on GPU.
      const exactSnapshot = this.matteSnapshotByAssetId.get(assetId);
      if (exactSnapshot) {
        this.matteSnapshotsByLayerId.set(layer.layerId, exactSnapshot);
        results.push(exactSnapshot);
        scheduleForwardPrefetch();
        continue;
      }

      // Fast path 2: exact R8 frame already in WebView RAM cache.
      const ramFrame = getCachedClymatteFrame(clipId, timestampUs, {
        clipHash,
        generation: null,
      });
      if (ramFrame && !nonBlocking) {
        const snap = await registerMatteFrame(layer.layerId, assetId, ramFrame);
        results.push(snap);
        continue;
      }
      if (ramFrame && nonBlocking) {
        // Warm GPU registration without blocking if already in flight.
        if (!this.matteInFlightByAssetId.has(assetId)) {
          const regPromise = registerMatteFrame(layer.layerId, assetId, ramFrame)
            .catch(() => null)
            .finally(() => {
              this.matteInFlightByAssetId.delete(assetId);
            });
          this.matteInFlightByAssetId.set(assetId, regPromise);
        }
        const fallback = this.matteSnapshotsByLayerId.get(layer.layerId);
        if (fallback) results.push(fallback);
        scheduleForwardPrefetch();
        continue;
      }

      const requestToken = ++this.matteRequestSeq;
      if (options.requireSubjectMattes !== true) {
        this.matteLatestTokenByClip.set(clipId, requestToken);
      }
      const isStale = () =>
        options.requireSubjectMattes !== true &&
        this.matteLatestTokenByClip.get(clipId) !== requestToken;

      const startMatteFetch = (): Promise<NativeRasterLayerSnapshot | null> => {
        const inFlight = this.matteInFlightByAssetId.get(assetId);
        if (inFlight) return inFlight;

        const flow = nextFlowId();
        const span = dspan(
          "export",
          "export.clymatte-mask",
          {
            clipId,
            layerId: layer.layerId,
            requestedTimestampUs: timestampUs,
            frameKey: options.frameKey,
            matteGeneration: clipHash,
            nonBlocking,
          },
          flow,
        );

        const promise = (async () => {
          try {
            // Stable generation (null): artifact clipHash isolates replacements,
            // never wipe the WebView RAM cache on every frameKey increment.
            const frame = await readClymatteFrame(clipId, timestampUs, {
              clipHash,
              generation: null,
              isStale,
            });
            if (isStale()) {
              span.end({ outcome: "stale", cacheOutcome: "skipped-stale" });
              return null;
            }
            if (!frame) {
              span.end({ outcome: "missing", cacheOutcome: "missing" });
              const message =
                `[NativeRasterBridge] Missing baked subject matte frame for ${clipId} ` +
                `at ${timestampUs}us`;
              dlog("export", "export.clymatte-mask-missing", {
                clipId,
                layerId: layer.layerId,
                requestedTimestampUs: timestampUs,
                matteGeneration: clipHash,
                required: options.requireSubjectMattes === true,
              });
              if (options.requireSubjectMattes) throw new Error(message);
              return null;
            }
            if (isStale()) {
              span.end({ outcome: "stale", cacheOutcome: "skipped-stale" });
              return null;
            }
            const snap = await registerMatteFrame(layer.layerId, assetId, frame);
            span.end({
              outcome: "ready",
              cacheOutcome: "ipc-read",
              matteGeneration: clipHash,
              selectedTimestampUs: frame.timestampUs,
              width: frame.width,
              height: frame.height,
              bytes: frame.r8Data.byteLength,
            });
            return snap;
          } catch (error) {
            span.end({
              outcome: "error",
              matteGeneration: clipHash,
              errorName: error instanceof Error ? error.name : "unknown",
            });
            if (options.requireSubjectMattes) throw error;
            return null;
          } finally {
            this.matteInFlightByAssetId.delete(assetId);
          }
        })();

        this.matteInFlightByAssetId.set(assetId, promise);
        return promise;
      };

      if (nonBlocking) {
        // Kick off latest-only background read without blocking playback/scrub.
        void startMatteFetch();
        scheduleForwardPrefetch();
        const fallback = this.matteSnapshotsByLayerId.get(layer.layerId);
        if (fallback) {
          dlog.debug("preview", "clymatte.fallback-reused", {
            clipId,
            layerId: layer.layerId,
            requestedTimestampUs: timestampUs,
            matteGeneration: clipHash,
          });
          results.push(fallback);
        }
        continue;
      }

      const snap = await startMatteFetch();
      if (snap) {
        results.push(snap);
      } else {
        const fallback = this.matteSnapshotsByLayerId.get(layer.layerId);
        if (fallback && options.requireSubjectMattes !== true) {
          results.push(fallback);
        }
      }
    }

    return results;
  }

  /**
   * Warm only the text path for an upcoming timeline boundary. This is kept
   * separate from `rasterize` so playback can prepare a font/effect without
   * also decoding or uploading unrelated media for a frame that is not yet
   * visible.
   */
  async prewarmTextAssets(
    scene: EvaluatedScene,
    phase: TextRenderTracePhase = "text-prefetch",
  ): Promise<void> {
    if (!isTauriRuntime()) return;
    // Timeline-boundary prefetch runs alongside playback. Route it through the
    // same latest-only scheduler so it cannot bypass the interactive budget.
    // Session prewarm remains exact: it happens before a clip is needed.
    await this.rasterizeText(scene, phase, phase === "text-prefetch");
  }

  /**
   * Register still-image assets before they become visible. Image decoding is
   * native-owned, so doing this during session initialization prevents the
   * first image boundary from competing with the playback presenter.
   */
  async prewarmImageAssets(scene: EvaluatedScene): Promise<void> {
    if (!isTauriRuntime()) return;
    await this.rasterizeImages(scene);
  }

  /**
   * Smart overlays are evaluated as timeline entities rather than visual scene
   * layers. Keep that distinction explicit while giving preview and export the
   * same native raster representation.
   */
  async rasterizeSmartOverlays(
    activeClips: SmartOverlayClip[],
    time: number,
    width: number,
    height: number,
    options: NativeRasterBridgeOptions,
  ): Promise<NativeRasterLayerSnapshot[]> {
    if (!isTauriRuntime() || activeClips.length === 0) return [];
    if (typeof document === "undefined") {
      throw new Error(
        "Native smart-overlay rasterization requires a canvas-capable desktop runtime",
      );
    }

    const rasterWidth = Math.max(1, Math.round(width));
    const rasterHeight = Math.max(1, Math.round(height));
    // The rendered pixels are time-dependent, so this cache is intentionally
    // frame-addressed. The preview scheduler is responsible for ensuring that
    // only the newest playback frame reaches this method; callers must not
    // turn this into an unbounded background queue.
    //
    // Reference-equality check: stableSerialize does full recursive object
    // serialization. Since Zustand clips are immutable, the array reference
    // only changes on edits — not every frame. Reuse the last serial string
    // when the reference is identical to avoid per-frame string allocation.
    let clipsSerial: string;
    if (
      activeClips === (this._lastSmartOverlayClipsRef as typeof activeClips)
    ) {
      clipsSerial = this._lastSmartOverlayClipsSerial;
    } else {
      clipsSerial = stableSerialize(activeClips);
      this._lastSmartOverlayClipsRef = activeClips;
      this._lastSmartOverlayClipsSerial = clipsSerial;
    }
    const assetId = `native-smart-overlay:${options.frameKey}:${clipsSerial}`;
    const existing = this.assetsById.get(assetId);
    if (existing) {
      await this.register(existing);
      return [snapshot(existing)];
    }

    const canvas = document.createElement("canvas");
    canvas.width = rasterWidth;
    canvas.height = rasterHeight;
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error(
        "Unable to create a 2D context for native smart-overlay rasterization",
      );
    context.clearRect(0, 0, rasterWidth, rasterHeight);
    for (const clip of activeClips) {
      new SmartOverlayRenderer(clip).draw(
        context,
        time - clip.startTime,
        rasterWidth,
        rasterHeight,
      );
    }

    // Keep as Uint8ClampedArray — avoids the O(W×H) Array.from() copy.
    // registerNativeRasterAsset converts to number[] at the Tauri IPC boundary.
    const rgba = context.getImageData(0, 0, rasterWidth, rasterHeight).data;
    // Check whether any pixel has non-zero alpha (every 4th byte starting at index 3).
    let hasVisiblePixels = false;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] > 0) {
        hasVisiblePixels = true;
        break;
      }
    }
    if (!hasVisiblePixels) return [];
    const asset: UploadableNativeRaster = {
      assetId,
      rgba,
      width: rasterWidth,
      height: rasterHeight,
      x: 0,
      y: 0,
      rotation: 0,
      opacity: 1,
      zIndex: 1_000_000,
      blendMode: "normal",
      isText: false,
    };
    await this.register(asset);
    return [snapshot(asset)];
  }

  /**
   * Rasterize normalized vector drawing layers at the requested output scale
   * using the shared `renderDrawingStrokesToCanvas` geometry renderer.
   */
  private async rasterizeDrawings(
    scene: EvaluatedScene,
    rasterScale?: number,
  ): Promise<NativeRasterLayerSnapshot[]> {
    if (!isTauriRuntime() || typeof document === "undefined") return [];
    const drawingLayers = (scene.visualLayers ?? []).filter(
      (layer): layer is EvaluatedDrawingLayer =>
        layer.layerType === "drawing" &&
        layer.opacity > 0 &&
        (layer.strokes.length > 0 || Boolean(layer.shapeSpec)),
    );
    if (drawingLayers.length === 0) return [];

    const scale =
      typeof rasterScale === "number" && Number.isFinite(rasterScale) && rasterScale > 0
        ? rasterScale
        : 1;

    const results: NativeRasterLayerSnapshot[] = [];
    for (const layer of drawingLayers) {
      const displayW = Math.max(1, layer.width || scene.metadata?.canvasWidth || 1920);
      const displayH = Math.max(1, layer.height || scene.metadata?.canvasHeight || 1080);
      const rasterW = Math.max(1, Math.round(displayW * scale));
      const rasterH = Math.max(1, Math.round(displayH * scale));
      const hash = layer.shapeSpec
        ? `shape-${hashShapeSpec(layer.shapeSpec)}`
        : hashDrawingStrokes(layer.strokes);
      const assetId = `native-drawing:${layer.layerId}:${rasterW}x${rasterH}:${hash}`;
      const existing = this.assetsById.get(assetId);
      if (existing) {
        const updated: UploadableNativeRaster = {
          ...existing,
          layerId: layer.layerId,
          ...(rasterW !== displayW ? { displayWidth: displayW } : { displayWidth: undefined }),
          ...(rasterH !== displayH ? { displayHeight: displayH } : { displayHeight: undefined }),
          x: layer.x,
          y: layer.y,
          rotation: layer.rotation,
          opacity: layer.opacity,
          zIndex: layer.zIndex,
        };
        await this.register(updated);
        results.push(snapshot(updated));
        continue;
      }

      const canvas = document.createElement("canvas");
      canvas.width = rasterW;
      canvas.height = rasterH;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.clearRect(0, 0, rasterW, rasterH);
      if (layer.shapeSpec) {
        renderShapeToCanvas(ctx, layer.shapeSpec, rasterW, rasterH, 1);
      } else {
        renderDrawingStrokesToCanvas(ctx, layer.strokes, rasterW, rasterH, 1);
      }

      const rgba = ctx.getImageData(0, 0, rasterW, rasterH).data;
      const asset: UploadableNativeRaster = {
        layerId: layer.layerId,
        assetId,
        rgba,
        width: rasterW,
        height: rasterH,
        ...(rasterW !== displayW ? { displayWidth: displayW } : {}),
        ...(rasterH !== displayH ? { displayHeight: displayH } : {}),
        x: layer.x,
        y: layer.y,
        rotation: layer.rotation,
        opacity: layer.opacity,
        zIndex: layer.zIndex,
        blendMode: "normal",
        isText: false,
      };
      await this.register(asset);
      results.push(snapshot(asset));
    }
    return results;
  }

  /** Re-upload request assets after native device/cache recovery. */
  async reregister(references: NativeRasterLayerSnapshot[]): Promise<boolean> {
    const registrations = await Promise.all(
      references.map(async (reference) => {
        const imageSource = this.imageSourcesById.get(reference.assetId);
        if (imageSource) {
          const isDataOrSvg =
            imageSource.sourcePath.startsWith("data:") ||
            imageSource.sourcePath.startsWith("blob:") ||
            imageSource.sourcePath.endsWith(".svg");
          if (!isDataOrSvg) {
            await registerNativeImageAsset({
              assetId: reference.assetId,
              ...imageSource,
            });
            this.registeredAssetIds.add(reference.assetId);
            return true;
          }
        }

        let asset =
          this.textAssetsById.get(reference.assetId) ??
          this.assetsById.get(reference.assetId);

        if (!asset && reference.assetId.startsWith("native-text:")) {
          for (const promise of this.textCache.values()) {
            try {
              const cached = await promise;
              if (
                cached &&
                cached.assetId === reference.assetId &&
                cached.rgba &&
                cached.rgba.length > 0
              ) {
                asset = {
                  ...cached,
                  isText: true,
                };
                this.textAssetsById.set(reference.assetId, asset);
                break;
              }
            } catch {
              // Ignore failed promises in textCache
            }
          }
        }

        if (asset && asset.rgba && asset.rgba.length > 0) {
          await this.register(asset, true);
          return true;
        }
        return false;
      }),
    );
    return registrations.every(Boolean);
  }

  /** Handle out-of-band GPU cache eviction events from Rust compositor. */
  evict(assetIds: string[]): void {
    for (const assetId of assetIds) {
      this.registeredAssetIds.delete(assetId);
      this._animatedStickerRenderer?.evictFrame(assetId);
      this.assetsById.delete(assetId);
      this.textAssetsById.delete(assetId);
      this.imageCache.delete(assetId);
      this.imageSourcesById.delete(assetId);

      for (const [layerId, snap] of this.textSnapshotsByLayerId.entries()) {
        if (snap.assetId === assetId) {
          this.textSnapshotsByLayerId.delete(layerId);
          this.textVisualSnapshotsByLayerId.delete(layerId);
          this.textVisualBoundsByLayerId.delete(layerId);
          this.textSnapshotListenersByLayerId
            .get(layerId)
            ?.forEach((listener) => listener());
          this.textSnapshotKeysByLayerId.delete(layerId);
          this.textSnapshotBleedByLayerId.delete(layerId);
          this.lastTextPlaybackObservationAtByLayerId.delete(layerId);
        }
      }

      for (const [layerId, snap] of this.stickerSnapshotsByLayerId.entries()) {
        if (snap.assetId === assetId) {
          this.stickerSnapshotsByLayerId.delete(layerId);
          this.stickerSnapshotKeysByLayerId.delete(layerId);
        }
      }
    }
  }

  /**
   * Invalidate and purge all raster assets for a given source file path or asset identity.
   * Immediately reclaims GPU VRAM and JS memory (NLE-style media invalidation).
   */
  async invalidateMediaAsset(sourcePath: string): Promise<void> {
    if (!sourcePath) return;
    const normalized = sourcePath.trim().toLowerCase();
    const assetIdsToEvict: string[] = [];

    for (const [assetId, info] of this.imageSourcesById.entries()) {
      const infoPath = info.sourcePath?.trim().toLowerCase() || "";
      if (
        infoPath === normalized ||
        infoPath.endsWith(normalized) ||
        normalized.endsWith(infoPath)
      ) {
        assetIdsToEvict.push(assetId);
      }
    }

    for (const assetId of assetIdsToEvict) {
      this.imageCache.delete(assetId);
      this.imageSourcesById.delete(assetId);
      this.registeredAssetIds.delete(assetId);
      this.assetsById.delete(assetId);

      // Clear any cached snapshot for layers that used this asset.
      for (const [layerId, snap] of this.imageSnapshotsByLayerId.entries()) {
        if (snap.assetId === assetId) {
          this.imageSnapshotsByLayerId.delete(layerId);
        }
      }

      if (isTauriRuntime()) {
        try {
          await unregisterNativeRasterAsset(assetId);
        } catch {
          // Non-fatal if native runtime is not active
        }
      }
    }
  }

  dispose(): void {
    clearRetainedKineticCache(this.retainedKineticBeatCache);
    this.textPreparationGeneration += 1;
    this.textPreparationScheduler.dispose();
    this.templateRasterizerWorkerClient.dispose();
    this.textCache.clear();
    this.textSnapshotsByLayerId.clear();
    this.textVisualSnapshotsByLayerId.clear();
    this.textVisualBoundsByLayerId.clear();
    this.textSnapshotListenersByLayerId.clear();
    this.textSnapshotKeysByLayerId.clear();
    this.lastTextRasterDiagnostics = {};
    this.textSnapshotBleedByLayerId.clear();
    this.lastTextPlaybackObservationAtByLayerId.clear();
    this.imageCache.clear();
    this.imageSourcesById.clear();
    this.imageSnapshotsByLayerId.clear();
    this.matteSnapshotsByLayerId.clear();
    this.matteSnapshotByAssetId.clear();
    this.matteInFlightByAssetId.clear();
    this.matteLatestTokenByClip.clear();
    this.assetsById.clear();
    this.textAssetsById.clear();
    this.registeredAssetIds.clear();
    this.stickerPreparationScheduler.dispose();
    this.stickerSnapshotsByLayerId.clear();
    this.stickerSnapshotKeysByLayerId.clear();
    this._animatedStickerRenderer?.dispose();
  }

  /**
   * Retrieves the latest raster snapshot for a text or template layer,
   * including its rendered position (x, y) and display dimensions.
   */
  public getTextSnapshot(
    layerId: string,
  ): NativeRasterLayerSnapshot | undefined {
    return this.textSnapshotsByLayerId.get(layerId);
  }

  /**
   * Gets the selection/hit-test bounds for a text layer. These deliberately
   * exclude transparent texture safety pixels while retaining visible effects.
   */
  public getTextVisualSnapshot(
    layerId: string,
  ): NativeTextVisualSnapshot | undefined {
    return this.textVisualSnapshotsByLayerId.get(layerId);
  }

  /** Subscribe to geometry changes for one text layer, not every preview frame. */
  public subscribeToTextVisualSnapshot(
    layerId: string,
    listener: () => void,
  ): () => void {
    let listeners = this.textSnapshotListenersByLayerId.get(layerId);
    if (!listeners) {
      listeners = new Set();
      this.textSnapshotListenersByLayerId.set(layerId, listeners);
    }
    listeners.add(listener);
    return () => {
      listeners?.delete(listener);
      if (listeners?.size === 0) {
        this.textSnapshotListenersByLayerId.delete(layerId);
      }
    };
  }

  private setTextSnapshot(
    layerId: string,
    value: NativeRasterLayerSnapshot,
    visualBounds?: NonNullable<NativeTextRasterAsset["visualBounds"]>,
    selectionBoundsTight?: boolean,
  ): void {
    this.textSnapshotsByLayerId.set(layerId, value);
    if (visualBounds) this.textVisualBoundsByLayerId.set(layerId, visualBounds);

    const localBounds = this.textVisualBoundsByLayerId.get(layerId);
    if (!localBounds) return;
    const displayWidth = value.displayWidth ?? value.width;
    const displayHeight = value.displayHeight ?? value.height;
    const derivedSelectionBoundsTight =
      localBounds.x > 0 ||
      localBounds.y > 0 ||
      localBounds.width < value.width ||
      localBounds.height < value.height;
    const visualSnapshot: NativeTextVisualSnapshot = {
      x: value.x + localBounds.x * (displayWidth / Math.max(1, value.width)),
      y: value.y + localBounds.y * (displayHeight / Math.max(1, value.height)),
      displayWidth:
        localBounds.width * (displayWidth / Math.max(1, value.width)),
      displayHeight:
        localBounds.height * (displayHeight / Math.max(1, value.height)),
      pivotX: value.x + displayWidth / 2,
      pivotY: value.y + displayHeight / 2,
      selectionBoundsTight:
        selectionBoundsTight ??
        this.textVisualSnapshotsByLayerId.get(layerId)?.selectionBoundsTight ??
        derivedSelectionBoundsTight,
    };
    const previous = this.textVisualSnapshotsByLayerId.get(layerId);
    this.textVisualSnapshotsByLayerId.set(layerId, visualSnapshot);
    if (
      previous?.x === visualSnapshot.x &&
      previous.y === visualSnapshot.y &&
      previous.displayWidth === visualSnapshot.displayWidth &&
      previous.displayHeight === visualSnapshot.displayHeight &&
      previous.pivotX === visualSnapshot.pivotX &&
      previous.pivotY === visualSnapshot.pivotY &&
      previous.selectionBoundsTight === visualSnapshot.selectionBoundsTight
    ) {
      return;
    }
    this.textSnapshotListenersByLayerId
      .get(layerId)
      ?.forEach((listener) => listener());
  }

  /**
   * Retrieves the latest raster snapshot for an animated sticker layer.
   */
  public getStickerSnapshot(
    layerId: string,
  ): NativeRasterLayerSnapshot | undefined {
    return this.stickerSnapshotsByLayerId.get(layerId);
  }

  /**
   * Retrieves a registered native raster asset by its asset ID.
   */
  public getRegisteredAsset(
    assetId: string,
  ): UploadableNativeRaster | undefined {
    return this.assetsById.get(assetId) ?? this.textAssetsById.get(assetId);
  }

  /**
   * 3b-i: Evaluate a `ResolvedChoreographyPlan` at `tTicks` using only the
   * engine's `evaluatePlanAt` authority, retaining per-beat bitmaps across
   * frames and ordering `behind < cutout < front`. Re-rasterises strictly on
   * content/style `rasterKey` or `rasterScale` miss.
   */
  public async evaluateKineticBeatLayers(options: {
    plan: ResolvedChoreographyPlan;
    groupTransform?: Parameters<typeof resolveKineticBeatLayersAt>[0]["groupTransform"];
    tTicks: number;
    fps: number;
    outputWidthPx: number;
    outputHeightPx: number;
    rasterScale?: number;
    hasBakedMatte: boolean;
    prefetchHighlight?: boolean;
    rasterizeBeat: Parameters<typeof resolveKineticBeatLayersAt>[0]["rasterizeBeat"];
  }): Promise<{
    snapshots: KineticBeatLayerSnapshot[];
    reRasterCount: number;
    cacheHitCount: number;
    behindCount: number;
    frontCount: number;
    orderWithMatte: typeof orderKineticBeatsWithSubjectMatte;
  }> {
    const res = await resolveKineticBeatLayersAt({
      ...options,
      cache: this.retainedKineticBeatCache,
    });
    return { ...res, orderWithMatte: orderKineticBeatsWithSubjectMatte };
  }

  /** Clears instance-scoped retained kinetic beat entries. */
  public clearKineticBeatCache(): void {
    clearRetainedKineticCache(this.retainedKineticBeatCache);
  }

  /** Returns cache outcomes for the most recent text raster request. */
  public getLastTextRasterDiagnostics(): Record<string, NativeRasterCacheStatus> {
    return { ...this.lastTextRasterDiagnostics };
  }

  private async rasterizeText(
    scene: EvaluatedScene,
    phase: TextRenderTracePhase,
    nonBlocking: boolean,
    rasterScale?: number,
    requestedConsumer?: TextRenderConsumer,
  ): Promise<NativeRasterLayerSnapshot[]> {
    this.lastTextRasterDiagnostics = {};
    const consumer = requestedConsumer ?? (phase === "export" ? "export" : phase === "text-prefetch" ? "prefetch" : "native-preview");
    const textRoutes = resolveDrawableTextSources(scene, consumer);
    const layers = textRoutes.map((route) => route.layer);
    const kineticLayerIds = new Set(textRoutes.filter((route) => route.source === "kinetic-beat").map((route) => route.layer.layerId));
    if (layers.length === 0) return [];

    const safeScale =
      typeof rasterScale === "number" &&
      Number.isFinite(rasterScale) &&
      rasterScale > 0
        ? Math.min(4, Math.max(1, rasterScale))
        : 1;
    const scaleKeySuffix =
      safeScale !== 1 ? `:rs=${safeScale.toFixed(3)}` : "";

    // Phase 3g Item 1: When the dev flag is ON, route any text layer carrying
    // `resolvedChoreography` strictly through `evaluateKineticBeatLayers`
    // (retained per-beat bitmaps + GPU transform/opacity/blur/layerPlane)
    // and NEVER through the flattened `templateRasterizerWorkerClient` path.
    const retainedResults: NativeRasterLayerSnapshot[] = [];
    const regularLayers: typeof layers = [];
    const hasBakedMatteLayer = scene.visualLayers.some((vl) =>
      vl.layerType === "media" &&
      vl.effects?.some((effect) =>
        effect.renderer === "body_cutout" &&
        isUsableSubjectMatteStatus(
          (effect.parameters as { matteArtifact?: { status?: unknown } } | undefined)
            ?.matteArtifact?.status,
        ),
      ),
    );
    for (const layer of layers) {
      const plan = (layer as { resolvedChoreography?: ResolvedChoreographyPlan })
        .resolvedChoreography;
      if (kineticLayerIds.has(layer.layerId) && plan && Array.isArray(plan.beats)) {
        const requestsBehind = plan.beats.some(
          (beat) => beat.layerPlaneIntent === "behind" || beat.layerPlane === "behind",
        );
        if (phase === "export" && requestsBehind && !hasBakedMatteLayer) {
          throw new Error(
            `[NativeRasterBridge] Export blocked: behind-subject kinetic text on layer "${layer.layerId}" ` +
              "requires a baked subject matte (.clymatte). Bake the clip before exporting.",
          );
        }
        const outW = Math.max(1, scene.metadata.canvasWidth || 1920);
        const outH = Math.max(1, scene.metadata.canvasHeight || 1080);
        const tTicks = Math.max(0, Math.round(((layer.time ?? 0) - (layer.clipStartTime ?? 0)) * 1_000_000));
        const fps = plan.fps > 0 ? plan.fps : 30;
        const beatOut = await this.evaluateKineticBeatLayers({
          plan,
          groupTransform: layer.captionGroupTransform,
          tTicks,
          fps,
          outputWidthPx: outW,
          outputHeightPx: outH,
          rasterScale: safeScale,
          hasBakedMatte: hasBakedMatteLayer,
          prefetchHighlight: phase === "visible-playback" || phase === "interactive-preview",
          rasterizeBeat: async (beat, spec) => {
            const beatLayer = createKineticBeatTextLayer(
              layer, beat, spec.outputWidthPx, spec.outputHeightPx, spec.padPx,
            );
            const totalW = beatLayer.width;
            const totalH = beatLayer.height;
            const jobStartedMs = performance.now();
            let rendered: NativeTextRasterAsset;
            try {
              rendered = await rasterizeTextLayerForNative(beatLayer, {
                phase,
                rasterScale: spec.rasterScale,
              });
            } catch (err) {
              dlog.info("text", "text.raster.job", {
                layerId: `${layer.layerId}:${beat.beatId}`,
                kind: textKind(beatLayer),
                phase,
                rasterScale: spec.rasterScale,
                durationMs: Number((performance.now() - jobStartedMs).toFixed(2)),
                path: "retained",
                beatKey: spec.cacheKey,
                outcome: "error",
              });
              throw err;
            }
            const assetId = `native-text:${spec.cacheKey}${rendered.isFallbackFont ? ":fallback" : ""}`;
            const bitmapBytes = Math.max(
              0,
              (rendered.width || totalW) * (rendered.height || totalH) * 4,
            );
            dlog.info("text", "text.raster.job", {
              layerId: `${layer.layerId}:${beat.beatId}`,
              kind: textKind(beatLayer),
              phase,
              rasterScale: spec.rasterScale,
              durationMs: Number((performance.now() - jobStartedMs).toFixed(2)),
              width: rendered.width || totalW,
              height: rendered.height || totalH,
              bitmapBytes,
              fontResolved: rendered.fontResolved ?? !rendered.isFallbackFont,
              path: "retained",
              beatKey: spec.cacheKey,
              outcome: "miss",
            });
            const asset: UploadableNativeRaster = {
              layerId: `${layer.layerId}:${beat.beatId}`,
              assetId,
              rgba: rendered.rgba,
              width: rendered.width || totalW,
              height: rendered.height || totalH,
              displayWidth: (rendered.width || totalW) / spec.rasterScale,
              displayHeight: (rendered.height || totalH) / spec.rasterScale,
              x: 0,
              y: 0,
              rotation: 0,
              opacity: 1,
              zIndex: layer.zIndex,
              blendMode: layer.blendMode,
              isText: true,
              fontResolved: rendered.fontResolved ?? !rendered.isFallbackFont,
            };
            await this.register(asset);
            return {
              assetId,
              widthPx: asset.width,
              heightPx: asset.height,
              padPx: spec.padPx,
              fontResolved: asset.fontResolved,
            };
          },
        });
        for (const snap of beatOut.snapshots) {
          const dispW = snap.widthPx / safeScale;
          const dispH = snap.heightPx / safeScale;
          const placement = transformConvertedKineticBeat(layer,
            snap.transform.translateX * outW, snap.transform.translateY * outH,
            dispW * snap.transform.scaleX, dispH * snap.transform.scaleY, snap.transform.rotateDeg);
          retainedResults.push({
            layerId: `${layer.layerId}:${snap.beatId}`,
            assetId: snap.assetId,
            width: snap.widthPx,
            height: snap.heightPx,
            displayWidth: placement.width,
            displayHeight: placement.height,
            x: placement.centerX - placement.width / 2,
            y: placement.centerY - placement.height / 2,
            rotation: placement.rotation,
            opacity: snap.opacity * (layer.opacity ?? 1),
            zIndex: layer.zIndex,
            blendMode: layer.blendMode || "normal",
            isText: true,
            layerPlane: snap.layerPlane,
            blurParamsVersion: snap.blurRadiusPx > 0.25 ? 1 : 0,
            blurRadiusPx: snap.blurRadiusPx,
          });
        }
        const proxyBounds = kineticSnapshotsBounds(beatOut.snapshots, outW, outH, safeScale);
        if (proxyBounds) {
          const width = Math.max(1, Math.ceil(proxyBounds.width));
          const height = Math.max(1, Math.ceil(proxyBounds.height));
          this.setTextSnapshot(layer.layerId, {
            layerId: layer.layerId,
            assetId: beatOut.snapshots[0]!.assetId,
            width,
            height,
            displayWidth: width,
            displayHeight: height,
            x: proxyBounds.x,
            y: proxyBounds.y,
            rotation: 0,
            opacity: layer.opacity ?? 1,
            zIndex: layer.zIndex,
            blendMode: layer.blendMode || "normal",
            isText: true,
          }, { x: 0, y: 0, width, height }, true);
        }
        const now = Date.now();
        if (this.textTelemetryWindowStartMs === 0) {
          this.textTelemetryWindowStartMs = now;
        }
        this.textTelemetryCacheHits += beatOut.cacheHitCount;
        this.textTelemetryCacheMisses += beatOut.reRasterCount;
        for (const snap of beatOut.snapshots) {
          this.textPresentedAssetsInWindow.add(snap.assetId);
          this.textFreshnessAgeSamplesMs.push(0);
          if (this.textFreshnessAgeSamplesMs.length > 512) {
            this.textFreshnessAgeSamplesMs.shift();
          }
        }
        if (now - this.textTelemetryWindowStartMs >= 1000) {
          const sortedAges = [...this.textFreshnessAgeSamplesMs].sort((a, b) => a - b);
          const pct = (p: number) =>
            sortedAges.length === 0
              ? 0
              : Math.round(sortedAges[Math.min(sortedAges.length - 1, Math.floor(sortedAges.length * p))]);
          const windowMs = Math.max(1, now - this.textTelemetryWindowStartMs);
          dlog.info("text", "text.freshness.window", {
            windowMs,
            cacheHits: this.textTelemetryCacheHits,
            cacheMisses: this.textTelemetryCacheMisses,
            uploadJobs: this.textTelemetryUploadJobs,
            uploadBytes: this.textTelemetryUploadBytes,
            distinctPresented: this.textPresentedAssetsInWindow.size,
            distinctPerSec: Number(((this.textPresentedAssetsInWindow.size * 1000) / windowMs).toFixed(2)),
            ageMsP50: pct(0.5),
            ageMsP95: pct(0.95),
            ageMsMax: sortedAges.length ? Math.round(sortedAges[sortedAges.length - 1]) : 0,
            ageSamples: sortedAges.length,
            layerCount: layers.length,
            path: "retained",
            beatKey: beatOut.snapshots[0]?.cacheKey ?? null,
          });
          this.textTelemetryWindowStartMs = now;
          this.textTelemetryCacheHits = 0;
          this.textTelemetryCacheMisses = 0;
          this.textTelemetryUploadJobs = 0;
          this.textTelemetryUploadBytes = 0;
          this.textFreshnessAgeSamplesMs.length = 0;
          this.textPresentedAssetsInWindow.clear();
        }
        dlog.info("text", "kinetic.retained.dispatch", {
          layerId: layer.layerId,
          beatsVisible: beatOut.snapshots.length,
          reRasterCount: beatOut.reRasterCount,
          cacheHitCount: beatOut.cacheHitCount,
          rasterScale: safeScale,
          path: "retained",
          beatKey: beatOut.snapshots[0]?.cacheKey ?? null,
        });
        continue;
      }
      regularLayers.push(layer);
    }
    if (regularLayers.length === 0) {
      return retainedResults;
    }

    if (
      nonBlocking &&
      (phase === "visible-playback" || phase === "text-prefetch")
    ) {
      const results: NativeRasterLayerSnapshot[] = [...retainedResults];
      for (const layer of regularLayers) {
        const key = buildNativeTextRasterKey(layer);
        const previous = this.textSnapshotsByLayerId.get(layer.layerId);
        const hasCurrentSnapshot =
          this.textSnapshotKeysByLayerId.get(layer.layerId) === key;
        this.lastTextRasterDiagnostics[layer.layerId] = hasCurrentSnapshot
          ? "hit"
          : previous
            ? "reuse"
            : "queued";
        const now = Date.now();
        if (this.textTelemetryWindowStartMs === 0) {
          this.textTelemetryWindowStartMs = now;
        }
        if (previous) {
          this.textPresentedAssetsInWindow.add(previous.assetId);
          const snapTimeSec = this.textSnapshotTimeByLayerId.get(layer.layerId);
          if (
            typeof layer.time === "number" &&
            Number.isFinite(layer.time) &&
            typeof snapTimeSec === "number" &&
            Number.isFinite(snapTimeSec)
          ) {
            const ageMs = Math.max(0, (layer.time - snapTimeSec) * 1000);
            this.textFreshnessAgeSamplesMs.push(ageMs);
            if (this.textFreshnessAgeSamplesMs.length > 512) {
              this.textFreshnessAgeSamplesMs.shift();
            }
          }
        }
        if (hasCurrentSnapshot) {
          this.textTelemetryCacheHits += 1;
        }
        if (now - this.textTelemetryWindowStartMs >= 1000) {
          const sortedAges = [...this.textFreshnessAgeSamplesMs].sort((a, b) => a - b);
          const pct = (p: number) =>
            sortedAges.length === 0
              ? 0
              : Math.round(sortedAges[Math.min(sortedAges.length - 1, Math.floor(sortedAges.length * p))]);
          const windowMs = Math.max(1, now - this.textTelemetryWindowStartMs);
          dlog.info("text", "text.freshness.window", {
            windowMs,
            cacheHits: this.textTelemetryCacheHits,
            cacheMisses: this.textTelemetryCacheMisses,
            uploadJobs: this.textTelemetryUploadJobs,
            uploadBytes: this.textTelemetryUploadBytes,
            distinctPresented: this.textPresentedAssetsInWindow.size,
            distinctPerSec: Number(((this.textPresentedAssetsInWindow.size * 1000) / windowMs).toFixed(2)),
            ageMsP50: pct(0.5),
            ageMsP95: pct(0.95),
            ageMsMax: sortedAges.length ? Math.round(sortedAges[sortedAges.length - 1]) : 0,
            ageSamples: sortedAges.length,
            layerCount: layers.length,
          });
          this.textTelemetryWindowStartMs = now;
          this.textTelemetryCacheHits = 0;
          this.textTelemetryCacheMisses = 0;
          this.textTelemetryUploadJobs = 0;
          this.textTelemetryUploadBytes = 0;
          this.textFreshnessAgeSamplesMs.length = 0;
          this.textPresentedAssetsInWindow.clear();
        }
        const lastObservationAt =
          this.lastTextPlaybackObservationAtByLayerId.get(layer.layerId) ?? 0;
        if (
          (hasCurrentSnapshot || previous) &&
          now - lastObservationAt >= PLAYBACK_TEXT_OBSERVATION_INTERVAL_MS
        ) {
          this.lastTextPlaybackObservationAtByLayerId.set(layer.layerId, now);
        }

        if (!hasCurrentSnapshot) {
          if (layer.textRole === "caption") {
            dlog.info("text", "caption.preview.layer_queued", {
              layerId: layer.layerId,
              phase,
              hasCaptionCue: Boolean(layer.captionCue),
              captionWordCount: layer.captionCue?.words?.length ?? 0,
              captionPresetId: layer.captionPreset?.id ?? null,
              hasTemplateId: Boolean(layer.templateId),
              rasterRoute: layer.captionCue
                ? "caption"
                : layer.templateId || layer.templateSnapshot
                  ? "template"
                  : "plain-text",
            });
          }
          dlog.debug("text", "native-raster-prepare-enqueue", {
            layerId: layer.layerId,
            kind: textKind(layer),
            phase,
            generation: this.textPreparationGeneration,
            hadPreviousSnapshot: Boolean(previous),
            contentLength: layer.text.length,
            width: layer.width,
            height: layer.height,
          });
          this.textPreparationScheduler.enqueue(key, {
            layer,
            key,
            phase,
            generation: this.textPreparationGeneration,
          });
        }

        if (previous) {
          if (!hasCurrentSnapshot) {
            dlog.trace("text", "native-raster-snapshot-reuse", {
              layerId: layer.layerId,
              kind: textKind(layer),
              phase,
              contentLength: layer.text.length,
              snapshotWidth: previous.width,
              snapshotHeight: previous.height,
            });
          }
          const bleed = this.textSnapshotBleedByLayerId.get(layer.layerId);
          const snapScale = bleed?.rasterScale && bleed.rasterScale > 0 ? bleed.rasterScale : 1;
          const texW = previous.width / snapScale;
          const texH = previous.height / snapScale;
          const isTemplate =
            !layer.captionCue &&
            (layer.clipKind === "text-template" || Boolean(layer.templateId));
          const isEffect = Boolean(layer.styleId);
          const isTemplateOrEffect =
            isTemplate || isEffect || Boolean(layer.captionCue);
          const isRichText = Boolean(layer.textRuns && layer.textRuns.length > 0);
          const isExpandedPlainText =
            Boolean(bleed?.expandedPointText) && !isTemplateOrEffect;
          const isContentBoundedTemplate =
            isTemplate && !bleed?.bleedX && !bleed?.bleedY;
          const baseW = isContentBoundedTemplate
            ? (layer as { baseWidth?: number }).baseWidth || texW
            : isExpandedPlainText
              ? (bleed?.baseWidth ??
                (layer as { baseWidth?: number }).baseWidth ??
                layer.width)
              : isRichText
                ? texW
              : (bleed?.baseWidth ??
                (layer as { baseWidth?: number }).baseWidth ??
                layer.width);
          const baseH = isContentBoundedTemplate
            ? (layer as { baseHeight?: number }).baseHeight || texH
            : isExpandedPlainText
              ? (bleed?.baseHeight ??
                (layer as { baseHeight?: number }).baseHeight ??
                layer.height)
              : isRichText
                ? texH
              : (bleed?.baseHeight ??
                (layer as { baseHeight?: number }).baseHeight ??
                layer.height);
          const scaleX = baseW > 0 ? layer.width / baseW : 1;
          const scaleY = baseH > 0 ? layer.height / baseH : 1;
          const displayWidth = isContentBoundedTemplate || isRichText
            ? layer.width
            : texW * scaleX;
          const displayHeight = isContentBoundedTemplate || isRichText
            ? layer.height
            : texH * scaleY;
          const unrotatedSnapshot: NativeRasterLayerSnapshot = {
            ...previous,
            displayWidth,
            displayHeight,
            x:
              bleed?.positionMode === "absolute"
                ? typeof layer.x === "number"
                  ? isExpandedPlainText && !isRichText
                    ? // A recovered point-text raster is larger than the stale
                      // authored box, but its cached offset remains relative to
                      // that box. Reapply it every frame so transforms never
                      // leave the visible text behind its selection overlay.
                      layer.x + (bleed.bleedX ?? 0) * scaleX
                    : isTemplateOrEffect && !isRichText
                      ? layer.x + (bleed.bleedX ?? 0) * scaleX
                      : isRichText
                        ? layer.x
                      : previous.x
                  : previous.x
                : typeof layer.x === "number"
                  ? layer.x + (layer.width - displayWidth) / 2
                  : previous.x,
            y:
              bleed?.positionMode === "absolute"
                ? typeof layer.y === "number"
                  ? isExpandedPlainText && !isRichText
                    ? layer.y + (bleed.bleedY ?? 0) * scaleY
                    : isTemplateOrEffect && !isRichText
                      ? layer.y + (bleed.bleedY ?? 0) * scaleY
                      : isRichText
                        ? layer.y
                      : previous.y
                  : previous.y
                : typeof layer.y === "number"
                  ? layer.y + (layer.height - displayHeight) / 2
                  : previous.y,
            rotation:
              typeof layer.rotation === "number"
                ? layer.rotation
                : previous.rotation,
            opacity:
              typeof layer.opacity === "number"
                ? layer.opacity
                : previous.opacity,
            zIndex:
              typeof layer.zIndex === "number" ? layer.zIndex : previous.zIndex,
            blendMode:
              typeof layer.blendMode === "string"
                ? layer.blendMode
                : previous.blendMode,
            colorGrade:
              typeof layer.blur === "number" && layer.blur > 0
                ? buildBlurBackgroundColorGrade(layer.blur)
                : undefined,
          };
          const updatedSnapshot = positionTextRasterForLayout(
            layer,
            unrotatedSnapshot,
          );
          this.setTextSnapshot(layer.layerId, updatedSnapshot);
          results.push(updatedSnapshot);
        }
      }
      return results;
    }

    const pendingAssets = regularLayers.map(async (layer) => {
      const key = `${buildNativeTextRasterKey(layer)}${scaleKeySuffix}`;
      this.lastTextRasterDiagnostics[layer.layerId] = this.textCache.has(key)
        ? "hit"
        : "miss";
      const hadCachedKey = this.textSnapshotKeysByLayerId.get(layer.layerId) === key;
      const existingBleed = hadCachedKey
        ? this.textSnapshotBleedByLayerId.get(layer.layerId)
        : undefined;
      const asset = await this.getTextRaster(layer, key, phase, safeScale);
      // Pixels are immutable; placement is not. Entry/leave motion and
      // opacity must be expressed as native compositor uniforms instead of
      // causing a new Canvas raster and GPU upload every frame.
      // Compute display dimensions from animation scale so the GPU quad
      // scales the immutable texture rather than triggering re-rasterization.
      const texW = asset.width / safeScale;
      const texH = asset.height / safeScale;
      const isTemplate =
        !layer.captionCue &&
        (layer.clipKind === "text-template" || Boolean(layer.templateId));
      const isEffect = Boolean(layer.styleId);
      const isTemplateOrEffect =
        isTemplate || isEffect || Boolean(layer.captionCue);
      const isRichText = Boolean(layer.textRuns && layer.textRuns.length > 0);
      const isExpandedPlainText =
        Boolean(asset.expandedPointText) && !isTemplateOrEffect;
      const isContentBoundedTemplate =
        isTemplate && !asset.bleedX && !asset.bleedY;
      const preserveInteractiveExpandedPlacement =
        isExpandedPlainText &&
        !existingBleed &&
        phase === "interactive-preview";
      const baseW = isContentBoundedTemplate
        ? (layer as { baseWidth?: number }).baseWidth || texW
        : isExpandedPlainText
          ? (existingBleed?.baseWidth ??
            (layer as { baseWidth?: number }).baseWidth ??
            layer.width)
          : isRichText
            ? texW
          : ((layer as { baseWidth?: number }).baseWidth ?? layer.width);
      const baseH = isContentBoundedTemplate
        ? (layer as { baseHeight?: number }).baseHeight || texH
        : isExpandedPlainText
          ? (existingBleed?.baseHeight ??
            (layer as { baseHeight?: number }).baseHeight ??
            layer.height)
          : isRichText
            ? texH
          : ((layer as { baseHeight?: number }).baseHeight ?? layer.height);
      const scaleX = preserveInteractiveExpandedPlacement
        ? 1
        : baseW > 0
          ? layer.width / baseW
          : 1;
      const scaleY = preserveInteractiveExpandedPlacement
        ? 1
        : baseH > 0
          ? layer.height / baseH
          : 1;
      const displayWidth = isContentBoundedTemplate || isRichText
        ? layer.width
        : texW * scaleX;
      const displayHeight = isContentBoundedTemplate || isRichText
        ? layer.height
        : texH * scaleY;
      const unrotatedPositioned = {
        ...asset,
        displayWidth,
        displayHeight,
        x:
          asset.positionMode === "absolute"
            ? typeof layer.x === "number"
              ? isExpandedPlainText && !isRichText
                ? // Point text expands its texture beyond the authored box.
                  // Its cached bleed is an unscaled placement offset, so a
                  // strict interactive raster must follow the current layer
                  // coordinates just like the non-blocking snapshot path.
                  layer.x + (asset.bleedX ?? 0) * scaleX
                : isTemplateOrEffect && !isRichText
                  ? layer.x + (asset.bleedX ?? 0) * scaleX
                  : isRichText
                    ? layer.x
                  : asset.x
              : asset.x
            : typeof layer.x === "number"
              ? layer.x + (layer.width - displayWidth) / 2
              : asset.x,
        y:
          asset.positionMode === "absolute"
            ? typeof layer.y === "number"
              ? isExpandedPlainText && !isRichText
                ? layer.y + (asset.bleedY ?? 0) * scaleY
                : isTemplateOrEffect && !isRichText
                  ? layer.y + (asset.bleedY ?? 0) * scaleY
                  : isRichText
                    ? layer.y
                  : asset.y
              : asset.y
            : typeof layer.y === "number"
              ? layer.y + (layer.height - displayHeight) / 2
              : asset.y,
        rotation:
          typeof layer.rotation === "number" ? layer.rotation : asset.rotation,
        opacity:
          typeof layer.opacity === "number" ? layer.opacity : asset.opacity,
        zIndex: typeof layer.zIndex === "number" ? layer.zIndex : asset.zIndex,
        blendMode:
          typeof layer.blendMode === "string"
            ? layer.blendMode
            : asset.blendMode,
        colorGrade:
          typeof layer.blur === "number" && layer.blur > 0
            ? buildBlurBackgroundColorGrade(layer.blur)
            : undefined,
      };
      const positioned = positionTextRasterForLayout(
        layer,
        unrotatedPositioned,
      );
      await this.register(positioned);
      const result = snapshot(positioned);
      this.setTextSnapshot(
        layer.layerId,
        result,
        asset.visualBounds,
        asset.selectionBoundsTight,
      );
      // if (layer.clipKind === "text-template" || Boolean(layer.templateId)) {
      //   console.log("[NativeRasterBridge:TemplateSnapshotRegistered]", {
      //     layerId: layer.layerId,
      //     x: result.x,
      //     y: result.y,
      //     displayWidth: result.displayWidth,
      //     displayHeight: result.displayHeight,
      //     positionMode: asset.positionMode,
      //     texWidth: asset.width,
      //     texHeight: asset.height,
      //   });
      // }
      this.textSnapshotKeysByLayerId.set(layer.layerId, key);
      this.textSnapshotBleedByLayerId.set(layer.layerId, {
        bleedX: asset.bleedX ?? 0,
        bleedY: asset.bleedY ?? 0,
        positionMode: asset.positionMode ?? "centered",
        expandedPointText: asset.expandedPointText,
        baseWidth: isExpandedPlainText
          ? (existingBleed?.baseWidth ??
            (preserveInteractiveExpandedPlacement
              ? layer.width
              : ((layer as { baseWidth?: number }).baseWidth ?? layer.width)))
          : ((layer as { baseWidth?: number }).baseWidth ?? layer.width),
        baseHeight: isExpandedPlainText
          ? (existingBleed?.baseHeight ??
            (preserveInteractiveExpandedPlacement
              ? layer.height
              : ((layer as { baseHeight?: number }).baseHeight ?? layer.height)))
          : ((layer as { baseHeight?: number }).baseHeight ?? layer.height),
        rasterScale: safeScale,
      });
      return positioned;
    });

    // Keep a single unsupported/malformed text layer from taking down the
    // complete native frame. Its absence intentionally selects the native
    // text snapshot fallback in buildNativeVideoProjectRequest.
    const rasterResults = await Promise.allSettled(pendingAssets);
    const assets: UploadableNativeRaster[] = [];
    for (const result of rasterResults) {
      if (result.status === "fulfilled") {
        assets.push(result.value);
      } else {
        console.error(
          "[NativeRasterBridge] text-layer-raster-failed",
          result.reason,
        );
      }
    }

    return [...retainedResults, ...assets.map((asset) => snapshot(asset))];
  }

  private getTextRaster(
    layer: NativeTextLayer,
    key: string,
    phase: TextRenderTracePhase,
    rasterScale = 1,
  ): Promise<NativeTextRasterAsset> {
    let raster = this.textCache.get(key);
    if (!raster) {
      this.textTelemetryCacheMisses += 1;
      const startedMs = performance.now();
      dlog.debug("text", "native-raster-cache-miss", {
        layerId: layer.layerId,
        kind: textKind(layer),
        phase,
        contentLength: layer.text.length,
        width: layer.width,
        height: layer.height,
        rasterScale,
      });
      raster = this._buildTextRaster(layer, key, phase, rasterScale);
      void raster.then(
        (asset) => {
          const bitmapBytes = Math.max(0, asset.width * asset.height * 4);
          dlog.info("text", "text.raster.job", {
            layerId: layer.layerId,
            kind: textKind(layer),
            phase,
            rasterScale,
            durationMs: Number((performance.now() - startedMs).toFixed(2)),
            width: asset.width,
            height: asset.height,
            bitmapBytes,
            fontResolved: asset.fontResolved ?? !asset.isFallbackFont,
            outcome: "miss",
          });
        },
        () => {
          dlog.info("text", "text.raster.job", {
            layerId: layer.layerId,
            kind: textKind(layer),
            phase,
            rasterScale,
            durationMs: Number((performance.now() - startedMs).toFixed(2)),
            outcome: "error",
          });
        },
      );
      this.textCache.set(key, raster);
      evictOldest(this.textCache, MAX_TEXT_CACHE_ENTRIES);
      void raster.catch(() => {
        if (this.textCache.get(key) === raster) this.textCache.delete(key);
      });
      void raster.then((asset) => {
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
                if (this.textCache.get(key) === raster) {
                  this.textCache.delete(key);
                }
                void import("@/store/timelineStore")
                  .then(({ useTimelineStore }) => {
                    useTimelineStore.getState().incrementEpoch();
                  })
                  .catch(() => {});
              });
          } else {
            if (this.textCache.get(key) === raster) {
              this.textCache.delete(key);
            }
          }
        }
      });
    } else {
      this.textTelemetryCacheHits += 1;
      dlog.trace("text", "native-raster-cache-hit", {
        layerId: layer.layerId,
        kind: textKind(layer),
        phase,
      });
    }
    return raster;
  }

  private async _buildTextRaster(
    layer: NativeTextLayer,
    key: string,
    phase: TextRenderTracePhase,
    rasterScale = 1,
  ): Promise<NativeTextRasterAsset> {
    const isTemplate =
      !layer.captionCue &&
      (layer.clipKind === "text-template" ||
        Boolean(layer.templateSnapshot) ||
        Boolean(layer.templateId));

    // ── Templates: always off-thread ─────────────────────────────────────────
    if (isTemplate) {
      try {
        const asset = await this.templateRasterizerWorkerClient.rasterize(
          layer,
          key,
          phase,
          rasterScale,
        );
        recordRendererByClipKind(textKind(layer), "worker-template");
        return asset;
      } catch (err) {
        console.warn(
          `[NativeRasterBridge] Worker template rasterize failed for ${layer.layerId}, falling back to main-thread:`,
          err,
        );
        recordRendererByClipKind(textKind(layer), "canvas-2d-fallback");
        return rasterizeTextLayerForNative(layer, { phase, rasterScale });
      }
    }

    // ── Styled effects with a resolved definition: off-thread ─────────────────
    // The main thread resolves and prepares the scene document synchronously
    // (pure data transformation, no async) then sends it to the worker.
    // The cold path (definition not yet cached → store fetch + epoch increment)
    // falls through to the main-thread rasterizer below — it's rare and already
    // triggers a full re-evaluation cycle.
    if (layer.styleId && layer.styleDefinition) {
      const effectDef = layer.styleDefinition as any;
      // Only the canonical scene path (effectDef.scene.effectLayers) is
      // delegated off-thread. The _buildConfig legacy path is CPU-light
      // (no complex animation) and stays on the main thread for simplicity.
      if (effectDef?.scene?.effectLayers) {
        try {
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
          const evalWidth = Math.max(
            authoredWidth,
            Math.ceil(layer.width + 400),
          );
          const evalHeight = Math.max(
            authoredHeight,
            Math.ceil(layer.height + 200),
          );
          // Inject current layer's text and typography into the scene.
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
          const asset =
            await this.templateRasterizerWorkerClient.rasterizeEffect(
              layer,
              canonicalScene,
              evalWidth,
              evalHeight,
              key,
              phase,
              rasterScale,
            );
          recordRendererByClipKind(textKind(layer), "worker-effect");
          return asset;
        } catch (err) {
          console.warn(
            `[NativeRasterBridge] Worker effect rasterize failed for ${layer.layerId}, falling back to main-thread:`,
            err,
          );
          recordRendererByClipKind(textKind(layer), "canvas-2d-fallback");
        }
      }
    }

    // ── Plain text + legacy effects + cold definition path: main thread ────────
    recordRendererByClipKind(textKind(layer), "canvas-2d");
    return rasterizeTextLayerForNative(layer, { phase, rasterScale });
  }

  private async prepareTextAsset(input: TextPreparationInput): Promise<void> {
    const flow = nextFlowId();
    const span = dspan(
      "text",
      "native-raster.prepare",
      {
        layerId: input.layer.layerId,
        kind: textKind(input.layer),
        phase: input.phase,
        generation: input.generation,
        contentLength: input.layer.text.length,
        width: input.layer.width,
        height: input.layer.height,
      },
      flow,
    );
    if (
      input.layer.animationOperation === "animation" ||
      input.layer.time !== undefined
    ) {
      recordAnimationAchievedFrame(input.layer.layerId);
    }
    let asset: NativeTextRasterAsset;
    try {
      asset = await this.getTextRaster(input.layer, input.key, input.phase);
    } catch (error) {
      span.end({
        outcome: "error",
        stage: "raster",
        errorName: error instanceof Error ? error.name : "unknown",
      });
      throw error;
    }
    if (input.generation !== this.textPreparationGeneration) {
      span.end({ outcome: "superseded-before-register" });
      return;
    }
    try {
      await this.register(asset);
    } catch (error) {
      span.end({
        outcome: "error",
        stage: "register",
        errorName: error instanceof Error ? error.name : "unknown",
      });
      throw error;
    }
    if (input.generation !== this.textPreparationGeneration) {
      span.end({ outcome: "superseded-after-register" });
      return;
    }
    const isTemplate =
      !input.layer.captionCue &&
      (input.layer.clipKind === "text-template" ||
        Boolean(input.layer.templateId));
    const isEffect = Boolean(input.layer.styleId);
    const isTemplateOrEffect =
      isTemplate || isEffect || Boolean(input.layer.captionCue);
    const isRichText = Boolean(
      input.layer.textRuns && input.layer.textRuns.length > 0,
    );
    const isExpandedPlainText =
      Boolean(asset.expandedPointText) && !isTemplateOrEffect;
    const isContentBoundedTemplate =
      isTemplate && !asset.bleedX && !asset.bleedY;
    const baseW = isContentBoundedTemplate
      ? (input.layer as { baseWidth?: number }).baseWidth || asset.width
      : isRichText
        ? asset.width
      : ((input.layer as { baseWidth?: number }).baseWidth ??
        input.layer.width);
    const baseH = isContentBoundedTemplate
      ? (input.layer as { baseHeight?: number }).baseHeight || asset.height
      : isRichText
        ? asset.height
      : ((input.layer as { baseHeight?: number }).baseHeight ??
        input.layer.height);
    const scaleX = baseW > 0 ? input.layer.width / baseW : 1;
    const scaleY = baseH > 0 ? input.layer.height / baseH : 1;
    const displayWidth = isContentBoundedTemplate || isRichText
      ? input.layer.width
      : asset.width * scaleX;
    const displayHeight = isContentBoundedTemplate || isRichText
      ? input.layer.height
      : asset.height * scaleY;

    const unrotatedPositioned = {
      ...asset,
      displayWidth,
      displayHeight,
      x: (() => {
        if (asset.positionMode === "absolute") {
          if (typeof input.layer.x !== "number") return asset.x;
          if (isExpandedPlainText && !isRichText) {
            return input.layer.x + (asset.bleedX ?? 0) * scaleX;
          }
          if (isTemplateOrEffect && !isRichText) {
            return input.layer.x + (asset.bleedX ?? 0) * scaleX;
          }
          return isRichText ? input.layer.x : asset.x;
        }
        if (typeof input.layer.x !== "number") return asset.x;
        return input.layer.x + (input.layer.width - displayWidth) / 2;
      })(),
      y: (() => {
        if (asset.positionMode === "absolute") {
          if (typeof input.layer.y !== "number") return asset.y;
          if (isExpandedPlainText && !isRichText) {
            return input.layer.y + (asset.bleedY ?? 0) * scaleY;
          }
          if (isTemplateOrEffect && !isRichText) {
            return input.layer.y + (asset.bleedY ?? 0) * scaleY;
          }
          return isRichText ? input.layer.y : asset.y;
        }
        if (typeof input.layer.y !== "number") return asset.y;
        return input.layer.y + (input.layer.height - displayHeight) / 2;
      })(),
      rotation:
        typeof input.layer.rotation === "number"
          ? input.layer.rotation
          : asset.rotation,
      opacity:
        typeof input.layer.opacity === "number"
          ? input.layer.opacity
          : asset.opacity,
      zIndex:
        typeof input.layer.zIndex === "number"
          ? input.layer.zIndex
          : asset.zIndex,
      blendMode:
        typeof input.layer.blendMode === "string"
          ? input.layer.blendMode
          : asset.blendMode,
    };
    const positioned = positionTextRasterForLayout(
      input.layer,
      unrotatedPositioned,
    );
    this.setTextSnapshot(
      input.layer.layerId,
      snapshot(positioned),
      asset.visualBounds,
      asset.selectionBoundsTight,
    );
    this.textSnapshotKeysByLayerId.set(input.layer.layerId, input.key);
    if (typeof input.layer.time === "number" && Number.isFinite(input.layer.time)) {
      this.textSnapshotTimeByLayerId.set(input.layer.layerId, input.layer.time);
    }
    this.textSnapshotBleedByLayerId.set(input.layer.layerId, {
      bleedX: asset.bleedX ?? 0,
      bleedY: asset.bleedY ?? 0,
      positionMode: asset.positionMode ?? "centered",
      expandedPointText: asset.expandedPointText,
      baseWidth:
        (input.layer as { baseWidth?: number }).baseWidth ?? input.layer.width,
      baseHeight:
        (input.layer as { baseHeight?: number }).baseHeight ??
        input.layer.height,
    });
    span.end({
      outcome: "ready",
      assetWidth: asset.width,
      assetHeight: asset.height,
      displayWidth,
      displayHeight,
      expandedPointText: isExpandedPlainText,
    });
  }

  private async prepareStickerAsset(
    input: StickerPreparationInput,
  ): Promise<void> {
    try {
      const asset = await this.animatedStickerRenderer.render(
        input.layer,
        input.phase,
      );
      if (!asset) return;
      await this.register(asset);
      const snap = snapshot(asset);
      this.stickerSnapshotsByLayerId.set(input.layer.layerId, snap);
      this.stickerSnapshotKeysByLayerId.set(input.layer.layerId, input.key);
    } catch {
      // Best-effort background preparation: never throw
    }
  }

  /**
   * Pre-warms upcoming sticker frames on the timeline ahead of the playhead.
   * Registers the native GPU texture so playback never misses a frame.
   */
  async prewarmStickerAssets(
    scene: EvaluatedScene,
    phase: TelemetryStickerPhase = "sticker-prefetch",
  ): Promise<void> {
    if (!isTauriRuntime()) return;
    const layers = scene.visualLayers.filter(
      (layer): layer is EvaluatedMediaLayer =>
        layer.layerType === "media" &&
        layer.clipKind === "sticker" &&
        layer.stickerFormat === "lottie",
    );
    if (layers.length === 0) return;
    await Promise.all(
      layers.map(async (layer) => {
        try {
          const asset = await this.animatedStickerRenderer.render(layer, phase);
          if (asset) {
            await this.register(asset);
            this.stickerSnapshotsByLayerId.set(layer.layerId, snapshot(asset));
          }
        } catch {
          // prewarm is best-effort, never throw
        }
      }),
    );
  }

  private async rasterizeAnimatedStickers(
    scene: EvaluatedScene,
    phase: TelemetryStickerPhase = "visible-playback",
    nonBlocking = false,
    rasterScale?: number,
  ): Promise<NativeRasterLayerSnapshot[]> {
    const layers = scene.visualLayers.filter(
      (layer): layer is EvaluatedMediaLayer =>
        layer.layerType === "media" &&
        layer.clipKind === "sticker" &&
        layer.stickerFormat === "lottie",
    );
    if (layers.length === 0) return [];

    if (nonBlocking) {
      const results: NativeRasterLayerSnapshot[] = [];
      for (const layer of layers) {
        const stickerId =
          layer.stickerSourceId || layer.mediaId.replace("sticker-", "");
        const speed = Number(layer.stickerSettings?.speed ?? 1);
        const rawFrame = Math.max(
          0,
          Math.floor(layer.sourceTime * Math.max(0, speed) * 30),
        );
        const key = `${layer.layerId}:${stickerId}:${rawFrame}:${Math.ceil(layer.width)}x${Math.ceil(layer.height)}`;

        const hasCurrentSnapshot =
          this.stickerSnapshotKeysByLayerId.get(layer.layerId) === key;
        const previous = this.stickerSnapshotsByLayerId.get(layer.layerId);

        if (!hasCurrentSnapshot) {
          this.stickerPreparationScheduler.enqueue(key, {
            layer,
            key,
            phase,
          });
        }

        if (previous) {
          const updated: NativeRasterLayerSnapshot = {
            ...previous,
            x: typeof layer.x === "number" ? layer.x : previous.x,
            y: typeof layer.y === "number" ? layer.y : previous.y,
            rotation:
              typeof layer.rotation === "number"
                ? layer.rotation
                : previous.rotation,
            opacity:
              typeof layer.opacity === "number"
                ? layer.opacity
                : previous.opacity,
            zIndex:
              typeof layer.zIndex === "number" ? layer.zIndex : previous.zIndex,
            blendMode:
              typeof layer.blendMode === "string"
                ? layer.blendMode
                : previous.blendMode,
          };
          this.stickerSnapshotsByLayerId.set(layer.layerId, updated);
          results.push(updated);
        } else {
          // Await initial render if no previous frame exists so it displays on entry
          try {
            const asset = await this.animatedStickerRenderer.render(
              layer,
              phase,
            );
            if (asset) {
              await this.register(asset);
              const snap = snapshot(asset);
              this.stickerSnapshotsByLayerId.set(layer.layerId, snap);
              this.stickerSnapshotKeysByLayerId.set(layer.layerId, key);
              results.push(snap);
              // Pre-warm next 3 frames asynchronously on seek/entry
              this.animatedStickerRenderer.prewarmFrames(
                layer,
                3,
                30,
                rasterScale,
              );
            }
          } catch {
            // Best-effort: do not throw to caller
          }
        }
      }
      return results;
    }

    const assets = await Promise.all(
      layers.map(async (layer) => {
        try {
          const asset = await this.animatedStickerRenderer.render(layer, phase);
          if (asset) {
            await this.register(asset);
            const snap = snapshot(asset);
            this.stickerSnapshotsByLayerId.set(layer.layerId, snap);
            return snap;
          }
        } catch {
          // Best-effort: return null on failure
        }
        return null;
      }),
    );
    return assets.filter(
      (snap): snap is NativeRasterLayerSnapshot => snap !== null,
    );
  }

  /**
   * Still images are native RGBA assets, not YUV video layers. Keeping this
   * distinction at the raster bridge preserves PNG/WebP alpha while allowing
   * the native compositor to own the final transform and blend operation.
   */
  private async rasterizeImages(
    scene: EvaluatedScene,
    nonBlocking = false,
  ): Promise<NativeRasterLayerSnapshot[]> {
    const layers = scene.visualLayers.filter(
      (layer): layer is EvaluatedMediaLayer =>
        layer.layerType === "media" &&
        layer.mediaType === "image" &&
        layer.stickerFormat !== "gif" &&
        layer.stickerFormat !== "lottie",
    );
    if (layers.length === 0) return [];

    // ── Non-blocking fast path (live playback) ─────────────────────────────
    // For each image layer, if registration is already in flight or complete,
    // return the cached snapshot immediately with updated animated transform
    // values. This mirrors the sticker and text non-blocking paths so that
    // visualKeyframes-driven position/opacity changes (e.g. slide-in animation)
    // apply every frame without waiting for Tauri IPC to complete.
    // If no cached snapshot exists yet (first time this clip is seen), fall
    // through to the blocking path so the image appears on clip entry.
    if (nonBlocking) {
      const results: NativeRasterLayerSnapshot[] = [];
      const pendingFirstFrameLayers: typeof layers = [];

      for (const layer of layers) {
        const width = Math.max(1, Math.round(layer.sourceWidth ?? layer.width));
        const height = Math.max(
          1,
          Math.round(layer.sourceHeight ?? layer.height),
        );
        const displayWidth = Math.max(1, layer.width);
        const displayHeight = Math.max(1, layer.height);
        const assetId = buildNativeImageAssetId(
          layer.sourcePath,
          width,
          height,
        );

        const previous = this.imageSnapshotsByLayerId.get(layer.layerId);
        const registrationInFlight = this.imageCache.has(assetId);

        if (
          previous &&
          (registrationInFlight || this.registeredAssetIds.has(assetId))
        ) {
          // Asset registered (or registering) — apply current animated transforms.
          const colorGrade = getNativeColorGrade(
            layer.adjustments,
            layer.colorGrade,
            layer.filter,
            layer.effects,
          );
          const updated: NativeRasterLayerSnapshot = {
            ...previous,
            x: layer.x,
            y: layer.y,
            width,
            height,
            ...(displayWidth !== width ? { displayWidth } : {}),
            ...(displayHeight !== height ? { displayHeight } : {}),
            rotation: layer.rotation,
            opacity: layer.opacity,
            zIndex: layer.zIndex,
            blendMode: layer.blendMode,
            ...(colorGrade ? { colorGrade } : {}),
          };
          this.imageSnapshotsByLayerId.set(layer.layerId, updated);
          results.push(updated);
        } else {
          // No cached snapshot — must block for first-frame registration.
          pendingFirstFrameLayers.push(layer);
        }
      }

      if (pendingFirstFrameLayers.length > 0) {
        // Await first-frame registrations so new clips appear immediately,
        // then merge into results.
        const firstFrameAssets = await this._rasterizeImageLayersBlocking(
          pendingFirstFrameLayers,
        );
        results.push(...firstFrameAssets);
      }

      return results;
    }

    // ── Blocking path (pause / seek / export) ─────────────────────────────
    const assets = await this._rasterizeImageLayersBlocking(layers);
    return assets;
  }

  /**
   * Core blocking image rasterization — awaits every registration promise.
   * Called directly during pause/seek and for first-frame entries during playback.
   */
  private async _rasterizeImageLayersBlocking(
    layers: EvaluatedMediaLayer[],
  ): Promise<NativeRasterLayerSnapshot[]> {
    const assets = await Promise.all(
      layers.map((layer) => {
        // Placement changes on every transform frame; the source texture does
        // not. Registering by display dimensions caused a fresh decode/upload
        // for every resize. Keep the immutable source resource keyed by source
        // dimensions and send placement dimensions separately to the compositor.
        const width = Math.max(1, Math.round(layer.sourceWidth ?? layer.width));
        const height = Math.max(
          1,
          Math.round(layer.sourceHeight ?? layer.height),
        );
        const displayWidth = Math.max(1, layer.width);
        const displayHeight = Math.max(1, layer.height);
        const assetId = buildNativeImageAssetId(
          layer.sourcePath,
          width,
          height,
        );
        this.imageSourcesById.set(assetId, {
          sourcePath: layer.sourcePath,
          width,
          height,
        });
        let registration = this.imageCache.get(assetId);
        if (!registration) {
          const isDataOrSvg =
            layer.sourcePath.startsWith("data:") ||
            layer.sourcePath.startsWith("blob:") ||
            layer.sourcePath.endsWith(".svg");

          if (isDataOrSvg) {
            registration = (async () => {
              const canvas =
                typeof OffscreenCanvas !== "undefined"
                  ? new OffscreenCanvas(width, height)
                  : document.createElement("canvas");
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext("2d") as
                | OffscreenCanvasRenderingContext2D
                | CanvasRenderingContext2D
                | null;
              if (!ctx) {
                throw new Error(
                  "Could not acquire 2D canvas context for image rasterization",
                );
              }
              const img = new Image();
              img.crossOrigin = "anonymous";
              img.src = layer.sourcePath;
              if (!img.complete) {
                await new Promise<void>((resolve, reject) => {
                  img.onload = () => resolve();
                  img.onerror = (e) =>
                    reject(
                      new Error(
                        `Failed to load image source ${layer.sourcePath}: ${e}`,
                      ),
                    );
                });
              }
              ctx.clearRect(0, 0, width, height);
              ctx.drawImage(img, 0, 0, width, height);
              const rgba = ctx.getImageData(0, 0, width, height).data;
              const asset: UploadableNativeRaster = {
                assetId,
                rgba,
                width,
                height,
                x: layer.x,
                y: layer.y,
                rotation: layer.rotation,
                opacity: layer.opacity,
                zIndex: layer.zIndex,
                blendMode: layer.blendMode,
                isText: false,
              };
              await this.register(asset);
              this.registeredAssetIds.add(assetId);
            })();
          } else {
            registration = registerNativeImageAsset({
              assetId,
              sourcePath: layer.sourcePath,
              width,
              height,
            }).then(() => {
              this.registeredAssetIds.add(assetId);
            });
          }
          this.imageCache.set(assetId, registration);
          void registration.catch(() => {
            if (this.imageCache.get(assetId) === registration)
              this.imageCache.delete(assetId);
            this.registeredAssetIds.delete(assetId);
          });
        }
        return registration.then(() => {
          const colorGrade = getNativeColorGrade(
            layer.adjustments,
            layer.colorGrade,
            layer.filter,
            layer.effects,
          );
          const snap: NativeRasterLayerSnapshot = {
            assetId,
            width,
            height,
            ...(displayWidth !== width ? { displayWidth } : {}),
            ...(displayHeight !== height ? { displayHeight } : {}),
            x: layer.x,
            y: layer.y,
            rotation: layer.rotation,
            opacity: layer.opacity,
            zIndex: layer.zIndex,
            blendMode: layer.blendMode,
            isText: false,
            ...(colorGrade ? { colorGrade } : {}),
          };
          // Cache the snapshot so the non-blocking path can return it
          // with updated animated transforms on subsequent playback frames.
          this.imageSnapshotsByLayerId.set(layer.layerId, snap);
          return snap;
        });
      }),
    );

    return assets;
  }

  private async rasterizeBackground(
    scene: EvaluatedScene,
    frameKey: number,
  ): Promise<NativeRasterLayerSnapshot[]> {
    const background = scene.metadata.canvasBackground;
    if (
      !background ||
      background.isTransparent ||
      background.type === "solid" ||
      (background.type !== "gradient" && background.type !== "shader")
    )
      return [];
    if (typeof document === "undefined") {
      throw new Error(
        "Native raster background requires a canvas-capable desktop runtime",
      );
    }

    const width = Math.max(1, Math.round(scene.metadata.canvasWidth));
    const height = Math.max(1, Math.round(scene.metadata.canvasHeight));
    // Gradients are immutable for a given configuration and dimensions. The
    // old frame-keyed identity forced a full-canvas getImageData() and native
    // upload on every playback frame even though the pixels never changed.
    // Shaders are time-dependent and remain frame-addressed until they have a
    // native procedural implementation.
    const backgroundIdentity = stableSerialize(background);
    const timeDependent = background.type === "shader";
    const assetId = timeDependent
      ? `native-background:${frameKey}:${backgroundIdentity}`
      : `native-background:${backgroundIdentity}:${width}x${height}`;
    const existing = this.assetsById.get(assetId);
    if (existing) {
      await this.register(existing);
      return [snapshot(existing)];
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context)
      throw new Error(
        "Unable to create a 2D context for native background rasterization",
      );
    drawCanvasBackground(
      context,
      background,
      width,
      height,
      scene.metadata.time,
    );
    const asset: UploadableNativeRaster = {
      assetId,
      // Keep as Uint8ClampedArray — avoids the O(W×H) Array.from() copy.
      // registerNativeRasterAsset converts to number[] at the Tauri IPC boundary.
      rgba: context.getImageData(0, 0, width, height).data,
      width,
      height,
      x: 0,
      y: 0,
      rotation: 0,
      opacity: 1,
      zIndex: -1_000_000,
      blendMode: "normal",
      isText: false,
    };
    await this.register(asset);
    return [snapshot(asset)];
  }

  private async register(
    asset: UploadableNativeRaster,
    force = false,
  ): Promise<void> {
    const isText = asset.isText || asset.assetId.startsWith("native-text:");
    if (isText) {
      this.textAssetsById.delete(asset.assetId);
      this.textAssetsById.set(asset.assetId, asset);
      while (this.textAssetsById.size > MAX_TEXT_CACHE_ENTRIES) {
        const oldestId = this.textAssetsById.keys().next().value as
          | string
          | undefined;
        if (!oldestId) break;
        this.textAssetsById.delete(oldestId);
        this.registeredAssetIds.delete(oldestId);
      }
    } else {
      if (asset.rgba && asset.rgba.length > 0) {
        this.assetsById.delete(asset.assetId);
        this.assetsById.set(asset.assetId, asset);
        while (this.assetsById.size > MAX_REGISTERED_ASSETS) {
          const oldestId = this.assetsById.keys().next().value as
            | string
            | undefined;
          if (!oldestId) break;
          this.assetsById.delete(oldestId);
          this.registeredAssetIds.delete(oldestId);
        }
      }
    }

    if (!force && this.registeredAssetIds.has(asset.assetId)) return;
    if (asset.rgba && asset.rgba.length > 0) {
      await registerNativeRasterAsset(
        asset as NativeRasterLayerSnapshot & {
          rgba: number[] | Uint8ClampedArray;
        },
      );
      if (isText) {
        const uploadBytes =
          asset.rgba instanceof Uint8ClampedArray
            ? asset.rgba.byteLength
            : asset.rgba.length;
        this.textTelemetryUploadJobs += 1;
        this.textTelemetryUploadBytes += uploadBytes;
        const kbeatIdx = asset.assetId.indexOf("kbeat:");
        dlog.info("text", "text.upload", {
          assetId: asset.assetId,
          width: asset.width,
          height: asset.height,
          uploadBytes,
          path: kbeatIdx >= 0 ? "retained" : "flattened",
          ...(kbeatIdx >= 0 ? { beatKey: asset.assetId.slice(kbeatIdx) } : {}),
        });
      }
      this.registeredAssetIds.add(asset.assetId);
    }
  }
}
