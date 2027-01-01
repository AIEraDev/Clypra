import React, { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Crosshair, CheckCircle2, AlertCircle, Download, X } from "lucide-react";
import { PlayIcon } from "@/components/ui/icons";
import { useI18n } from "@/i18n";
import type { TextClip } from "@/types";
import { useHistoryStore } from "@/store/historyStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { evaluateTimelineSceneCached } from "@/core/evaluation/evaluator";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";
import { buildNativeFrameRequest } from "@/components/editor/preview/nativeVideoPreview";
import { isTauriRuntime, renderNativeFrame } from "@/lib/platform/tauri";
import { buildMotionTrackKeyframes } from "@/features/social-shorts/motionTracking";

const TRACKING_MODEL_NAME = "face-detector-short-range";
const TRACK_SAMPLE_SIZE = 128;
const TRACK_SAMPLE_FPS = 4;
const MAX_TRACK_SAMPLES = 24;

interface RustFrameInput {
  timestamp_ms: number;
  pixels: number[];
  width: number;
  height: number;
}

interface RustBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

interface RustTrackingResult {
  timestamp_ms: number;
  bounding_box: RustBoundingBox | null;
}

interface TextTrackingSectionProps {
  textClip: TextClip;
  canvasWidth?: number;
  canvasHeight?: number;
}

/**
 * Convert tightly packed RGBA8 pixels into planar CHW RGB floats normalized to [0, 1].
 */
export function rgbaToChwNormalizedRgb(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): number[] {
  const planeSize = width * height;
  const out = new Array<number>(planeSize * 3);
  for (let i = 0; i < planeSize; i++) {
    const src = i * 4;
    out[i] = rgba[src] / 255;
    out[planeSize + i] = rgba[src + 1] / 255;
    out[planeSize * 2 + i] = rgba[src + 2] / 255;
  }
  return out;
}

/**
 * Compute clip-local sample timestamps (seconds) based on tracking direction.
 */
export function computeTrackingSampleTimes(
  clipStart: number,
  clipDuration: number,
  playheadTime: number,
  direction: "forward" | "backward" | "both",
): number[] {
  const safeDuration = Math.max(0.2, clipDuration || 0.2);
  const localPlayhead = Math.max(
    0,
    Math.min(safeDuration, playheadTime - clipStart),
  );
  const rangeStart = direction === "forward" ? localPlayhead : 0;
  const rangeEnd = direction === "backward" ? localPlayhead : safeDuration;
  const span = Math.max(0, rangeEnd - rangeStart);
  if (span < 0.05) {
    return [Math.round(rangeStart * 100) / 100];
  }
  const steps = Math.max(
    1,
    Math.min(MAX_TRACK_SAMPLES - 1, Math.ceil(span * TRACK_SAMPLE_FPS)),
  );
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = rangeStart + (span * i) / steps;
    return Math.round(t * 100) / 100;
  });
}

