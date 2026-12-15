import React from "react";
import { NativeInteractionOverlay } from "../transform/NativeInteractionOverlay";
import { DrawingOverlay } from "./DrawingOverlay";
import { CompareWipeOverlay } from "./CompareWipeOverlay";
import { SafeOverlay } from "../viewport/SafeOverlay";
import { PreviewZoomMinimap } from "./PreviewZoomMinimap";
import { KaraokeCaptions } from "@/components/captions/KaraokeCaptions";
import { getActiveProgramPreviewPresenter } from "./programPreviewPresenterState";
import type { NativePlaybackStatsPayload } from "@/lib/platform/tauri";
import { cn } from "@/lib/utils";

interface NativeProgramPreviewStageProps {
  nativeSurfaceError: string | null;
  previewContainerCallback: (node: HTMLDivElement | null) => void;
  handlePreviewPointerDownCapture: (e: React.PointerEvent<HTMLDivElement>) => void;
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

export const NativeProgramPreviewStage: React.FC<NativeProgramPreviewStageProps> = ({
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
  playbackStats,
}) => {
  return (
    <div className="flex-1 min-h-0 min-w-0 flex items-center justify-center overflow-hidden bg-surface-workspace relative">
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
                visible={!isPlaying && !isAnyModalOpen}
                disabled={isPanning || spacePressed}
              />
              {drawingMode && (
                <DrawingOverlay
                  displayWidth={displayWidth}
                  displayHeight={displayHeight}
                />
              )}
              {compareWipeEnabled && (
                <CompareWipeOverlay
                  displayWidth={displayWidth}
                  displayHeight={displayHeight}
                />
              )}

              <SafeOverlay
                visible={
                  showSafeOverlay &&
                  getActiveProgramPreviewPresenter() !== "native-surface"
                }
                displayWidth={displayWidth}
                displayHeight={displayHeight}
                displayOffset={{ x: offsetX, y: offsetY }}
              />
              {karaokeOverlayEnabled && <KaraokeCaptions />}
              {playbackStats && isPlaying && (
                <div className="absolute top-3 left-3 z-30 pointer-events-none flex items-center gap-2 px-2.5 py-1 rounded-md bg-surface-floating/90 backdrop-blur-md border border-border-default text-[11px] font-mono text-text-primary shadow-lg select-none">
                  <span className="inline-block w-2 h-2 rounded-full bg-status-success animate-pulse" />
                  <span>{playbackStats.fps} fps</span>
                  <span className="text-text-muted">•</span>
                  <span>{playbackStats.avgTotalMs.toFixed(1)}ms</span>
                  <span className="text-text-muted">•</span>
                  <span className="text-status-success">
                    {playbackStats.hitRatePercent.toFixed(0)}% cached
                  </span>
                  {playbackStats.stackedStreams > 1 && (
                    <>
                      <span className="text-text-muted">•</span>
                      <span className="text-status-warning">
                        {playbackStats.stackedStreams} streams
                      </span>
                    </>
                  )}
                </div>
              )}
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
