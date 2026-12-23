/**
 * TextStylePackSection.tsx
 *
 * Release 8f: Six one-click cinematic text presets inside the Cinematic sub-tab.
 */

import React, { useState, useCallback } from "react";
import type { TextClip } from "@/types";
import { useProjectStore } from "@/store/projectStore";
import {
  CINEMATIC_STYLE_PACK,
  applyCinematicStylePreset,
  type CinematicStylePreset,
} from "@/lib/text/cinematicStylePack";
import { CROWN_OF_THORNS_TEMPLATE } from "@/features/text-templates/templates/crownOfThorns";
import { instantiateTextTemplateArtifact } from "@/features/text-templates/instantiateTemplate";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

interface TextStylePackSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple?: (fields: Record<string, any>) => void;
}

export const TextStylePackSection: React.FC<TextStylePackSectionProps> = ({
  textClip,
  handleUpdate,
  handleUpdateMultiple,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const project = useProjectStore((s) => s.project);
  const canvasWidth = project?.canvasWidth ?? 1920;
  const canvasHeight = project?.canvasHeight ?? 1080;
  const selectedPreset = CINEMATIC_STYLE_PACK.find(
    (preset) =>
      preset.id === textClip.cinematicStylePackId ||
      (preset.templateId !== undefined && preset.templateId === textClip.templateId),
  );

  const handleApply = useCallback(
    (preset: CinematicStylePreset) => {
      if (preset.templateId === "crown-of-thorns") {
        const templateClip = instantiateTextTemplateArtifact(
          CROWN_OF_THORNS_TEMPLATE,
          {
            trackId: textClip.trackId,
            startTime: textClip.startTime,
            canvasWidth,
            canvasHeight,
          },
        );
        const { id: _id, trackId: _trackId, startTime: _startTime, ...templateFields } = templateClip;
        const templatePatch = {
          ...templateFields,
          cinematicStylePackId: preset.id,
          wordTiming: undefined,
          textRuns: undefined,
        };
        if (handleUpdateMultiple) {
          handleUpdateMultiple(templatePatch);
        } else {
          for (const [key, value] of Object.entries(templatePatch)) {
            handleUpdate(key, value);
          }
        }
        return;
      }
      const patch = applyCinematicStylePreset(
        preset,
        textClip,
        canvasWidth,
        canvasHeight,
      );
      if (handleUpdateMultiple) {
        handleUpdateMultiple(patch);
      } else {
        for (const [k, v] of Object.entries(patch)) {
          handleUpdate(k, v);
        }
      }
    },
    [textClip, canvasWidth, canvasHeight, handleUpdate, handleUpdateMultiple],
  );

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setIsExpanded((v) => !v)}
        className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
      >
        <span>Cinematic Style Pack</span>
        <span className="text-[10px] text-text-muted">
          {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
        </span>
      </button>

      {isExpanded && (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            {CINEMATIC_STYLE_PACK.map((preset) => {
              const isSelected = textClip.cinematicStylePackId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleApply(preset)}
                  title={preset.tagline}
                  className={`px-2 py-1.5 rounded border text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-cyan-500/15 border-cyan-400 text-white"
                      : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
                  }`}
                >
                  <div className="text-[11px] font-semibold truncate">
                    {preset.name}
                  </div>
                  <div className="text-[10px] text-text-muted truncate">
                    {preset.tagline}
                  </div>
                </button>
              );
            })}
          </div>

        </>
      )}
    </div>
  );
};