export const TextTrackingSection: React.FC<TextTrackingSectionProps> = ({
  textClip,
  canvasWidth = 1920,
  canvasHeight = 1080,
}) => {
  const { t } = useI18n();
  const [trackingMode, setTrackingMode] = useState<"object" | "face">("face");
  const [direction, setDirection] = useState<"forward" | "backward" | "both">(
    "both",
  );
  const [isTracking, setIsTracking] = useState(false);
  const [isDownloadingModel, setIsDownloadingModel] = useState(false);
  const [modelReady, setModelReady] = useState<boolean | null>(null);
  const [trackingDone, setTrackingDone] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      if (isTauriRuntime()) {
        void invoke("cancel_face_tracking", { clipId: textClip.id }).catch(
          () => undefined,
        );
      }
    };
  }, [textClip.id]);

  const handleDownloadModel = async () => {
    if (!isTauriRuntime()) return;
    setErrorMsg(null);
    setIsDownloadingModel(true);
    try {
      await invoke("download_mediapipe_model", {
        modelName: TRACKING_MODEL_NAME,
      });
      if (mountedRef.current) {
        setModelReady(true);
      }
    } catch (err) {
      if (mountedRef.current) {
        setErrorMsg(
          t("properties.tracking.error", {
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setIsDownloadingModel(false);
      }
    }
  };

  const handleCancelTracking = () => {
    cancelledRef.current = true;
    if (isTauriRuntime()) {
      void invoke("cancel_face_tracking", { clipId: textClip.id }).catch(
        () => undefined,
      );
    }
    setIsTracking(false);
    setErrorMsg(t("properties.tracking.cancelled"));
  };

  const handleStartTracking = async () => {
    setErrorMsg(null);
    setTrackingDone(false);
    cancelledRef.current = false;

    const timeline = useTimelineStore.getState();
    const projectState = useProjectStore.getState();
    const project = projectState.project;
    const clipStart = textClip.startTime ?? 0;
    const clipDuration = Math.max(0.2, textClip.duration || 3);
    const clipEnd = clipStart + clipDuration;

    const hasOverlappingVideo = timeline.clips.some((clip) => {
      const kind = clip.kind || (clip as { type?: string }).type;
      if (kind !== "video") return false;
      const start = clip.startTime ?? 0;
      const end = start + Math.max(0, clip.duration ?? 0);
      return end > clipStart && start < clipEnd;
    });

    if (!hasOverlappingVideo) {
      setErrorMsg(t("properties.tracking.noVideo"));
      return;
    }

    if (!isTauriRuntime() || !project) {
      setErrorMsg(t("properties.tracking.modelMissing"));
      return;
    }

    setIsTracking(true);
    try {
      if (trackingMode === "face") {
        const hasModel = await invoke<boolean>("verify_mediapipe_model", {
          modelName: TRACKING_MODEL_NAME,
        });
        if (!mountedRef.current || cancelledRef.current) return;
        setModelReady(hasModel);
        if (!hasModel) {
          setErrorMsg(t("properties.tracking.modelMissing"));
          setIsTracking(false);
          return;
        }
      }

      const sampleTimes = computeTrackingSampleTimes(
        clipStart,
        clipDuration,
        getPlaybackClock().currentTime,
        direction,
      );
      const frameRate = Math.max(1, project.frameRate || 30);
      const frames: RustFrameInput[] = [];

      for (const localTime of sampleTimes) {
        if (!mountedRef.current || cancelledRef.current) return;
        const timelineTime = clipStart + localTime;
        const frameIndex = Math.max(0, Math.round(timelineTime * frameRate));
        const scene = evaluateTimelineSceneCached(
          timelineTime,
          timeline.clips,
          timeline.tracks,
          projectState.mediaAssets,
          project,
          timeline.epoch,
          timeline.transitions,
          undefined,
          timeline.captionTracks,
        );
        const request = buildNativeFrameRequest(
          scene,
          `${project.id}:track:${textClip.id}`,
          frameIndex,
          frameRate,
          TRACK_SAMPLE_SIZE,
          TRACK_SAMPLE_SIZE,
          [],
          { mode: "frameStep", quality: "quarter", applyEffectPacks: false },
        );
        if (!request || request.project.videoLayers.length === 0) continue;
        // Track against underlying video only, never the text overlay itself.
        request.project.textLayers = [];
        request.project.rasterLayers = [];
        const rgba = await renderNativeFrame(request);
        if (!rgba || rgba.byteLength < TRACK_SAMPLE_SIZE * TRACK_SAMPLE_SIZE * 4) {
          continue;
        }
        frames.push({
          timestamp_ms: Math.round(localTime * 1000),
          pixels: rgbaToChwNormalizedRgb(
            new Uint8Array(rgba),
            TRACK_SAMPLE_SIZE,
            TRACK_SAMPLE_SIZE,
          ),
          width: TRACK_SAMPLE_SIZE,
          height: TRACK_SAMPLE_SIZE,
        });
      }

      if (!mountedRef.current || cancelledRef.current) return;
      if (frames.length === 0) {
        setErrorMsg(t("properties.tracking.noVideo"));
        setIsTracking(false);
        return;
      }

      const results =
        trackingMode === "object"
          ? await invoke<RustTrackingResult[]>("run_object_tracking", {
              clipId: textClip.id,
              initialBox: {
                x: Math.max(0, Math.min(0.9, (textClip.x ?? 0) / Math.max(1, canvasWidth))),
                y: Math.max(0, Math.min(0.9, (textClip.y ?? 0) / Math.max(1, canvasHeight))),
                width: Math.max(0.08, Math.min(0.6, (textClip.width ?? 200) / Math.max(1, canvasWidth))),
                height: Math.max(0.08, Math.min(0.6, (textClip.height ?? 60) / Math.max(1, canvasHeight))),
                confidence: 1.0,
              },
              frames,
            })
          : await invoke<RustTrackingResult[]>("run_face_tracking", {
              clipId: textClip.id,
              modelName: TRACKING_MODEL_NAME,
              frames,
            });
      if (!mountedRef.current || cancelledRef.current) return;

      const samples = results
        .filter((r): r is RustTrackingResult & { bounding_box: RustBoundingBox } =>
          r.bounding_box !== null,
        )
        .map((r) => ({
          time: Math.round((r.timestamp_ms / 1000) * 100) / 100,
          x: (r.bounding_box.x + r.bounding_box.width / 2) * canvasWidth,
          y: (r.bounding_box.y + r.bounding_box.height / 2) * canvasHeight,
        }));

      if (samples.length === 0) {
        setErrorMsg(t("properties.tracking.noDetections"));
        setIsTracking(false);
        return;
      }

      const nextKeyframes = buildMotionTrackKeyframes(textClip, samples, {
        offsetY: trackingMode === "face" ? -Math.round(canvasHeight * 0.08) : 0,
        smoothing: 0.3,
      });

      useHistoryStore.getState().execute(
        new UpdateClipCommand(
          textClip.id,
          { visualKeyframes: textClip.visualKeyframes },
          { visualKeyframes: nextKeyframes },
        ),
      );
      setTrackingDone(true);
    } catch (err) {
      if (mountedRef.current && !cancelledRef.current) {
        setErrorMsg(
          t("properties.tracking.error", {
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    } finally {
      if (mountedRef.current) {
        setIsTracking(false);
      }
    }
  };

  return (
    <div className="space-y-1.5 select-none text-text-primary relative p-2 pt-0">
      {/* Header Info */}
      <div className="flex items-start gap-3 p-3 bg-surface-elevated border border-border-default rounded-xl">
        <div className="w-9 h-9 rounded-lg bg-cyan-400/10 border border-cyan-400/20 flex items-center justify-center text-cyan-400 shrink-0">
          <Crosshair className="w-5 h-5" />
        </div>
        <div>
          <h4 className="text-xs font-semibold text-text-primary">
            {t("properties.tracking.title")}
          </h4>
          <p className="text-[11px] text-text-muted mt-0.5 leading-relaxed">
            {t("properties.tracking.desc")}
          </p>
        </div>
      </div>

      {/* Target Preview Box */}
      <div className="border border-dashed border-border-default rounded-xl p-6 flex flex-col items-center justify-center text-center bg-surface-panel/40">
        <div className="w-16 h-16 rounded-xl border-2 border-cyan-400/60 bg-cyan-400/5 flex items-center justify-center relative mb-3">
          <Crosshair className="w-8 h-8 text-cyan-400" />
          <span className="absolute -top-2 -right-2 text-[9px] font-bold bg-accent-primary text-white px-1.5 py-0.2 rounded">
            {t("properties.tracking.target")}
          </span>
        </div>
        <p className="text-xs text-text-primary font-medium">
          {t("properties.tracking.positionBox")}
        </p>
        <p className="text-[11px] text-text-muted mt-0.5 max-w-[240px]">
          {t("properties.tracking.dragInstruction")}
        </p>
      </div>

      {/* Tracking Options */}
      <div className="space-y-3">
        {/* Track Mode */}
        <div className="flex items-center justify-between">
          <span className="text-xs text-text-secondary">
            {t("properties.tracking.trackObject")}
          </span>
          <div className="flex bg-surface-elevated border border-border-default rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setTrackingMode("object")}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                trackingMode === "object"
                  ? "bg-accent-primary text-white shadow-sm font-semibold"
                  : "text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              }`}
            >
              {t("properties.tracking.object")}
            </button>
            <button
              type="button"
              onClick={() => setTrackingMode("face")}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                trackingMode === "face"
                  ? "bg-accent-primary text-white shadow-sm font-semibold"
                  : "text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              }`}
            >
              {t("properties.tracking.face")}
            </button>
          </div>
        </div>

        {/* Direction */}
        <div className="flex items-center justify-between">
          <span className="text-xs text-text-secondary">
            {t("properties.tracking.direction")}
          </span>
          <div className="flex bg-surface-elevated border border-border-default rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setDirection("forward")}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                direction === "forward"
                  ? "bg-accent-primary text-white shadow-sm"
                  : "text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              }`}
            >
              {t("properties.tracking.forward")}
            </button>
            <button
              type="button"
              onClick={() => setDirection("backward")}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                direction === "backward"
                  ? "bg-accent-primary text-white shadow-sm"
                  : "text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              }`}
            >
              {t("properties.tracking.backward")}
            </button>
            <button
              type="button"
              onClick={() => setDirection("both")}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer ${
                direction === "both"
                  ? "bg-accent-primary text-white shadow-sm"
                  : "text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              }`}
            >
              {t("properties.tracking.both")}
            </button>
          </div>
        </div>
      </div>

      {/* Inline error / status feedback */}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-[11px] text-red-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
          <div className="space-y-2 flex-1">
            <p className="leading-snug">{errorMsg}</p>
            {modelReady === false && (
              <button
                type="button"
                onClick={handleDownloadModel}
                disabled={isDownloadingModel}
                className="inline-flex items-center gap-1.5 rounded bg-accent-primary px-2.5 py-1 text-[11px] font-medium text-white hover:bg-accent-hover disabled:opacity-60 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {isDownloadingModel
                  ? t("properties.tracking.downloadingModel")
                  : t("properties.tracking.downloadModel")}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Start / Cancel Button */}
      <div className="pt-2 flex gap-2">
        <button
          type="button"
          onClick={handleStartTracking}
          disabled={isTracking || isDownloadingModel}
          className="flex-1 py-2 px-4 rounded-lg bg-accent-primary hover:bg-accent-hover disabled:opacity-60 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-sm"
        >
          {isTracking ? (
            <>
              <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              {t("properties.tracking.trackingMotion")}
            </>
          ) : trackingDone ? (
            <>
              <CheckCircle2 className="w-4 h-4 text-white" />
              {t("properties.tracking.trackingComplete")}
            </>
          ) : (
            <>
              <PlayIcon className="w-3.5 h-3.5 fill-white text-white" />
              {t("properties.tracking.startTracking")}
            </>
          )}
        </button>
        {isTracking && (
          <button
            type="button"
            onClick={handleCancelTracking}
            aria-label={t("properties.tracking.cancel")}
            className="px-3 py-2 rounded-lg border border-border-default bg-surface-elevated hover:bg-surface-hover text-xs font-medium text-text-primary flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            {t("properties.tracking.cancel")}
          </button>
        )}
      </div>
    </div>
  );
};
