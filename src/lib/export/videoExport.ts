/**
 * Video Export
 *
 * High-level API for exporting videos using FFmpeg.
 * Desktop scenes render through the native compositor. Unsupported scenes fail
 * explicitly until their native contract is implemented.
 *
 * Architecture:
 *   Timeline → evaluateTimelineSceneCached → native compositor → RGBA Frames → FFmpeg → MP4/MOV
 */

import { platform } from "../../core/platform";
import {
  evaluateTimelineSceneCached,
  clearEvaluationCache,
} from "../../core/evaluation/evaluator";
import { getResourceCache } from "../../core/resources/ResourceCache";
import { getActiveAudioClips } from "../../core/timeline/audioClips";
import { PRESET_CONFIGS } from "./exportPresets";
import type {
  Clip,
  Track,
  MediaAsset,
  Project,
  TransitionTimelineItem,
} from "../../types";
import type { ExportAudioClip, ExportProgress } from "../../types/export";
import { buildNativeFrameRequest } from "@/components/editor/preview/nativeVideoPreview";
import { isTauriRuntime, renderNativeFrame } from "@/lib/platform/tauri";
import { NativeRasterBridge } from "@/core/render/nativeRasterBridge";
import type { SmartOverlayClip } from "@/types/smartOverlay";
import {
  verifyExportDependencies,
  ExportBlockedError,
  type MissingTextEffect,
} from "./exportPreflight";
import {
  isEffectUnavailable,
  isFilterUnavailable,
  isTransitionUnavailable,
} from "@/lib/catalog/catalogAvailability";
import { perfLogService } from "@/services/perfLogService";
import { dlog, flushBatch } from "@/lib/devLog";

/**
 * Video export progress - Re-exported from types/export
 */
export type VideoExportProgress = ExportProgress;

/**
 * Video export configuration.
 */
export interface VideoExportConfig {
  /** Timeline clips */
  clips: Clip[];

  /** Timeline tracks */
  tracks: Track[];

  /** Timeline transitions */
  transitions?: TransitionTimelineItem[];

  /** Media assets */
  assets: MediaAsset[];

  /** Project settings */
  project: Project | null;

  /** Timeline epoch (for cache) */
  epoch: number;

  /** Start time in seconds */
  startTime: number;

  /** End time in seconds */
  endTime: number;

  /** Output file path */
  outputPath: string;

  /** Frame rate (defaults to project frame rate) */
  frameRate?: number;

  /** Output width (defaults to project canvas width) */
  width?: number;

  /** Output height (defaults to project canvas height) */
  height?: number;

  /** Video codec (h264, h265, prores) */
  codec?: "h264" | "h265" | "prores";

  /** Quality preset (ultrafast, fast, medium, slow, veryslow) */
  preset?: "ultrafast" | "fast" | "medium" | "slow" | "veryslow";

  /** CRF quality (0-51, lower = better quality) */
  crf?: number;

  /** Pixel format (yuv420p, yuv444p, yuv422p10le) */
  pixelFormat?: "yuv420p" | "yuv444p" | "yuv422p10le";

  /** Progress callback */
  onProgress?: (progress: VideoExportProgress) => void;

  /**
   * Optional AbortSignal for immediate lifecycle cancellation
   */
  signal?: AbortSignal;

  /**
   * Explicit opt-in override to proceed with export when text effect definitions
   * are missing offline, rendering base typography instead of blocking.
   */
  forceExportWithBaseTypography?: boolean;

  /**
   * Called as soon as the FFmpeg session is live, providing a cancel() function
   * that kills the backend process and stops the frame loop cleanly.
   * The ExportDialog stores this reference so the Cancel button works correctly.
   */
  onSessionReady?: (cancel: () => Promise<void>) => void;

  /**
   * When true, renders directly on the native GPU compositor and pipes straight
   * to FFmpeg's stdin in Rust, bypassing the 33MB/frame IPC bounce to JavaScript.
   */
  directGpuPipe?: boolean;
}

/**
 * Video export result.
 */
export interface VideoExportResult {
  /** Output file path */
  outputPath: string;

  /** Total frames exported */
  totalFrames: number;

  /** Total time in ms */
  totalTimeMs: number;

  /** Average time per frame in ms */
  avgTimePerFrameMs: number;

  /** Whether export was cancelled */
  cancelled: boolean;

