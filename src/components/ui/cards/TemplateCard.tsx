import React, { useRef, useState, useEffect } from "react";
import { TemplateDefinition } from "@/features/text-templates/types";
import { Bookmark } from "lucide-react";
import { DownloadIcon, PlusIcon } from "@/components/ui/icons";
import { useTranslation } from "react-i18next";
import {
  TemplatePreviewPlayer,
  type TemplatePreviewPlayerHandle,
} from "@/features/text-templates";
import { TextEffectsApi } from "@/features/text-effects/api/textEffectsApi";
import { resolveCatalogMediaUrl } from "@/lib/api/catalogMedia";

interface TemplateCardProps {
  template: TemplateDefinition;
  isFavorite?: boolean;
  isBookmarked?: boolean;
  isDownloading: boolean;
  isDownloaded?: boolean;
  isApplying?: boolean;
  loop?: boolean;
  onFavorite?: (e: React.MouseEvent) => void;
  onBookmark?: (e: React.MouseEvent) => void;
  onApply: (e: React.MouseEvent) => void;
  onPreview: () => void;
}

export const TemplateCard: React.FC<TemplateCardProps> = ({
  template,
  isBookmarked = false,
  isDownloading,
  isDownloaded = false,
  isApplying = false,
  loop = true,
  onBookmark,
  onApply,
  onPreview,
}) => {
  const { t } = useTranslation();
  const lottieRef = useRef<TemplatePreviewPlayerHandle>(null);
  const [isHovered, setIsHovered] = useState(false);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [previewTemplate, setPreviewTemplate] = useState<any | null>(null);

  const revisionId =
    (template as any).revisionId ?? (template as any).revision?.revisionId;
  const previewCacheKey = `${template.category}:${template.id}:${revisionId || "latest"}`;

  const rawThumbnailUrl =
    template.thumbnailUrl ||
    template.thumbnail ||
    `https://raw.githubusercontent.com/AIEraDev/clypra-api/main/data/thumbnails/${template.id}.png`;
  const resolvedThumbnailUrl = resolveCatalogMediaUrl(
    rawThumbnailUrl,
  ) as string;

  const handleMouseEnter = () => {
    setIsHovered(true);
  };

  const handleMouseLeave = () => {
    setIsHovered(false);
  };

  useEffect(() => {
    setThumbnailFailed(false);
    setPreviewFailed(false);
    setPreviewTemplate(null);
  }, [template.id, template.preview, template.category, revisionId]);

  useEffect(() => {
    // Cards without a usable thumbnail still get the same canonical canvas
    // preview as the large inspector. Otherwise a missing image leaves an
    // apparently empty template card until the user happens to hover it.
    const localTemplateData = template.templateData ?? template.lottieData;
    if (localTemplateData && typeof localTemplateData === "object") {
      setPreviewTemplate(localTemplateData);
      return;
    }

    const shouldLoadPreview =
      isHovered || thumbnailFailed || !resolvedThumbnailUrl;
    if (!shouldLoadPreview || previewTemplate || previewFailed) return;

    let cancelled = false;
    const request =
      templatePreviewRequests.get(previewCacheKey) ??
      TextEffectsApi.getTemplateData(template.category, template.id, {
        revisionId,
      });
    templatePreviewRequests.set(previewCacheKey, request);

    request
      .then((data) => {
        if (!cancelled) {
          if (data) setPreviewTemplate(data);
          else {
            templatePreviewRequests.delete(previewCacheKey);
            setPreviewFailed(true);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setPreviewFailed(true);
        if (templatePreviewRequests.get(previewCacheKey) === request) {
          templatePreviewRequests.delete(previewCacheKey);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isHovered,
    previewCacheKey,
    previewFailed,
    previewTemplate,
    resolvedThumbnailUrl,
    revisionId,
    template.category,
    template.id,
    template.lottieData,
    template.templateData,
    thumbnailFailed,
  ]);

  const showLivePreview =
    Boolean(previewTemplate) &&
    !previewFailed &&
    (isHovered || thumbnailFailed || !resolvedThumbnailUrl);

  // Play/pause the video preview based on hover state
  useEffect(() => {
    if (lottieRef.current) {
      if (isHovered) {
        lottieRef.current.goToFrame(0);
        lottieRef.current.play();
      } else {
        lottieRef.current.pause();
        lottieRef.current.goToFrame(template.thumbnailFrame || 0);
      }
    }
  }, [isHovered, template.thumbnailFrame]);

  return (
    <div
      onClick={onPreview}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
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

      {/* Private Library Bookmark — top-right, appears on hover or active */}
      {onBookmark && (
        <button
          type="button"
          onClick={onBookmark}
          title={
            isBookmarked
              ? t("account.library.removeBookmark")
              : t("account.library.bookmark")
          }
          aria-label={
            isBookmarked
              ? t("account.library.removeBookmark")
              : t("account.library.bookmark")
          }
          aria-pressed={isBookmarked}
          className={`absolute top-1 right-1 p-1 cursor-pointer rounded-full bg-surface/40 hover:bg-surface/60 border border-border/50 text-text-muted hover:text-text-primary transition-all duration-200 z-10 ${
            isBookmarked
              ? "opacity-100 text-accent!"
              : "opacity-0 group-hover:opacity-100 group-hover:translate-y-0 translate-y-2"
          }`}
        >
          <Bookmark
            className={`w-3 h-3 ${isBookmarked ? "fill-accent text-accent!" : ""}`}
          />
        </button>
      )}

      {/* Preview area — static thumbnail with a lazy canonical canvas preview */}
      <div className="flex-1 flex items-center justify-center w-full select-none relative overflow-hidden transition-transform duration-500 ease-out group-hover:scale-[1.05]">
        {/* Render the same canonical artifact as the large preview, lazily on hover. */}
        {previewTemplate && (
          <TemplatePreviewPlayer
            ref={lottieRef}
            templateData={previewTemplate}
            autoplay={isHovered}
            loop={loop}
            mode="canvas"
            fitToContent={true}
            onError={() => setPreviewFailed(true)}
            initialFrame={0}
            className={`w-full h-full object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.5)] select-none pointer-events-none transition-opacity duration-300 absolute inset-0 m-auto ${
              showLivePreview ? "opacity-100 z-10" : "opacity-0 z-0"
            }`}
          />
        )}

        {/* Static Thumbnail */}
        {resolvedThumbnailUrl && !thumbnailFailed ? (
          <img
            src={resolvedThumbnailUrl}
            alt={template.name}
            className={`max-w-full max-h-full object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.5)] select-none pointer-events-none transition-opacity duration-300 absolute inset-0 m-auto ${
              showLivePreview ? "opacity-0 z-0" : "opacity-100 z-10"
            }`}
            onError={(e) => {
              setThumbnailFailed(true);
              e.currentTarget.style.display = "none";
            }}
          />
        ) : (
          <div
            className={`flex flex-col items-center justify-center gap-1 text-text-muted transition-opacity duration-300 absolute inset-0 m-auto ${
              showLivePreview ? "opacity-0 z-0" : "opacity-100 z-10"
            }`}
          >
            <span className="text-2xl">
              {previewFailed ? "⚠" : previewTemplate ? "📝" : "◌"}
            </span>
            <span className="text-[9px] font-medium">
              {previewFailed
                ? "Preview unavailable"
                : previewTemplate
                  ? template.name
                  : "Preparing preview…"}
            </span>
          </div>
        )}
      </div>

      {/* Footer — name + apply button, always visible like EffectCard */}
      <div className="flex items-center justify-between w-full mt-0.5 z-10">
        <span className="text-[9px] text-text-muted font-medium group-hover:text-text-primary transition-colors truncate max-w-16.25">
          {template.name}
        </span>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onApply(e);
          }}
          disabled={isDownloading || isApplying}
          title={
            isApplying
              ? "Adding template to timeline..."
              : isDownloaded
                ? "Add template to timeline"
                : "Download template"
          }
          aria-label={
            isApplying
              ? "Adding template to timeline"
              : isDownloaded
                ? "Add template to timeline"
                : "Download template"
          }
          className={`w-4 h-4 rounded-full flex items-center justify-center transition-all relative ${
            isDownloaded && !isApplying
              ? "bg-accent hover:bg-accent/85 border border-accent text-white cursor-pointer"
              : isDownloading || isApplying
                ? "bg-accent/20 border border-accent cursor-wait"
                : "bg-surface/40 hover:bg-surface/60 border border-border/50 text-text-muted hover:text-text-primary cursor-pointer"
          }`}
        >
          {isDownloading || isApplying ? (
            <div className="w-2 h-2 rounded-full border-2 border-accent border-t-transparent animate-spin" />
          ) : isDownloaded ? (
            <PlusIcon className="w-3 h-3 group-hover:scale-110 transition-transform" />
          ) : (
            <DownloadIcon className="w-2 h-2 group-hover:scale-115 transition-transform" />
          )}
        </button>
      </div>
    </div>
  );
};

const templatePreviewRequests = new Map<string, Promise<any>>();
