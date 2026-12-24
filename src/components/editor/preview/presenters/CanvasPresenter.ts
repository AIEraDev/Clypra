import { dlog, dspan, nextFlowId } from "@/lib/devLog";
import type { EvaluatedScene } from "@/core/evaluation";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import type {
  NativePreviewFrame,
  NativePreviewFrameScheduler,
  NativePreviewRequestSource,
} from "../nativePreviewScheduler";
import {
  getNativeFrameRequestKey,
  isExpectedStaleNativePreviewError,
} from "../nativeFramePayloadUtils";
import {
  clampReadbackRequest,
  drawNativeFrameToCanvas,
  onFramePresentedOrPainted,
  shouldAcceptProgressiveScrubFrame,
} from "../programReadbackCanvas";
import type { PreviewPresenterState } from "./PreviewPresenterAuthority";

export interface CanvasReadbackSource {
  readbackRequest: NativeFrameRequest;
  readbackRequestKey: string;
  visibleSource: NativePreviewRequestSource;
}

export interface CanvasColdPosterAsset {
  id: string;
  posterFrame?: string;
}

export interface CanvasProgressiveScrubContext {
  source: CanvasReadbackSource;
  canvasEl: HTMLCanvasElement | null;
  scheduler: NativePreviewFrameScheduler;
  capturedProjectId: string | undefined;
  capturedEpoch: number;
  capturedGeneration: number;
  capturedFrameIndex: number;
  capturedDragRevision: number;
  capturedTimeToRender: number;
  getCurrentState: () => {
    isActive: boolean;
    projectId: string | undefined;
    epoch: number;
    isPlaying: boolean;
    currentFrameIndex: number;
    visibleRequestGeneration: number;
    dragRevision: number;
    frameRate: number;
  };
  onFrameAccepted: (frame: NativePreviewFrame, readbackRequestKey: string) => void;
  onFramePainted: (frame: NativePreviewFrame, capturedTimeToRender: number, frameRate: number) => void;
  onNeedsFollowUpRender: () => void;
  onError: (isStale: boolean) => void;
  onFinally: () => void;
}

export interface CanvasRouteDecisionInput {
  frameIndex: number;
  targetTime: number;
  nativeFrameAvailable: boolean;
  nativeSurfaceShown: boolean;
  presenterState: PreviewPresenterState;
  needsCanvasFallback: boolean;
  visualLayerIds: string[];
  textLayerIds: string[];
}

export interface CanvasPresenterOptions {
  drawFrameFn?: (
    canvas: HTMLCanvasElement,
    frame: NativePreviewFrame,
  ) => boolean;
  onFramePresentedFn?: (
    isPlaying: boolean,
    frameRate: number,
    timeToRender: number,
  ) => void;
  logDebugFn?: (
    message: string,
    fields: Record<string, unknown>,
  ) => void;
}

/**
 * Imperative presenter owning WebView `<canvas>` display blits for paused,
 * seek, scrub, transform drag, and Native→Canvas handover frames.
 *
 * Single-Compositor Invariant: in Tauri desktop sessions, `CanvasPresenter`
 * never acts as a second text/overlay compositor — it blits the authoritative
 * `MultiTrackCompositor` frame returned by `render_native_frame`.
 */
export class CanvasPresenter {
  private _pausedScrubReadbackInFlight = false;
  private _lastPaintedPausedGeneration = 0;
  private _coldPosterPaintedKey = "";
  private _lastLoggedRouteSignature = "";
  private readonly drawFrameFn: (
    canvas: HTMLCanvasElement,
    frame: NativePreviewFrame,
  ) => boolean;
  private readonly onFramePresentedFn: (
    isPlaying: boolean,
    frameRate: number,
    timeToRender: number,
  ) => void;
  private readonly logDebugFn: (
    message: string,
    fields: Record<string, unknown>,
  ) => void;

  constructor(options: CanvasPresenterOptions = {}) {
    this.drawFrameFn = options.drawFrameFn ?? drawNativeFrameToCanvas;
    this.onFramePresentedFn =
      options.onFramePresentedFn ?? onFramePresentedOrPainted;
    this.logDebugFn =
      options.logDebugFn ?? ((msg, fields) => dlog.debug("preview", msg, fields));
  }

  get isProgressiveScrubInFlight(): boolean {
    return this._pausedScrubReadbackInFlight;
  }

  get lastPaintedPausedGeneration(): number {
    return this._lastPaintedPausedGeneration;
  }

