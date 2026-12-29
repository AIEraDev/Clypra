/**
 * Renderer Effects Browser
 *
 * Browse and apply renderer-based effects from @clypra-studio/engine
 */

import { useState, useEffect, useMemo, useRef } from "react";
import { useI18n } from "@/i18n";
import { Loader2, Smile, Star } from "lucide-react";
import { DownloadIcon, PlusIcon } from "@/components/ui/icons";
import { VideoEffectsApi } from "../api/videoEffectsApi";
import { type EffectMetadata } from "@clypra-studio/engine";
import type { EffectRenderer as EffectRendererType } from "@clypra-studio/engine";
import type { TabType } from "@/components/editor/sidebar";
import { useFavoritesStore } from "@/store/favoritesStore";
import { useSettingsStore } from "@/store/settingsStore";
import { getBuiltinPacksForCategory } from "../builtinPacks";
import { isCatalogItemVisibleInEditor } from "@/lib/catalog/catalogAvailability";
import { getLocalV2VideoEffectsForCategory } from "@/lib/catalog/localCatalogSlice";
import { useFeatureFlag } from "@/core/config/featureFlags";

export const NATIVE_SUPPORTED_EFFECT_RENDERERS = new Set<string>([
  "vignette",
  "film_grain",
  "chromatic_aberration",
  "rgb_split",
  "glitch",
  "light_leak",
  "pixelate",
  "glow",
]);

interface RendererEffectsBrowserProps {
  onEffectSelect?: (effectId: EffectRendererType) => void;
  onAddToTimeline?: (item: any, type: TabType) => void;
  showApplyButton?: boolean;
  selectedCategory?: string;
}

