import { bodyMaskCache } from "./maskCache";
import { getBodySegmentationConfig } from "./segmentationConfig";
import { validateReleaseModelArtifact } from "../bake/releaseModelGate";
import type { BodySegmentationGateReason, BodySegmentationOptions, BodySegmentationRequest, BodySegmentationResponse } from "./types";
import { workerPerfCollector } from "@/core/monitoring/WorkerPerfCollector";
import { dlog } from "@/lib/devLog";
import { toast } from "@/lib/toast";

export interface BodySegmentationClientStatus {
  blocked: boolean;
  reason: BodySegmentationGateReason | null;
  detail: string | null;
  violations: string[];
}

const notifiedReasons = new Set<string>();
let lastClientStatus: BodySegmentationClientStatus = {
  blocked: false,
  reason: null,
  detail: null,
  violations: [],
};

export function getLastBodySegmentationStatus(): BodySegmentationClientStatus {
  return { ...lastClientStatus, violations: [...lastClientStatus.violations] };
}

export function resetBodySegmentationClientStateForTests(): void {
  notifiedReasons.clear();
  lastClientStatus = { blocked: false, reason: null, detail: null, violations: [] };
}

function reportLiveWorkerIssue(
  reason: BodySegmentationGateReason,
  detail: string,
  violations: string[] = [],
): void {
  lastClientStatus = {
    blocked: reason === "remote-url-blocked",
    reason,
    detail,
    violations: [...violations],
  };
  workerPerfCollector.recordError("BodySegmentationWorker", detail, "gate", {
    reason,
    violations,
  });
  dlog("preview", "remove-bg:live-worker-issue", { reason, detail, violations });
  const toastKey =
    reason === "remote-url-blocked"
      ? "bodyEffects.liveWorkerBlockedRelease"
      : "bodyEffects.liveWorkerOffline";
  if (!notifiedReasons.has(toastKey)) {
    notifiedReasons.add(toastKey);
    toast.warning(toastKey);
  }
}

const REQUEST_TIMEOUT_MS = 900;
const MASK_CADENCE_INTERVAL_S = 0.1;
const MAX_SEGMENTATION_DIM = 512;

let requestId = 1;
let worker: Worker | null = null;
const pending = new Map<number, {
  resolve: (value: ImageData | null) => void;
  timeout: number;
  startTime: number;
  target: string;
  targetWidth: number;
  targetHeight: number;
  priority: "visible" | "lookahead";
}>();

interface QueuedSegmentationTask {
  payload: BodySegmentationRequest;
  requestTimeoutMs: number;
  resolve: (value: ImageData | null) => void;
  target: string;
  targetWidth: number;
  targetHeight: number;
  priority: "visible" | "lookahead";
}

const activeWorkerDispatches = new Map<string, number>();
const nextQueuedTaskByClip = new Map<string, QueuedSegmentationTask>();
const completedLookaheadKeys = new Map<string, number>();
const MAX_COMPLETED_LOOKAHEAD_KEYS = 256;

function dispatchOrQueue(clipKey: string, task: QueuedSegmentationTask): void {
  const activeWorker = getWorker();
  if (!activeWorker) {
    task.resolve(null);
    return;
  }

  // If worker is already busy computing a frame for this clip:
  // supersede any older pending task with this latest frame
  if (activeWorkerDispatches.has(clipKey)) {
    const previous = nextQueuedTaskByClip.get(clipKey);
    if (previous && (task.priority === "visible" || previous.priority === "lookahead")) {
      previous.resolve(null);
      nextQueuedTaskByClip.set(clipKey, task);
    } else if (!previous) {
      nextQueuedTaskByClip.set(clipKey, task);
    }
    dlog("preview", "remove-bg:queue", {
      clipId: clipKey,
      priority: task.priority,
      queueDepth: nextQueuedTaskByClip.size,
    });
    return;
  }

  // Worker is idle for this clip: dispatch immediately
  activeWorkerDispatches.set(clipKey, task.payload.requestId);
  dlog("preview", "remove-bg:dispatch", {
    clipId: clipKey,
    priority: task.priority,
    queueDepth: nextQueuedTaskByClip.size,
  });
  const startTime = performance.now();
  const timeout = window.setTimeout(() => {
    pending.delete(task.payload.requestId);
    activeWorkerDispatches.delete(clipKey);
    task.resolve(null);
    drainNext(clipKey);
  }, task.requestTimeoutMs);

  pending.set(task.payload.requestId, {
    resolve: (mask) => {
      activeWorkerDispatches.delete(clipKey);
      task.resolve(mask);
      drainNext(clipKey);
    },
    timeout,
    startTime,
    target: task.target,
    targetWidth: task.targetWidth,
    targetHeight: task.targetHeight,
    priority: task.priority,
  });

  activeWorker.postMessage(task.payload);
}

function drainNext(clipKey: string): void {
  const next = nextQueuedTaskByClip.get(clipKey);
  if (next) {
    nextQueuedTaskByClip.delete(clipKey);
    dispatchOrQueue(clipKey, next);
  }
}