  /**
   * Builds a clamped, generation-stamped readback request so Rust's
   * `is_generation_current(request.generation)` never rejects valid paused or
   * scrub readbacks due to an older SeekController generation.
   */
  prepareReadbackSource(
    requestForRender: NativeFrameRequest,
    nativeRequestKey: string,
    frameIndex: number,
    targetGeneration: number,
  ): CanvasReadbackSource {
    const clampedReadbackRequest = clampReadbackRequest(requestForRender);
    const readbackRequest: NativeFrameRequest = {
      ...clampedReadbackRequest,
      generation: targetGeneration,
    };
    const readbackRequestKey =
      clampedReadbackRequest === requestForRender
        ? nativeRequestKey
        : getNativeFrameRequestKey(clampedReadbackRequest);
    return {
      readbackRequest,
      readbackRequestKey,
      visibleSource: {
        requestKey: readbackRequestKey,
        frameIndex,
        request: readbackRequest,
        generation: targetGeneration,
      },
    };
  }

  /**
   * Blits an authoritative native frame onto `canvasEl` when the frame or
   * backing dimensions changed (or when a commit is forced).
   */
  paintNativeFrame(
    canvasEl: HTMLCanvasElement,
    frame: NativePreviewFrame,
    options: {
      lastPaintedFrame: NativePreviewFrame | null;
      forceCommit: boolean;
      targetGeneration: number;
      isPlaying: boolean;
      frameRate: number;
      timeToRender: number;
    },
  ): { painted: boolean; paintMs: number } {
    const canvasBaseChanged =
      frame !== options.lastPaintedFrame ||
      canvasEl.width !== frame.width ||
      canvasEl.height !== frame.height;
    if (!canvasBaseChanged && !options.forceCommit) {
      return { painted: false, paintMs: 0 };
    }
    const started = performance.now();
    const flow = nextFlowId();
    const paintSpan = dspan(
      "preview",
      "preview.canvas.paint",
      {
        presenter: "dom-canvas",
        generation: options.targetGeneration,
        isPlaying: options.isPlaying,
        forceCommit: options.forceCommit,
        width: frame.width,
        height: frame.height,
      },
      flow,
    );
    const drawn = this.drawFrameFn(canvasEl, frame);
    if (!drawn) {
      paintSpan.end({ outcome: "draw-failed" });
      throw new Error(
        "Native preview returned a frame that could not be drawn to the preview canvas",
      );
    }
    this._lastPaintedPausedGeneration = Math.max(
      this._lastPaintedPausedGeneration,
      options.targetGeneration,
    );
    const paintMs = performance.now() - started;
    paintSpan.end({ outcome: "painted", paintMs: Math.round(paintMs * 1000) / 1000 });
    this.onFramePresentedFn(
      options.isPlaying,
      options.frameRate,
      options.timeToRender,
    );
    return { painted: true, paintMs };
  }

  /**
   * Latest-only, non-blocking progressive readback for active paused scrubbing
   * and transform drags so heavy multi-clip timelines never stall the RAF loop.
   * Returns `true` if a new request was dispatched, `false` if one is already
   * in flight.
   */
  dispatchProgressiveScrub(
    ctx: CanvasProgressiveScrubContext,
    getLastPaintedFrame: () => NativePreviewFrame | null,
  ): boolean {
    if (this._pausedScrubReadbackInFlight) {
      return false;
    }
    this._pausedScrubReadbackInFlight = true;
    void ctx.scheduler
      .requestVisible(ctx.source.visibleSource)
      .then((loadedFrame) => {
        const current = ctx.getCurrentState();
        const accept = shouldAcceptProgressiveScrubFrame({
          isActive: current.isActive,
          sameProject: current.projectId === ctx.capturedProjectId,
          sameEpoch: current.epoch === ctx.capturedEpoch,
          isCurrentlyPlaying: current.isPlaying,
          requestGeneration: ctx.capturedGeneration,
          lastPaintedGeneration: this._lastPaintedPausedGeneration,
        });
        if (!accept) {
          dlog.debug("preview", "preview.canvas.frame-dropped-stale", {
            presenter: "dom-canvas",
            frameIndex: ctx.capturedFrameIndex,
            generation: ctx.capturedGeneration,
            currentFrameIndex: current.currentFrameIndex,
            currentGeneration: current.visibleRequestGeneration,
          });
          return;
        }

        ctx.onFrameAccepted(loadedFrame, ctx.source.readbackRequestKey);

        const targetCanvas = ctx.canvasEl;
        if (
          targetCanvas &&
          (loadedFrame !== getLastPaintedFrame() ||
            targetCanvas.width !== loadedFrame.width ||
            targetCanvas.height !== loadedFrame.height)
        ) {
          const paintStarted = performance.now();
          if (this.drawFrameFn(targetCanvas, loadedFrame)) {
            this._lastPaintedPausedGeneration = Math.max(
              this._lastPaintedPausedGeneration,
              ctx.capturedGeneration,
            );
            this.onFramePresentedFn(
              false,
              current.frameRate,
              ctx.capturedTimeToRender,
            );
            ctx.onFramePainted(
              loadedFrame,
              ctx.capturedTimeToRender,
              current.frameRate,
            );
            dlog.debug("preview", "preview.canvas.paint", {
              presenter: "dom-canvas",
              frameIndex: ctx.capturedFrameIndex,
              generation: ctx.capturedGeneration,
              width: loadedFrame.width,
              height: loadedFrame.height,
              paintMs: Math.round((performance.now() - paintStarted) * 1000) / 1000,
              progressive: true,
            });
          }
        }

        if (
          current.currentFrameIndex !== ctx.capturedFrameIndex ||
          current.visibleRequestGeneration !== ctx.capturedGeneration ||
          current.dragRevision !== ctx.capturedDragRevision
        ) {
          ctx.onNeedsFollowUpRender();
        }
      })
      .catch((error) => {
        ctx.onError(isExpectedStaleNativePreviewError(error));
      })
      .finally(() => {
        this._pausedScrubReadbackInFlight = false;
        ctx.onFinally();
      });
    return true;
  }

