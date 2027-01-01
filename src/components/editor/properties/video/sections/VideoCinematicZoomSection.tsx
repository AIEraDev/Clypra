/**
 * VideoCinematicZoomSection.tsx
 *
 * Release 8g (Slow Zoom) & Release 8i (Punch-In Cuts) controls inside the
 * Video > Cinematic sub-tab.
 */

import React, { useState, useCallback, useRef, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RotateCcw, X } from "lucide-react";
import { useI18n } from "@/i18n";
import type { Clip } from "@/types";
import type { KeyframeEasing } from "@/types/keyframes";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { useHistoryStore } from "@/store/historyStore";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { isTauriRuntime } from "@/lib/platform/tauri";
import {
  FOCUS_PRESETS,
  buildSlowZoomKeyframes,
  clearSlowZoomKeyframes,
  buildPunchInCutPatches,
  type FocusPoint,
} from "@/lib/video/cinematicZoom";
import {
  hasFilmLookApplied,
  toggleFilmLookOnClip,
} from "@/lib/video/filmLookPreset";
import {
  buildAutoReframeKeyframes,
  getTargetDimensionsForAspect,
  type ReframeAspectRatio,
  type SubjectDetectionSample,
} from "@/features/social-shorts/autoReframe";
import {
  detectSubjectsInClipRange,
  cancelSubjectDetection,
} from "@/features/social-shorts/subjectDetection";
import { SliderTrack } from "../../primitives/SliderTrack";

interface VideoCinematicZoomSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: any) => void;
}

