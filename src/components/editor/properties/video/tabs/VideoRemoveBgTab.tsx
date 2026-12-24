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
import {
  RotateCcw,
  Loader2,
  Paintbrush,
  Eraser,
  Sparkles,
} from "lucide-react";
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
  cancelClymatteBake,
  onClymatteBakeCompletion,
  createClymatteJobId,
  createPersistedMatteArtifact,
  getPersistedMatteArtifact,
  useClymatteStore,
} from "@/features/body-effects";
import {
  useCutoutBrushStore,
  type CutoutBrushStroke,
  type CutoutBrushTool,
} from "@/store/cutoutBrushStore";
import { isTauriRuntime } from "@/lib/platform/tauri";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

const AUTO_REMOVE_BG_RENDERER = "body_cutout";
const DEFAULT_FEATHER = 0.15;
const DEFAULT_INTENSITY = 1.0;

type CutoutStrokeStyle = "none" | "straight" | "solid" | "offset" | "dotted";

const DEFAULT_STROKE_COLOR = "#ffffff";
const DEFAULT_STROKE_SIZE = 10;
const DEFAULT_STROKE_OPACITY = 1.0;

const STROKE_PRESETS: Array<{
  id: CutoutStrokeStyle;
  labelKey: string;
}> = [
  { id: "none", labelKey: "properties.removeBg.strokeNone" },
  { id: "straight", labelKey: "properties.removeBg.strokeStraight" },
  { id: "solid", labelKey: "properties.removeBg.strokeSolid" },
  { id: "offset", labelKey: "properties.removeBg.strokeOffset" },
  { id: "dotted", labelKey: "properties.removeBg.strokeDotted" },
];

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
  const [strokeExpanded, setStrokeExpanded] = useState(false);
  const [customExpanded, setCustomExpanded] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const bakeState = useClymatteStore((state) => state.bakingClips[selectedClip.id]);
  const activeBrushClipId = useCutoutBrushStore((s) => s.activeClipId);
  const activeBrushTool = useCutoutBrushStore((s) => s.tool);
  const brushSize = useCutoutBrushStore((s) => s.brushSize);
  const pendingBrushStrokes = useCutoutBrushStore((s) => s.pendingStrokes);

  // Deactivate brush overlay when unmounting or switching clips/disabling auto removal.
  useEffect(() => {
    return () => {
      if (useCutoutBrushStore.getState().activeClipId === selectedClip.id) {
        useCutoutBrushStore.getState().deactivate();
      }
    };
  }, [selectedClip.id]);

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
  const persistedAutoArtifact = getPersistedMatteArtifact(autoEffect);
  const isBaked = persistedAutoArtifact?.status === "ready";
  const feather =
    typeof autoEffect?.params?.feather === "number"
      ? autoEffect.params.feather
      : DEFAULT_FEATHER;
  const intensity =
    typeof autoEffect?.intensity === "number"
      ? autoEffect.intensity
      : DEFAULT_INTENSITY;
  const strokeEnabled = Boolean(autoEffect?.params?.strokeEnabled);
  const strokeStyle = (
    typeof autoEffect?.params?.strokeStyle === "string"
      ? autoEffect.params.strokeStyle
      : "none"
  ) as CutoutStrokeStyle;
  const strokeColor =
    typeof autoEffect?.params?.strokeColor === "string"
      ? autoEffect.params.strokeColor
      : DEFAULT_STROKE_COLOR;
  const strokeSize =
    typeof autoEffect?.params?.strokeSize === "number"
      ? autoEffect.params.strokeSize
      : DEFAULT_STROKE_SIZE;
  const strokeOpacity =
    typeof autoEffect?.params?.strokeOpacity === "number"
      ? autoEffect.params.strokeOpacity
      : DEFAULT_STROKE_OPACITY;
  const committedCustomStrokes: CutoutBrushStroke[] = Array.isArray(
    autoEffect?.params?.customMaskStrokes,
  )
    ? (autoEffect.params.customMaskStrokes as CutoutBrushStroke[])
    : [];
  const customToolActiveForClip =
    activeBrushClipId === selectedClip.id && activeBrushTool !== null;
  const hasCustomRefinements =
    committedCustomStrokes.length > 0 ||
    (activeBrushClipId === selectedClip.id && pendingBrushStrokes.length > 0);

  const commitEffects = (nextEffects: ClipEffect[]) => {
    useHistoryStore.getState().execute(
      new UpdateClipCommand(
        selectedClip.id,
        { effects: selectedClip.effects ?? [] },
        { effects: nextEffects },
      ),
    );
  };

  useEffect(() => {
    return onClymatteBakeCompletion((completion) => {
      const currentEffect = findAutoRemoveBgEffect(selectedClip);
      const currentArtifact = getPersistedMatteArtifact(currentEffect);
      if (
        completion.clipId !== selectedClip.id ||
        !currentEffect ||
        !currentArtifact ||
        completion.clipHash !== currentArtifact.clipHash
      ) {
        return;
      }
      commitEffects(
        (selectedClip.effects ?? []).map((effect) =>
          effect.id === currentEffect.id
            ? {
                ...effect,
                params: {
                  ...(effect.params ?? {}),
                  matteArtifact: { ...currentArtifact, status: "ready" },
                },
              }
            : effect,
        ),
      );
    });
  }, [selectedClip]);

  const startBackgroundBake = (effectForBake: ClipEffect) => {
    if (!isTauriRuntime() || !sourcePath) return;
    const store = useClymatteStore.getState();
    if (store.bakingClips[selectedClip.id]) {
      return;
    }
    const artifact =
      getPersistedMatteArtifact(effectForBake) ??
      createPersistedMatteArtifact(selectedClip, sourceAsset);
    const jobId = createClymatteJobId();
    store.startBake(
      selectedClip.id,
      jobId,
      sourceAsset?.name || selectedClip.name || undefined,
      artifact.clipHash,
    );
    void bakeClymatteClip({
      jobId,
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
      useClymatteStore.getState().setBakeError({
        jobId,
        clipId: selectedClip.id,
        progress: 0,
        elapsedMs: 0,
        stage: "error:invoke",
      });
      console.warn("[VideoRemoveBgTab] Matte bake failed", error);
    });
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
          // Stroke is an explicit opt-in. Persist both fields so legacy or
          // partially hydrated effects cannot inherit an accidental outline.
          strokeEnabled: false,
          strokeStyle: "none",
          matteArtifact: createPersistedMatteArtifact(selectedClip, sourceAsset),
        },
        startTime: 0,
        duration: selectedClip.duration || 0,
        intensity: DEFAULT_INTENSITY,
      };
      commitEffects([...existing, newEffect]);
      // CapCut-style zero-friction flow: begin background matte baking
      // immediately so playback & export become smooth without a separate click.
      startBackgroundBake(newEffect);
    } else {
      commitEffects(
        existing.filter(
          (fx) =>
            fx.renderer !== AUTO_REMOVE_BG_RENDERER &&
            fx.effectId !== AUTO_REMOVE_BG_RENDERER,
        ),
      );
      const activeBake = useClymatteStore.getState().bakingClips[selectedClip.id];
      if (activeBake) {
        useClymatteStore.getState().cancelBake(selectedClip.id, activeBake.jobId);
        void cancelClymatteBake(selectedClip.id).catch(() => undefined);
      }
    }
  };

  const handleUpdateAutoParams = (patch: {
    feather?: number;
    intensity?: number;
    strokeEnabled?: boolean;
    strokeStyle?: CutoutStrokeStyle;
    strokeColor?: string;
    strokeSize?: number;
    strokeOpacity?: number;
    customMaskStrokes?: CutoutBrushStroke[];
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
          ...(patch.strokeEnabled !== undefined
            ? { strokeEnabled: patch.strokeEnabled }
            : {}),
          ...(patch.strokeStyle !== undefined
            ? { strokeStyle: patch.strokeStyle }
            : {}),
          ...(patch.strokeColor !== undefined
            ? { strokeColor: patch.strokeColor }
            : {}),
          ...(patch.strokeSize !== undefined
            ? { strokeSize: patch.strokeSize }
            : {}),
          ...(patch.strokeOpacity !== undefined
            ? { strokeOpacity: patch.strokeOpacity }
            : {}),
          ...(patch.customMaskStrokes !== undefined
            ? { customMaskStrokes: patch.customMaskStrokes }
            : {}),
        },
      };
    });
    commitEffects(nextEffects);
    dlog("preview", "remove-bg:params-updated", {
      clipId: selectedClip.id,
      feather: patch.feather ?? feather,
      intensity: patch.intensity ?? intensity,
      strokeEnabled: patch.strokeEnabled ?? strokeEnabled,
      strokeStyle: patch.strokeStyle ?? strokeStyle,
    });
  };

  const handleToggleCustomRemoval = (enabled: boolean) => {
    if (!autoEffect) return;
    if (enabled) {
      setCustomExpanded(true);
      useCutoutBrushStore
        .getState()
        .setActiveTool(selectedClip.id, activeBrushTool ?? "smart-brush");
    } else {
      useCutoutBrushStore.getState().deactivate();
    }
  };

  const handleSelectCustomTool = (tool: CutoutBrushTool) => {
    if (!autoEffect) return;
    setCustomExpanded(true);
    const current = useCutoutBrushStore.getState();
    if (current.activeClipId === selectedClip.id && current.tool === tool) {
      current.setActiveTool(selectedClip.id, null);
    } else {
      current.setActiveTool(selectedClip.id, tool);
    }
  };

  const handleApplyCustomStrokes = () => {
    if (!autoEffect) return;
    const store = useCutoutBrushStore.getState();
    if (
      store.activeClipId !== selectedClip.id ||
      store.pendingStrokes.length === 0
    ) {
      return;
    }
    const merged = [...committedCustomStrokes, ...store.pendingStrokes];
    handleUpdateAutoParams({ customMaskStrokes: merged });
    store.clearPendingStrokes();
  };

  const handleResetCustomStrokes = () => {
    useCutoutBrushStore.getState().clearPendingStrokes();
    if (committedCustomStrokes.length > 0) {
      handleUpdateAutoParams({ customMaskStrokes: [] });
    }
  };

  const handleToggleStroke = (enabled: boolean) => {
    if (!autoEffect) return;
    if (enabled) {
      setStrokeExpanded(true);
      handleUpdateAutoParams({
        strokeEnabled: true,
        strokeStyle: strokeStyle === "none" ? "straight" : strokeStyle,
        strokeColor,
        strokeSize,
        strokeOpacity,
      });
    } else {
      handleUpdateAutoParams({ strokeEnabled: false });
    }
  };

  const handleResetAuto = () => {
    handleUpdateAutoParams({
      feather: DEFAULT_FEATHER,
      intensity: DEFAULT_INTENSITY,
    });
  };

  const handleBakeMatte = () => {
    if (!autoEffect || !sourcePath || bakeState) return;
    startBackgroundBake(autoEffect);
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
              {autoExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
            </span>
          </button>

          <div className="flex items-center gap-1.5">
            {bakeState && (
              <span
                data-testid="remove-bg-processing-inline"
                className="text-[11px] font-medium text-text-muted tabular-nums"
              >
                {t("properties.removeBg.processingPercent", {
                  percent: Math.round(bakeState.progress * 100),
                })}
              </span>
            )}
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
                  isAnalyzing || bakeState
                    ? "bg-amber-500/20 text-amber-200 border border-amber-400/40"
                    : autoEnabled
                      ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40"
                      : "bg-surface-elevated text-text-muted border border-border-default"
                }`}
              >
                {(isAnalyzing || bakeState) && (
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                )}
                {bakeState
                  ? `${Math.round(bakeState.progress * 100)}%`
                  : isAnalyzing
                    ? t("properties.removeBg.statusAnalyzing")
                    : autoEnabled
                      ? t("properties.removeBg.statusActive")
                      : t("properties.removeBg.statusOff")}
              </span>
            </div>

            {isUnsupportedWebDecodeContainer && autoEnabled && (
              <div className="p-2 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] text-amber-300 leading-snug">
                {t("properties.removeBg.unsupportedContainerHint")}
              </div>
            )}

            {autoEnabled && !isBaked && !bakeState && isTauriRuntime() && (
              <button
                type="button"
                onClick={handleBakeMatte}
                className="w-full py-1.5 text-[11px] font-semibold rounded border border-cyan-400/40 bg-cyan-500/10 text-cyan-100 hover:bg-cyan-500/20 transition-colors cursor-pointer"
              >
                {t("properties.removeBg.bake")}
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

      {/* 1b. Cutout Silhouette Stroke (CapCut-style live GPU outline) */}
      <div
        className={`space-y-2.5 pt-1 transition-opacity ${
          autoEnabled ? "opacity-100" : "opacity-45 pointer-events-none"
        }`}
      >
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setStrokeExpanded((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
          >
            <span>{t("properties.removeBg.strokeTitle")}</span>
            <span className="text-[10px] text-text-muted">
              {strokeExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
            </span>
          </button>

          <label className="relative inline-flex items-center cursor-pointer">
            <input
              type="checkbox"
              aria-label={t("properties.removeBg.strokeTitle")}
              checked={strokeEnabled}
              disabled={!autoEnabled}
              onChange={(e) => handleToggleStroke(e.target.checked)}
              className="sr-only peer"
            />
            <div className="w-7 h-3.5 bg-surface-raised border border-border-default peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-3.5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-2.5 after:w-2.5 after:transition-all peer-checked:bg-accent-primary" />
          </label>
        </div>

        {(strokeExpanded || strokeEnabled) && (
          <div className="space-y-2.5 pt-0.5">
            <div className="grid grid-cols-3 gap-1.5">
              {STROKE_PRESETS.map((preset) => {
                const active =
                  preset.id === "none"
                    ? !strokeEnabled || strokeStyle === "none"
                    : strokeEnabled && strokeStyle === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`remove-bg-stroke-${preset.id}`}
                    onClick={() =>
                      preset.id === "none"
                        ? handleUpdateAutoParams({
                            strokeEnabled: false,
                            strokeStyle: "none",
                          })
                        : handleUpdateAutoParams({
                            strokeEnabled: true,
                            strokeStyle: preset.id,
                          })
                    }
                    className={`flex flex-col items-center gap-1 p-1.5 rounded-md border text-[10px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "border-cyan-400 bg-cyan-500/15 text-text-primary"
                        : "border-border-default bg-surface-elevated/70 text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                    }`}
                  >
                    <svg
                      viewBox="0 0 36 36"
                      className="w-8 h-8"
                      aria-hidden="true"
                    >
                      {preset.id === "none" ? (
                        <>
                          <circle
                            cx="18"
                            cy="18"
                            r="10"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            opacity="0.6"
                          />
                          <line
                            x1="11"
                            y1="11"
                            x2="25"
                            y2="25"
                            stroke="currentColor"
                            strokeWidth="2"
                            opacity="0.6"
                          />
                        </>
                      ) : (
                        <>
                          <path
                            d="M18 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm-8 22c0-5 3.6-8 8-8s8 3 8 8Z"
                            fill="none"
                            stroke={strokeColor}
                            strokeWidth={preset.id === "solid" ? "4.5" : "3"}
                            strokeOpacity={preset.id === "solid" ? "0.7" : "1"}
                            strokeDasharray={
                              preset.id === "dotted" ? "3 2.5" : undefined
                            }
                            transform={
                              preset.id === "offset"
                                ? "translate(-2.2, -1.5)"
                                : undefined
                            }
                          />
                          <path
                            d="M18 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm-8 22c0-5 3.6-8 8-8s8 3 8 8Z"
                            fill="#64748b"
                          />
                        </>
                      )}
                    </svg>
                    <span className="truncate w-full text-center">
                      {t(preset.labelKey)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div
              className={`space-y-2 transition-opacity ${
                strokeEnabled && strokeStyle !== "none"
                  ? "opacity-100"
                  : "opacity-45 pointer-events-none"
              }`}
            >
              {/* Color */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-text-secondary w-20 shrink-0">
                  {t("properties.removeBg.strokeColor")}
                </span>
                <div className="flex items-center gap-1.5 flex-1">
                  <input
                    type="color"
                    aria-label={t("properties.removeBg.strokeColor")}
                    value={strokeColor}
                    onChange={(e) =>
                      handleUpdateAutoParams({ strokeColor: e.target.value })
                    }
                    className="h-6 w-12 rounded border border-border-default bg-surface-raised cursor-pointer"
                  />
                  {["#ffffff", "#000000", "#06b6d4", "#facc15"].map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() =>
                        handleUpdateAutoParams({ strokeColor: hex })
                      }
                      className={`w-4 h-4 rounded-sm border cursor-pointer ${
                        strokeColor.toLowerCase() === hex
                          ? "border-cyan-400 ring-1 ring-cyan-400"
                          : "border-white/25"
                      }`}
                      style={{ backgroundColor: hex }}
                      title={hex}
                    />
                  ))}
                </div>
              </div>

              {/* Size */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-text-secondary w-20 shrink-0 truncate">
                  {t("properties.removeBg.strokeSize")}
                </span>
                <div className="flex-1 min-w-0">
                  <SliderTrack
                    value={Math.round(strokeSize)}
                    min={1}
                    max={100}
                    onChange={(v) =>
                      handleUpdateAutoParams({
                        strokeSize: Math.max(1, Math.min(100, v)),
                      })
                    }
                  />
                </div>
                <NumericControl
                  value={Math.round(strokeSize)}
                  onChange={(v) =>
                    handleUpdateAutoParams({
                      strokeSize: Math.max(1, Math.min(100, v)),
                    })
                  }
                  min={1}
                  max={100}
                />
              </div>

              {/* Opacity */}
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-text-secondary w-20 shrink-0 truncate">
                  {t("properties.removeBg.strokeOpacity")}
                </span>
                <div className="flex-1 min-w-0">
                  <SliderTrack
                    value={Math.round(strokeOpacity * 100)}
                    min={0}
                    max={100}
                    onChange={(v) =>
                      handleUpdateAutoParams({
                        strokeOpacity: Math.max(0, Math.min(100, v)) / 100,
                      })
                    }
                  />
                </div>
                <NumericControl
                  value={Math.round(strokeOpacity * 100)}
                  onChange={(v) =>
                    handleUpdateAutoParams({
                      strokeOpacity: Math.max(0, Math.min(100, v)) / 100,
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

      {/* 1c. Custom Removal (CapCut-style Brush / Eraser Mask Refinement) */}
      <div
        className={`space-y-2.5 pt-1 transition-opacity ${
          autoEnabled ? "opacity-100" : "opacity-45 pointer-events-none"
        }`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <label className="relative inline-flex items-center cursor-pointer">
              <input
                type="checkbox"
                aria-label={t("properties.removeBg.customTitle")}
                checked={customToolActiveForClip}
                disabled={!autoEnabled}
                onChange={(e) => handleToggleCustomRemoval(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-7 h-3.5 bg-surface-raised border border-border-default peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-3.5 peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-2.5 after:w-2.5 after:transition-all peer-checked:bg-accent-primary" />
            </label>
            <button
              type="button"
              onClick={() => setCustomExpanded((v) => !v)}
              className="flex items-center gap-1 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
            >
              <span>{t("properties.removeBg.customTitle")}</span>
              <span className="text-[10px] text-text-muted">
                {customExpanded || customToolActiveForClip ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
              </span>
            </button>
          </div>

          {hasCustomRefinements && (
            <button
              type="button"
              onClick={handleResetCustomStrokes}
              title={t("properties.removeBg.reset")}
              className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {(customExpanded || customToolActiveForClip) && (
          <div className="space-y-2.5 pt-0.5">
            {/* 4 Tool Buttons: Smart Brush / Smart Eraser | Manual Brush / Manual Eraser */}
            <div className="flex items-center gap-1.5">
              {(
                [
                  {
                    id: "smart-brush",
                    labelKey: "properties.removeBg.smartBrush",
                    icon: Paintbrush,
                    smart: true,
                  },
                  {
                    id: "smart-eraser",
                    labelKey: "properties.removeBg.smartEraser",
                    icon: Eraser,
                    smart: true,
                  },
                ] as const
              ).map(({ id, labelKey, icon: Icon }) => {
                const active =
                  activeBrushClipId === selectedClip.id &&
                  activeBrushTool === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`remove-bg-tool-${id}`}
                    title={t(labelKey)}
                    aria-label={t(labelKey)}
                    onClick={() => handleSelectCustomTool(id)}
                    className={`relative flex items-center justify-center w-8 h-8 rounded-md border transition-colors cursor-pointer ${
                      active
                        ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                        : "border-border-default bg-surface-elevated text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <Sparkles className="w-2.5 h-2.5 text-violet-400 absolute top-0.5 right-0.5" />
                  </button>
                );
              })}

              <div className="w-px h-5 bg-border-default mx-0.5" />

              {(
                [
                  {
                    id: "manual-brush",
                    labelKey: "properties.removeBg.manualBrush",
                    icon: Paintbrush,
                  },
                  {
                    id: "manual-eraser",
                    labelKey: "properties.removeBg.manualEraser",
                    icon: Eraser,
                  },
                ] as const
              ).map(({ id, labelKey, icon: Icon }) => {
                const active =
                  activeBrushClipId === selectedClip.id &&
                  activeBrushTool === id;
                return (
                  <button
                    key={id}
                    type="button"
                    data-testid={`remove-bg-tool-${id}`}
                    title={t(labelKey)}
                    aria-label={t(labelKey)}
                    onClick={() => handleSelectCustomTool(id)}
                    className={`flex items-center justify-center w-8 h-8 rounded-md border transition-colors cursor-pointer ${
                      active
                        ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                        : "border-border-default bg-surface-elevated text-text-secondary hover:bg-surface-hover hover:text-text-primary"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </button>
                );
              })}
            </div>

            {/* Brush Size */}
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-text-secondary w-16 shrink-0 truncate">
                {t("properties.removeBg.brushSize")}
              </span>
              <div className="flex-1 min-w-0">
                <SliderTrack
                  value={brushSize}
                  min={1}
                  max={100}
                  onChange={(v) =>
                    useCutoutBrushStore.getState().setBrushSize(v)
                  }
                />
              </div>
              <NumericControl
                value={brushSize}
                onChange={(v) =>
                  useCutoutBrushStore.getState().setBrushSize(v)
                }
                min={1}
                max={100}
              />
            </div>

            {/* Apply button */}
            <div className="flex justify-end">
              <button
                type="button"
                data-testid="remove-bg-custom-apply"
                disabled={
                  activeBrushClipId !== selectedClip.id ||
                  pendingBrushStrokes.length === 0
                }
                onClick={handleApplyCustomStrokes}
                className="px-4 py-1.5 text-[11px] font-semibold rounded-md border border-cyan-400/60 bg-cyan-500/20 text-cyan-100 hover:bg-cyan-500/30 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {t("properties.removeBg.apply")}
              </button>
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
