/**
 * TextWordTimingSection.tsx
 *
 * Release 8c / A4: Word-timed text UI inside the advanced text controls.
 * Supports coming / active / past word states, short speech-sized lines,
 * stacked lines where earlier lines shrink/fade/blur, reduce-motion mode,
 * and explicit timing-source coverage feedback.
 */

import React, { useState, useCallback, useMemo } from "react";
import { RotateCcw } from "lucide-react";
import type { TextClip, WordTimingConfig } from "@/types";
import {
  WORD_TIMING_PRESETS,
  getWordTimingStatus,
} from "@/core/render/wordTimedText";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";
import { useI18n } from "@/i18n";

interface TextWordTimingSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
}

export const TextWordTimingSection: React.FC<TextWordTimingSectionProps> = ({
  textClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(true);
  const config = textClip.wordTiming;
  const isEnabled = Boolean(config?.enabled);

  const timingStatus = useMemo(
    () => getWordTimingStatus(textClip.text ?? "", textClip.words),
    [textClip.text, textClip.words],
  );

  const handleToggleEnabled = useCallback(() => {
    if (isEnabled) {
      handleUpdate("wordTiming", undefined);
    } else {
      handleUpdate("wordTiming", { ...WORD_TIMING_PRESETS[0].config });
    }
  }, [isEnabled, handleUpdate]);

  const handleSelectPreset = useCallback(
    (presetConfig: WordTimingConfig) => {
      handleUpdate("wordTiming", {
        ...presetConfig,
        enabled: true,
        ...(config?.reduceMotion ? { reduceMotion: true } : {}),
      });
    },
    [config?.reduceMotion, handleUpdate],
  );

  const updateConfig = useCallback(
    (patch: Partial<WordTimingConfig>) => {
      const base = config?.enabled ? config : WORD_TIMING_PRESETS[0].config;
      handleUpdate("wordTiming", { ...base, ...patch, enabled: true });
    },
    [config, handleUpdate],
  );

  const handleReset = useCallback(() => {
    handleUpdate("wordTiming", undefined);
  }, [handleUpdate]);

  return (
    <div className="space-y-2.5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={isEnabled}
            onChange={handleToggleEnabled}
            aria-label={t("properties.wordTiming.enable")}
            className="w-3.5 h-3.5 accent-cyan-400 cursor-pointer"
          />
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
          >
            <span>{t("properties.wordTiming.title")}</span>
            <span className="text-[10px] text-text-muted">
              {isExpanded ? (
                <ChevronUpIcon className="w-3 h-3" />
              ) : (
                <ChevronDownIcon className="w-3 h-3" />
              )}
            </span>
          </button>
        </div>

        {isEnabled && (
          <button
            type="button"
            onClick={handleReset}
            title={t("properties.wordTiming.reset")}
            aria-label={t("properties.wordTiming.reset")}
            className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isExpanded && (
        <div className="space-y-2.5 pt-0.5">
          {/* Presets */}
          <div className="grid grid-cols-2 gap-1.5">
            {WORD_TIMING_PRESETS.map((preset) => {
              const isSelected = isEnabled && config?.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.config)}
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

          {isEnabled && (
            <>
              {/* Timing source / fallback status */}
              <p
                className="text-[10px] text-text-muted"
                data-testid="word-timing-status"
              >
                {timingStatus.mode === "transcript"
                  ? t("properties.wordTiming.statusTranscript", {
                      timed: String(timingStatus.timedCount),
                      total: String(timingStatus.wordCount),
                    })
                  : t("properties.wordTiming.statusEstimated")}
              </p>

              {/* Max words per speech line */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-text-secondary">
                  {t("properties.wordTiming.wordsPerLine")}
                </span>
                <div className="flex items-center gap-1">
                  {[0, 3, 4, 5, 6].map((count) => {
                    const active = (config?.maxWordsPerLine ?? 0) === count;
                    return (
                      <button
                        key={count}
                        type="button"
                        onClick={() => updateConfig({ maxWordsPerLine: count })}
                        className={`px-1.5 py-0.5 text-[11px] rounded border cursor-pointer ${
                          active
                            ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                            : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        {count === 0
                          ? t("properties.wordTiming.auto")
                          : count}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Stacked lines toggle */}
              <label className="flex items-center justify-between text-[11px] text-text-secondary cursor-pointer">
                <span>{t("properties.wordTiming.stackedLines")}</span>
                <input
                  type="checkbox"
                  checked={Boolean(config?.stackedLines)}
                  disabled={Boolean(config?.reduceMotion)}
                  onChange={(e) =>
                    updateConfig({ stackedLines: e.target.checked })
                  }
                  className="w-3.5 h-3.5 accent-cyan-400 cursor-pointer disabled:opacity-50"
                />
              </label>

              {/* Reduce motion toggle */}
              <label className="flex items-center justify-between text-[11px] text-text-secondary cursor-pointer">
                <span>{t("properties.wordTiming.reduceMotion")}</span>
                <input
                  type="checkbox"
                  checked={Boolean(config?.reduceMotion)}
                  onChange={(e) =>
                    updateConfig({ reduceMotion: e.target.checked })
                  }
                  className="w-3.5 h-3.5 accent-cyan-400 cursor-pointer"
                />
              </label>
            </>
          )}
        </div>
      )}
    </div>
  );
};
