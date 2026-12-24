/**
 * TextMixedStyleSection.tsx
 *
 * Release 8b: Mixed-style phrases UI in the Text Basic properties inspector.
 * Lets editors tap words in a phrase to emphasize them and apply sans-plus-serif
 * or accent emphasis presets with baseline alignment.
 */

import React, { useState, useMemo, useCallback } from "react";
import { RotateCcw } from "lucide-react";
import { useI18n } from "@/i18n";
import type { TextClip, TextRun } from "@/types";
import {
  MIXED_STYLE_EMPHASIS_PRESETS,
  buildWordEmphasisRuns,
  extractWordSpans,
  type MixedStyleEmphasisPreset,
} from "@/lib/text/mixedStylePresets";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

interface TextMixedStyleSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple?: (fields: Record<string, any>) => void;
}

export const TextMixedStyleSection: React.FC<TextMixedStyleSectionProps> = ({
  textClip,
  handleUpdate,
  handleUpdateMultiple,
}) => {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(true);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    MIXED_STYLE_EMPHASIS_PRESETS[0].id,
  );

  const text = textClip.text || "";
  const wordSpans = useMemo(() => extractWordSpans(text), [text]);
  const currentRuns: TextRun[] = textClip.textRuns || [];

  const activePreset: MixedStyleEmphasisPreset = useMemo(
    () =>
      MIXED_STYLE_EMPHASIS_PRESETS.find((p) => p.id === selectedPresetId) ||
      MIXED_STYLE_EMPHASIS_PRESETS[0],
    [selectedPresetId],
  );

  // Determine which word indices currently have a run covering them
  const emphasizedIndices = useMemo(() => {
    const set = new Set<number>();
    for (const span of wordSpans) {
      const covered = currentRuns.some(
        (r) => r.start <= span.start && r.end >= span.end,
      );
      if (covered) set.add(span.index);
    }
    return set;
  }, [wordSpans, currentRuns]);

  const applyIndicesWithPreset = useCallback(
    (indices: number[], preset: MixedStyleEmphasisPreset, applyBase = false) => {
      const nextRuns = buildWordEmphasisRuns(text, indices, preset.emphasisStyle);
      const patch: Record<string, any> = {
        textRuns: nextRuns.length > 0 ? nextRuns : undefined,
      };
      if (applyBase && preset.baseStyle) {
        if (preset.baseStyle.fontFamily) patch.fontFamily = preset.baseStyle.fontFamily;
        if (preset.baseStyle.fontWeight !== undefined) patch.fontWeight = preset.baseStyle.fontWeight;
        if (preset.baseStyle.fontStyle) patch.fontStyle = preset.baseStyle.fontStyle;
      }
      if (handleUpdateMultiple) {
        handleUpdateMultiple(patch);
      } else {
        for (const [k, v] of Object.entries(patch)) {
          handleUpdate(k, v);
        }
      }
    },
    [text, handleUpdate, handleUpdateMultiple],
  );

  const handleToggleWord = useCallback(
    (wordIndex: number) => {
      const next = new Set(emphasizedIndices);
      if (next.has(wordIndex)) {
        next.delete(wordIndex);
      } else {
        next.add(wordIndex);
      }
      applyIndicesWithPreset(Array.from(next).sort((a, b) => a - b), activePreset);
    },
    [emphasizedIndices, activePreset, applyIndicesWithPreset],
  );

  const handleSelectPreset = useCallback(
    (preset: MixedStyleEmphasisPreset) => {
      setSelectedPresetId(preset.id);
      const indices =
        emphasizedIndices.size > 0
          ? Array.from(emphasizedIndices).sort((a, b) => a - b)
          : wordSpans.length > 0
            ? [Math.floor(wordSpans.length / 2)]
            : [];
      applyIndicesWithPreset(indices, preset, true);
    },
    [emphasizedIndices, wordSpans.length, applyIndicesWithPreset],
  );

  const handleReset = useCallback(() => {
    handleUpdate("textRuns", undefined);
  }, [handleUpdate]);

  return (
    <div className="space-y-2.5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setIsExpanded((v) => !v)}
          className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
        >
          <span>{t("properties.mixedStyle.title")}</span>
          <span className="text-[10px] text-text-muted">
            {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
          </span>
        </button>

        {currentRuns.length > 0 && (
          <button
            type="button"
            onClick={handleReset}
            title={t("properties.mixedStyle.clear")}
            aria-label={t("properties.mixedStyle.clear")}
            className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isExpanded && (
        <div className="space-y-2.5 pt-0.5">
          {/* Word chips */}
          {wordSpans.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {wordSpans.map((span) => {
                const isEmphasized = emphasizedIndices.has(span.index);
                return (
                  <button
                    key={`${span.index}-${span.start}`}
                    type="button"
                    onClick={() => handleToggleWord(span.index)}
                    className={`px-2 py-0.5 text-[11px] rounded border transition-colors cursor-pointer ${
                      isEmphasized
                        ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold italic"
                        : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    {span.word}
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="text-[11px] text-text-muted">
              {t("properties.mixedStyle.emptyHint")}
            </p>
          )}

          {/* Emphasis presets */}
          <div className="grid grid-cols-2 gap-1.5">
            {MIXED_STYLE_EMPHASIS_PRESETS.map((preset) => {
              const isSelected = preset.id === activePreset.id && currentRuns.length > 0;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  title={preset.description}
                  className={`px-2 py-1.5 text-[11px] rounded border text-left transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-cyan-500/15 border-cyan-400 text-white"
                      : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {preset.name}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