function getWorker(): Worker | null {
  if (worker || typeof Worker === "undefined") return worker;

  try {
    worker = new Worker(new URL("./bodySegmentation.worker.ts", import.meta.url), { type: "classic" });
    console.info("[BodySegmentation] Worker initialized successfully");
    worker.onmessage = (event: MessageEvent<BodySegmentationResponse>) => {
      const response = event.data;
      const item = pending.get(response.requestId);
      if (!item) return;
      window.clearTimeout(item.timeout);
      pending.delete(response.requestId);

      const durationMs = performance.now() - item.startTime;

      if (response.mask) {
        const finalMask = (item.targetWidth !== response.mask.width || item.targetHeight !== response.mask.height)
          ? upscaleMask(response.mask, item.targetWidth, item.targetHeight)
          : response.mask;

        if (response.runtimeUsed === "fallback") {
          console.info(
            `[BodySegmentation] Runtime: fallback (heuristic). ${response.error ? `Reason: ${response.error}` : ""}`,
          );
        } else {
          console.info(
            `[BodySegmentation] Runtime: ${response.runtimeUsed} (${durationMs.toFixed(1)}ms)`,
          );
        }

        bodyMaskCache.set(response.cacheKey, finalMask);
        if (item.priority === "lookahead") {
          completedLookaheadKeys.delete(response.cacheKey);
          completedLookaheadKeys.set(response.cacheKey, performance.now());
          while (completedLookaheadKeys.size > MAX_COMPLETED_LOOKAHEAD_KEYS) {
            const oldest = completedLookaheadKeys.keys().next().value;
            if (!oldest) break;
            completedLookaheadKeys.delete(oldest);
          }
        }
        workerPerfCollector.record({
          domain: "BodySegmentationWorker",
          operation: "segment",
          durationMs,
          overBudget: durationMs > 33.33,
          metadata: { runtimeUsed: response.runtimeUsed, target: item.target },
        });
        item.resolve(finalMask);
      } else {
        workerPerfCollector.recordError(
          "BodySegmentationWorker",
          response.error || "Inference failed",
          "segment",
          { runtimeUsed: response.runtimeUsed, target: item.target },
        );

        if (response.error) {
          console.warn(`[BodySegmentation] ${response.error}`);
          const isRemoteBlock = /remote model|release gate/i.test(response.error);
          reportLiveWorkerIssue(
            isRemoteBlock ? "remote-url-blocked" : "offline-unavailable",
            response.error,
          );
        }
        item.resolve(null);
      }
    };
    worker.onerror = (event) => {
      console.warn("[BodySegmentation] Worker error:", event.message);
      workerPerfCollector.recordError(
        "BodySegmentationWorker",
        event.message || "Worker runtime error",
      );
      flushPending();
      worker?.terminate();
      worker = null;
    };
  } catch (error) {
    console.warn("[BodySegmentation] Worker unavailable:", error);
    worker = null;
  }

  return worker;
}

function flushPending(): void {
  for (const item of pending.values()) {
    window.clearTimeout(item.timeout);
    item.resolve(null);
  }
  pending.clear();
  for (const task of nextQueuedTaskByClip.values()) {
    task.resolve(null);
  }
  nextQueuedTaskByClip.clear();
  activeWorkerDispatches.clear();
}

export function makeBodyMaskCacheKey(options: BodySegmentationOptions): string {
  const frameTime = Math.round(options.time / MASK_CADENCE_INTERVAL_S) * MASK_CADENCE_INTERVAL_S;
  return [
    options.clipId || "composition",
    options.effectId,
    options.renderer,
    options.generationKey ?? "live",
    options.width,
    options.height,
    frameTime.toFixed(3),
    options.minConfidence ?? 0.7,
  ].join(":");
}

/** Live JS segmentation worker is dev-only; release builds use baked-only .clymatte preview. */
export function isLiveSegmentationWorkerEnabled(
  isDev: boolean = Boolean(import.meta.env?.DEV),
): boolean {
  return isDev;
}

