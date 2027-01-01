import React, { useState, useCallback } from "react";
import { AlertCircle, Check, Play, Plus, RefreshCw } from "lucide-react";
import { resolveCaptionPreview } from "@/features/subtitles/captionStyles";
import {
  KINETIC_CAPTION_PRESETS,
  applyReduceMotionToCaptionStyle,
  type KineticCaptionStyle,
} from "@/features/subtitles/kineticCaptions";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";
import { useHistoryStore } from "@/store/historyStore";
import { UpdateClipCommand } from "@/core/history/commands";
import { AddCaptionTrackCommand, UpdateCaptionTrackCommand } from "@/core/history/commands/CaptionCommands";
import { toast } from "@/lib/toast";
import { planKineticCaptionApplication } from "@/features/subtitles/applyKineticCaptionStyle";
import type { TextClip } from "@/types";
import type { CaptionStylePickerProps } from "./types";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/Button";
import { ConvertKineticGroupsButton } from "./ConvertKineticGroupsButton";
import { KineticSelectionActions } from "./KineticSelectionActions";
import { isKineticV1DevEnabled } from "@/features/text-templates/kineticV1DevFlag";

/**
 * Section A — API catalog style picker and apply-scope toggle.
 *
 * Shows the grid of published caption styles loaded from the Clypra catalog.
 * There are intentionally no bundled fallbacks: an empty catalog is an honest
 * empty state.
 */
