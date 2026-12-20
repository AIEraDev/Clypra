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
  frame: { rgba: ArrayBuffer; width: number; height: number },
): boolean {
  if (
    frame.width <= 0 ||
    frame.height <= 0 ||
    frame.rgba.byteLength !== frame.width * frame.height * 4
  ) {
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

const MAX_READBACK_WIDTH = 1920;
const MAX_READBACK_HEIGHT = 1080;

export function clampReadbackRequest(
  request: NativeFrameRequest,
): NativeFrameRequest {
  if (
    request.outputWidth <= MAX_READBACK_WIDTH &&
    request.outputHeight <= MAX_READBACK_HEIGHT
  ) {
    return request;
  }
  const scale = Math.min(
    MAX_READBACK_WIDTH / request.outputWidth,
    MAX_READBACK_HEIGHT / request.outputHeight,
  );
  return {
    ...request,
    outputWidth: Math.max(1, Math.round(request.outputWidth * scale)),
    outputHeight: Math.max(1, Math.round(request.outputHeight * scale)),
  };
}
