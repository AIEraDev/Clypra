/**
 * TextPlacementSection.tsx
 *
 * Release 8d: Readable placement controls (safe-margin zones, beside-face
 * positioning, and one-click Auto-Dim).
 */

import React, { useState, useCallback } from "react";
import type { TextClip } from "@/types";
import { useProjectStore } from "@/store/projectStore";
import {
  AUTO_DIM_BACKDROP,
  clampRectToSafeMargins,
  computeReadablePlacement,
  type PlacementZone,
} from "@/lib/text/readablePlacement";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

interface TextPlacementSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple?: (fields: Record<string, any>) => void;
}

const ZONES: readonly { id: PlacementZone; label: string }[] = [
  { id: "lower-third", label: "Lower 3rd" },
  { id: "center-safe", label: "Center" },
  { id: "left-of-face", label: "Left of Face" },
  { id: "right-of-face", label: "Right of Face" },
];

export const TextPlacementSection: React.FC<TextPlacementSectionProps> = ({
  textClip,
  handleUpdate,
  handleUpdateMultiple,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const project = useProjectStore((s) => s.project);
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
      const result = computeReadablePlacement(
        { width: textClip.width || 600, height: textClip.height || 140 },
        canvasWidth,
        canvasHeight,
        { zone },
      );
      applyPatch({ x: result.x, y: result.y, align: result.align });
    },
    [textClip.width, textClip.height, canvasWidth, canvasHeight, applyPatch],
  );

  const handleSnapToSafeMargins = useCallback(() => {
    const clamped = clampRectToSafeMargins(
      {
        x: textClip.x ?? 0,
        y: textClip.y ?? 0,
        width: textClip.width || 600,
        height: textClip.height || 140,
      },
      canvasWidth,
      canvasHeight,
    );
    applyPatch({ x: clamped.x, y: clamped.y });
  }, [textClip.x, textClip.y, textClip.width, textClip.height, canvasWidth, canvasHeight, applyPatch]);

  const handleToggleAutoDim = useCallback(() => {
    if (hasAutoDim) {
      handleUpdate("backdrop", undefined);
    } else {
      handleUpdate("backdrop", { ...AUTO_DIM_BACKDROP });
    }
  }, [hasAutoDim, handleUpdate]);

  return (
    <div className="space-y-2.5">
      <button
        type="button"
        onClick={() => setIsExpanded((v) => !v)}
        className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
      >
        <span>Readable Placement</span>
        <span className="text-[10px] text-text-muted">
          {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
        </span>
      </button>

      {isExpanded && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {ZONES.map((z) => (
              <button
                key={z.id}
                type="button"
                onClick={() => handlePlaceZone(z.id)}
                className="px-2 py-1 text-[11px] rounded border bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
              >
                {z.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleAutoDim}
              className={`flex-1 px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                hasAutoDim
                  ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                  : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
              }`}
            >
              {hasAutoDim ? "Auto-Dim On" : "Auto-Dim Video"}
            </button>
            <button
              type="button"
              onClick={handleSnapToSafeMargins}
              className="flex-1 px-2 py-1 text-[11px] rounded border bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
            >
              Safe Margins
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
