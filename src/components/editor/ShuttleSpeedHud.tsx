import React, { useEffect, useRef, useState } from "react";
import {
  FastForward,
  Pause,
  Play,
  Rewind,
  StepBack,
  StepForward,
} from "lucide-react";
import {
  subscribeShuttleHud,
  type ShuttleHudPayload,
} from "@/core/playback/shuttleHudBus";
import { useI18n } from "@/i18n";

const AUTO_HIDE_MS = 1400;

function formatShuttleSpeed(speed: number): string {
  const rounded = Math.round(speed * 10) / 10;
  return `${rounded}×`;
}

/**
 * Top-center slide-down J-K-L Shuttle HUD pill.
 *
 * - Slides down from top-center on J / K / L shuttle changes.
 * - If another J / K / L press arrives while already visible, updates the
 *   active pill's value in place and resets the auto-hide timer instead of
 *   hiding and re-showing a second pill.
 * - Positioned in the top header band so it is never occluded by the native
 *   GPU preview surface (Metal / DX12 child view).
 */
export const ShuttleSpeedHud: React.FC<{ autoHideMs?: number }> = ({
  autoHideMs = AUTO_HIDE_MS,
}) => {
  const { t } = useI18n();
  const [payload, setPayload] = useState<ShuttleHudPayload | null>(null);
  const [visible, setVisible] = useState(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const clearHideTimer = () => {
      if (hideTimerRef.current !== null) {
        clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };

    const unsub = subscribeShuttleHud((next) => {
      // Update active pill in place without hiding/remounting
      setPayload(next);
      setVisible(true);
      clearHideTimer();
      hideTimerRef.current = setTimeout(() => {
        hideTimerRef.current = null;
        setVisible(false);
      }, autoHideMs);
    });

    return () => {
      unsub();
      clearHideTimer();
    };
  }, [autoHideMs]);

  if (!payload) {
    return null;
  }

  const isForward = payload.direction === "forward";
  const isReverse = payload.direction === "reverse";
  const isPaused = payload.direction === "paused";
  const isStepForward = payload.direction === "step-forward";
  const isStepBackward = payload.direction === "step-backward";

  const accentClass = isReverse
    ? "text-amber-400"
    : isForward
      ? "text-sky-400"
      : "text-zinc-300";

  const label = isPaused
    ? t("playback.pause")
    : isReverse
      ? t("properties.speed.reverse")
      : isForward
        ? t("playback.play")
        : isStepForward
          ? t("playback.nextFrame")
          : t("playback.prevFrame");

  const speedText =
    isForward || isReverse ? formatShuttleSpeed(payload.speed) : null;

  return (
    <div
      data-testid="shuttle-speed-hud"
      data-visible={visible ? "true" : "false"}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={[
        "pointer-events-none fixed left-1/2 top-2.5 z-[120] -translate-x-1/2",
        "transition-all duration-200 ease-out motion-reduce:transition-none",
        visible
          ? "translate-y-0 opacity-100"
          : "-translate-y-[140%] opacity-0",
      ].join(" ")}
    >
      <div className="flex items-center gap-2 rounded-full border border-white/15 bg-zinc-950/90 px-3.5 py-1.5 shadow-2xl backdrop-blur-md">
        <span className={`flex items-center ${accentClass}`} aria-hidden="true">
          {isPaused && <Pause className="h-3.5 w-3.5 fill-current" />}
          {isForward && Math.abs(payload.speed) <= 1.05 && (
            <Play className="h-3.5 w-3.5 fill-current" />
          )}
          {isForward && Math.abs(payload.speed) > 1.05 && (
            <FastForward className="h-3.5 w-3.5 fill-current" />
          )}
          {isReverse && <Rewind className="h-3.5 w-3.5 fill-current" />}
          {isStepForward && <StepForward className="h-3.5 w-3.5" />}
          {isStepBackward && <StepBack className="h-3.5 w-3.5" />}
        </span>

        <span className="text-xs font-medium tracking-tight text-zinc-200">
          {label}
        </span>

        {speedText && (
          <span
            data-testid="shuttle-speed-hud-value"
            className={`min-w-[2.25rem] rounded-full bg-white/10 px-2 py-0.5 text-center text-xs font-semibold tabular-nums ${accentClass}`}
          >
            {speedText}
          </span>
        )}
      </div>
    </div>
  );
};