  /** Persistent record of any text effects that degraded to base typography */
  degradedTextEffects?: MissingTextEffect[];

  /** Non-blocking warnings for unavailable catalog effects/filters/transitions */
  unavailableEffects?: Array<{
    kind: string;
    id: string;
    clipId: string;
    clipName: string;
    reason: string;
  }>;
}

/**
 * Export a video.
 *
 * This uses the frame scheduler to render frames and pipes them to FFmpeg.
 *
 * @param config - Export configuration
 * @returns Export result
 */
export function isWebCodecsSupported(): boolean {
  return (
    typeof VideoEncoder !== "undefined" && typeof AudioEncoder !== "undefined"
  );
}

export async function exportVideo(
  config: VideoExportConfig,
): Promise<VideoExportResult> {
  if (platform.isCapacitor()) {
    throw new Error(
      "[videoExport] Native video export is not available in the Capacitor runtime",
    );
  }
  if (!isTauriRuntime()) {
    throw new Error(
      "[videoExport] Native video export requires the desktop runtime",
    );
  }

  const {
    clips,
    tracks,
    transitions = [],
    assets,
    project,
    epoch,
    startTime,
    endTime,
    outputPath,
    frameRate = project?.frameRate || 30,
    width = project?.canvasWidth || 1920,
    height = project?.canvasHeight || 1080,
    codec = "h264",
    preset = "medium",
    crf = 23,
    pixelFormat = "yuv420p",
    onProgress,
    onSessionReady,
    signal,
  } = config;

  // Preflight dependency check: enforce §1.2 zero silent-fallback contract
  const preflight = await verifyExportDependencies(clips as any, {
    assets,
    transitions: config.transitions,
  });
  const unavailableEffects = preflight.unavailableEffects ?? [];
  if (unavailableEffects.length > 0) {
    console.warn(
      "[videoExport] ⚠️ Unavailable catalog effects/transitions will be skipped during export:",
      unavailableEffects,
    );
  }
  // Non-mutating export-only filter: skip unavailable effects/filters/transitions
  // during rendering while preserving pinned IDs verbatim in the saved project.
  const renderClips =
    unavailableEffects.length > 0
      ? clips.map((clip) => {
          const nextFilter =
            clip.filter && isFilterUnavailable(clip.filter)
              ? undefined
              : clip.filter;
          const nextEffects = clip.effects
            ? clip.effects.filter((fx) => !isEffectUnavailable(fx))
            : clip.effects;
          if (nextFilter === clip.filter && nextEffects?.length === clip.effects?.length) {
            return clip;
          }
          return {
            ...clip,
            filter: nextFilter,
            effects: nextEffects,
          };
        })
      : clips;
  const renderTransitions =
    unavailableEffects.length > 0
      ? transitions.filter((tr) => !isTransitionUnavailable(tr))
      : transitions;
  if (!preflight.ready) {
    if (
      preflight.missingImageAssets.length > 0 ||
      preflight.missingAudioAssets.length > 0
    ) {
      throw new ExportBlockedError(
        preflight.missingEffects,
        preflight.missingImageAssets,
        preflight.missingAudioAssets,
        preflight.missingSubjectMattes,
      );
    }
    if (
      preflight.missingSubjectMattes.length > 0 ||
      !config.forceExportWithBaseTypography
    ) {
      if (
        preflight.missingEffects.length === 0 &&
        preflight.missingSubjectMattes.length === 0 &&
        preflight.missingFonts.length > 0
      ) {
        const fontList = preflight.missingFonts.join(", ");
        throw new Error(`Export blocked: Missing fonts (${fontList}).`);
      }
      throw new ExportBlockedError(
        preflight.missingEffects,
        [],
        [],
        preflight.missingSubjectMattes,
      );
    }
    console.warn(
      "[videoExport] ⚠️ FORCE EXPORT OPT-IN: Uncached offline text effects will degrade to base typography:",
      preflight.missingEffects,
    );
  }

  const { invoke, Channel } = await import("@tauri-apps/api/core");

  const startTimeMs = Date.now();

  if (width === 0 || height === 0 || width > 7680 || height > 4320) {
    throw new Error(`Invalid export dimensions: ${width}x${height}`);
  }

  if (!Number.isFinite(frameRate) || frameRate <= 0 || frameRate > 240) {
    throw new Error(`Invalid export frame rate: ${frameRate}`);
  }

  // Calculate frame times using integer frame arithmetic (no float accumulation)
  // This prevents temporal drift in long exports
  const totalFrames = Math.round((endTime - startTime) * frameRate);
  if (totalFrames <= 0) {
    throw new Error("No frames to export");
  }

  const frameTimes: number[] = [];
  const startFrameIndex = Math.round(startTime * frameRate);

  for (let i = 0; i < totalFrames; i++) {
    const frameIndex = startFrameIndex + i;
    frameTimes.push(frameIndex / frameRate); // Single division per frame
  }

  const { toNativePath } = await import("../platform/pathConversion");
  // Create progress channel
  const progressChannel = new Channel<VideoExportProgress>();
  progressChannel.onmessage = (progress) => {
    if (onProgress) {
      onProgress(progress);
    }
  };

  // This replaces 20+ lines of inline filtering/mapping with a single function call
  const audioClips: ExportAudioClip[] = getActiveAudioClips(
    clips,
    tracks,
    assets,
    startTime,
    endTime,
  );

  // Start FFmpeg export session
  const sessionId = await invoke<string>("start_video_export", {
    config: {
      outputPath: toNativePath(outputPath),
      width,
      height,
      frameRate,
      totalFrames,
      codec,
      preset,
      crf,
      pixelFormat,
      audioClips,
    },
    onProgress: progressChannel,
  });

  let cancelled = false;
  let completedFrames = 0;
  // Timing data returned by finalize_video_export — null until finalize completes.
  let exportTimings: {
    totalExportMs: number;
    ffmpegFinalizeMs: number;
    avgFrameWriteMs: number;
    p95FrameWriteMs: number;
    framesWritten: number;
    sourceEofFallbackFrames: number;
  } | null = null;

  // FIX (BUG-C2): Provide a cancel function to the caller immediately after the session
  // starts so the UI can kill FFmpeg when the user presses Cancel. Setting isCancelled
  // causes the frame loop to break cleanly on the next iteration.
  let isCancelled = false;
  const performCancel = async () => {
    isCancelled = true;
    await invoke("cancel_video_export", { sessionId }).catch(() => {
      // Ignore — process may have already exited
    });
  };

  if (onSessionReady) {
    onSessionReady(performCancel);
  }

  if (signal) {
    if (signal.aborted) {
      await performCancel();
    } else {
      signal.addEventListener(
        "abort",
        () => {
          performCancel().catch(() => {});
        },
        { once: true },
      );
    }
  }

  // EX-2 fix: Batch size reduced from 30 → 10 frames.
  // At 1080p a single RGBA frame is ~8 MB (1920×1080×4). At 4K (3840×2160) it is ~32 MB.
  // BATCH_SIZE=10 caps peak memory at ~320 MB batch + ~320 MB source ≈ 640 MB for 4K,
  // and ~83 MB + ~83 MB ≈ 166 MB for 1080p — acceptable on a 4 GB machine at any resolution
  // the export dimension validator admits (max 7680×4320).
  const BATCH_SIZE = 10;
  const frameBuffer: Uint8Array[] = [];
  const frameSize = width * height * 4; // RGBA bytes per frame

  /**
   * Flush accumulated frames to backend in a single batch.
   * Reduces IPC overhead vs. per-frame writes while keeping peak memory manageable.
   */
  async function flushFrameBatch(batch: Uint8Array[]) {
    if (batch.length === 0) return;

    // Concatenate all frames into single buffer for binary IPC.
    const batchBuffer = new Uint8Array(batch.length * frameSize);
    for (let i = 0; i < batch.length; i++) {
      batchBuffer.set(batch[i], i * frameSize);
      // EX-2 fix: null the source reference immediately after copying so the GC
      // can reclaim each frame's ~8 MB before we finish building the concat buffer.
      (batch as (Uint8Array | null)[])[i] = null;
    }

    // Send batch with frame count in header
    await invoke("write_export_frames_batch", batchBuffer, {
      headers: {
        "session-id": sessionId,
        "frame-count": batch.length.toString(),
      },
    });
  }

  let inFlightWritePromise: Promise<void> | null = null;
  const nativeRasterBridge = new NativeRasterBridge();
  const loggedExportSourceKeys = new Set<string>();

  // EX-3 fix: Removed AudioContext/OscillatorNode keepalive. The pattern was intended
  // to prevent Chromium background-tab throttling of setTimeout, but Tauri's WebView is
  // never considered a "background" tab — it is always active. The keepalive added an
  // unnecessary low-latency audio thread for the entire export with zero measurable benefit.
  // The setTimeout(r, 0) yield at the frame loop is sufficient.

  let lastYieldTime = performance.now();
  let unyieldedFrames = 0;

  try {
    // Render and write frames
    for (let i = 0; i < frameTimes.length; i++) {
      // FIX (BUG-C2): Check cancellation before each frame. When the user clicks
      // Cancel, isCancelled is set to true and the session is killed asynchronously.
      // This ensures the loop stops without waiting for another potentially-slow frame.
      if (isCancelled) {
        cancelled = true;
        break;
      }

      // Responsive UI yielding: yield if >= 16ms have elapsed since last yield,
      // or at least every 3 frames, ensuring the Cancel button and progress ring stay responsive.
      unyieldedFrames++;
      const now = performance.now();
      if (now - lastYieldTime >= 16 || unyieldedFrames >= 3) {
        await new Promise((r) => setTimeout(r, 0));
        lastYieldTime = performance.now();
        unyieldedFrames = 0;
      }

      const time = frameTimes[i];

      // Evaluate scene for this frame using the canonical evaluator
      const scene = evaluateTimelineSceneCached(
        time,
        renderClips,
        tracks,
        assets,
        project,
        epoch,
        renderTransitions,
      );
      let frameBytes: Uint8Array;
      const frameKey = startFrameIndex + i;
      const outputScale = Math.max(
        width / Math.max(1, scene.metadata.canvasWidth || width),
        height / Math.max(1, scene.metadata.canvasHeight || height),
      );
      const rasterLayers = await nativeRasterBridge.rasterize(scene, {
        frameKey,
        phase: "export",
        requireSubjectMattes: true,
        rasterScale: Math.max(1, outputScale),
      });
      const activeSmartOverlays = clips.filter(
        (clip): clip is SmartOverlayClip =>
          clip.kind === "smart-overlay" &&
          time >= clip.startTime &&
          time < clip.startTime + clip.duration,
      );
      const smartOverlayRasters =
        await nativeRasterBridge.rasterizeSmartOverlays(
          activeSmartOverlays,
          time,
          scene.metadata.canvasWidth,
          scene.metadata.canvasHeight,
          { frameKey },
        );
      // The native compositor renders directly at outputWidth × outputHeight.
      // to_video_project_request() in Rust applies scale_x = outputW/canvasW and
      // scale_y = outputH/canvasH to every layer's coordinates before compositing,
      // so export resolution may freely differ from the project canvas size (e.g. a
      // 4K export of a 1080p project). No intermediate resize blit is needed — the
      // GPU renders natively at the requested output resolution.
      const nativeRequest = buildNativeFrameRequest(
        scene,
        `${project?.id ?? "export"}:${epoch}`,
        frameKey,
        frameRate,
        width,
        height,
        [...rasterLayers, ...smartOverlayRasters],
        { mode: "frameStep", quality: "full", useProxy: false },
      );
      if (nativeRequest) {
        for (const vLayer of nativeRequest.project?.videoLayers ?? []) {
          const logKey = `${vLayer.layerId}:${vLayer.videoPath}`;
          if (!loggedExportSourceKeys.has(logKey)) {
            loggedExportSourceKeys.add(logKey);
            const original = assets.find((a) => a.id === vLayer.assetId)?.path ?? vLayer.videoPath;
            const isProxy =
              /\/proxies\/intra_/i.test(vLayer.videoPath) ||
              (original !== "" && original !== vLayer.videoPath);
            dlog("export", "export:source-path", {
              clipId: vLayer.layerId,
              mediaId: vLayer.assetId,
              isProxy,
              sourceKind: isProxy ? "proxy" : "original",
              videoPath: vLayer.videoPath,
              outputWidth: width,
              outputHeight: height,
            });
          }
        }
        if (config.directGpuPipe) {
          try {
            await invoke("render_and_write_export_frame", {
              sessionId,
              request: nativeRequest,
            });
          } catch (error) {
            throw new Error(
              `[videoExport] Direct native export frame ${i} failed: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        } else {
          try {
            frameBytes = new Uint8Array(await renderNativeFrame(nativeRequest));
          } catch (error) {
            throw new Error(
              `[videoExport] Native frame ${i} failed: ${error instanceof Error ? error.message : String(error)}`,
            );
          }
          frameBuffer.push(frameBytes);
        }
      } else {
        throw new Error(
          `[videoExport] Frame ${i} is outside the native compositor contract`,
        );
      }

      completedFrames++;

      if (!config.directGpuPipe) {
        // Flush batch when full or at end of export (double-buffering)
        if (frameBuffer.length >= BATCH_SIZE || i === frameTimes.length - 1) {
          const batchToFlush = [...frameBuffer];
          frameBuffer.length = 0;

          // Await previous in-flight write batch to complete before launching the next one
          if (inFlightWritePromise) {
            await inFlightWritePromise;
          }

          inFlightWritePromise = flushFrameBatch(batchToFlush);
        }
      }
    }

    // Wait for the last in-flight batch write to complete
    if (!config.directGpuPipe && inFlightWritePromise) {
      await inFlightWritePromise;
    }

    if (!cancelled) {
      // Finalize export — returns real timing breakdown from Rust.
      exportTimings = await invoke<{
        totalExportMs: number;
        ffmpegFinalizeMs: number;
        avgFrameWriteMs: number;
        p95FrameWriteMs: number;
        framesWritten: number;
        sourceEofFallbackFrames: number;
      }>("finalize_video_export", { sessionId });
    }
  } catch (error) {
    // Check if cancelled
    if (error instanceof Error && error.message.includes("cancelled")) {
      cancelled = true;
      // EX-1 fix: drain any in-flight batch write before telling Rust to cancel.
      // Without this, Rust may receive cancel_video_export while a batch IPC write
      // is still in-flight, leaving the session in an inconsistent partial-write state.
      if (inFlightWritePromise) {
        await inFlightWritePromise.catch(() => {}); // drain silently — cancel supersedes
      }
      await invoke("cancel_video_export", { sessionId }).catch(() => {
        // Ignore errors during cancellation
      });
    } else {
      // EX-1 fix: same drain on unexpected error paths.
      if (inFlightWritePromise) {
        await inFlightWritePromise.catch(() => {});
      }
      // Try to cancel on error
      await invoke("cancel_video_export", { sessionId }).catch(() => {
        // Ignore errors during cancellation
      });
      throw error;
    }
  } finally {
    nativeRasterBridge.dispose();
    await flushBatch().catch(() => {});
    // Release global image bitmaps and evaluated frames to free up memory
    try {
      getResourceCache().clear();
      clearEvaluationCache();
    } catch (e) {
      console.warn("[videoExport] Failed to clear post-export caches:", e);
    }
  }

  const totalTimeMs = Date.now() - startTimeMs;
  const avgTimePerFrameMs =
    completedFrames > 0 ? totalTimeMs / completedFrames : 0;

  return {
    outputPath,
    totalFrames: completedFrames,
    totalTimeMs,
    avgTimePerFrameMs,
    cancelled,
    ...(preflight.missingEffects.length > 0
      ? { degradedTextEffects: preflight.missingEffects }
      : {}),
    ...(unavailableEffects.length > 0 ? { unavailableEffects } : {}),
  };
}

/**
 * Check if FFmpeg is available on the system.
 *
 * @returns True if FFmpeg is available
 */
export async function checkFFmpegAvailable(): Promise<boolean> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<boolean>("check_ffmpeg_available");
  } catch {
    return false;
  }
}

/**
 * Get FFmpeg version information.
 *
 * @returns FFmpeg version string
 */
export async function getFFmpegVersion(): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<string>("get_ffmpeg_version");
}

/**
 * Get recommended export presets.
 */
/**
 * Returns the export presets keyed by preset ID.
 *
 * FIX (BUG-L4): Now derived from the shared PRESET_CONFIGS in exportPresets.ts
 * instead of a manually-maintained local copy. Both the UI (ExportDialog) and
 * this programmatic API are guaranteed to be in sync.
 */
export function getExportPresets() {
  const result: Record<
    string,
    {
      width: number;
      height: number;
      codec: string;
      preset: string;
      crf: number;
      pixelFormat: string;
    }
  > = {};

  for (const [key, cfg] of Object.entries(PRESET_CONFIGS) as [string, any][]) {
    result[key] = {
      width: cfg.width,
      height: cfg.height,
      codec: cfg.codecValue,
      preset: cfg.preset,
      crf: cfg.crf,
      pixelFormat: cfg.pixelFormat,
    };
  }

  return result;
}