export const CaptionStylePicker: React.FC<CaptionStylePickerProps> = ({
  collection,
  templates,
  catalogStatus,
  catalogError,
  selectedTemplateId,
  selectedKineticId,
  reduceKineticMotion: reduceMotion,
  onReduceKineticMotionChange: setReduceMotion,
  isApplyingTemplate,
  onApplyTemplate,
  onKineticStyleApplied,
}) => {
  const isLoading = catalogStatus === "loading" && templates.length === 0;
  const { t } = useI18n();
  const [previewStyle, setPreviewStyle] = useState<KineticCaptionStyle | null>(null);
  const selectedClipIds = useUIStore((state) => state.selectedClipIds);
  const handleApplyKinetic = useCallback(
    (style: KineticCaptionStyle) => {
      const effective = applyReduceMotionToCaptionStyle(style, reduceMotion);
      const timeline = useTimelineStore.getState();
      const project = useProjectStore.getState().project;
      const selectedIds = new Set(useUIStore.getState().selectedClipIds);
      const captionClips = timeline.clips.filter(
        (clip): clip is TextClip =>
          clip.kind === "text" && (clip as TextClip).textRole === "caption",
      );
      const media = timeline.clips.filter(
        (clip) => clip.kind === "video" || clip.kind === "audio",
      );
      try {
        const plan = planKineticCaptionApplication(
          captionClips, timeline.captionTracks, timeline.activeCaptionTrackId,
          selectedIds, media, effective,
          project?.canvasWidth ?? 1920, project?.canvasHeight ?? 1080, project?.frameRate ?? 30,
        );
        if (!plan.updates.length) {
          if (!captionClips.length) {
            onKineticStyleApplied(style.id);
            toast.info(t("captions.kineticApply.armed"));
          } else {
            toast.warning(t("captions.kineticApply.noTargets"));
          }
          return;
        }
        const history = useHistoryStore.getState();
        history.beginTransaction("Apply Kinetic Caption Style");
        try {
          for (const track of plan.tracks) {
            history.execute(track.before
              ? new UpdateCaptionTrackCommand(track.before, track.after, "Apply Kinetic Caption Style")
              : new AddCaptionTrackCommand(track.after, timeline.captionTracks));
          }
          for (const { clip, patch } of plan.updates) {
            history.execute(new UpdateClipCommand(clip.id, clip, patch));
          }
          history.commitTransaction();
        } catch (error) {
          history.rollbackTransaction();
          throw error;
        }
        onKineticStyleApplied(style.id);
        toast.success(t("captions.kineticApply.success", { count: String(plan.updates.length) }));
      } catch (error) {
        console.error("Kinetic caption application failed", error);
        toast.error(t("captions.kineticApply.failed"));
      }
    },
    [onKineticStyleApplied, reduceMotion, t],
  );

  return (
    <div className="space-y-1.5">
      {collection === "kinetic" && (
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-text-primary">
            {t("captions.stylePicker.kineticTitle", {
              count: String(KINETIC_CAPTION_PRESETS.length),
            })}
          </h2>
          <label className="flex items-center gap-1.5 rounded px-2 py-1 text-[10px] text-text-muted hover:bg-surface-hover cursor-pointer">
            <input
              type="checkbox"
              checked={reduceMotion}
              onChange={(event) => setReduceMotion(event.target.checked)}
              className="h-3.5 w-3.5 accent-cyan-400 cursor-pointer"
            />
            <span>{t("captions.stylePicker.reduceMotion")}</span>
          </label>
        </div>
      )}

      {collection === "catalog" && isLoading && (
        <div className="flex items-center gap-2 py-5 justify-center text-xs text-text-muted">
          <RefreshCw className="w-4 h-4 text-accent animate-spin" />
          {t("captions.stylePicker.loading")}
        </div>
      )}

      {/* Error */}
      {collection === "catalog" && !isLoading && catalogError && (
        <div className="flex items-start gap-2 p-2 rounded-lg bg-status-warning/8 border border-status-warning/20 text-[11px] text-status-warning">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>
            {catalogStatus === "offline"
              ? t("captions.stylePicker.offline")
              : t("captions.stylePicker.loadError", {
                  message: catalogError ?? "",
                })}
          </span>
        </div>
      )}

      {/* Empty */}
      {collection === "catalog" &&
        !isLoading &&
        !catalogError &&
        templates.length === 0 && (
          <div className="py-5 text-center rounded-lg border border-dashed border-border-default text-xs text-text-muted">
            {t("captions.stylePicker.empty")}
          </div>
      )}

      {/* Template grid */}
      {collection === "catalog" && !isLoading && templates.length > 0 && (
        <div className="grid grid-cols-3 gap-1.5">
          {templates.map((template) => {
            const preview = resolveCaptionPreview(template);
            const selected = selectedTemplateId === template.id;
            return (
              <button
                key={template.id}
                type="button"
                onClick={() => {
                  if (selected) {
                    onApplyTemplate(null);
                  } else {
                    onApplyTemplate(template);
                  }
                }}
                disabled={isApplyingTemplate}
                aria-pressed={selected}
                className={`group relative flex aspect-square cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-1 text-left shadow-md transition-all disabled:cursor-wait disabled:opacity-60 ${
                  selected
                    ? "border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/40"
                    : "border-border-default/70 bg-surface-raised/40 hover:border-accent-primary/50 hover:bg-surface-hover"
                }`}
              >
                <span className="flex min-h-0 flex-1 items-center justify-center overflow-hidden px-1 text-center transition-transform duration-200 group-hover:scale-[1.04]">
                  <span
                    className="line-clamp-3 max-w-full rounded px-1.5 py-1 text-[clamp(10px,2.5vw,18px)] leading-tight"
                    style={{
                      color: preview.textColor,
                      backgroundColor: preview.bgColor || "transparent",
                      borderRadius: preview.bgBorderRadius,
                      border: preview.strokeColor
                        ? `${preview.strokeWidth || 1}px solid ${preview.strokeColor}`
                        : undefined,
                      fontFamily: preview.fontFamily,
                      fontWeight: preview.fontWeight || 700,
                    }}
                  >
                    {template.previewText || "Aa"}
                  </span>
                </span>
                <span className="flex w-full items-center justify-between gap-1 px-0.5">
                  <span className="min-w-0 truncate text-[9px] font-medium text-text-muted transition-colors group-hover:text-text-primary">
                    {template.name}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                      selected
                        ? "border-accent-primary bg-accent-primary text-white"
                        : "border-border-default bg-surface/50 text-text-muted group-hover:border-accent-primary/60 group-hover:text-text-primary"
                    }`}
                  >
                    {selected ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {collection === "kinetic" && (
        <div className="space-y-1.5">
          {selectedClipIds.length === 0 && (
            <p className="px-1 text-[11px] text-text-muted">
              {t("captions.stylePicker.kineticActiveTrackHint")}
            </p>
          )}
          <div className="grid grid-cols-3 gap-1.5">
            {KINETIC_CAPTION_PRESETS.map((style) => {
              const active = selectedKineticId === style.id;
              const previewing = previewStyle?.id === style.id;
              return (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => setPreviewStyle(style)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setPreviewStyle(style);
                  }}
                  aria-expanded={previewing}
                  title={t("captions.design.livePreview")}
                  className={`group relative flex aspect-square cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-1 text-left shadow-md transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                    previewing || active
                      ? "border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/40 text-white"
                      : "border-border-default/70 bg-surface-raised/40 text-text-secondary hover:border-accent-primary/50 hover:bg-surface-hover hover:text-text-primary"
                  }`}
                >
                  <span className="flex min-h-0 flex-1 items-center justify-center overflow-hidden px-1 text-center transition-transform duration-200 group-hover:scale-[1.04]">
                    <span
                      className="line-clamp-2 text-[clamp(10px,2.5vw,18px)] font-extrabold leading-tight"
                      style={{
                        fontFamily: style.fontFamily,
                        color:
                          style.highlightColor ??
                          style.wordTiming.active?.color ??
                          "#FFFFFF",
                        textShadow: "0 2px 8px rgb(0 0 0 / 45%)",
                      }}
                    >
                      {style.name}
                    </span>
                  </span>
                  <span className="flex w-full items-center justify-between gap-1 px-0.5">
                    <span className="min-w-0 truncate text-[9px] font-medium text-text-muted transition-colors group-hover:text-text-primary">
                      {style.name}
                    </span>
                    <span
                      aria-hidden="true"
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        active
                          ? "border-accent-primary bg-accent-primary text-white"
                          : "border-border-default bg-surface/50 text-text-muted group-hover:border-accent-primary/60 group-hover:text-text-primary"
                      }`}
                    >
                      {active ? <Check className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          {isKineticV1DevEnabled() && <ConvertKineticGroupsButton onConverted={() => setPreviewStyle(null)} />}
          {previewStyle && isKineticV1DevEnabled() && (
            <KineticSelectionActions style={previewStyle} reduceMotion={reduceMotion}
              onClose={() => setPreviewStyle(null)}
              onApplied={() => onKineticStyleApplied(previewStyle.id)} />
          )}
          {previewStyle && !isKineticV1DevEnabled() && (
            <Button onClick={() => { handleApplyKinetic(previewStyle); setPreviewStyle(null); }}>
              {t("captions.design.apply")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