  /**
   * Instant cold-start poster paint: before the first native GPU frame arrives
   * on a fresh project open, paint the already-cached Media Library thumbnail
   * onto `canvasEl` so the user sees their frame in <20ms.
   */
  paintColdStartPoster(
    canvasEl: HTMLCanvasElement,
    scene: EvaluatedScene,
    mediaAssets: readonly CanvasColdPosterAsset[] | undefined,
    options: {
      projectId: string | undefined;
      fallbackWidth: number;
      fallbackHeight: number;
      canStillPaint: () => boolean;
    },
  ): void {
    if (!mediaAssets || mediaAssets.length === 0) return;
    const topVideoLayer = [...scene.visualLayers]
      .reverse()
      .find(
        (
          layer,
        ): layer is Extract<
          EvaluatedScene["visualLayers"][number],
          { layerType: "media" }
        > => layer.layerType === "media" && layer.mediaType === "video",
      );
    const posterUrl = topVideoLayer
      ? mediaAssets.find((a) => a.id === topVideoLayer.mediaId)?.posterFrame
      : undefined;
    const posterKey = `${options.projectId ?? ""}:${posterUrl ?? ""}`;
    if (!posterUrl || posterKey === this._coldPosterPaintedKey) return;

    this._coldPosterPaintedKey = posterKey;
    const posterImg = new Image();
    posterImg.decoding = "async";
    posterImg.onload = () => {
      if (!options.canStillPaint()) return;
      const w = Math.max(1, posterImg.naturalWidth || options.fallbackWidth);
      const h = Math.max(1, posterImg.naturalHeight || options.fallbackHeight);
      if (canvasEl.width !== w) canvasEl.width = w;
      if (canvasEl.height !== h) canvasEl.height = h;
      const ctx = canvasEl.getContext("2d", { alpha: false });
      if (ctx) {
        ctx.drawImage(posterImg, 0, 0, w, h);
      }
    };
    posterImg.src = posterUrl;
  }

  /** Deduplicated diagnostic log for paused/seek canvas route decisions. */
  recordRouteDecision(input: CanvasRouteDecisionInput): void {
    const signature = [
      input.frameIndex,
      input.nativeFrameAvailable ? "native-frame" : "no-native-frame",
      input.nativeSurfaceShown ? "native-surface" : "canvas-surface",
      input.needsCanvasFallback ? "paint" : "skip",
      input.visualLayerIds.join(","),
    ].join("|");
    if (signature === this._lastLoggedRouteSignature) return;
    this._lastLoggedRouteSignature = signature;
    this.logDebugFn("preview.canvas_route_decision", {
      frameIndex: input.frameIndex,
      targetTime: input.targetTime,
      nativeFrameAvailable: input.nativeFrameAvailable,
      nativeSurfaceShown: input.nativeSurfaceShown,
      presenterState: input.presenterState,
      needsCanvasFallback: input.needsCanvasFallback,
      visualLayerCount: input.visualLayerIds.length,
      textLayerIds: input.textLayerIds,
    });
  }

  reset(): void {
    this._pausedScrubReadbackInFlight = false;
    this._lastPaintedPausedGeneration = 0;
    this._coldPosterPaintedKey = "";
    this._lastLoggedRouteSignature = "";
  }
}
