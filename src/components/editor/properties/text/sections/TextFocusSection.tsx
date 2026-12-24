/**
 * TextFocusSection.tsx
 *
 * Release 8a: Cinematic text blur (with keyframe support) and video backdrop
 * dim & blur controls in the Text Basic properties inspector.
 */

import React, { useState, useCallback } from "react";
import { RotateCcw } from "lucide-react";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";
import { useTimelineStore } from "@/store/timelineStore";
import { useI18n } from "@/i18n";
import type { TextBackdropConfig, TextClip } from "@/types";
import { InlineKeyframeNav } from "../../primitives/InlineKeyframeNav";
import { NumericControl } from "../../primitives/NumericControl";
import { SliderTrack } from "../../primitives/SliderTrack";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

interface TextFocusSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple?: (fields: Record<string, any>) => void;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

export const TextFocusSection: React.FC<TextFocusSectionProps> = ({
  textClip,
  handleUpdate,
  handleUpdateMultiple,
}) => {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(true);
  const hasVideoClip = useTimelineStore((s) =>
    s.clips.some((clip) => clip.kind === "video"),
  );

  const blurValue = clamp(
    typeof textClip.blur === "number" && Number.isFinite(textClip.blur)
      ? textClip.blur
      : 0,
    0,
    64,
  );
  const backdropDimPercent = Math.round(
    clamp(
      typeof textClip.backdrop?.dim === "number" &&
        Number.isFinite(textClip.backdrop.dim)
        ? textClip.backdrop.dim
        : 0,
      0,
      1,
    ) * 100,
  );
  const backdropBlurPx = Math.round(
    clamp(
      typeof textClip.backdrop?.blur === "number" &&
        Number.isFinite(textClip.backdrop.blur)
        ? textClip.backdrop.blur
        : 0,
      0,
      64,
    ),
  );

  // ── Keyframe Navigation & State ──────────────────────────────────────────
  const currentTime = getPlaybackClock().time;
  const localTime = Math.max(
    0,
    Math.min(textClip.duration || 5, currentTime - (textClip.startTime || 0)),
  );

  const blurKfs = textClip.visualKeyframes?.blur || [];
  const blurKfState = (() => {
    let isAt = false;
    const allTimes: number[] = [];
    for (const k of blurKfs) {
      allTimes.push(k.time);
      if (Math.abs(k.time - localTime) < 0.08) {
        isAt = true;
      }
    }
    const uniqueSorted = Array.from(new Set(allTimes)).sort((a, b) => a - b);
    return {
      hasKeyframes: uniqueSorted.length > 0,
      isAtKeyframe: isAt,
      hasPrev: uniqueSorted.some((t) => t < localTime - 0.05),
      hasNext: uniqueSorted.some((t) => t > localTime + 0.05),
    };
  })();

  const handleJumpToKeyframe = useCallback(
    (direction: "prev" | "next") => {
      const kfs = textClip.visualKeyframes?.blur || [];
      const sorted = Array.from(new Set(kfs.map((k) => k.time))).sort(
        (a, b) => a - b,
      );
      let targetTime: number | null = null;
      if (direction === "prev") {
        for (let i = sorted.length - 1; i >= 0; i--) {
          if (sorted[i] < localTime - 0.05) {
            targetTime = sorted[i];
            break;
          }
        }
      } else {
        for (let i = 0; i < sorted.length; i++) {
          if (sorted[i] > localTime + 0.05) {
            targetTime = sorted[i];
            break;
          }
        }
      }
      if (targetTime !== null) {
        getPlaybackClock().seek(textClip.startTime + targetTime);
      }
    },
    [textClip.visualKeyframes?.blur, textClip.startTime, localTime],
  );

  const handleToggleBlurKeyframe = useCallback(() => {
    const nextVisual = { ...(textClip.visualKeyframes || {}) };
    const currentKfs = nextVisual.blur || [];
    const existingIdx = currentKfs.findIndex(
      (kf) => Math.abs(kf.time - localTime) < 0.08,
    );

    if (existingIdx >= 0) {
      nextVisual.blur = currentKfs.filter((_, idx) => idx !== existingIdx);
    } else {
      const roundedTime = Math.round(localTime * 100) / 100;
      nextVisual.blur = [
        ...currentKfs,
        {
          id: `kf-blur-${Date.now()}`,
          time: roundedTime,
          value: blurValue,
          easing: "ease-in-out" as const,
        },
      ].sort((a, b) => a.time - b.time);
    }

    handleUpdate("visualKeyframes", nextVisual);
  }, [textClip.visualKeyframes, localTime, blurValue, handleUpdate]);

  const handleBlurChange = useCallback(
    (nextBlur: number) => {
      const clamped = clamp(Math.round(nextBlur * 10) / 10, 0, 64);
      const currentKfs = textClip.visualKeyframes?.blur || [];
      if (currentKfs.length > 0) {
        const nextVisual = { ...(textClip.visualKeyframes || {}) };
        const existingIdx = currentKfs.findIndex(
          (kf) => Math.abs(kf.time - localTime) < 0.08,
        );
        if (existingIdx >= 0) {
          nextVisual.blur = currentKfs.map((kf, idx) =>
            idx === existingIdx ? { ...kf, value: clamped } : kf,
          );
        } else {
          const roundedTime = Math.round(localTime * 100) / 100;
          nextVisual.blur = [
            ...currentKfs,
            {
              id: `kf-blur-${Date.now()}`,
              time: roundedTime,
              value: clamped,
              easing: "ease-in-out" as const,
            },
          ].sort((a, b) => a.time - b.time);
        }
        if (handleUpdateMultiple) {
          handleUpdateMultiple({ blur: clamped, visualKeyframes: nextVisual });
        } else {
          handleUpdate("blur", clamped);
          handleUpdate("visualKeyframes", nextVisual);
        }
      } else {
        handleUpdate("blur", clamped > 0 ? clamped : undefined);
      }
    },
    [
      textClip.visualKeyframes,
      localTime,
      handleUpdate,
      handleUpdateMultiple,
    ],
  );

  const updateBackdrop = useCallback(
    (patch: Partial<TextBackdropConfig>) => {
      const nextDim =
        patch.dim !== undefined
          ? clamp(patch.dim, 0, 1)
          : clamp(textClip.backdrop?.dim ?? 0, 0, 1);
      const nextBlur =
        patch.blur !== undefined
          ? clamp(patch.blur, 0, 64)
          : clamp(textClip.backdrop?.blur ?? 0, 0, 64);

      if (nextDim <= 0 && nextBlur <= 0) {
        handleUpdate("backdrop", undefined);
        return;
      }
      const next: TextBackdropConfig = {
        scope: "full-frame",
        ...(nextDim > 0 ? { dim: nextDim } : {}),
        ...(nextBlur > 0 ? { blur: nextBlur } : {}),
      };
      handleUpdate("backdrop", next);
    },
    [textClip.backdrop, handleUpdate],
  );

  const handleReset = useCallback(() => {
    const nextVisual = textClip.visualKeyframes
      ? { ...textClip.visualKeyframes }
      : undefined;
    if (nextVisual && "blur" in nextVisual) {
      delete nextVisual.blur;
    }
    if (handleUpdateMultiple) {
      handleUpdateMultiple({
        blur: undefined,
        backdrop: undefined,
        ...(nextVisual ? { visualKeyframes: nextVisual } : {}),
      });
    } else {
      handleUpdate("blur", undefined);
      handleUpdate("backdrop", undefined);
      if (nextVisual) {
        handleUpdate("visualKeyframes", nextVisual);
      }
    }
  }, [textClip.visualKeyframes, handleUpdate, handleUpdateMultiple]);

  const hasAnyValue =
    blurValue > 0 ||
    blurKfState.hasKeyframes ||
    backdropDimPercent > 0 ||
    backdropBlurPx > 0;

  return (
    <div className="space-y-2.5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setIsExpanded((v) => !v)}
          className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
        >
          <span>Focus &amp; Backdrop</span>
          <span className="text-[10px] text-text-muted">
            {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
          </span>
        </button>

        {hasAnyValue && (
          <button
            type="button"
            onClick={handleReset}
            title="Reset Focus & Backdrop"
            className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isExpanded && (
        <div className="space-y-2.5 pt-0.5">
          {/* Text Blur (keyframeable) */}
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-text-secondary w-20 shrink-0">
              Text Blur
            </span>
            <div className="flex-1 min-w-0">
              <SliderTrack
                value={blurValue}
                min={0}
                max={64}
                step={0.5}
                onChange={handleBlurChange}
              />
            </div>
            <NumericControl
              value={blurValue}
              min={0}
              max={64}
              step={1}
              suffix="px"
              onChange={handleBlurChange}
            />
            <InlineKeyframeNav
              state={blurKfState}
              label="Text Blur"
              onPrev={() => handleJumpToKeyframe("prev")}
              onToggle={handleToggleBlurKeyframe}
              onNext={() => handleJumpToKeyframe("next")}
            />
          </div>

          {/* Video Backdrop Dim & Blur (disabled when timeline has no video) */}
          <fieldset
            disabled={!hasVideoClip}
            title={
              !hasVideoClip ? t("properties.placement.noVideoHint") : undefined
            }
            className={`space-y-2.5 border-0 p-0 m-0 ${
              !hasVideoClip ? "opacity-50 pointer-events-none" : ""
            }`}
          >
            {/* Video Backdrop Dim */}
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-text-secondary w-20 shrink-0">
                Video Dim
              </span>
              <div className="flex-1 min-w-0">
                <SliderTrack
                  value={backdropDimPercent}
                  min={0}
                  max={100}
                  step={1}
                  onChange={(v) => updateBackdrop({ dim: v / 100 })}
                />
              </div>
              <NumericControl
                value={backdropDimPercent}
                min={0}
                max={100}
                step={5}
                suffix="%"
                onChange={(v) => updateBackdrop({ dim: v / 100 })}
              />
            </div>

            {/* Video Backdrop Blur */}
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-text-secondary w-20 shrink-0">
                Video Blur
              </span>
              <div className="flex-1 min-w-0">
                <SliderTrack
                  value={backdropBlurPx}
                  min={0}
                  max={64}
                  step={1}
                  onChange={(v) => updateBackdrop({ blur: Math.round(v) })}
                />
              </div>
              <NumericControl
                value={backdropBlurPx}
                min={0}
                max={64}
                step={1}
                suffix="px"
                onChange={(v) => updateBackdrop({ blur: v })}
              />
            </div>
          </fieldset>
          {!hasVideoClip && (
            <p className="text-[10px] text-text-muted leading-snug">
              {t("properties.placement.noVideoHint")}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