export async function segmentBodyMask(
  source: CanvasImageSource,
  options: BodySegmentationOptions,
  priority: "visible" | "lookahead" = "visible",
): Promise<ImageData | null> {
  if (!isLiveSegmentationWorkerEnabled()) {
    reportLiveWorkerIssue(
      "remote-url-blocked",
      "Live segmentation worker is disabled in release builds; baked-only .clymatte preview is enforced.",
      ["live-worker-dev-only"],
    );
    return null;
  }

  const cacheKey = makeBodyMaskCacheKey(options);
  const cached = bodyMaskCache.get(cacheKey);
  if (cached) {
    dlog("preview", "remove-bg:cache", {
      clipId: options.clipId || "composition",
      hit: true,
      priority,
      width: cached.width,
      height: cached.height,
      warmFromLookahead: priority === "visible" && completedLookaheadKeys.has(cacheKey),
    });
    return cached;
  }
  dlog("preview", "remove-bg:cache", {
    clipId: options.clipId || "composition",
    hit: false,
    priority,
    width: options.width,
    height: options.height,
  });

  const targetWidth = Math.max(1, Math.floor(options.width));
  const targetHeight = Math.max(1, Math.floor(options.height));

  // Cap inference resolution to MAX_SEGMENTATION_DIM to match model native dimensions and maximize scrub FPS
  const scale = Math.min(1, MAX_SEGMENTATION_DIM / Math.max(targetWidth, targetHeight));
  const segWidth = Math.max(1, Math.round(targetWidth * scale));
  const segHeight = Math.max(1, Math.round(targetHeight * scale));

  const canvas = typeof OffscreenCanvas !== "undefined"
    ? new OffscreenCanvas(segWidth, segHeight)
    : document.createElement("canvas");
  if (canvas instanceof HTMLCanvasElement) {
    canvas.width = segWidth;
    canvas.height = segHeight;
  }

  const ctx = canvas.getContext("2d", { alpha: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return null;

  try {
    ctx.drawImage(source, 0, 0, segWidth, segHeight);
    const imageData = ctx.getImageData(0, 0, segWidth, segHeight);
    return await requestWorkerMask(cacheKey, imageData, options, targetWidth, targetHeight, priority);
  } catch (error) {
    console.warn("[BodySegmentation] Failed to read frame pixels:", error);
    return null;
  }
}

async function requestWorkerMask(
  cacheKey: string,
  imageData: ImageData,
  options: BodySegmentationOptions,
  targetWidth: number,
  targetHeight: number,
  priority: "visible" | "lookahead",
): Promise<ImageData | null> {
  const isRelease = Boolean(import.meta.env?.PROD);
  const config = await getBodySegmentationConfig();

  if (config.releaseGateBlocked) {
    const detail = `Live segmentation blocked by release gate: ${(config.releaseGateViolations ?? []).join(", ")}`;
    reportLiveWorkerIssue("remote-url-blocked", detail, config.releaseGateViolations ?? []);
    return null;
  }

  if (config.gateReason === "offline-unavailable") {
    reportLiveWorkerIssue(
      "offline-unavailable",
      "Live segmentation config could not be loaded while offline.",
    );
    return null;
  }

  if (isRelease && (config.modelUrl || config.runtimeScriptUrl || config.wasmBaseUrl)) {
    const modelId = config.runtime === "onnx" ? "modnet" : "mediapipe";
    const gate = validateReleaseModelArtifact({
      modelId,
      modelUrl: config.modelUrl,
      runtimeScriptUrl: config.runtimeScriptUrl,
      wasmBaseUrl: config.wasmBaseUrl,
    });
    if (!gate.allowed) {
      const codes = gate.violations.map((v) => v.code);
      reportLiveWorkerIssue(
        "remote-url-blocked",
        `Live segmentation blocked by release gate: ${codes.join(", ")}`,
        codes,
      );
      return null;
    }
  }

  const activeWorker = getWorker();
  if (!activeWorker) return Promise.resolve(null);

  const id = requestId++;
  const payload: BodySegmentationRequest = {
    requestId: id,
    cacheKey,
    imageData,
    runtime: config.runtime,
    modelUrl: config.modelUrl,
    runtimeScriptUrl: config.runtimeScriptUrl,
    wasmBaseUrl: config.wasmBaseUrl,
    minConfidence: options.minConfidence ?? config.minConfidence ?? 0.7,
    enforceReleaseGate: isRelease,
  };
  const requestTimeoutMs = Math.max(250, config.requestTimeoutMs ?? REQUEST_TIMEOUT_MS);
  const clipKey = options.clipId || "composition";

  return new Promise<ImageData | null>((resolve) => {
    dispatchOrQueue(clipKey, {
      payload,
      requestTimeoutMs,
      resolve,
      target: options.renderer,
      targetWidth,
      targetHeight,
      priority,
    });
  });
}

function upscaleMask(mask: ImageData, targetWidth: number, targetHeight: number): ImageData {
  if (mask.width === targetWidth && mask.height === targetHeight) return mask;
  const tempCanvas = typeof OffscreenCanvas !== "undefined"
    ? new OffscreenCanvas(mask.width, mask.height)
    : document.createElement("canvas");
  tempCanvas.width = mask.width;
  tempCanvas.height = mask.height;
  const tempCtx = tempCanvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!tempCtx) return mask;
  tempCtx.putImageData(mask, 0, 0);

  const outCanvas = typeof OffscreenCanvas !== "undefined"
    ? new OffscreenCanvas(targetWidth, targetHeight)
    : document.createElement("canvas");
  outCanvas.width = targetWidth;
  outCanvas.height = targetHeight;
  const outCtx = outCanvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!outCtx) return mask;
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.drawImage(tempCanvas, 0, 0, targetWidth, targetHeight);
  return outCtx.getImageData(0, 0, targetWidth, targetHeight);
}

/**
 * Creates an isolated subject cutout canvas from a source frame and alpha mask.
 * Uses hardware-accelerated Canvas2D composite operation 'source-in'.
 */
export function createCutoutCanvas(
  source: CanvasImageSource,
  mask: ImageData,
): HTMLCanvasElement {
  const width = mask.width;
  const height = mask.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return canvas;

  ctx.putImageData(mask, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.drawImage(source, 0, 0, width, height);

  return canvas;
}
