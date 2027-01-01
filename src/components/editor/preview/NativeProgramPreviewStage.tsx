import React, { useEffect, useState, useSyncExternalStore } from "react";
import { Loader2, X } from "lucide-react";
import { ChevronDownIcon } from "@/components/ui/icons";
import { NativeInteractionOverlay } from "../transform/NativeInteractionOverlay";
import { DrawingOverlay } from "./DrawingOverlay";
import { CutoutBrushOverlay } from "./CutoutBrushOverlay";
import { CompareWipeOverlay } from "./CompareWipeOverlay";
import { SafeOverlay } from "../viewport/SafeOverlay";
import { PreviewZoomMinimap } from "./PreviewZoomMinimap";
import { KaraokeCaptions } from "@/components/captions/KaraokeCaptions";
import { cancelClymatteBake, useClymatteStore } from "@/features/body-effects";
import { useI18n } from "@/i18n";
import {
  getActivePreviewRoute,
  subscribeToActivePreviewRoute,
} from "@/core/preview/programPreviewPresenterState";
import type { NativePlaybackStatsPayload } from "@/lib/platform/tauri";
import { cn } from "@/lib/utils";

interface NativeProgramPreviewStageProps {
  nativeSurfaceError: string | null;
  previewContainerCallback: (node: HTMLDivElement | null) => void;
  handlePreviewPointerDownCapture: (
    e: React.PointerEvent<HTMLDivElement>,
  ) => void;
  isPanning: boolean;
  spacePressed: boolean;
  dimensions: { width: number; height: number };
  nativeSurfaceTargetCallback: (node: HTMLDivElement | null) => void;
  displayWidth: number;
  displayHeight: number;
  panX: number;
  panY: number;
  previewBackgroundLayer: {
    className?: string;
    style?: React.CSSProperties;
  } | null;
  canvasRef: (node: HTMLCanvasElement | null) => void;
  smartOverlayCanvasRef: (node: HTMLCanvasElement | null) => void;
  canvasWidth: number;
  canvasHeight: number;
  scale: number;
  zoom: number;
  currentTime: number;
  isPlaying: boolean;
  isAnyModalOpen: boolean;
  drawingMode: boolean;
  compareWipeEnabled: boolean;
  showSafeOverlay: boolean;
  offsetX: number;
  offsetY: number;
  karaokeOverlayEnabled: boolean;
  playbackStats: NativePlaybackStatsPayload | null;
}

export const NativeProgramPreviewStage: React.FC<
  NativeProgramPreviewStageProps
