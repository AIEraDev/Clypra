import { AspectRatio } from "@/types";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import { defaultEmbeddedReadbackLimit } from "./adaptiveReadbackPolicy";
import {
  markFirstFramePainted,
  recordColdStartSpan,
  recordFrontendLaunchMilestones,
} from "@/lib/platform/tauri";
import { dlog } from "@/lib/devLog";
import { warmBackgroundWorkersAndCachesAtIdle } from "@/services/idleWarmup";

export const CANVAS_DIMENSIONS: Record<
  Exclude<AspectRatio, "original">,
  { width: number; height: number }
> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "21:9": { width: 2520, height: 1080 },
  "4:3": { width: 1440, height: 1080 },
};

const reusableCanvasImages = new WeakMap<
  HTMLCanvasElement,
  { width: number; height: number; image: ImageData }
>();

function getReusableCanvasImageData(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): ImageData {
  const cached = reusableCanvasImages.get(canvas);
  if (cached?.width === width && cached.height === height) return cached.image;
  const image = context.createImageData(width, height);
  reusableCanvasImages.set(canvas, { width, height, image });
  return image;
}

export function drawNativeFrameToCanvas(
  canvas: HTMLCanvasElement,
  frame: {
    rgba: ArrayBuffer;
    width: number;
    height: number;
    bitmap?: ImageBitmap;
  },
): boolean {
  if (frame.width <= 0 || frame.height <= 0) {
    return false;
  }

  // Fast GPU-composited path for pre-decoded ImageBitmap payloads (e.g. JPG1 scrub/drag frames).
  // A closed ImageBitmap reports width === 0 / height === 0 per HTML spec, so guard against it.
  if (frame.bitmap) {
    if (frame.bitmap.width <= 0 || frame.bitmap.height <= 0) {
      return false;
    }
    if (canvas.width !== frame.width) canvas.width = frame.width;
    if (canvas.height !== frame.height) canvas.height = frame.height;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) return false;
    context.drawImage(frame.bitmap, 0, 0, frame.width, frame.height);
    return true;
  }

  if (frame.rgba.byteLength !== frame.width * frame.height * 4) {
    return false;
  }

  if (canvas.width !== frame.width) canvas.width = frame.width;
  if (canvas.height !== frame.height) canvas.height = frame.height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return false;

  const image = getReusableCanvasImageData(
    canvas,
    context,
    frame.width,
    frame.height,
  );
  image.data.set(new Uint8ClampedArray(frame.rgba));
  context.putImageData(image, 0, 0);
  return true;
}

let hasRecordedFirstFramePainted = false;
let hasRecordedCanvasFirstPaint = false;
let hasRecordedSmoothPlayback = false;
const smoothPlaybackTimestamps: number[] = [];
let lastSmoothFrameKey: string | number | null = null;

export function resetSmoothPlaybackTracking(): void {
  smoothPlaybackTimestamps.length = 0;
  lastSmoothFrameKey = null;
}

