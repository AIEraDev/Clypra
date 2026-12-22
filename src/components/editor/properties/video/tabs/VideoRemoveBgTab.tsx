/**
 * VideoRemoveBgTab.tsx
 *
 * Remove BG sub-tab for Video and Image clips.
 * Provides two real, GPU-accelerated background removal workflows:
 *  1. AI Auto Removal (`body_cutout` via on-device segmentation + WGSL shader)
 *  2. Chroma Key (Green / Blue Screen via `process_chroma_key` WGSL shader)
 *
 * All mutations dispatch through `UpdateClipCommand` (Architecture Invariant 3).
 */

import React from "react";
import { RotateCcw, Sparkles } from "lucide-react";
import type { Clip, ClipEffect } from "@/types";
import { useI18n } from "@/i18n";
import { useHistoryStore } from "@/store/historyStore";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { defaultChromaKeyConfig } from "@/types/compositor";
import { PropertySection } from "../../primitives/PropertySection";
import { SliderTrack } from "../../primitives/SliderTrack";
import { NumericControl } from "../../primitives/NumericControl";
import { ChromaKeySection } from "../../effects/sections/ChromaKeySection";

const AUTO_REMOVE_BG_RENDERER = "body_cutout";
const DEFAULT_FEATHER = 0.15;
const DEFAULT_INTENSITY = 1.0;

interface VideoRemoveBgTabProps {
  selectedClip: Clip;
}

function findAutoRemoveBgEffect(clip: Clip): ClipEffect | undefined {
  return (clip.effects ?? []).find(
    (fx) =>
      fx.renderer === AUTO_REMOVE_BG_RENDERER ||
      fx.effectId === AUTO_REMOVE_BG_RENDERER,
  );
}

const CHROMA_PRESETS: Array<{
  id: "green" | "blue";
  labelKey: string;
  hex: string;
  rgb: [number, number, number];
}> = [
  {
    id: "green",
    labelKey: "properties.removeBg.presetGreen",
    hex: "#00B140",
    rgb: [0, 177 / 255, 64 / 255],
  },
  {
    id: "blue",
    labelKey: "properties.removeBg.presetBlue",
    hex: "#0047BB",
    rgb: [0, 71 / 255, 187 / 255],
  },
];

