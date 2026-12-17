import { useState, useCallback, useEffect } from "react";
import { Bookmark } from "lucide-react";
import { DownloadIcon, PlusIcon } from "@/components/ui/icons";
import { useTranslation } from "react-i18next";
import { renderTextEffect } from "@/features/text-effects/renderer";
import type { TextEffectDefinition } from "@/features/text-effects/types/types";

interface EffectCardProps {
  effect: TextEffectDefinition;
  isFavorite?: boolean;
  isBookmarked?: boolean;
  isDownloading: boolean;
  isDownloaded?: boolean;
  isApplying?: boolean;
  onFavorite?: (e: React.MouseEvent) => void;
  onBookmark?: (e: React.MouseEvent) => void;
  onApply: (e: React.MouseEvent) => void;
  onPreview: () => void;
}

export const EffectCard: React.FC<EffectCardProps> = ({
  effect,
  isBookmarked = false,
  isDownloading,
  isDownloaded = false,
  isApplying = false,
  onBookmark,
  onApply,
  onPreview,
}) => {
  const { t } = useTranslation();
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const canvasRef = useCallback((node: HTMLCanvasElement | null) => {
    setCanvas(node);
  }, []);

  const isTestOrCustom =
    !effect.id ||
    effect.id.startsWith("effect-") ||
    effect.id.startsWith("test-") ||
    effect.id.startsWith("custom-") ||
    effect.id.startsWith("user-");
  const thumbnailUrl =
    effect.thumbnailUrl ||
    effect.thumbnail ||
    (isTestOrCustom
      ? ""
      : `https://raw.githubusercontent.com/AIEraDev/clypra-api/main/data/thumbnails/${effect.id}.png`);

  useEffect(() => {
    setThumbnailFailed(false);
  }, [thumbnailUrl]);

  useEffect(() => {
    // Only run canvas render if we don't have a static thumbnail url to draw
    if (canvas && (!thumbnailUrl || thumbnailFailed)) {
      canvas.width = 250;
      canvas.height = 120;
      renderTextEffect(canvas, effect.text || "CLYPRA", effect, 34);

      if (typeof document !== "undefined" && document.fonts) {
        document.fonts.ready.then(() => {
          renderTextEffect(canvas, effect.text || "CLYPRA", effect, 34);
        });
      }
    }
  }, [canvas, effect, thumbnailUrl, thumbnailFailed]);

  return (
    <div
      onClick={onPreview}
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

      {/* Private Library Bookmark (top-right, hover show or active) */}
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
          className={`absolute top-1 right-1 p-1 cursor-pointer rounded-full bg-surface/40 hover:bg-surface/60 border border-border/50 text-text-muted hover:text-text-primary transition-all duration-200 z-10 ${isBookmarked ? "opacity-100 text-accent!" : "opacity-0 group-hover:opacity-100 group-hover:translate-y-0 translate-y-2"}`}
        >
          <Bookmark
            className={`w-3 h-3 ${isBookmarked ? "fill-accent text-accent!" : ""}`}
          />
        </button>
      )}

      {/* Preview Content: Image Thumbnail or Canvas Fallback */}
      <div className="flex-1 flex items-center justify-center w-full select-none relative overflow-hidden transition-transform duration-500 ease-out group-hover:scale-[1.05]">
        {thumbnailUrl && !thumbnailFailed ? (
          <img
            src={thumbnailUrl}
            alt={effect.name}
            className="max-w-full max-h-full object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,0.5)] select-none pointer-events-none"
            onError={(e) => {
              e.currentTarget.style.display = "none";
              setThumbnailFailed(true);
            }}
          />
        ) : (
          <canvas
            ref={canvasRef}
            className="max-w-full max-h-full block select-none pointer-events-none"
          />
        )}
      </div>

      {/* Footer Info / Apply Download Button */}
      <div className="flex items-center justify-between w-full mt-0.5 z-10">
        <span className="text-[9px] text-text-muted font-medium group-hover:text-text-primary transition-colors truncate max-w-16.25">
          {effect.name}
        </span>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onApply(e);
          }}
          disabled={isDownloading || isApplying}
          title={
            isApplying
              ? "Adding text effect to timeline..."
              : isDownloaded
                ? "Add text to timeline"
                : "Download and add text to timeline"
          }
          aria-label={
            isApplying
              ? "Adding text effect to timeline"
              : isDownloaded
                ? "Add text effect to timeline"
                : "Download and add text effect to timeline"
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