export function onFramePresentedOrPainted(
  isPlaying: boolean,
  targetFps: number = 30,
  frameKey?: string | number,
  presenter: "webview-canvas" | "native-surface" = "webview-canvas",
): void {
  const now = performance.now();
  if (presenter === "webview-canvas" && !hasRecordedCanvasFirstPaint) {
    hasRecordedCanvasFirstPaint = true;
    dlog.info("preview", "preview.canvas_first_paint", {
      presenter,
      isPlaying,
      frameKey: frameKey ?? null,
      firstFramePaintedFromOpenMs: (() => {
        const openWallMs = (window as any).__clypraProjectOpenRequestedWallMs;
        return openWallMs
          ? Math.max(0, performance.timeOrigin + performance.now() - openWallMs)
          : null;
      })(),
    });
  }
  if (!hasRecordedFirstFramePainted) {
    hasRecordedFirstFramePainted = true;
    (window as any).__clypraFirstFramePainted = true;
    void markFirstFramePainted();
    requestAnimationFrame(() => {
      const firstFramePaintedMs = Math.round(
        performance.timeOrigin + performance.now(),
      );
      const openWallMs = (window as any).__clypraProjectOpenRequestedWallMs;
      const firstFramePaintedFromOpenMs = openWallMs
        ? Math.max(0, firstFramePaintedMs - openWallMs)
        : undefined;
      void recordFrontendLaunchMilestones({
        firstFramePaintedMs,
        firstFramePaintedFromOpenMs,
      });
      warmBackgroundWorkersAndCachesAtIdle();
      performance.mark("clypra:first_frame_painted");
      if (openWallMs) {
        void recordColdStartSpan(
          "s2_first_frame_painted",
          Math.round(performance.now() * 1000),
          0,
          0,
          false,
          true,
          "preview",
        );
      }
    });
  }

  if (!hasRecordedSmoothPlayback) {
    if (!isPlaying) {
      resetSmoothPlaybackTracking();
      return;
    }
    if (frameKey !== undefined && frameKey !== null) {
      if (frameKey === lastSmoothFrameKey) {
        return;
      }
      lastSmoothFrameKey = frameKey;
    }
    smoothPlaybackTimestamps.push(now);
    while (
      smoothPlaybackTimestamps.length > 0 &&
      now - smoothPlaybackTimestamps[0] > 1100
    ) {
      smoothPlaybackTimestamps.shift();
    }
    if (smoothPlaybackTimestamps.length >= 2) {
      const windowDurationMs = now - smoothPlaybackTimestamps[0];
      if (windowDurationMs >= 980) {
        const frameCount = smoothPlaybackTimestamps.length;
        const currentFps = (frameCount * 1000) / windowDurationMs;
        const threshold = Math.max(15, targetFps * 0.9);
        if (currentFps >= threshold) {
          hasRecordedSmoothPlayback = true;
          const smoothPlaybackAtUs = Math.round(performance.timeOrigin + now);
          void recordFrontendLaunchMilestones({
            smoothPlaybackAtUs,
            smoothPlaybackTargetFps: Math.round(targetFps),
          });
        }
      }
    }
  }
}

/**
 * Module-level registry for the active program preview render-loop wakeup fn.
 *
 * External callers (TopBar, modal overlays) that call `hideNativeSurfaceWhenIdle`
 * must also call `wakeNativeProgramPreviewRenderLoop()` when they are done, so
 * the WebView canvas is repainted with a fresh frame instead of staying black.
 *
 * The function is a no-op when the preview is not mounted or is actively playing
 * (the RAF loop is already running in that case).
 */
let _globalPreviewWakeFn: (() => void) | null = null;

export function registerGlobalPreviewWakeFn(fn: (() => void) | null): void {
  _globalPreviewWakeFn = fn;
}

export function clearGlobalPreviewWakeFnIfMatch(fn: () => void): void {
  if (_globalPreviewWakeFn === fn) {
    _globalPreviewWakeFn = null;
  }
}

export function wakeNativeProgramPreviewRenderLoop(): void {
  _globalPreviewWakeFn?.();
}

/**
 * WebView readback is a fallback/qualification path, not a full-resolution
 * export path. Keep the transfer bounded even when a large editor viewport or
 * DPR would otherwise make every RGBA frame expensive.
 */
export function getWebViewReadbackLimit(): number {
  return defaultEmbeddedReadbackLimit();
}

export function capWebViewRenderTarget(
  target: {
    width: number;
    height: number;
    quality: NativeFrameRequest["quality"];
  },
  maxDimension = getWebViewReadbackLimit(),
): typeof target {
  const largest = Math.max(target.width, target.height);
  const limit = maxDimension;
  if (largest <= limit) return target;
  const scale = limit / largest;
  return {
    ...target,
    width: Math.max(1, Math.floor(target.width * scale)),
    height: Math.max(1, Math.floor(target.height * scale)),
  };
}

const MAX_READBACK_LONG_EDGE = 2560;
const MAX_READBACK_SHORT_EDGE = 1440;