export function RendererEffectsBrowser({
  onEffectSelect,
  onAddToTimeline,
  showApplyButton = true,
  selectedCategory = "essentials",
}: RendererEffectsBrowserProps) {
  const { t } = useI18n();
  const [effects, setEffects] = useState<EffectMetadata[]>([]);
  const [loading, setLoading] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [downloadingPreviews, setDownloadingPreviews] = useState<Set<string>>(
    new Set(),
  );
  const [searchQuery, setSearchQuery] = useState("");

  const allowUnvalidated = useFeatureFlag("showUnvalidatedCatalogItems");
  const {
    favorites,
    downloadedEffects,
    downloadingIds,
    toggleFavorite,
    startDownload,
    completeDownload,
  } = useFavoritesStore();

  // Load effects when category changes
  useEffect(() => {
    loadEffects();
  }, [selectedCategory]);

  const loadEffects = async () => {
    setLoading(true);
    try {
      const packs = getBuiltinPacksForCategory(selectedCategory);
      const localV2 = getLocalV2VideoEffectsForCategory(selectedCategory);
      const metadata: EffectMetadata[] = [
        ...localV2.map((entry) => ({
          id: entry.id as any,
          renderer: entry.renderer,
          name: entry.name,
          category: entry.category as any,
          description: entry.description,
          defaultParams: entry.defaultParams as any,
          parameterSchema: entry.parameterSchema,
          tags: entry.tags,
          status: entry.status,
        }) as unknown as EffectMetadata),
        ...packs.map((p) => ({
          id: p.id as any,
          name: p.name,
          category: p.category as any,
          description: "",
          defaultParams: p.defaultParams as any,
          parameterSchema: {},
          tags: [],
          packManifest: p.packManifest,
          wgsl: p.wgsl,
        })),
      ];
      const urls: Record<string, string> = {};
      for (const p of packs) {
        if (p.previewUrl) urls[p.id] = p.previewUrl;
      }
      setPreviewUrls(urls);
      setEffects(metadata);
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPreview = async (effectId: string) => {
    if (previewUrls[effectId] || downloadingPreviews.has(effectId)) {
      return;
    }

    setDownloadingPreviews((prev) => new Set(prev).add(effectId));

    try {
      const url = await VideoEffectsApi.getEffectPreviewObjectURL(
        effectId,
        selectedCategory,
      );
      setPreviewUrls((prev) => ({ ...prev, [effectId]: url }));
    } catch (error) {
      console.error(`Failed to download preview for ${effectId}:`, error);
    } finally {
      setDownloadingPreviews((prev) => {
        const next = new Set(prev);
        next.delete(effectId);
        return next;
      });
    }
  };

  const handleApplyEffect = (effectId: EffectRendererType) => {
    const effect = effects.find((e: any) => e.id === effectId) as any;
    if (onAddToTimeline && effect) {
      onAddToTimeline(
        {
          id: effect.id,
          name: effect.name,
          renderer: effect.renderer || effect.id,
          params: effect.defaultParams || {},
          ...(effect.packManifest ? { packManifest: effect.packManifest } : {}),
          ...(effect.wgsl ? { wgsl: effect.wgsl } : {}),
        },
        "video-effects",
      );
    }

    if (onEffectSelect) {
      onEffectSelect(effectId);
    }
  };

  const handleDownloadAndApply = async (effect: any) => {
    const itemId = effect.id;
    if (downloadingIds.includes(itemId)) return;

    if (downloadedEffects.includes(itemId)) {
      handleApplyEffect(itemId as EffectRendererType);
      return;
    }

    startDownload(itemId);
    setTimeout(() => {
      completeDownload(itemId, "effect");
      handleApplyEffect(itemId as EffectRendererType);
    }, 650);
  };

  const filteredEffects = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return effects.filter((effect: EffectMetadata) => {
      if (
        !isCatalogItemVisibleInEditor(effect as any, {
          isDev: import.meta.env.DEV,
          allowUnvalidated,
        })
      ) {
        return false;
      }
      if (!query) return true;
      return (
        effect.name.toLowerCase().includes(query) ||
        (effect.description &&
          effect.description.toLowerCase().includes(query)) ||
        (effect.tags &&
          effect.tags.some((tag: string) => tag.toLowerCase().includes(query)))
      );
    });
  }, [effects, searchQuery, allowUnvalidated]);

  return (
    <div className="flex flex-col h-full bg-transparent">
      {/* Effects Grid */}
      <div className="flex-1 overflow-y-auto p-1.5 scrollbar-thin">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-text-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading effects...
          </div>
        ) : filteredEffects.length === 0 ? (
          <div className="rounded-lg border border-border bg-surface-raised/40 p-4 text-center">
            <Smile className="mx-auto mb-2 h-5 w-5 text-text-muted" />
            <p className="text-xs font-semibold text-text-primary">
              No effects found
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-text-muted">
              Try a different search or category
            </p>
            {import.meta.env.DEV && !allowUnvalidated && (
              <button
                type="button"
                onClick={() =>
                  useSettingsStore
                    .getState()
                    .setExperimentalFlag("showUnvalidatedCatalogItems", true)
                }
                className="mt-3 px-2.5 py-1 rounded-md border border-accent/40 bg-accent/10 text-[11px] font-medium text-accent hover:bg-accent/20 transition-colors cursor-pointer"
              >
                {t("settings.editor.flags.showUnvalidatedCatalogItems")}
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {filteredEffects.map((effect: EffectMetadata) => (
              <EffectCard
                key={effect.id}
                effect={effect}
                previewUrl={previewUrls[effect.id]}
                isFavorite={favorites.includes(effect.id)}
                isDownloaded={downloadedEffects.includes(effect.id)}
                isDownloading={downloadingIds.includes(effect.id)}
                onFavorite={(e: React.MouseEvent) => {
                  e.stopPropagation();
                  toggleFavorite(effect.id);
                }}
                onDownloadPreview={() => handleDownloadPreview(effect.id)}
                onApply={(e: React.MouseEvent) => {
                  e.stopPropagation();
                  handleDownloadAndApply(effect);
                }}
                showApplyButton={showApplyButton}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface EffectCardProps {
  effect: EffectMetadata;
  previewUrl?: string;
  isFavorite: boolean;
  isDownloaded: boolean;
  isDownloading: boolean;
  onFavorite: (e: React.MouseEvent) => void;
  onDownloadPreview: () => void;
  onApply: (e: React.MouseEvent) => void;
  showApplyButton: boolean;
}

function EffectCard({
  effect,
  previewUrl,
  isFavorite,
  isDownloaded,
  isDownloading,
  onFavorite,
  onDownloadPreview,
  onApply,
  showApplyButton,
}: EffectCardProps) {
  const [isHovered, setIsHovered] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (videoRef.current) {
      if (isHovered && previewUrl) {
        videoRef.current.play().catch(() => {});
      } else {
        videoRef.current.pause();
        videoRef.current.currentTime = 0;
      }
    }
  }, [isHovered, previewUrl]);

  return (
    <div
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className="w-full aspect-square bg-surface-raised/40 hover:bg-surface-hover border border-border/40 hover:border-accent/40 rounded-xl relative overflow-hidden flex flex-col justify-between p-1 transition-all duration-300 group cursor-pointer shadow-md"
    >
      {/* Downloading Overlay */}
      {isDownloading && (
        <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px] flex items-center justify-center z-20 pointer-events-none">
          <div className="flex flex-col items-center gap-2">
            <div className="w-8 h-8 rounded-full border-3 border-accent border-t-transparent animate-spin" />
            <span className="text-[10px] font-semibold text-accent">
              Downloading...
            </span>
          </div>
        </div>
      )}

      {/* Favorite Star (hover show or active) */}
      <button
        onClick={onFavorite}
        className={`absolute top-1 right-1 p-1 cursor-pointer rounded-full bg-surface/40 hover:bg-surface/60 border border-border/50 text-text-muted hover:text-text-primary transition-all duration-200 z-10 ${isFavorite ? "opacity-100 text-yellow-400!" : "opacity-0 group-hover:opacity-100 group-hover:translate-y-0 translate-y-2"}`}
      >
        <Star
          className={`w-3 h-3 ${isFavorite ? "fill-yellow-400 text-yellow-400!" : ""}`}
        />
      </button>

      {/* Preview Content: Video on hover, or Category Emoji */}
      <div className="flex-1 flex items-center justify-center w-full select-none relative overflow-hidden rounded-lg">
        {previewUrl ? (
          <video
            ref={videoRef}
            src={previewUrl}
            loop
            muted
            playsInline
            className="w-full h-full object-cover rounded-lg"
          />
        ) : (
          <div className="flex flex-col items-center justify-center h-full w-full bg-linear-to-br from-accent/10 to-accent/0 text-center rounded-lg p-2">
            <span className="text-4xl filter drop-shadow-[0_4px_8px_rgba(0,0,0,0.3)] group-hover:scale-[1.05] transition-transform duration-300">
              {getCategoryIcon(effect.category)}
            </span>
          </div>
        )}

        {/* Hover overlay if not downloaded yet */}
        {!previewUrl && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity rounded-lg">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDownloadPreview();
              }}
              className="p-1.5 bg-white/20 backdrop-blur-sm rounded-full hover:bg-white/30 text-white transition-colors"
              title="Download animated preview"
            >
              <DownloadIcon size={12} />
            </button>
          </div>
        )}
      </div>

      {/* Footer Info / Apply Button */}
      <div className="flex items-center justify-between w-full mt-0.5 z-10 px-0.5">
        <span
          className="text-[9px] text-text-muted font-medium group-hover:text-text-primary transition-colors truncate max-w-16.25"
          title={effect.name}
        >
          {effect.name}
        </span>
        {showApplyButton && (
          <button
            onClick={onApply}
            disabled={isDownloading}
            className={`w-4 h-4 rounded-full flex items-center justify-center transition-all relative ${isDownloaded ? "bg-accent hover:bg-accent/85 border border-accent text-white cursor-pointer" : isDownloading ? "bg-accent/20 border border-accent cursor-wait" : "bg-surface/40 hover:bg-surface/60 border border-border/50 text-text-muted hover:text-text-primary cursor-pointer"}`}
          >
            {isDownloading ? (
              <div className="w-2 h-2 rounded-full border-2 border-accent border-t-transparent animate-spin" />
            ) : isDownloaded ? (
              <PlusIcon className="w-3 h-3 group-hover:scale-110 transition-transform" />
            ) : (
              <DownloadIcon className="w-2 h-2 group-hover:scale-115 transition-transform" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}

function getCategoryIcon(category: string): string {
  const icons: Record<string, string> = {
    camera: "🎥",
    light: "💡",
    blur: "🌫️",
    style: "🎨",
    distortion: "🌀",
    time: "⏱️",
    body: "🧍",
    essentials: "✨",
    glitch: "📺",
    retro: "📼",
    motion: "🌀",
    color: "🎨",
  };
  return icons[category.toLowerCase()] || icons[category] || "✨";
}
