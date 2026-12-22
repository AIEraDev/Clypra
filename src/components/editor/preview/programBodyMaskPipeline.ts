import type { EvaluatedMediaLayer, EvaluatedScene } from "@/core/evaluation/types";
import { bodyMaskCache, makeBodyMaskCacheKey, segmentBodyMask } from "@/features/body-effects";
import {
  applyCustomMaskStrokesToRgba,
  hashCustomMaskStrokes,
  type CutoutBrushStroke,
} from "@/store/cutoutBrushStore";
import {
  buildMaskLookaheadRequests,
  makeMaskLookaheadWindowKey,
} from "@/features/body-effects/segmentation/maskLookahead";
import { dlog } from "@/lib/devLog";
import type { NativeRasterLayerSnapshot } from "@/lib/platform/nativeCore";
import {
  isTauriRuntime,
  registerNativeRasterAsset,
} from "@/lib/platform/tauri";

const GLOBAL_MAX_BODY_MASKS = 16; // ~59MB at 3.68MB/mask — well under the shared 128MB Rust pool

const BODY_MASK_RENDERERS = new Set([
  "body_outline",
  "body_glow",
  "body_segmentation_glow",
  "body_particles",
  "body_cutout",
  "subject_cutout",
]);

function extractMaskTime(assetId: string): number {
  const parts = assetId.split(":");
  return parseFloat(parts[parts.length - 2]) || 0;
}

export interface ProgramBodyMaskPipelineOptions {
  isActive: () => boolean;
  isPlaying: () => boolean;
  getPlaybackDirection?: () => 1 | -1;
  scheduleNextFrame: () => void;
}

export interface ProgramBodyMaskPipeline {
  purgeMaskFromRegistry: (assetId: string) => void;
  rasterizeNativeBodyMasks: (
    scene: EvaluatedScene,
    videoElements: Map<string, HTMLVideoElement>,
  ) => Promise<NativeRasterLayerSnapshot[]>;
  dispose: () => void;
}

/**
 * Creates a session-scoped pipeline for standalone media element caching,
 * bounded LRU body-mask registration, and demand-driven AI segmentation.
 */
