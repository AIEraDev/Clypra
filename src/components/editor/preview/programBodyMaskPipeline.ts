import type { EvaluatedMediaLayer, EvaluatedScene } from "@/core/evaluation/types";
import { traceCutoutEvent } from "@/core/playback/cutoutPipelineTrace";
import { makeBodyMaskCacheKey, segmentBodyMask } from "@/features/body-effects";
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
        traceCutoutEvent(
          "source",
          `No media source element found for clip '${layer.clipId}' (media: '${layer.mediaId}', type: '${layer.mediaType}')`,
          {
            clipId: layer.clipId,
            mediaId: layer.mediaId,
            mediaType: layer.mediaType,
            availableKeys: Array.from(videoElements.keys()),
          },
          "warn",
        );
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

        if (source.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
          source.addEventListener(
            "seeked",
            () => {
              if (options.isActive()) options.scheduleNextFrame();
            },
            { once: true },
          );
          traceCutoutEvent(
            "source",
            `Video element for '${layer.clipId}' buffering frame (readyState: ${source.readyState}); using latest confirmed mask`,
            {
              clipId: layer.clipId,
              readyState: source.readyState,
              matchType,
            },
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
          traceCutoutEvent(
            "source",
            `Image element for '${layer.clipId}' not loaded yet`,
            { clipId: layer.clipId, sourcePath: layer.sourcePath },
            "warn",
          );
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

      traceCutoutEvent(
        "source",
        `Source element ready for '${layer.clipId}' (${videoWidth}x${videoHeight}, match: ${matchType})`,
        {
          clipId: layer.clipId,
          mediaId: layer.mediaId,
          width: videoWidth,
          height: videoHeight,
          matchType,
        },
      );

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
        const baseAssetId = `${layer.layerId}_${effect.effectId}`;
        const assetId = `${baseAssetId}:${maskKey}`;
        const cachedAsset = nativeBodyMaskAssetsById.get(assetId);
        if (cachedAsset) {
          traceCutoutEvent("segment", `Mask cache HIT for '${assetId}'`, {
            assetId,
            width: cachedAsset.width,
            height: cachedAsset.height,
          });
          touchGlobalMask(assetId, baseAssetId, extractMaskTime(assetId));
          assets.push({ ...cachedAsset, rgba: undefined });
          continue;
        }

        let pending = nativeBodyMaskInFlight.get(assetId);
        if (!pending) {
          traceCutoutEvent(
            "segment",
            `Dispatching AI segmentation for '${assetId}' at time ${layer.sourceTime.toFixed(2)}s`,
            {
              assetId,
              clipId: layer.clipId,
              width,
              height,
              time: layer.sourceTime,
            },
          );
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
                traceCutoutEvent(
                  "segment",
                  `Segmentation returned null mask for '${assetId}'`,
                  { assetId },
                  "warn",
                );
                return null;
              }
              // Compute subject pixel coverage
              let nonZeroAlpha = 0;
              const data = mask.data;
              const step = Math.max(4, Math.floor(data.length / 10000) * 4);
              let sampled = 0;
              for (let i = 3; i < data.length; i += step) {
                sampled++;
                if (data[i] > 32) nonZeroAlpha++;
              }
              const coveragePercent =
                sampled > 0
                  ? ((nonZeroAlpha / sampled) * 100).toFixed(1)
                  : "0.0";
              traceCutoutEvent(
                "segment",
                `Segmentation completed: ${mask.width}x${mask.height} (coverage: ${coveragePercent}%)`,
                {
                  assetId,
                  width: mask.width,
                  height: mask.height,
                  coveragePercent: Number(coveragePercent),
                },
              );

              const nativeAsset: NativeRasterLayerSnapshot & {
                rgba: Uint8ClampedArray | number[];
              } = {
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
              const bridgeStart = performance.now();
              await ensureNativeBodyMaskAssetRegistered(
                baseAssetId,
                nativeAsset,
              );
              traceCutoutEvent(
                "bridge",
                `Registered mask asset '${assetId}' (${(nativeAsset.rgba.length / 1024).toFixed(1)} KB) in ${(performance.now() - bridgeStart).toFixed(1)}ms`,
                {
                  assetId,
                  bytes: nativeAsset.rgba.length,
                },
              );
              return nativeAsset;
            })
            .catch((err) => {
              traceCutoutEvent(
                "segment",
                `Segmentation error for '${assetId}': ${err instanceof Error ? err.message : String(err)}`,
                {
                  assetId,
                  error: String(err),
                },
                "error",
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
    }
    return assets;
  };

  const dispose = () => {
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
  };

  return {
    purgeMaskFromRegistry,
    rasterizeNativeBodyMasks,
    dispose,
  };
}
