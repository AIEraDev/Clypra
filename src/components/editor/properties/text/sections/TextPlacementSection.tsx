/**
 * TextPlacementSection.tsx
 *
 * Release 8d: Readable placement controls (safe-margin zones, beside-face
 * positioning, and one-click Auto-Dim).
 */

import React, { useState, useCallback } from "react";
import type { TextClip } from "@/types";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useI18n } from "@/i18n";
import {
  AUTO_DIM_BACKDROP,
  clampRectToSafeMargins,
  computeReadablePlacement,
  computeSafeMarginBounds,
  type PlacementZone,
  type RectBox,
} from "@/lib/text/readablePlacement";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

const MIN_FITTED_FONT_SIZE = 10;

function computeFittedTextTransform(
  textClip: TextClip,
  safe: RectBox,
): {
  width: number;
  height: number;
  stylePatch: Record<string, number>;
} {
  const currentWidth = Math.max(1, textClip.width || 600);
  const currentHeight = Math.max(1, textClip.height || 140);
  const fitScale = Math.min(
    1,
    safe.width / currentWidth,
    safe.height / currentHeight,
  );

  if (fitScale >= 1) {
    return {
      width: currentWidth,
      height: currentHeight,
      stylePatch: {},
    };
  }

  const hasFontSize =
    typeof textClip.fontSize === "number" &&
    Number.isFinite(textClip.fontSize) &&
    textClip.fontSize > 0;
  const nextFontSize = hasFontSize
    ? Math.max(MIN_FITTED_FONT_SIZE, Math.floor(textClip.fontSize * fitScale))
    : undefined;
  const effectiveScale =
    nextFontSize !== undefined && hasFontSize
      ? Math.min(fitScale, nextFontSize / textClip.fontSize)
      : fitScale;

  const fittedWidth = Math.max(
    1,
    Math.min(safe.width, Math.floor(currentWidth * effectiveScale)),
  );
  const fittedHeight = Math.max(
    1,
    Math.min(safe.height, Math.floor(currentHeight * effectiveScale)),
  );

  return {
    width: fittedWidth,
    height: fittedHeight,
    stylePatch: {
      width: fittedWidth,
      height: fittedHeight,
      baseWidth: fittedWidth,
      baseHeight: fittedHeight,
      ...(nextFontSize !== undefined ? { fontSize: nextFontSize } : {}),
    },
  };
}

interface TextPlacementSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple?: (fields: Record<string, any>) => void;
  /** Optional explicit face/subject detection signal availability. */
  faceSignalAvailable?: boolean;
}

const ZONES: readonly {
  id: PlacementZone;
  labelKey:
    | "properties.placement.lowerThird"
    | "properties.placement.center"
    | "properties.placement.leftOfFace"
    | "properties.placement.rightOfFace";
  requiresFaceSignal?: boolean;
}[] = [
  { id: "lower-third", labelKey: "properties.placement.lowerThird" },
  { id: "center-safe", labelKey: "properties.placement.center" },
  {
    id: "left-of-face",
    labelKey: "properties.placement.leftOfFace",
    requiresFaceSignal: true,
  },
  {
    id: "right-of-face",
    labelKey: "properties.placement.rightOfFace",
    requiresFaceSignal: true,
  },
];