> = ({
  nativeSurfaceError,
  previewContainerCallback,
  handlePreviewPointerDownCapture,
  isPanning,
  spacePressed,
  dimensions,
  nativeSurfaceTargetCallback,
  displayWidth,
  displayHeight,
  panX,
  panY,
  previewBackgroundLayer,
  canvasRef,
  smartOverlayCanvasRef,
  canvasWidth,
  canvasHeight,
  scale,
  zoom,
  currentTime,
  isPlaying,
  isAnyModalOpen,
  drawingMode,
  compareWipeEnabled,
  showSafeOverlay,
  offsetX,
  offsetY,
  karaokeOverlayEnabled,
  playbackStats: _playbackStats,
}) => {
  const { t } = useI18n();
  const bakingClips = useClymatteStore((s) => s.bakingClips);
  const [featurePopoverOpen, setFeaturePopoverOpen] = useState(false);

  useEffect(() => useClymatteStore.getState().initProgressListener(), []);

  const activeFeatureJobs = Object.entries(bakingClips);
  useEffect(() => {
    if (activeFeatureJobs.length === 0 && featurePopoverOpen) {
      setFeaturePopoverOpen(false);
    }
  }, [activeFeatureJobs.length, featurePopoverOpen]);

  const activePreviewRoute = useSyncExternalStore(
    subscribeToActivePreviewRoute,
    getActivePreviewRoute,
    getActivePreviewRoute,
  );
  const overlayOwner = activePreviewRoute?.overlayOwner ?? "dom";
  const presenter = activePreviewRoute?.presenter ?? "dom-canvas";

  return (
    <div className="flex-1 min-h-0 min-w-0 flex items-center justify-center overflow-hidden bg-surface-workspace relative">
      {activeFeatureJobs.length > 0 && (
        <div className="absolute top-2.5 left-3 z-40">
          <button
            type="button"
            data-testid="preview-applying-features-pill"
            onClick={() => setFeaturePopoverOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-md bg-surface-floating/90 backdrop-blur-sm border border-border-default/70 px-2.5 py-1 text-[11px] font-medium text-text-primary shadow-md hover:bg-surface-hover transition-colors cursor-pointer"
          >
            <Loader2 className="w-3 h-3 animate-spin text-accent-primary shrink-0" />
            <span>
              {activeFeatureJobs.length === 1
                ? t("properties.removeBg.applyingOneFeature")
                : t("properties.removeBg.applyingMultipleFeatures", {
                    count: activeFeatureJobs.length,
                  })}
            </span>
            <ChevronDownIcon
              className={cn(
                "w-3 h-3 text-text-muted transition-transform",
                featurePopoverOpen && "rotate-180",
              )}
            />
          </button>
          {featurePopoverOpen && (
            <div
              data-testid="preview-applying-features-popover"
              className="mt-1.5 w-64 rounded-lg bg-surface-floating border border-border-default shadow-xl p-2 space-y-2"
            >
              {activeFeatureJobs.map(([clipId, job]) => {
                const pct = Math.min(100, Math.max(0, job.progress * 100));
                return (
                  <div
                    key={clipId}
                    className="rounded-md bg-surface-raised/80 border border-border-default/60 p-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-text-primary truncate">
                          {t("properties.removeBg.autoTitle")}
                        </div>
                        {job.clipName && (
                          <div className="text-[10px] text-text-muted truncate">
                            {job.clipName}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-medium text-text-secondary tabular-nums">
                          {pct.toFixed(1)}%
                        </span>
                        <button
                          type="button"
                          aria-label={t("properties.removeBg.cancelFeature")}
                          title={t("properties.removeBg.cancelFeature")}
                          onClick={() => {
                            const activeBake =
                              useClymatteStore.getState().bakingClips[clipId];
                            useClymatteStore
                              .getState()
                              .cancelBake(clipId, activeBake?.jobId);
                            void cancelClymatteBake(clipId).catch(
                              () => undefined,
                            );
                          }}
                          className="p-0.5 rounded text-text-muted hover:text-text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <div className="h-1 w-full rounded-full bg-surface-app overflow-hidden">
                      <div
                        className="h-full bg-accent-primary transition-all duration-150"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {import.meta.env.DEV && nativeSurfaceError && (
        <div className="absolute top-3 left-3 z-40 px-2.5 py-1 rounded bg-danger/20 border border-danger/40 text-[11px] text-danger font-medium pointer-events-none">
          Preview surface unavailable: {nativeSurfaceError}
        </div>
      )}
      <div
        ref={previewContainerCallback}
        onPointerDownCapture={handlePreviewPointerDownCapture}
        className={cn(
          "w-full h-full flex items-center justify-center relative z-10 overflow-hidden",
          isPanning && "cursor-grabbing",
          spacePressed && !isPanning && "cursor-grab",
        )}
      >
        {dimensions.width > 0 && dimensions.height > 0 ? (
          <div
            ref={nativeSurfaceTargetCallback}
            data-testid="program-preview-viewport"
            className="relative flex shrink-0 items-center justify-center overflow-visible bg-black ring-1 ring-border-default/50 shadow-2xl"
            style={{
              width: displayWidth,
              height: displayHeight,
              transform:
                panX !== 0 || panY !== 0
                  ? `translate3d(${Math.round(panX)}px, ${Math.round(panY)}px, 0)`
                  : undefined,
            }}
          >
            <>
              {previewBackgroundLayer && (
                <div
                  data-testid="program-preview-background"
                  className={cn(
                    "absolute inset-0 z-0 pointer-events-none overflow-hidden",
                    previewBackgroundLayer.className,
                  )}
                  style={previewBackgroundLayer.style}
                />
              )}
              <canvas
                ref={canvasRef}
                data-testid="program-preview-canvas"
                style={{
                  position: "relative",
                  zIndex: 1,
                  width: displayWidth,
                  height: displayHeight,
                  imageRendering: "auto",
                  background: "transparent",
                  opacity: presenter === "native-surface" && isPlaying ? 0 : 1,
                }}
              />
              <canvas
                ref={smartOverlayCanvasRef}
                data-testid="program-preview-smart-overlay-canvas"
                width={displayWidth}
                height={displayHeight}
                style={{
                  position: "absolute",
                  inset: 0,
                  zIndex: 2,
                  pointerEvents: "none",
                  width: displayWidth,
                  height: displayHeight,
                  background: "transparent",
                }}
              />

              <NativeInteractionOverlay
                canvasWidth={canvasWidth}
                canvasHeight={canvasHeight}
                scale={scale}
                zoom={zoom}
                displayWidth={displayWidth}
                displayHeight={displayHeight}
                currentTime={currentTime}
                visible={
                  !isPlaying && !isAnyModalOpen && overlayOwner === "dom"
                }
                disabled={isPanning || spacePressed}
              />
              {drawingMode && (
                <DrawingOverlay
                  displayWidth={displayWidth}
                  displayHeight={displayHeight}
                />
              )}
              <CutoutBrushOverlay
                displayWidth={displayWidth}
                displayHeight={displayHeight}
                isPlaying={isPlaying}
              />
              {compareWipeEnabled && (
                <CompareWipeOverlay
                  displayWidth={displayWidth}
                  displayHeight={displayHeight}
                />
              )}

              <SafeOverlay
                visible={
                  showSafeOverlay &&
                  presenter !== "native-surface" &&
                  overlayOwner !== "native"
                }
                displayWidth={displayWidth}
                displayHeight={displayHeight}
                displayOffset={{ x: offsetX, y: offsetY }}
              />
              {karaokeOverlayEnabled && <KaraokeCaptions />}
            </>
          </div>
        ) : (
          <div className="text-text-muted">Loading preview...</div>
        )}
      </div>

      <PreviewZoomMinimap
        displayWidth={displayWidth}
        displayHeight={displayHeight}
      />
    </div>
  );
};