export function createProgramBodyMaskPipeline(
  options: ProgramBodyMaskPipelineOptions,
): ProgramBodyMaskPipeline {
  const standaloneVideoCache = new Map<string, HTMLVideoElement>();
  const standaloneImageCache = new Map<string, HTMLImageElement>();
  const nativeBodyMaskInFlight = new Map<
    string,
    Promise<NativeRasterLayerSnapshot | null>
  >();
  const nativeBodyMaskAssetsById = new Map<
    string,
    NativeRasterLayerSnapshot & { rgba?: Uint8ClampedArray | number[] }
  >();
  const activeMaskAnalysesByClip = new Map<string, number>();
  const lookaheadVideoCache = new Map<string, HTMLVideoElement>();
  const lookaheadInFlightByClip = new Map<string, Promise<void>>();
  const lookaheadWindowByClip = new Map<string, { key: string; generation: number }>();
  const lookaheadGenerationByClip = new Map<string, number>();
  const lastVisibleTimeByClip = new Map<string, number>();
  let disposed = false;

  const emitMaskStatus = (
    clipId: string,
    status: "analyzing" | "ready" | "idle",
    durationMs?: number,
  ): void => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("clypra:remove-bg-status", {
        detail: { clipId, status, ...(durationMs !== undefined ? { durationMs } : {}) },
      }),
    );
  };

  const beginMaskAnalysis = (clipId: string, visibleFramePending: boolean): void => {
    const active = (activeMaskAnalysesByClip.get(clipId) ?? 0) + 1;
    activeMaskAnalysesByClip.set(clipId, active);
    if (active === 1 && visibleFramePending) emitMaskStatus(clipId, "analyzing");
  };

  const endMaskAnalysis = (
    clipId: string,
    status: "ready" | "idle",
    durationMs: number,
  ): void => {
    const active = Math.max(0, (activeMaskAnalysesByClip.get(clipId) ?? 1) - 1);
    if (active === 0) {
      activeMaskAnalysesByClip.delete(clipId);
      emitMaskStatus(clipId, status, durationMs);
    } else {
      activeMaskAnalysesByClip.set(clipId, active);
    }
  };

  // Insertion-ordered (JS Maps preserve insertion order), so delete+re-set = LRU touch.
  const globalMaskRegistry = new Map<
    string,
    { baseAssetId: string; time: number }
  >();
  // Index only — never independently decides what to evict.
  const maskIdsByBaseId = new Map<string, Set<string>>();

  const getOrCreateStandaloneVideo = (
    clipId: string,
    sourcePath: string,
  ): HTMLVideoElement => {
    let video = standaloneVideoCache.get(clipId);
    if (!video) {
      video = document.createElement("video");
      video.crossOrigin = "anonymous";
      video.preload = "auto";
      video.muted = true;
      video.volume = 0;
      video.playsInline = true;
      video.style.cssText =
        "position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0.001;pointer-events:none;";
      video.src = sourcePath;
      document.body.appendChild(video);
      video.load();
      standaloneVideoCache.set(clipId, video);
    } else if (video.src !== sourcePath) {
      video.src = sourcePath;
      video.load();
    }
    return video;
  };

  const getOrCreateStandaloneImage = (
    sourcePath: string,
  ): HTMLImageElement => {
    let img = standaloneImageCache.get(sourcePath);
    if (!img) {
      img = new Image();
      img.crossOrigin = "anonymous";
      img.src = sourcePath;
      standaloneImageCache.set(sourcePath, img);
    }
    return img;
  };

  const getOrCreateLookaheadVideo = (
    clipId: string,
    source: HTMLVideoElement,
    sourcePath: string,
  ): HTMLVideoElement => {
    let video = lookaheadVideoCache.get(clipId);
    if (!video) {
      video = source.cloneNode(false) as HTMLVideoElement;
      video.crossOrigin = source.crossOrigin || "anonymous";
      video.preload = "auto";
      video.muted = true;
      video.volume = 0;
      video.playsInline = true;
      video.style.cssText =
        "position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0.001;pointer-events:none;";
      video.src = source.currentSrc || source.src || sourcePath;
      document.body.appendChild(video);
      video.load();
      lookaheadVideoCache.set(clipId, video);
    }
    return video;
  };

  const seekLookaheadVideo = async (video: HTMLVideoElement, time: number): Promise<boolean> => {
    if (Math.abs(video.currentTime - time) <= 0.02 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      return true;
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        video.removeEventListener("seeked", onSeeked);
        resolve(value);
      };
      const onSeeked = () => finish(!video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
      const timeout = window.setTimeout(() => finish(false), 900);
      video.addEventListener("seeked", onSeeked, { once: true });
      try {
        video.currentTime = Math.max(0, time);
      } catch {
        finish(false);
      }
    });
  };

  const purgeMaskFromRegistry = (assetId: string): void => {
    const entry = globalMaskRegistry.get(assetId);
    if (!entry) return;
    globalMaskRegistry.delete(assetId);
    maskIdsByBaseId.get(entry.baseAssetId)?.delete(assetId);
    nativeBodyMaskAssetsById.delete(assetId);
  };

  const touchGlobalMask = (
    assetId: string,
    baseAssetId: string,
    time: number,
  ): void => {
    if (globalMaskRegistry.has(assetId)) {
      globalMaskRegistry.delete(assetId); // bump recency
    } else {
      let ids = maskIdsByBaseId.get(baseAssetId);
      if (!ids) {
        ids = new Set();
        maskIdsByBaseId.set(baseAssetId, ids);
      }
      ids.add(assetId);
    }
    globalMaskRegistry.set(assetId, { baseAssetId, time });

    while (globalMaskRegistry.size > GLOBAL_MAX_BODY_MASKS) {
      const oldestId = globalMaskRegistry.keys().next().value;
      if (!oldestId) break;
      purgeMaskFromRegistry(oldestId);
    }
  };

  const findNewestMaskForClip = (baseAssetId: string): string | null => {
    const ids = maskIdsByBaseId.get(baseAssetId);
    if (!ids || ids.size === 0) return null;
    let newestId: string | null = null;
    let newestTime = -Infinity;
    for (const id of ids) {
      const entry = globalMaskRegistry.get(id);
      if (entry && entry.time > newestTime) {
        newestTime = entry.time;
        newestId = id;
      }
    }
    return newestId;
  };

  const ensureNativeBodyMaskAssetRegistered = async (
    baseAssetId: string,
    asset: NativeRasterLayerSnapshot & {
      rgba: Uint8ClampedArray | number[];
    },
    force = false,
  ): Promise<void> => {
    if (!force && globalMaskRegistry.has(asset.assetId)) {
      touchGlobalMask(
        asset.assetId,
        baseAssetId,
        extractMaskTime(asset.assetId),
      );
      return;
    }

    try {
      await registerNativeRasterAsset(asset);
      // Discard massive 3.6MB raw rgba array; keep only ~120-byte metadata
      nativeBodyMaskAssetsById.set(asset.assetId, {
        ...asset,
        rgba: undefined,
      });
      touchGlobalMask(
        asset.assetId,
        baseAssetId,
        extractMaskTime(asset.assetId),
      );
    } catch (err) {
      purgeMaskFromRegistry(asset.assetId);
      throw err;
    }
  };

  const scheduleLookaheadForLayer = (
    layer: EvaluatedMediaLayer,
    bodyEffects: typeof layer.effects,
    source: CanvasImageSource,
    width: number,
    height: number,
  ): void => {
    if (!(source instanceof HTMLVideoElement)) {
      return;
    }
    const mode = options.isPlaying() ? "playback" : "paused";
    const direction = options.getPlaybackDirection?.() ?? 1;
    const previousTime = lastVisibleTimeByClip.get(layer.clipId);
    const timeJumped = previousTime !== undefined && Math.abs(layer.sourceTime - previousTime) > 0.25;
    const directionChanged = previousTime !== undefined && options.isPlaying() &&
      Math.sign(layer.sourceTime - previousTime) !== direction &&
      Math.abs(layer.sourceTime - previousTime) > 0.01;
    lastVisibleTimeByClip.set(layer.clipId, layer.sourceTime);
    if (timeJumped || directionChanged) {
      const generation = (lookaheadGenerationByClip.get(layer.clipId) ?? 0) + 1;
      lookaheadGenerationByClip.set(layer.clipId, generation);
      lookaheadWindowByClip.delete(layer.clipId);
      dlog("preview", "remove-bg:lookahead-invalidated", {
        clipId: layer.clipId,
        reason: timeJumped ? "seek-jump" : "direction-change",
        generation,
        timeDelta: previousTime === undefined ? 0 : layer.sourceTime - previousTime,
      });
    }
    if (lookaheadInFlightByClip.has(layer.clipId)) return;
    const windowKey = makeMaskLookaheadWindowKey(layer.sourceTime, mode, direction);
    const generation = lookaheadGenerationByClip.get(layer.clipId) ?? 0;
    if (lookaheadWindowByClip.get(layer.clipId)?.key === windowKey) return;
    lookaheadWindowByClip.set(layer.clipId, { key: windowKey, generation });
    const video = getOrCreateLookaheadVideo(layer.clipId, source, layer.sourcePath);
    const requests = buildMaskLookaheadRequests({
      currentTime: layer.sourceTime,
      duration: video.duration,
      mode,
      direction,
    }).slice(1);
    if (requests.length === 0) return;

    dlog("preview", "remove-bg:lookahead-window", {
      clipId: layer.clipId,
      mode,
      direction,
      windowKey,
      generation,
      requestCount: requests.length,
    });

    const job = (async () => {
      for (const request of requests) {
        if (
          disposed ||
          !options.isActive() ||
          lookaheadGenerationByClip.get(layer.clipId) !== generation
        ) return;
        if (!(await seekLookaheadVideo(video, request.time))) continue;
        for (const effect of bodyEffects ?? []) {
          const renderer = (effect.renderer || effect.effectId)
            .replace(/^fx-/, "")
            .replace(/-/g, "_")
            .toLowerCase();
          const maskKey = makeBodyMaskCacheKey({
            clipId: layer.clipId,
            effectId: effect.effectId,
            renderer,
            time: request.time,
            width,
            height,
          });
          const baseAssetId = `${layer.layerId}_${effect.effectId}`;
          const assetId = `${baseAssetId}:${maskKey}`;
          if (nativeBodyMaskAssetsById.has(assetId) || nativeBodyMaskInFlight.has(assetId)) continue;

          const startedAt = performance.now();
          dlog("preview", "remove-bg:mask-request", {
            clipId: layer.clipId,
            renderer,
            time: request.time,
            width,
            height,
            priority: "lookahead",
          });
          const mask = await segmentBodyMask(video, {
            clipId: layer.clipId,
            effectId: effect.effectId,
            renderer,
            time: request.time,
            width,
            height,
          }, "lookahead");
          if (
            disposed ||
            !mask ||
            lookaheadGenerationByClip.get(layer.clipId) !== generation
          ) continue;
          const nativeAsset: NativeRasterLayerSnapshot & { rgba: Uint8ClampedArray | number[] } = {
            assetId,
            rgba: mask.data,
            width: mask.width,
            height: mask.height,
            x: 0,
            y: 0,
            rotation: 0,
            opacity: 0,
            zIndex: -2147483648,
            blendMode: "normal",
            isMask: true,
          };
          await ensureNativeBodyMaskAssetRegistered(baseAssetId, nativeAsset);
          dlog("preview", "remove-bg:mask-ready", {
            clipId: layer.clipId,
            renderer,
            width: mask.width,
            height: mask.height,
            durationMs: Math.round(performance.now() - startedAt),
            priority: "lookahead",
          });
        }
      }
    })().finally(() => {
      lookaheadInFlightByClip.delete(layer.clipId);
      if (!disposed && options.isActive() && !options.isPlaying()) options.scheduleNextFrame();
    });
    lookaheadInFlightByClip.set(layer.clipId, job);
  };

  /**
   * Promote completed WebView segmentation results into immutable native
   * mask assets. Segmentation remains demand-driven and in-flight work is
   * deduplicated, so a missing mask never blocks or thrashes the preview.
   */
  const rasterizeNativeBodyMasks = async (
    scene: EvaluatedScene,
    videoElements: Map<string, HTMLVideoElement>,
  ): Promise<NativeRasterLayerSnapshot[]> => {
    if (!isTauriRuntime()) return [];
    const assets: NativeRasterLayerSnapshot[] = [];
    const mediaLayers = scene.visualLayers.filter(
      (layer): layer is EvaluatedMediaLayer => layer.layerType === "media",
    );

    for (const layer of mediaLayers) {
      const bodyEffects = (layer.effects ?? []).filter((effect) => {
        const renderer = (effect.renderer || effect.effectId)
          .replace(/^fx-/, "")
          .replace(/-/g, "_")
          .toLowerCase();
        return effect.intensity > 0.001 && BODY_MASK_RENDERERS.has(renderer);
      });
      if (bodyEffects.length === 0) continue;

      let source: CanvasImageSource | null = null;
      let matchType: "exact" | "prefix" | "standalone" | "image" | "none" =
        "none";

      if (layer.mediaType === "image") {
        const img = getOrCreateStandaloneImage(layer.sourcePath);
        if (img.complete && img.naturalWidth > 0) {
          source = img;
          matchType = "image";
        }
      } else {
        source = videoElements.get(`${layer.clipId}-${layer.mediaId}`) ?? null;
        if (source) {
          matchType = "exact";
        } else {
          for (const [key, el] of videoElements.entries()) {
            if (key === layer.clipId || key.startsWith(`${layer.clipId}-`)) {
              source = el;
              matchType = "prefix";
              break;
            }
          }
        }
        if (!source && layer.sourcePath) {
          source = getOrCreateStandaloneVideo(layer.clipId, layer.sourcePath);
          matchType = "standalone";
        }
      }

      if (!source) {
        continue;
      }

      if (source instanceof HTMLVideoElement) {
        const targetTime = Math.max(0, layer.sourceTime);
        if (Math.abs(source.currentTime - targetTime) > 0.04) {
          try {
            source.currentTime = targetTime;
          } catch {
            // ignore
          }
        }

        if (source.seeking || source.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          source.addEventListener(
            "seeked",
            () => {
              if (options.isActive()) options.scheduleNextFrame();
            },
            { once: true },
          );
          for (const effect of bodyEffects) {
            const baseAssetId = `${layer.layerId}_${effect.effectId}`;
            const fallbackId = findNewestMaskForClip(baseAssetId);
            const fallbackAsset = fallbackId
              ? nativeBodyMaskAssetsById.get(fallbackId)
              : null;
            if (fallbackAsset) {
              assets.push({ ...fallbackAsset });
            }
          }
          continue;
        }
      } else if (source instanceof HTMLImageElement) {
        if (!source.complete || source.naturalWidth === 0) {
          continue;
        }
      }

      const videoWidth =
        source instanceof HTMLVideoElement
          ? source.videoWidth
          : (source as HTMLImageElement).naturalWidth;
      const videoHeight =
        source instanceof HTMLVideoElement
          ? source.videoHeight
          : (source as HTMLImageElement).naturalHeight;

      const width = Math.max(1, Math.floor(videoWidth || layer.width));
      const height = Math.max(1, Math.floor(videoHeight || layer.height));

      for (const effect of bodyEffects) {
        const renderer = (effect.renderer || effect.effectId)
          .replace(/^fx-/, "")
          .replace(/-/g, "_")
          .toLowerCase();
        const maskKey = makeBodyMaskCacheKey({
          clipId: layer.clipId,
          effectId: effect.effectId,
          renderer,
          time: layer.sourceTime,
          width,
          height,
        });
        const customStrokes = Array.isArray(
          effect.parameters?.customMaskStrokes,
        )
          ? (effect.parameters.customMaskStrokes as CutoutBrushStroke[])
          : undefined;
        const strokeHash = hashCustomMaskStrokes(customStrokes);
        const baseAssetId = `${layer.layerId}_${effect.effectId}`;
        const assetId = strokeHash
          ? `${baseAssetId}:${maskKey}:cs-${strokeHash}`
          : `${baseAssetId}:${maskKey}`;
        const cachedAsset = nativeBodyMaskAssetsById.get(assetId);
        if (cachedAsset) {
          touchGlobalMask(assetId, baseAssetId, extractMaskTime(assetId));
          assets.push({ ...cachedAsset, rgba: undefined });
          continue;
        }

        let pending = nativeBodyMaskInFlight.get(assetId);
        if (!pending) {
          const segStartMs = performance.now();
          dlog("preview", "remove-bg:mask-request", {
            clipId: layer.clipId,
            renderer,
            time: layer.sourceTime,
            width,
            height,
            priority: "visible",
            cacheBytes: bodyMaskCache.getBytesUsed(),
            cacheEntries: bodyMaskCache.getMetrics().entryCount,
          });
          const fallbackIdBeforeRequest = findNewestMaskForClip(baseAssetId);
          beginMaskAnalysis(layer.clipId, !fallbackIdBeforeRequest);
          pending = segmentBodyMask(source, {
            clipId: layer.clipId,
            effectId: effect.effectId,
            renderer,
            time: layer.sourceTime,
            width,
            height,
          })
            .then(async (mask) => {
              if (!mask) {
                dlog("preview", "remove-bg:mask-empty", {
                  clipId: layer.clipId,
                  renderer,
                  durationMs: Math.round(performance.now() - segStartMs),
                });
                endMaskAnalysis(
                  layer.clipId,
                  "idle",
                  Math.round(performance.now() - segStartMs),
                );
                return null;
              }
              dlog("preview", "remove-bg:mask-ready", {
                clipId: layer.clipId,
                renderer,
                width: mask.width,
                height: mask.height,
                durationMs: Math.round(performance.now() - segStartMs),
                priority: "visible",
                cacheBytes: bodyMaskCache.getBytesUsed(),
                cacheEntries: bodyMaskCache.getMetrics().entryCount,
              });
              const maskRgba =
                customStrokes && customStrokes.length > 0
                  ? applyCustomMaskStrokesToRgba(
                      mask.data,
                      mask.width,
                      mask.height,
                      customStrokes,
                    )
                  : mask.data;
              const nativeAsset: NativeRasterLayerSnapshot & {
                rgba: Uint8ClampedArray | number[];
              } = {
                assetId,
                rgba: maskRgba,
                width: mask.width,
                height: mask.height,
                x: 0,
                y: 0,
                rotation: 0,
                opacity: 0,
                zIndex: -2147483648,
                blendMode: "normal",
                isMask: true,
              };
              await ensureNativeBodyMaskAssetRegistered(
                baseAssetId,
                nativeAsset,
              );
              endMaskAnalysis(
                layer.clipId,
                "ready",
                Math.round(performance.now() - segStartMs),
              );
              return nativeAsset;
            })
            .catch(() => {
              endMaskAnalysis(
                layer.clipId,
                "idle",
                Math.round(performance.now() - segStartMs),
              );
              return null;
            })
            .finally(() => {
              nativeBodyMaskInFlight.delete(assetId);
            });
          nativeBodyMaskInFlight.set(assetId, pending);
          void pending.then(() => {
            // Audit finding 3 fix: use scheduleNextFrame() instead of a raw
            // window.requestAnimationFrame call.
            if (options.isActive() && !options.isPlaying()) {
              options.scheduleNextFrame();
            }
          });
        }

        // Fallback during playback or seeking: reuse newest confirmed mask for THIS clip
        const fallbackId = findNewestMaskForClip(baseAssetId);
        const fallbackAsset = fallbackId
          ? nativeBodyMaskAssetsById.get(fallbackId)
          : null;
        if (fallbackAsset) {
          assets.push({ ...fallbackAsset });
        }
      }
      scheduleLookaheadForLayer(layer, bodyEffects, source, width, height);
    }
    return assets;
  };

  const dispose = () => {
    disposed = true;
    standaloneVideoCache.forEach((video) => {
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
        video.remove();
      } catch {
        // ignore
      }
    });
    standaloneVideoCache.clear();
    standaloneImageCache.clear();
    lookaheadVideoCache.forEach((video) => {
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
        video.remove();
      } catch {
        // ignore
      }
    });
    lookaheadVideoCache.clear();
    lookaheadInFlightByClip.clear();
    lookaheadWindowByClip.clear();
    lookaheadGenerationByClip.clear();
    lastVisibleTimeByClip.clear();
    activeMaskAnalysesByClip.clear();
  };

  return {
    purgeMaskFromRegistry,
    rasterizeNativeBodyMasks,
    dispose,
  };
}
