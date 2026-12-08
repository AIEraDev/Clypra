import React from "react";
import { getViewportController } from "@/core/interactions";
import { useViewportState } from "@/hooks/useViewportController";
import { useI18n } from "@/i18n";

interface PreviewZoomMinimapProps {
  displayWidth: number;
  displayHeight: number;
}

const MINIMAP_WIDTH_PX = 56;

/**
 * CapCut-style bottom-right viewport navigator shown when the preview is
 * zoomed or panned away from 100% center fit. Clicking resets to 100% center.
 */
export const PreviewZoomMinimap: React.FC<PreviewZoomMinimapProps> = ({
  displayWidth,
  displayHeight,
}) => {
  const viewport = useViewportState();
  const { t } = useI18n();

  // CapCut behavior: only show minimap when zoomed IN past 100% fit.
  // When zoomed out (<= 100%) or at fit, the entire canvas is already visible.
  const isZoomedIn = viewport.zoom > 1.01;

  if (!isZoomedIn || displayWidth <= 0 || displayHeight <= 0) {
    return null;
  }

  const zoom = Math.max(0.01, viewport.zoom);
  const aspect = displayHeight / displayWidth;
  const boxWidth = MINIMAP_WIDTH_PX;
  const boxHeight = Math.max(24, Math.min(48, Math.round(boxWidth * aspect)));

  const indicatorWidthFrac = Math.min(1, Math.max(0.14, 1 / zoom));
  const indicatorHeightFrac = Math.min(1, Math.max(0.14, 1 / zoom));
  const indicatorW = boxWidth * indicatorWidthFrac;
  const indicatorH = boxHeight * indicatorHeightFrac;

  // Center of the minimap corresponds to pan (0, 0). Panning right shifts
  // the canvas right, so the visible window moves left relative to canvas.
  const normOffsetX = -viewport.panX / Math.max(1, displayWidth * zoom);
  const normOffsetY = -viewport.panY / Math.max(1, displayHeight * zoom);
  const maxShiftX = Math.max(0, (boxWidth - indicatorW) / 2);
  const maxShiftY = Math.max(0, (boxHeight - indicatorH) / 2);
  const centerX = boxWidth / 2 + Math.max(-maxShiftX, Math.min(maxShiftX, normOffsetX * boxWidth));
  const centerY = boxHeight / 2 + Math.max(-maxShiftY, Math.min(maxShiftY, normOffsetY * boxHeight));

  return (
    <button
      type="button"
      data-testid="preview-zoom-minimap"
      onClick={() => getViewportController().reset()}
      title={`${Math.round(viewport.zoom * 100)}% — ${t("preview.zoom.fit")}`}
      aria-label={`${Math.round(viewport.zoom * 100)}% — ${t("preview.zoom.fit")}`}
      className="absolute bottom-3 right-3 z-30 rounded-[3px] border border-white/15 bg-black/75 p-1 backdrop-blur-md shadow-lg transition-opacity hover:border-white/30 cursor-pointer select-none"
    >
      <div
        className="relative overflow-hidden rounded-[1px] bg-white/5"
        style={{ width: boxWidth, height: boxHeight }}
      >
        <div
          data-testid="preview-zoom-minimap-indicator"
          className="absolute rounded-[1px] border border-accent-primary/80 bg-accent-primary/55"
          style={{
            width: indicatorW,
            height: indicatorH,
            left: centerX - indicatorW / 2,
            top: centerY - indicatorH / 2,
          }}
        />
      </div>
    </button>
  );
};
