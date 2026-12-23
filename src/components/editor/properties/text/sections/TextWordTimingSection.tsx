/**
 * TextWordTimingSection.tsx
 *
 * Release 8c: Word-timed text UI inside the Cinematic sub-tab.
 * Supports coming / active / past word states, short speech-sized lines,
 * and stacked lines where earlier lines shrink, fade, and blur.
 */

import React, { useState, useCallback } from "react";
import { RotateCcw } from "lucide-react";
import type { TextClip, WordTimingConfig } from "@/types";
import { WORD_TIMING_PRESETS } from "@/core/render/wordTimedText";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

interface TextWordTimingSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
}

export const TextWordTimingSection: React.FC<TextWordTimingSectionProps> = ({
  textClip,
  handleUpdate,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const config = textClip.wordTiming;
  const isEnabled = Boolean(config?.enabled);

  const handleToggleEnabled = useCallback(() => {
    if (isEnabled) {
      handleUpdate("wordTiming", undefined);
    } else {
      handleUpdate("wordTiming", { ...WORD_TIMING_PRESETS[0].config });
    }
  }, [isEnabled, handleUpdate]);

  const handleSelectPreset = useCallback(
    (presetConfig: WordTimingConfig) => {
      handleUpdate("wordTiming", { ...presetConfig, enabled: true });
    },
    [handleUpdate],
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
            aria-label="Enable Word Timing"
            className="w-3.5 h-3.5 accent-cyan-400 cursor-pointer"
          />
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
          >
            <span>Word Timing</span>
            <span className="text-[10px] text-text-muted">
              {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
            </span>
          </button>
        </div>

        {isEnabled && (
          <button
            type="button"
            onClick={handleReset}
            title="Reset Word Timing"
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
              {/* Max words per speech line */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-text-secondary">
                  Words / Line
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
                        {count === 0 ? "Auto" : count}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Stacked lines toggle */}
              <label className="flex items-center justify-between text-[11px] text-text-secondary cursor-pointer">
                <span>Shrink &amp; blur earlier lines</span>
                <input
                  type="checkbox"
                  checked={Boolean(config?.stackedLines)}
                  onChange={(e) =>
                    updateConfig({ stackedLines: e.target.checked })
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
