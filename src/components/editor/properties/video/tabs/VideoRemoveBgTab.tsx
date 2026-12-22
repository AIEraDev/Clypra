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

import React, { useState, useEffect } from "react";
import { RotateCcw, Loader2 } from "lucide-react";
import type { Clip, ClipEffect } from "@/types";
import { useI18n } from "@/i18n";
import { useHistoryStore } from "@/store/historyStore";
import { useProjectStore } from "@/store/projectStore";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { defaultChromaKeyConfig } from "@/types/compositor";
import { dlog } from "@/lib/devLog";
import { SliderTrack } from "../../primitives/SliderTrack";
import { NumericControl } from "../../primitives/NumericControl";
import { ChromaKeySection } from "../../effects/sections/ChromaKeySection";
import {
  bakeClymatteClip,
  createPersistedMatteArtifact,
  getPersistedMatteArtifact,
  useClymatteStore,
} from "@/features/body-effects";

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
  const [autoExpanded, setAutoExpanded] = useState(true);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const bakeState = useClymatteStore((state) => state.bakingClips[selectedClip.id]);
  const isBaked = useClymatteStore((state) => Boolean(state.bakedClips[selectedClip.id]));

  useEffect(() => useClymatteStore.getState().initProgressListener(), []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ clipId?: string; status?: string }>).detail;
      if (!detail || detail.clipId !== selectedClip.id) return;
      setIsAnalyzing(detail.status === "analyzing");
    };
    window.addEventListener("clypra:remove-bg-status", handler);
    return () => window.removeEventListener("clypra:remove-bg-status", handler);
  }, [selectedClip.id]);
  const mediaAssets = useProjectStore((s) => s.mediaAssets);
  const sourceAsset = mediaAssets.find((a) => a.id === selectedClip.mediaId);
  const sourcePath = sourceAsset?.path || "";
  const isUnsupportedWebDecodeContainer = /\.(mkv|avi|wmv|flv)$/i.test(sourcePath);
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
    dlog("preview", "remove-bg:toggle", {
      clipId: selectedClip.id,
      enabled,
      sourceExt: sourcePath.split(".").pop()?.toLowerCase() ?? "unknown",
      isUnsupportedWebDecodeContainer,
    });
    const existing = selectedClip.effects ?? [];
    if (enabled) {
      if (autoEffect) return;
      const newEffect: ClipEffect = {
        id: `auto-remove-bg-${selectedClip.id}`,
        effectId: AUTO_REMOVE_BG_RENDERER,
        type: "effect",
        renderer: AUTO_REMOVE_BG_RENDERER,
        name: t("properties.removeBg.autoTitle"),
        params: {
          feather: DEFAULT_FEATHER,
          matteArtifact: createPersistedMatteArtifact(selectedClip, sourceAsset),
        },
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
    dlog("preview", "remove-bg:params-updated", {
      clipId: selectedClip.id,
      feather: patch.feather ?? feather,
      intensity: patch.intensity ?? intensity,
    });
  };

  const handleResetAuto = () => {
    handleUpdateAutoParams({
      feather: DEFAULT_FEATHER,
      intensity: DEFAULT_INTENSITY,
    });
  };

  const handleBakeMatte = () => {
    if (!autoEffect || !sourcePath || bakeState) return;
    const artifact =
      getPersistedMatteArtifact(autoEffect) ??
      createPersistedMatteArtifact(selectedClip, sourceAsset);
    void bakeClymatteClip({
      clipId: selectedClip.id,
      videoPath: sourcePath,
      clipHash: artifact.clipHash,
      modelSignature: artifact.modelSignature,
      startSecs: artifact.startUs / 1_000_000,
      endSecs: artifact.endUs / 1_000_000,
      fps: artifact.fpsNum / artifact.fpsDen,
      width: artifact.width,
      height: artifact.height,
    }).catch((error) => {
      console.warn("[VideoRemoveBgTab] Matte bake failed", error);
    });
  };

  const handleApplyChromaPreset = (rgb: [number, number, number]) => {
    dlog("preview", "remove-bg:chroma-preset", {
      clipId: selectedClip.id,
      rgb,
    });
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

  const isAutoModified =
    autoEnabled &&
    (Math.round(feather * 100) !== Math.round(DEFAULT_FEATHER * 100) ||
      Math.round(intensity * 100) !== Math.round(DEFAULT_INTENSITY * 100));

  return (
    <div className="space-y-3 pt-1 pb-4">
      {/* 1. AI Auto Removal (Subject Cutout) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setAutoExpanded((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
          >
            <span>{t("properties.removeBg.autoTitle")}</span>
            <span className="text-[10px] text-text-muted">
              {autoExpanded ? "▲" : "▼"}
            </span>
          </button>

          <div className="flex items-center gap-1.5">
            {isAutoModified && (
              <button
                type="button"
                onClick={handleResetAuto}
                title={t("properties.removeBg.reset")}
                className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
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
          </div>
        </div>

        {autoExpanded && (
          <div className="space-y-2.5 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] leading-snug text-text-muted">
                {t("properties.removeBg.autoDescription")}
              </p>
              <span
                className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded shrink-0 font-medium ${
                  isAnalyzing
                    ? "bg-amber-500/20 text-amber-200 border border-amber-400/40"
                    : autoEnabled
                      ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40"
                      : "bg-surface-elevated text-text-muted border border-border-default"
                }`}
              >
                {isAnalyzing && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                {isAnalyzing ? "Analyzing…" : autoEnabled ? "Active" : "Off"}
              </span>
            </div>

            {isUnsupportedWebDecodeContainer && autoEnabled && (
              <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-300 leading-snug">
                On-device Auto Removal works best with MP4/MOV/WebM clips. For MKV files, use Chroma Key below or convert to MP4.
              </div>
            )}

            <button
              type="button"
              onClick={() => handleToggleAutoRemove(!autoEnabled)}
              className={`w-full py-1.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                autoEnabled
                  ? "bg-surface-elevated border-border-default text-text-secondary hover:text-white"
                  : "bg-cyan-500/15 border-cyan-400/60 text-cyan-100 hover:bg-cyan-500/25"
              }`}
            >
              {autoEnabled ? "Disable Auto Removal" : "Apply Auto Removal"}
            </button>

            {autoEnabled && (
              <button
                type="button"
                onClick={handleBakeMatte}
                disabled={Boolean(bakeState)}
                className="w-full py-1.5 text-[11px] font-semibold rounded border border-cyan-400/40 bg-cyan-500/10 text-cyan-100 hover:bg-cyan-500/20 disabled:opacity-60 disabled:cursor-wait transition-colors cursor-pointer"
              >
                {bakeState
                  ? `${t("properties.removeBg.bakeInProgress")} ${Math.round(bakeState.progress * 100)}%`
                  : isBaked
                    ? t("properties.removeBg.bakeReady")
                    : t("properties.removeBg.bake")}
              </button>
            )}

            <div
              className={`space-y-2 transition-opacity ${
                autoEnabled ? "opacity-100" : "opacity-45 pointer-events-none"
              }`}
            >
              {/* Edge Softness (Feather) */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-text-secondary w-24 shrink-0 truncate">
                  {t("properties.removeBg.edgeSoftness")}
                </span>
                <div className="flex-1 min-w-0">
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
              </div>

              {/* Cutout Strength (Intensity) */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-text-secondary w-24 shrink-0 truncate">
                  {t("properties.removeBg.strength")}
                </span>
                <div className="flex-1 min-w-0">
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
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-border-default my-2" />

      {/* 2. Quick Chroma Key Presets + Full UltraKey Section */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-1.5">
          {CHROMA_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleApplyChromaPreset(preset.rgb)}
              className="flex items-center justify-center gap-1.5 py-1.5 px-2 rounded border border-border-default bg-surface-elevated hover:bg-surface-hover hover:border-cyan-400/60 text-[11px] font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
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
