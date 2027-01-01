import { useEffect } from "react";
import { isTauriRuntime } from "@/lib/platform/tauri";
import { getFrameStartTime } from "@/lib/utils/frameTime";
import {
  evaluateTimelineSceneCached,
  type PrecomputedSceneVersions,
} from "@/core/evaluation/evaluator";
import { paintTextLayersToCanvas } from "./nativeTextPreview";
import type { Clip, MediaAsset, Project, Track, TransitionTimelineItem } from "@/types";
import type { PlaybackClock } from "@/core/playback/PlaybackClock";

interface BrowserRenderState {
  captionTracks?: import("@/types/captions").CaptionTrack[];
  clips: Clip[];
  tracks: Track[];
  transitions: TransitionTimelineItem[];
  mediaAssets: MediaAsset[];
  project: Project | null | undefined;
  epoch: number;
  clock: PlaybackClock;
  canvasWidth: number;
  canvasHeight: number;
  sceneVersions: PrecomputedSceneVersions;
}

interface UseProgramBrowserFallbackParams {
  canvasEl: HTMLCanvasElement | null;
  projectId: string | undefined;
  projectInitializing: boolean;
  epoch: number;
  clock: PlaybackClock;
  renderStateRef: React.RefObject<BrowserRenderState>;
}

/**
 * Non-Tauri browser preview fallback using the same timeline evaluator and
 * package-owned renderer so browser/Playwright sessions never render blank (Phase 2).
 */
export function useProgramBrowserFallback({
  canvasEl,
  projectId,
  projectInitializing,
  epoch,
  clock,
  renderStateRef,
}: UseProgramBrowserFallbackParams): void {
  useEffect(() => {
    if (isTauriRuntime() || !canvasEl || !projectId || projectInitializing)
      return;

    let disposed = false;
    let rafId: number | null = null;
    let renderInFlight = false;
    let renderQueued = true;
    let requestVersion = 0;

    const schedule = () => {
      renderQueued = true;
      requestVersion += 1;
      if (renderInFlight) return;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        void render();
      });
    };

    const render = async () => {
      if (disposed || renderInFlight) return;
      renderInFlight = true;
      const versionAtStart = requestVersion;
      renderQueued = false;
      try {
        const state = renderStateRef.current;
        if (!state) return;
        const frameRate = state.project?.frameRate ?? 30;
        const renderTime = getFrameStartTime(
          state.clock.getState().time,
          frameRate,
        );
        const scene = evaluateTimelineSceneCached(
          renderTime,
          state.clips,
          state.tracks,
          state.mediaAssets,
          state.project ?? null,
          state.epoch,
          state.transitions,
          state.sceneVersions,
          state.captionTracks,
        );
        if (canvasEl.width !== state.canvasWidth)
          canvasEl.width = state.canvasWidth;
        if (canvasEl.height !== state.canvasHeight)
          canvasEl.height = state.canvasHeight;
        if (
          scene.visualLayers.some(
            (layer) =>
              layer.layerType === "text" ||
              layer.layerType === "media" ||
              layer.layerType === "drawing",
          )
        ) {
          await paintTextLayersToCanvas(
            canvasEl,
            scene,
            state.clock.state === "playing"
              ? "visible-playback"
              : "interactive-preview",
            {
              shouldPaint: () => !disposed && versionAtStart === requestVersion,
            },
          );
        } else if (!disposed && versionAtStart === requestVersion) {
          canvasEl
            .getContext("2d")
            ?.clearRect(0, 0, canvasEl.width, canvasEl.height);
        }
      } catch (error) {
        console.error("[browser-preview] text-render-failed", error);
      } finally {
        renderInFlight = false;
        if ((renderQueued || versionAtStart !== requestVersion) && !disposed)
          schedule();
      }
    };

    const unsubscribe = clock.subscribe(() => schedule());
    schedule();
    return () => {
      disposed = true;
      unsubscribe();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [canvasEl, projectId, projectInitializing, epoch, clock, renderStateRef]);
}
