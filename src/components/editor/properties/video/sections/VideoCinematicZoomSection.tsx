/**
 * VideoCinematicZoomSection.tsx
 *
 * Release 8g (Slow Zoom) & Release 8i (Punch-In Cuts) controls inside the
 * Video > Cinematic sub-tab.
 */

import React, { useState, useCallback } from "react";
import { RotateCcw } from "lucide-react";
import type { Clip } from "@/types";
import type { KeyframeEasing } from "@/types/keyframes";
import { useTimelineStore } from "@/store/timelineStore";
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
} from "@/features/social-shorts/autoReframe";
import { SliderTrack } from "../../primitives/SliderTrack";

interface VideoCinematicZoomSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: any) => void;
}

export const VideoCinematicZoomSection: React.FC<VideoCinematicZoomSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const [zoomPercent, setZoomPercent] = useState(114);
  const [focusId, setFocusId] = useState<string>("face-upper");
  const [easing, setEasing] = useState<KeyframeEasing>("ease-in-out");

  const clips = useTimelineStore((s) => s.clips);
  const updateClip = useTimelineStore((s) => s.updateClip);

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
    for (const { clipId, patch } of patches) {
      updateClip(clipId, patch);
    }
  }, [selectedVideoClips, selectedClip, zoomPercent, activeFocus, updateClip]);

  const filmLookActive = hasFilmLookApplied(selectedClip);
  const handleToggleFilmLook = useCallback(() => {
    const nextEffects = toggleFilmLookOnClip(selectedClip);
    handleUpdate("effects", nextEffects);
  }, [selectedClip, handleUpdate]);

  const handleAutoReframe = useCallback(
    (aspect: ReframeAspectRatio) => {
      const dims = getTargetDimensionsForAspect(aspect);
      const nextKfs = buildAutoReframeKeyframes(selectedClip, {
        targetAspect: aspect,
        targetCanvasWidth: dims.width,
        targetCanvasHeight: dims.height,
      });
      handleUpdate("visualKeyframes", nextKfs);
    },
    [selectedClip, handleUpdate],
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
        <span className="text-xs font-semibold text-text-primary block">
          Auto-Reframe (Social Shorts)
        </span>
        <p className="text-[10px] text-text-muted leading-snug">
          Reframes this clip for vertical or square social formats using smooth pan/scale keyframes.
        </p>
        <div className="grid grid-cols-3 gap-1.5">
          {(["9:16", "1:1", "4:5"] as const).map((aspect) => (
            <button
              key={aspect}
              type="button"
              onClick={() => handleAutoReframe(aspect)}
              className="px-2 py-1.5 text-[11px] font-semibold rounded border bg-surface-elevated border-border-default text-text-primary hover:border-cyan-400 transition-colors cursor-pointer"
            >
              {aspect}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