/**
 * Resolves a crisp 1:1 physical-pixel render target for paused frames on the
 * WebView canvas. Matching `displayWidth * dpr` x `displayHeight * dpr`
 * eliminates browser bilinear resampling blur (exact 1:1 pixel parity with
 * Metal CAMetalLayer / DX12 swapchains) while preserving project aspect ratio
 * and bounding zoomed-in 4K+ canvases to 2560x1440 (or 1440x2560).
 */
export function resolvePausedCanvasRenderTarget(input: {
  canvasWidth: number;
  canvasHeight: number;
  displayWidth: number;
  displayHeight: number;
  devicePixelRatio?: number;
}): {
  width: number;
  height: number;
  quality: NativeFrameRequest["quality"];
} {
  const safeCanvasW = Math.max(1, Math.round(input.canvasWidth || 1920));
  const safeCanvasH = Math.max(1, Math.round(input.canvasHeight || 1080));
  const dpr = Math.max(1, Math.min(3, input.devicePixelRatio || 1));
  const physicalW = Math.max(
    1,
    Math.round((input.displayWidth || safeCanvasW) * dpr),
  );
  const physicalH = Math.max(
    1,
    Math.round((input.displayHeight || safeCanvasH) * dpr),
  );

  // Target exact physical viewport pixels (1:1 with the OS display), bounded
  // by the readback ceiling so zoomed viewports stay fast and sharp.
  const canvasLongEdge = Math.max(safeCanvasW, safeCanvasH);
  const physicalLongEdge = Math.max(physicalW, physicalH);
  const desiredLongEdge = Math.min(
    MAX_READBACK_LONG_EDGE,
    Math.max(1, physicalLongEdge),
  );
  const scale = desiredLongEdge / canvasLongEdge;
  let width = Math.max(1, Math.round(safeCanvasW * scale));
  let height = Math.max(1, Math.round(safeCanvasH * scale));

  // Respect short-edge ceiling for ultra-tall or ultra-wide canvases.
  const shortEdge = Math.min(width, height);
  if (shortEdge > MAX_READBACK_SHORT_EDGE) {
    const shortScale = MAX_READBACK_SHORT_EDGE / shortEdge;
    width = Math.max(1, Math.round(width * shortScale));
    height = Math.max(1, Math.round(height * shortScale));
  }

  return { width, height, quality: "full" };
}

export function clampReadbackRequest(
  request: NativeFrameRequest,
): NativeFrameRequest {
  const isPortrait = request.outputHeight > request.outputWidth;
  const maxWidth = isPortrait ? MAX_READBACK_SHORT_EDGE : MAX_READBACK_LONG_EDGE;
  const maxHeight = isPortrait ? MAX_READBACK_LONG_EDGE : MAX_READBACK_SHORT_EDGE;
  if (request.outputWidth <= maxWidth && request.outputHeight <= maxHeight) {
    return request;
  }
  const scale = Math.min(
    maxWidth / request.outputWidth,
    maxHeight / request.outputHeight,
  );
  return {
    ...request,
    outputWidth: Math.max(1, Math.round(request.outputWidth * scale)),
    outputHeight: Math.max(1, Math.round(request.outputHeight * scale)),
  };
}

/**
 * Determines whether a completed paused-scrub readback frame should be painted
 * progressively onto the preview canvas. Unlike settled exact-frame renders,
 * active scrubbing accepts any newer monotonic generation even if the playhead
 * has already advanced further, preventing the canvas from freezing on frame 0
 * while dragging across heavy multi-clip timelines.
 */
export function shouldAcceptProgressiveScrubFrame(input: {
  isActive: boolean;
  sameProject: boolean;
  sameEpoch: boolean;
  isCurrentlyPlaying: boolean;
  requestGeneration: number;
  lastPaintedGeneration: number;
}): boolean {
  return (
    input.isActive &&
    input.sameProject &&
    input.sameEpoch &&
    !input.isCurrentlyPlaying &&
    input.requestGeneration >= input.lastPaintedGeneration
  );
}