export const TextPlacementSection: React.FC<TextPlacementSectionProps> = ({
  textClip,
  handleUpdate,
  handleUpdateMultiple,
  faceSignalAvailable = false,
}) => {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(true);
  const project = useProjectStore((s) => s.project);
  const hasVideoClip = useTimelineStore((s) =>
    s.clips.some((clip) => clip.kind === "video"),
  );
  const showSafeOverlay = useUIStore((s) => s.showSafeOverlay);
  const toggleSafeOverlay = useUIStore((s) => s.toggleSafeOverlay);
  const canvasWidth = project?.canvasWidth ?? 1920;
  const canvasHeight = project?.canvasHeight ?? 1080;

  const hasAutoDim = Boolean(
    textClip.backdrop && (textClip.backdrop.dim ?? 0) > 0,
  );

  const applyPatch = useCallback(
    (patch: Record<string, any>) => {
      if (handleUpdateMultiple) {
        handleUpdateMultiple(patch);
      } else {
        for (const [k, v] of Object.entries(patch)) {
          handleUpdate(k, v);
        }
      }
    },
    [handleUpdate, handleUpdateMultiple],
  );

  const handlePlaceZone = useCallback(
    (zone: PlacementZone) => {
      const safe = computeSafeMarginBounds(canvasWidth, canvasHeight);
      const fitted = computeFittedTextTransform(textClip, safe);
      const result = computeReadablePlacement(
        { width: fitted.width, height: fitted.height },
        canvasWidth,
        canvasHeight,
        { zone },
      );
      applyPatch({
        x: result.x,
        y: result.y,
        align: result.align,
        ...fitted.stylePatch,
      });
    },
    [textClip, canvasWidth, canvasHeight, applyPatch],
  );

  const handleSnapToSafeMargins = useCallback(() => {
    const nextVisible = !showSafeOverlay;
    toggleSafeOverlay();
    if (!nextVisible) return;
    const safe = computeSafeMarginBounds(canvasWidth, canvasHeight);
    const fitted = computeFittedTextTransform(textClip, safe);
    const clamped = clampRectToSafeMargins(
      {
        x: textClip.x ?? 0,
        y: textClip.y ?? 0,
        width: fitted.width,
        height: fitted.height,
      },
      canvasWidth,
      canvasHeight,
    );
    applyPatch({
      x: clamped.x,
      y: clamped.y,
      ...fitted.stylePatch,
    });
  }, [showSafeOverlay, toggleSafeOverlay, textClip, canvasWidth, canvasHeight, applyPatch]);

  const handleToggleAutoDim = useCallback(() => {
    if (!hasVideoClip) return;
    if (hasAutoDim) {
      handleUpdate("backdrop", undefined);
    } else {
      handleUpdate("backdrop", { ...AUTO_DIM_BACKDROP });
    }
  }, [hasAutoDim, hasVideoClip, handleUpdate]);

  return (
    <div className="space-y-2.5">
      <button
        type="button"
        onClick={() => setIsExpanded((v) => !v)}
        className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
      >
        <span>{t("properties.placement.title")}</span>
        <span className="text-[10px] text-text-muted">
          {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
        </span>
      </button>

      {isExpanded && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {ZONES.map((z) => {
              const unavailable = Boolean(z.requiresFaceSignal && !faceSignalAvailable);
              return (
                <button
                  key={z.id}
                  type="button"
                  disabled={unavailable}
                  title={
                    unavailable
                      ? t("properties.placement.faceUnavailableHint")
                      : undefined
                  }
                  onClick={() => handlePlaceZone(z.id)}
                  className={`px-2 py-1 text-[11px] rounded border transition-colors ${
                    unavailable
                      ? "bg-surface-elevated/40 border-border-default/60 text-text-muted/60 cursor-not-allowed"
                      : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary cursor-pointer"
                  }`}
                >
                  {t(z.labelKey)}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!hasVideoClip}
              title={
                !hasVideoClip ? t("properties.placement.noVideoHint") : undefined
              }
              onClick={handleToggleAutoDim}
              className={`flex-1 px-2 py-1 text-[11px] rounded border transition-colors ${
                !hasVideoClip
                  ? "bg-surface-elevated/40 border-border-default/60 text-text-muted/60 cursor-not-allowed"
                  : hasAutoDim
                    ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold cursor-pointer"
                    : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary cursor-pointer"
              }`}
            >
              {hasAutoDim
                ? t("properties.placement.autoDimOn")
                : t("properties.placement.autoDimVideo")}
            </button>
            <button
              type="button"
              aria-pressed={showSafeOverlay}
              onClick={handleSnapToSafeMargins}
              className={`flex-1 px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                showSafeOverlay
                  ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                  : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
              }`}
            >
              {t("properties.placement.safeMargins")}
            </button>
          </div>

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