export const VideoRemoveBgTab: React.FC<VideoRemoveBgTabProps> = ({
  selectedClip,
}) => {
  const { t } = useI18n();
  const autoEffect = findAutoRemoveBgEffect(selectedClip);
  const autoEnabled = Boolean(autoEffect);
  const feather =
    typeof autoEffect?.params?.feather === "number"
      ? autoEffect.params.feather
      : DEFAULT_FEATHER;
  const intensity =
    typeof autoEffect?.intensity === "number"
      ? autoEffect.intensity
      : DEFAULT_INTENSITY;

  const commitEffects = (nextEffects: ClipEffect[]) => {
    useHistoryStore.getState().execute(
      new UpdateClipCommand(
        selectedClip.id,
        { effects: selectedClip.effects ?? [] },
        { effects: nextEffects },
      ),
    );
  };

  const handleToggleAutoRemove = (enabled: boolean) => {
    const existing = selectedClip.effects ?? [];
    if (enabled) {
      if (autoEffect) return;
      const newEffect: ClipEffect = {
        id: `auto-remove-bg-${selectedClip.id}`,
        effectId: AUTO_REMOVE_BG_RENDERER,
        type: "effect",
        renderer: AUTO_REMOVE_BG_RENDERER,
        name: t("properties.removeBg.autoTitle"),
        params: { feather: DEFAULT_FEATHER },
        startTime: 0,
        duration: selectedClip.duration || 0,
        intensity: DEFAULT_INTENSITY,
      };
      commitEffects([...existing, newEffect]);
    } else {
      commitEffects(
        existing.filter(
          (fx) =>
            fx.renderer !== AUTO_REMOVE_BG_RENDERER &&
            fx.effectId !== AUTO_REMOVE_BG_RENDERER,
        ),
      );
    }
  };

  const handleUpdateAutoParams = (patch: {
    feather?: number;
    intensity?: number;
  }) => {
    const existing = selectedClip.effects ?? [];
    if (!autoEffect) return;
    const nextEffects = existing.map((fx) => {
      if (fx.id !== autoEffect.id) return fx;
      return {
        ...fx,
        intensity: patch.intensity ?? fx.intensity,
        params: {
          ...(fx.params ?? {}),
          ...(patch.feather !== undefined ? { feather: patch.feather } : {}),
        },
      };
    });
    commitEffects(nextEffects);
  };

  const handleResetAuto = () => {
    handleUpdateAutoParams({
      feather: DEFAULT_FEATHER,
      intensity: DEFAULT_INTENSITY,
    });
  };

  const handleApplyChromaPreset = (rgb: [number, number, number]) => {
    const current = selectedClip.chromaKey ?? defaultChromaKeyConfig;
    useHistoryStore.getState().execute(
      new UpdateClipCommand(
        selectedClip.id,
        { chromaKey: selectedClip.chromaKey },
        {
          chromaKey: {
            ...current,
            enabled: true,
            keyColor: rgb,
          },
        },
      ),
    );
  };

  const autoHeaderAction = (
    <label className="relative inline-flex items-center cursor-pointer">
      <input
        type="checkbox"
        aria-label={t("properties.removeBg.autoTitle")}
        checked={autoEnabled}
        onChange={(e) => handleToggleAutoRemove(e.target.checked)}
        className="sr-only peer"
      />
      <div className="w-7 h-3.5 bg-surface-raised border border-border-default peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-3.5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-2.5 after:w-2.5 after:transition-all peer-checked:bg-accent-primary" />
    </label>
  );

  return (
    <div className="space-y-2 pb-4">
      {/* 1. AI Auto Removal (Subject Cutout) */}
      <PropertySection
        title={t("properties.removeBg.autoTitle")}
        icon={<Sparkles className="w-3.5 h-3.5 text-accent-primary" />}
        defaultCollapsed={false}
        action={autoHeaderAction}
      >
        <div className="space-y-3 pt-1">
          <p className="text-[11px] leading-relaxed text-text-muted">
            {t("properties.removeBg.autoDescription")}
          </p>

          <div
            className={`space-y-2.5 transition-opacity ${
              autoEnabled ? "opacity-100" : "opacity-45 pointer-events-none"
            }`}
          >
            {/* Edge Softness (Feather) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-text-secondary">
                  {t("properties.removeBg.edgeSoftness")}
                </span>
                <div className="flex items-center gap-1">
                  <NumericControl
                    value={Math.round(feather * 100)}
                    onChange={(v) =>
                      handleUpdateAutoParams({
                        feather: Math.max(0, Math.min(100, v)) / 100,
                      })
                    }
                    min={0}
                    max={100}
                    suffix="%"
                  />
                  <button
                    type="button"
                    onClick={handleResetAuto}
                    title={t("properties.removeBg.reset")}
                    className="p-1 rounded text-text-muted hover:text-text-primary hover:bg-surface-hover transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <SliderTrack
                value={Math.round(feather * 100)}
                min={0}
                max={100}
                onChange={(v) =>
                  handleUpdateAutoParams({
                    feather: Math.max(0, Math.min(100, v)) / 100,
                  })
                }
              />
            </div>

            {/* Cutout Strength (Intensity) */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-text-secondary">
                  {t("properties.removeBg.strength")}
                </span>
                <NumericControl
                  value={Math.round(intensity * 100)}
                  onChange={(v) =>
                    handleUpdateAutoParams({
                      intensity: Math.max(0, Math.min(100, v)) / 100,
                    })
                  }
                  min={0}
                  max={100}
                  suffix="%"
                />
              </div>
              <SliderTrack
                value={Math.round(intensity * 100)}
                min={0}
                max={100}
                onChange={(v) =>
                  handleUpdateAutoParams({
                    intensity: Math.max(0, Math.min(100, v)) / 100,
                  })
                }
              />
            </div>
          </div>
        </div>
      </PropertySection>

      {/* 2. Quick Chroma Key Presets + Full UltraKey Section */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 px-1">
          {CHROMA_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleApplyChromaPreset(preset.rgb)}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md border border-border-default bg-surface-elevated hover:bg-surface-hover hover:border-accent-primary/50 text-[11px] font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
            >
              <span
                className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0"
                style={{ backgroundColor: preset.hex }}
              />
              <span>{t(preset.labelKey)}</span>
            </button>
          ))}
        </div>

        <ChromaKeySection selectedClip={selectedClip} />
      </div>
    </div>
  );
};