export const VideoCinematicZoomSection: React.FC<VideoCinematicZoomSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const [zoomPercent, setZoomPercent] = useState(114);
  const [focusId, setFocusId] = useState<string>("face-upper");
  const [easing, setEasing] = useState<KeyframeEasing>("ease-in-out");
  const [manualOffsetPct, setManualOffsetPct] = useState(0);
  const [isReframing, setIsReframing] = useState(false);
  const [reframeStatus, setReframeStatus] = useState<string | null>(null);
  const reframeCancelledRef = useRef(false);
  const reframeMountedRef = useRef(true);

  useEffect(() => {
    reframeMountedRef.current = true;
    return () => {
      reframeMountedRef.current = false;
      reframeCancelledRef.current = true;
      void cancelSubjectDetection(selectedClip.id);
    };
  }, [selectedClip.id]);

  const clips = useTimelineStore((s) => s.clips);

  const activeFocus: FocusPoint =
    FOCUS_PRESETS.find((f) => f.id === focusId)?.point ?? FOCUS_PRESETS[0].point;

  const hasZoomKeyframes = Boolean(
    selectedClip.visualKeyframes?.width?.length &&
      selectedClip.visualKeyframes?.height?.length,
  );

  const selectedVideoClips = clips.filter(
    (c) =>
      c.trackId === selectedClip.trackId &&
      (c.kind === "video" || c.kind === "image"),
  );

  const handleSlowZoom = useCallback(
    (direction: "push-in" | "pull-out") => {
      const nextKfs = buildSlowZoomKeyframes(selectedClip, {
        direction,
        scale: zoomPercent / 100,
        easing,
        focusPoint: activeFocus,
      });
      handleUpdate("visualKeyframes", nextKfs);
    },
    [selectedClip, zoomPercent, easing, activeFocus, handleUpdate],
  );

  const handleClearZoom = useCallback(() => {
    const nextKfs = clearSlowZoomKeyframes(selectedClip.visualKeyframes);
    handleUpdate("visualKeyframes", nextKfs);
  }, [selectedClip.visualKeyframes, handleUpdate]);

  const handlePunchInCuts = useCallback(() => {
    const targets =
      selectedVideoClips.length >= 2 ? selectedVideoClips : [selectedClip];
    const patches = buildPunchInCutPatches(targets, {
      scale: zoomPercent / 100,
      startZoomed: targets.length === 1,
      focusPoint: activeFocus,
    });
    const history = useHistoryStore.getState();
    history.beginTransaction("Apply Punch-In Cuts");
    try {
      for (const { clipId, patch } of patches) {
        const clip = clips.find((candidate) => candidate.id === clipId);
        if (!clip) continue;
        history.execute(
          new UpdateClipCommand(
            clipId,
            {
              x: clip.x,
              y: clip.y,
              width: clip.width,
              height: clip.height,
            },
            patch,
          ),
        );
      }
      history.commitTransaction();
    } catch (error) {
      history.rollbackTransaction();
      throw error;
    }
  }, [clips, selectedVideoClips, selectedClip, zoomPercent, activeFocus]);

  const filmLookActive = hasFilmLookApplied(selectedClip);
  const handleToggleFilmLook = useCallback(() => {
    const nextEffects = toggleFilmLookOnClip(selectedClip);
    handleUpdate("effects", nextEffects);
  }, [selectedClip, handleUpdate]);

  const handleCancelAutoReframe = useCallback(() => {
    reframeCancelledRef.current = true;
    void cancelSubjectDetection(selectedClip.id);
    setIsReframing(false);
    setReframeStatus(t("properties.autoReframe.cancelled"));
  }, [selectedClip.id, t]);

  const handleAutoReframe = useCallback(
    async (aspect: ReframeAspectRatio) => {
      reframeCancelledRef.current = false;
      setReframeStatus(null);
      setIsReframing(true);
      try {
        const dims = getTargetDimensionsForAspect(aspect);
        const timeline = useTimelineStore.getState();
        const projectState = useProjectStore.getState();
        let detections: SubjectDetectionSample[] | undefined = undefined;
        let statusKey = "properties.autoReframe.appliedCenter";

        if (projectState.project) {
          const result = await detectSubjectsInClipRange({
            clipId: selectedClip.id,
            clipStart: selectedClip.startTime ?? 0,
            clipDuration: Math.max(0.2, selectedClip.duration || 1),
            project: projectState.project,
            tracks: timeline.tracks,
            clips: timeline.clips,
            transitions: timeline.transitions,
            captionTracks: timeline.captionTracks,
            mediaAssets: projectState.mediaAssets,
            epoch: timeline.epoch,
            isCancelled: () =>
              !reframeMountedRef.current || reframeCancelledRef.current,
          });
          if (!reframeMountedRef.current || reframeCancelledRef.current) return;
          if (result.status === "cancelled") {
            setReframeStatus(t("properties.autoReframe.cancelled"));
            return;
          }
          if (result.status === "detected" && result.samples.length > 0) {
            detections = result.samples;
            statusKey = "properties.autoReframe.appliedTracked";
            // Run temporal smoothing & pan clamping in Rust (src-tauri/src/commands/auto_reframe.rs)
            if (isTauriRuntime()) {
              const clipDuration = Math.max(0.2, selectedClip.duration || 1);
              const srcAspect =
                Math.max(1, selectedClip.width || projectState.project.canvasWidth || 1920) /
                Math.max(1, selectedClip.height || projectState.project.canvasHeight || 1080);
              const dstAspect = dims.width / Math.max(1, dims.height);
              const rustResult = await invoke<{
                target_aspect: string;
                keyframes: Array<{
                  timestamp: number;
                  pan_x: number;
                  pan_y: number;
                  scale: number;
                }>;
              }>("calculate_auto_reframe", {
                detections: result.samples.map((s) => ({
                  timestamp: s.time,
                  center_x: s.centerX,
                  center_y: s.centerY,
                  width: 0.2,
                  height: 0.2,
                  confidence: 1.0,
                })),
                duration: clipDuration,
                options: {
                  smoothing_window: 0.8,
                  max_pan_speed: 0.8,
                  source_aspect: srcAspect,
                  target_aspect: dstAspect,
                },
              });
              if (!reframeMountedRef.current || reframeCancelledRef.current) {
                return;
              }
              if (rustResult?.keyframes?.length > 0) {
                detections = rustResult.keyframes.map((kf) => ({
                  time: Math.round(kf.timestamp * 100) / 100,
                  centerX: Math.max(0, Math.min(1, 0.5 - kf.pan_x / 2)),
                  centerY: Math.max(0, Math.min(1, 0.42 - kf.pan_y / 2)),
                }));
              }
            }
          } else if (result.status === "no-model") {
            statusKey = "properties.autoReframe.fallbackNoModel";
          } else if (result.status === "no-detections") {
            statusKey = "properties.autoReframe.fallbackNoFace";
          }
        }

        const nextKfs = buildAutoReframeKeyframes(selectedClip, {
          targetAspect: aspect,
          targetCanvasWidth: dims.width,
          targetCanvasHeight: dims.height,
          detections,
          manualOffsetX: manualOffsetPct / 100,
        });

        useHistoryStore.getState().execute(
          new UpdateClipCommand(
            selectedClip.id,
            { visualKeyframes: selectedClip.visualKeyframes },
            { visualKeyframes: nextKfs },
          ),
        );
        if (reframeMountedRef.current) {
          setReframeStatus(
            t(statusKey, { aspect, count: String(detections?.length ?? 0) }),
          );
        }
      } catch (err) {
        if (reframeMountedRef.current && !reframeCancelledRef.current) {
          setReframeStatus(
            t("properties.autoReframe.error", {
              message: err instanceof Error ? err.message : String(err),
            }),
          );
        }
      } finally {
        if (reframeMountedRef.current) {
          setIsReframing(false);
        }
      }
    },
    [selectedClip, manualOffsetPct, t],
  );

  return (
    <div className="space-y-3 pt-1">
      {/* 8g Slow Zoom */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-text-primary">
            Slow Zoom
          </span>
          {hasZoomKeyframes && (
            <button
              type="button"
              onClick={handleClearZoom}
              title="Clear Slow Zoom Keyframes"
              className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Zoom amount */}
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-text-secondary w-16 shrink-0">
            Zoom
          </span>
          <div className="flex-1 min-w-0">
            <SliderTrack
              value={zoomPercent}
              min={104}
              max={140}
              step={1}
              onChange={(v) => setZoomPercent(Math.round(v))}
            />
          </div>
          <span className="text-[11px] text-text-primary w-10 text-right tabular-nums">
            {zoomPercent}%
          </span>
        </div>

        {/* Focus point */}
        <div className="space-y-1">
          <span className="text-[11px] text-text-secondary block">
            Focus Point
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {FOCUS_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => setFocusId(preset.id)}
                className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                  focusId === preset.id
                    ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                    : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Easing */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-text-secondary">Easing</span>
          <div className="flex items-center gap-1">
            {(
              [
                { id: "ease-in-out", label: "Smooth" },
                { id: "ease-out", label: "Ease Out" },
                { id: "linear", label: "Linear" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setEasing(opt.id)}
                className={`px-2 py-0.5 text-[11px] rounded border cursor-pointer ${
                  easing === opt.id
                    ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                    : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* One-click Push In / Pull Out */}
        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => handleSlowZoom("push-in")}
            className="px-2 py-1.5 text-[11px] font-semibold rounded border bg-cyan-500/15 border-cyan-400/60 text-cyan-100 hover:bg-cyan-500/25 transition-colors cursor-pointer"
          >
            Push In
          </button>
          <button
            type="button"
            onClick={() => handleSlowZoom("pull-out")}
            className="px-2 py-1.5 text-[11px] font-semibold rounded border bg-surface-elevated border-border-default text-text-primary hover:border-cyan-400/60 transition-colors cursor-pointer"
          >
            Pull Out
          </button>
        </div>
      </div>

      <div className="border-t border-border-default my-2" />

      {/* 8i Punch-In Cuts */}
      <div className="space-y-2">
        <span className="text-xs font-semibold text-text-primary block">
          Punch-In Cuts
        </span>
        <p className="text-[10px] text-text-muted leading-snug">
          Alternates wide and zoomed framing across selected clips to hide jump cuts.
        </p>
        <button
          type="button"
          onClick={handlePunchInCuts}
          className="w-full px-2.5 py-1.5 text-[11px] font-semibold rounded border bg-surface-elevated border-border-default text-text-primary hover:border-cyan-400 transition-colors cursor-pointer"
        >
          {selectedVideoClips.length >= 2
            ? `Alternate Punch-In (${selectedVideoClips.length} clips)`
            : "Punch In This Clip"}
        </button>
      </div>

      <div className="border-t border-border-default my-2" />

      {/* 8l Film Look */}
      <div className="space-y-2">
        <span className="text-xs font-semibold text-text-primary block">
          Film Look
        </span>
        <p className="text-[10px] text-text-muted leading-snug">
          Combines subtle vignette, 35mm grain, soft halation glow, and light handheld shake.
        </p>
        <button
          type="button"
          onClick={handleToggleFilmLook}
          className={`w-full px-2.5 py-1.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
            filmLookActive
              ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
              : "bg-surface-elevated border-border-default text-text-primary hover:border-cyan-400"
          }`}
        >
          {filmLookActive ? "Film Look Active (Click to Remove)" : "Apply Film Look"}
        </button>
      </div>

      <div className="border-t border-border-default my-2" />

      {/* 9a Auto-Reframe */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-text-primary block">
            {t("properties.autoReframe.title")}
          </span>
          {isReframing && (
            <button
              type="button"
              onClick={handleCancelAutoReframe}
              aria-label={t("properties.autoReframe.cancel")}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border border-border-default bg-surface-elevated hover:bg-surface-hover text-text-primary cursor-pointer"
            >
              <X className="w-3 h-3" />
              {t("properties.autoReframe.cancel")}
            </button>
          )}
        </div>
        <p className="text-[10px] text-text-muted leading-snug">
          {t("properties.autoReframe.desc")}
        </p>
        {/* Manual horizontal pan override */}
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-text-secondary w-16 shrink-0">
            {t("properties.autoReframe.panOffset")}
          </span>
          <div className="flex-1 min-w-0">
            <SliderTrack
              value={manualOffsetPct}
              min={-50}
              max={50}
              step={1}
              onChange={(v) => setManualOffsetPct(Math.round(v))}
              ariaLabel={t("properties.autoReframe.panOffset")}
            />
          </div>
          <span className="text-[11px] text-text-primary w-10 text-right tabular-nums">
            {manualOffsetPct > 0 ? `+${manualOffsetPct}%` : `${manualOffsetPct}%`}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {(["9:16", "1:1", "4:5"] as const).map((aspect) => (
            <button
              key={aspect}
              type="button"
              disabled={isReframing}
              onClick={() => void handleAutoReframe(aspect)}
              className="px-2 py-1.5 text-[11px] font-semibold rounded border bg-surface-elevated border-border-default text-text-primary hover:border-cyan-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {aspect}
            </button>
          ))}
        </div>
        {isReframing && (
          <p className="text-[10px] text-cyan-300" role="status">
            {t("properties.autoReframe.analyzing")}
          </p>
        )}
        {!isReframing && reframeStatus && (
          <p className="text-[10px] text-text-muted leading-snug" role="status">
            {reframeStatus}
          </p>
        )}
      </div>
    </div>
  );
};
