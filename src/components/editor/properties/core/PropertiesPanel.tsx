import React, { useState } from "react";
import { clipHasAudio } from "@/core/media/mediaAudioDetection";
import { useUIStore } from "@/store/uiStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { usePresetStore } from "@/store/presetStore";
import { useI18n } from "@/i18n";
import { UnlinkAudioCommand } from "@/core/history/commands/UnlinkAudioCommand";
import { supportsVisualAnimation } from "@/lib/timeline/timelineClip";
import { getClipTypeInfo } from "@/components/editor/properties/clipTypeInfo";
import type { TextClip, MediaAsset, ClipMotionConfig } from "@/types";
import {
  compileClipMotionKeyframes,
  MIN_MOTION_DURATION_SEC,
  resolveMotionPhaseDurations,
} from "@/core/animation/motionPresets";
import { getCatalogSnapshot } from "@/features/media-animations/mediaAnimationCatalog";
import { getTextAnimationCatalogSnapshot } from "@/features/text-animations/animationCatalog";
import { usePropertyEditCoordinator } from "@/hooks/usePropertyEditCoordinator";
import { useClipPropertyHandlers } from "@/hooks/useClipPropertyHandlers";
import { EmptyPropertiesState } from "./EmptyPropertiesState";
import PropertyPanelHeader from "./PropertyPanelHeader";
import type {
  TextPropertyTab,
  VideoPropertyTab,
  ImagePropertyTab,
  AudioPropertyTab,
} from "../types";
import PropertyPanelBody from "./PropertyPanelBody";
import PropertyPanelCollapsed from "./PropertyPanelCollapsed";
export interface PropertiesPanelProps {
  width?: number;
  fillWidth?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  className?: string;
}
// Re-export so existing consumers that import from here continue to work
export { buildClipPropertyTransform } from "@/lib/timeline/clipPropertyTransform";
export const PropertiesPanel: React.FC<PropertiesPanelProps> = ({
  width,
  fillWidth = false,
  collapsed = false,
  onToggleCollapse,
  className = "",
}) => {
  const { t } = useI18n();
  // ── Store subscriptions ──────────────────────────────────────────────────
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const clips = useTimelineStore((s) => s.clips);
  const tracks = useTimelineStore((s) => s.tracks);
  const mediaAssets = useProjectStore((s) => s.mediaAssets);
  const project = useProjectStore((s) => s.project);
  const presets = usePresetStore((s) => s.presets);
  const savePreset = usePresetStore((s) => s.savePreset);
  const deletePreset = usePresetStore((s) => s.deletePreset);
  // ── Local UI state ───────────────────────────────────────────────────────
  const [activePropertyTab, setActivePropertyTab] = useState<
    | TextPropertyTab
    | VideoPropertyTab
    | ImagePropertyTab
    | AudioPropertyTab
    | null
  >(null);
  const [animationSubTab, setAnimationSubTab] = useState<string>("in");
  const [newPresetName, setNewPresetName] = useState("");
  // ── Clip resolution ──────────────────────────────────────────────────────
  const selectedClipId = selectedClipIds[0] ?? null;
  const selectedClip = clips.find((c) => c.id === selectedClipId);
  let selectedAsset: MediaAsset | undefined = mediaAssets.find(
    (a) => a.id === selectedClip?.mediaId,
  );
  // Synthesise a minimal asset entry for stickers that have no mediaAsset row
  if (
    !selectedAsset &&
    selectedClip &&
    (selectedClip.kind === "sticker" ||
      selectedClip.mediaId.startsWith("sticker-"))
  ) {
    selectedAsset = {
      id: selectedClip.mediaId,
      name: selectedClip.name || "Sticker",
      path:
        (selectedClip as any).stickerImagePath ||
        selectedClip.stickerAnimationPath ||
        "",
      type: "image",
      duration: selectedClip.duration,
      size: 0,
      stickerFormat: selectedClip.stickerFormat,
      stickerAnimationPath: selectedClip.stickerAnimationPath,
      stickerSourceId: selectedClip.stickerSourceId,
    };
  }
  // ── Clip-type booleans ───────────────────────────────────────────────────
  const isSticker =
    selectedClip?.kind === "sticker" ||
    Boolean(selectedClip?.mediaId?.startsWith("sticker-"));
  const isVisualClip =
    selectedAsset?.type === "video" ||
    selectedAsset?.type === "image" ||
    selectedClip?.kind === "video" ||
    selectedClip?.kind === "image";
  const supportsAnimation = supportsVisualAnimation(
    selectedClip,
    selectedAsset,
  );
  // Audio library clips have kind="audio" and audioPath on the clip but no mediaAsset entry
  const isAudioClip =
    selectedAsset?.type === "audio" ||
    selectedClip?.kind === "audio" ||
    !!(selectedClip as any)?.audioPath;
  const isVideoClip =
    (selectedAsset?.type === "video" || selectedClip?.kind === "video") &&
    !isSticker;
  const isImageClip =
    (selectedAsset?.type === "image" || selectedClip?.kind === "image") &&
    !isSticker;
  const isTextClip =
    selectedClip &&
    (selectedClip.kind === "text" ||
      selectedClip.kind === "text-template" ||
      "text" in selectedClip);
  const isCaption =
    isTextClip && (selectedClip as TextClip).textRole === "caption";
  const hasAudioTrack =
    !isTextClip && !isSticker && clipHasAudio(selectedClip, selectedAsset);
  const isFilter =
    selectedClip?.kind === "filter" ||
    selectedClip?.id.startsWith("filter-clip-");
  const isTimelineEffectClip =
    isFilter ||
    selectedClip?.kind === "video-effect" ||
    selectedClip?.kind === "body-effect" ||
    selectedClip?.kind === "adjustment";
  // ── Coordinator & handlers — must be unconditional (Rules of Hooks) ─────
  const coordinator = usePropertyEditCoordinator(!!isTextClip);
  const handlers = useClipPropertyHandlers({
    selectedClip,
    selectedClipId,
    selectedAsset,
    textClip: selectedClip as unknown as TextClip,
    isTextClip: !!isTextClip,
    isVisualClip,
    isVideoClip: !!isVideoClip,
    canvasWidth: project?.canvasWidth ?? 1920,
    canvasHeight: project?.canvasHeight ?? 1080,
    linkedAudio: selectedClip
      ? UnlinkAudioCommand.findLinkedAudio(selectedClip.id, clips)
      : undefined,
    sourceVideo:
      selectedClip?.audio?.linkState === "unlinked"
        ? clips.find((c) => c.id === selectedClip.audio?.linkedClipId)
        : undefined,
    coordinator,
  });
  // ── Empty state ──────────────────────────────────────────────────────────
  if (!selectedClipId || !selectedClip) {
    return (
      <EmptyPropertiesState
        width={width}
        fillWidth={fillWidth}
        collapsed={collapsed}
        onToggleCollapse={onToggleCollapse}
        className={className}
      />
    );
  }
  // ── Derived values used for display (only used past the empty-state guard) ─
  const textClip = selectedClip as unknown as TextClip;
  const canvasWidth = project?.canvasWidth ?? 1920;
  const canvasHeight = project?.canvasHeight ?? 1080;
  const linkedAudio = UnlinkAudioCommand.findLinkedAudio(
    selectedClip.id,
    clips,
  );
  const sourceVideo =
    selectedClip?.audio?.linkState === "unlinked"
      ? clips.find((clip) => clip.id === selectedClip.audio?.linkedClipId)
      : undefined;
  // ── Clip type header info ────────────────────────────────────────────────
  const effectiveAssetType =
    selectedAsset?.type ??
    (selectedClip.kind === "audio"
      ? "audio"
      : selectedClip.kind === "image"
        ? "image"
        : selectedClip.kind === "video"
          ? "video"
          : undefined);
  const typeInfo = getClipTypeInfo(
    effectiveAssetType,
    selectedClip.kind,
    !!isTextClip,
    isSticker,
  );
  const TypeIcon = typeInfo.icon;
  const clipName = isTextClip
    ? selectedClip.kind === "text-template"
      ? (
          selectedClip.name ||
          (selectedClip as any).templateSnapshot?.metadata?.label ||
          "Text Template"
        ).slice(0, 24)
      : (textClip.text || "Text").slice(0, 24)
    : isTimelineEffectClip
      ? selectedClip.name || typeInfo.label
      : selectedAsset?.name ||
        (selectedClip as any)?.audioPath?.split("/").pop() ||
        "Clip";
  return (
    <div
      data-properties-panel="true"
      className={`min-h-0 bg-surface-panel border border-border-default rounded-md flex flex-col overflow-hidden transition-[width] duration-150 ${
        fillWidth && !collapsed ? "w-full flex-1" : "shrink-0"
      } ${className}`}
      style={{
        width: collapsed ? 44 : fillWidth ? "100%" : (width ?? 400),
      }}
    >
      <PropertyPanelHeader
        collapsed={collapsed}
        clipKind={selectedClip.kind}
        onToggleCollapse={onToggleCollapse}
        activePropertyTab={activePropertyTab}
        setActivePropertyTab={setActivePropertyTab}
        hasAudioTrack={hasAudioTrack}
        isCaption={isCaption}
      />
      {collapsed ? (
        <PropertyPanelCollapsed
          onToggleCollapse={onToggleCollapse}
          typeInfo={typeInfo}
          TypeIcon={TypeIcon}
          clipName={clipName}
          isTextClip={!!isTextClip}
          isCaption={isCaption}
          isVisualClip={isVisualClip}
          hasAudioTrack={hasAudioTrack}
          supportsAnimation={supportsAnimation}
          activePropertyTab={activePropertyTab}
          setActivePropertyTab={setActivePropertyTab}
        />
      ) : (
        <PropertyPanelBody
          selectedClip={selectedClip}
          textClip={textClip}
          activePropertyTab={activePropertyTab}
          isSticker={isSticker}
          isTextClip={!!isTextClip}
          isVisualClip={isVisualClip}
          isVideoClip={!!isVideoClip}
          isImageClip={isImageClip}
          isAudioClip={isAudioClip}
          isTimelineEffectClip={isTimelineEffectClip}
          hasAudioTrack={hasAudioTrack}
          supportsAnimation={supportsAnimation}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          linkedAudio={linkedAudio}
          sourceVideo={sourceVideo}
          presets={presets}
          newPresetName={newPresetName}
          setNewPresetName={setNewPresetName}
          handleUpdate={handlers.handleUpdate}
          handleUpdateMultiple={handlers.handleUpdateMultiple}
          handleUpdateImmediate={handlers.handleUpdateImmediate}
          handleUpdateMultipleImmediate={handlers.handleUpdateMultipleImmediate}
          handleApplyPreset={handlers.handleApplyPreset}
          handleApplyFit={handlers.handleApplyFit}
          handleUnlinkAudio={handlers.handleUnlinkAudio}
          handleRelinkAudio={handlers.handleRelinkAudio}
          executePreviewCommand={coordinator.executePreviewCommand}
          savePreset={savePreset}
          deletePreset={deletePreset}
          animationSubTab={animationSubTab}
          onAnimationSubTabChange={setAnimationSubTab}
        />
      )}
      {/* ── Properties panel footer ─────────────────────────────────────
           When on the animation tab with an active In/Out animation preset
           (media or text), show the duration control instead of Save as Preset.
           Otherwise show the standard Reset / Save as Preset buttons. ── */}
      {(() => {
        const isAnimationTab = activePropertyTab === "animation";
        const isAnimatableClip = !!isVideoClip || !!isImageClip || !!isTextClip;
        const motion = selectedClip?.motion;
        const activeInPreset = motion?.inPreset && motion.inPreset !== "none";
        const activeOutPreset =
          motion?.outPreset && motion.outPreset !== "none";
        const activeLoopPreset =
          motion?.loopPreset && motion.loopPreset !== "none";

        const renderFooterSlider = (cfg: {
          label: string;
          value: number;
          min: number;
          max: number;
          stepSize: number;
          suffix: string;
          decreaseLabel: string;
          increaseLabel: string;
          onChange: (val: number) => void;
        }) => {
          const clamped = Math.max(cfg.min, Math.min(cfg.max, cfg.value));
          const ratioPct =
            cfg.max > cfg.min
              ? ((clamped - cfg.min) / (cfg.max - cfg.min)) * 100
              : 0;
          const nudge = (delta: number) => {
            cfg.onChange(
              Math.max(
                cfg.min,
                Math.min(cfg.max, +(clamped + delta).toFixed(2)),
              ),
            );
          };
          const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
            const track = e.currentTarget;
            track.setPointerCapture(e.pointerId);
            const updateFromPointer = (clientX: number) => {
              const rect = track.getBoundingClientRect();
              if (rect.width <= 0) return;
              const ratio = Math.max(
                0,
                Math.min(1, (clientX - rect.left) / rect.width),
              );
              const raw = cfg.min + ratio * (cfg.max - cfg.min);
              const snapped = Math.round(raw / cfg.stepSize) * cfg.stepSize;
              cfg.onChange(
                Math.max(cfg.min, Math.min(cfg.max, +snapped.toFixed(2))),
              );
            };
            updateFromPointer(e.clientX);
            const onMove = (moveEvent: PointerEvent) =>
              updateFromPointer(moveEvent.clientX);
            const onUp = (upEvent: PointerEvent) => {
              try {
                track.releasePointerCapture(upEvent.pointerId);
              } catch {}
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              window.removeEventListener("pointercancel", onUp);
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onUp);
          };
          return (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-text-muted">
                  {cfg.label}
                </span>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={cfg.decreaseLabel}
                    onClick={() => nudge(-cfg.stepSize)}
                    className="p-0.5 rounded hover:bg-surface-hover text-text-muted hover:text-text-primary transition-colors cursor-pointer"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 14 14"
                      fill="none"
                      className="stroke-current stroke-[1.5]"
                    >
                      <path d="M3 7h8" strokeLinecap="round" />
                    </svg>
                  </button>
                  <span className="min-w-[44px] text-center text-[11px] font-mono text-text-primary bg-surface-input border border-border-default rounded px-1.5 py-0.5">
                    {clamped.toFixed(1)}
                    {cfg.suffix}
                  </span>
                  <button
                    type="button"
                    aria-label={cfg.increaseLabel}
                    onClick={() => nudge(cfg.stepSize)}
                    className="p-0.5 rounded hover:bg-surface-hover text-text-muted hover:text-text-primary transition-colors cursor-pointer"
                  >
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 14 14"
                      fill="none"
                      className="stroke-current stroke-[1.5]"
                    >
                      <path d="M7 3v8M3 7h8" strokeLinecap="round" />
                    </svg>
                  </button>
                </div>
              </div>
              <div
                className="relative h-1.5 rounded-full bg-border-default cursor-pointer select-none touch-none"
                onPointerDown={handlePointerDown}
              >
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-accent-primary/70 pointer-events-none"
                  style={{ width: `${ratioPct}%` }}
                />
                <div
                  className="absolute top-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-accent-primary shadow border border-accent-primary/40 pointer-events-none"
                  style={{ left: `calc(${ratioPct}% - 6px)` }}
                />
              </div>
            </div>
          );
        };

        // Loop tab sticky footer: reuses the Duration footer slot for Speed
        // and adds Intensity right below it when a loop preset is active.
        if (
          isAnimationTab &&
          isAnimatableClip &&
          animationSubTab === "loop" &&
          activeLoopPreset &&
          selectedClip
        ) {
          const updateLoopMotion = (patch: Partial<ClipMotionConfig>) => {
            const nextMotion: ClipMotionConfig = { ...motion, ...patch };
            const updateFn = isTextClip
              ? handlers.handleUpdateMultipleImmediate
              : handlers.handleUpdateMultiple;
            updateFn({ motion: nextMotion });
          };
          return (
            <div className="sticky bottom-0 left-0 right-0 bg-surface-panel border-t border-border-default px-3 py-2 space-y-2.5">
              {renderFooterSlider({
                label: t("properties.animation.speed"),
                value: motion?.loopSpeed ?? 1.0,
                min: 0.2,
                max: 3.0,
                stepSize: 0.1,
                suffix: "x",
                decreaseLabel: "Decrease speed",
                increaseLabel: "Increase speed",
                onChange: (val) => updateLoopMotion({ loopSpeed: val }),
              })}
              {renderFooterSlider({
                label: t("properties.animation.intensity"),
                value: motion?.loopIntensity ?? 1.0,
                min: 0.2,
                max: 2.5,
                stepSize: 0.1,
                suffix: "",
                decreaseLabel: "Decrease intensity",
                increaseLabel: "Increase intensity",
                onChange: (val) => updateLoopMotion({ loopIntensity: val }),
              })}
            </div>
          );
        }

        // Determine whether to target in or out preset based on active animation sub-tab.
        // Fall back to whichever preset is active if user hasn't explicitly picked a sub-tab yet.
        const tab =
          animationSubTab === "out"
            ? (activeOutPreset ? "out" : activeInPreset ? "in" : "out")
            : (activeInPreset ? "in" : activeOutPreset ? "out" : "in");
        const hasActivePreset = tab === "out" ? activeOutPreset : activeInPreset;
        const showDurationControl =
          isAnimationTab &&
          isAnimatableClip &&
          (animationSubTab === "in" || animationSubTab === "out" || !animationSubTab) &&
          hasActivePreset;

        if (showDurationControl && selectedClip) {
          const activeCatalog = isTextClip
            ? getTextAnimationCatalogSnapshot().presets
            : getCatalogSnapshot().presets;
          const phaseDurations = resolveMotionPhaseDurations(
            motion,
            selectedClip.duration,
            (id) => activeCatalog.find((p) => p.id === id)?.defaultDuration,
          );
          const currentDuration =
            tab === "in"
              ? phaseDurations.inDuration
              : phaseDurations.outDuration;
          const maxDuration =
            tab === "in"
              ? phaseDurations.maxInDuration
              : phaseDurations.maxOutDuration;

          const updateDuration = (nextDuration: number) => {
            const nextMotion: ClipMotionConfig =
              tab === "in"
                ? { ...motion, inDuration: nextDuration }
                : { ...motion, outDuration: nextDuration };
            const catalog = isTextClip
              ? getTextAnimationCatalogSnapshot().presets
              : getCatalogSnapshot().presets;
            const compiledKeyframes = compileClipMotionKeyframes(
              selectedClip,
              nextMotion,
              canvasWidth,
              canvasHeight,
              catalog,
            );
            const updateFn = isTextClip
              ? handlers.handleUpdateMultipleImmediate
              : handlers.handleUpdateMultiple;
            updateFn({
              motion: nextMotion,
              visualKeyframes: compiledKeyframes,
              ...(isTextClip
                ? { entranceAnimation: undefined, exitAnimation: undefined }
                : {}),
            });
          };

          return (
            <div className="sticky bottom-0 left-0 right-0 bg-surface-panel border-t border-border-default px-3 py-2">
              {renderFooterSlider({
                label: t("properties.animation.duration"),
                value: currentDuration,
                min: MIN_MOTION_DURATION_SEC,
                max: maxDuration,
                stepSize: 0.1,
                suffix: "s",
                decreaseLabel: "Decrease duration",
                increaseLabel: "Increase duration",
                onChange: updateDuration,
              })}
            </div>
          );
        }

        // Presets and reset are owned by the text style sections. The old
        // global footer rendered these actions for every clip/sub-tab, even
        // when reset was a no-op and save had no handler. Do not add a generic
        // footer here; new sections must explicitly own their actions.
        return null;
      })()}
    </div>
  );
};
