import React, { useState, useCallback, useMemo } from "react";
import { AlertCircle, Check, Plus, RefreshCw } from "lucide-react";
import { resolveCaptionPreview } from "@/features/subtitles/captionStyles";
import {
  KINETIC_CAPTION_PACK,
  applyReduceMotionToCaptionStyle,
  type KineticCaptionStyle,
} from "@/features/subtitles/kineticCaptions";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useProjectStore } from "@/store/projectStore";
import { useHistoryStore } from "@/store/historyStore";
import { AddClipCommand, DeleteClipCommand } from "@/core/history/commands";
import { UpdateCaptionTrackCommand } from "@/core/history/commands/CaptionCommands";
import { createTextClip } from "@/lib/text/textClip";
import { createKineticCaptionRun, ticksToGroupDurationSeconds } from "@/features/subtitles/kineticCaptionGroups";
import type { TextClip } from "@/types";
import type { CaptionStylePickerProps } from "./types";
import { useI18n } from "@/i18n";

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
  isApplyingTemplate,
  onApplyTemplate,
  onKineticStyleApplied,
}) => {
  const isLoading = catalogStatus === "loading" && templates.length === 0;
  const { t } = useI18n();
  const [reduceMotion, setReduceMotion] = useState(false);
  const [selectedKineticId, setSelectedKineticId] = useState<string | null>(null);
  const selectedClipIds = useUIStore((state) => state.selectedClipIds);
  const clips = useTimelineStore((state) => state.clips);
  const captionClips = useMemo(
    () =>
      clips.filter(
        (clip): clip is TextClip =>
          clip.kind === "text" && (clip as TextClip).textRole === "caption",
      ),
    [clips],
  );
  const selectedCaptionClips = captionClips.filter((clip) =>
    selectedClipIds.includes(clip.id),
  );
  const selectedMediaIds = useMemo(
    () =>
      new Set(
        clips
          .filter(
            (clip) =>
              selectedClipIds.includes(clip.id) &&
              (clip.kind === "video" || clip.kind === "audio"),
          )
          .map((clip) => clip.id),
      ),
    [clips, selectedClipIds],
  );
  const mediaScopedCaptionClips = captionClips.filter(
    (clip) => clip.linkedClipId && selectedMediaIds.has(clip.linkedClipId),
  );
  const hasKineticTarget =
    selectedCaptionClips.length > 0 || mediaScopedCaptionClips.length > 0;

  const handleApplyKinetic = useCallback(
    (style: KineticCaptionStyle) => {
      if (selectedKineticId === style.id) {
        setSelectedKineticId(null);
        onKineticStyleApplied(null);
        return;
      }
      const effective = applyReduceMotionToCaptionStyle(style, reduceMotion);
      const timeline = useTimelineStore.getState();
      const project = useProjectStore.getState().project;
      const selectedIds = new Set(useUIStore.getState().selectedClipIds);
      const captionClips = timeline.clips.filter(
        (clip): clip is TextClip =>
          clip.kind === "text" && (clip as TextClip).textRole === "caption",
      );
      const selectedCaptionClips = captionClips.filter((clip) =>
        selectedIds.has(clip.id),
      );
      const selectedMediaIds = new Set(
        timeline.clips
          .filter(
            (clip) =>
              selectedIds.has(clip.id) &&
              (clip.kind === "video" || clip.kind === "audio"),
          )
          .map((clip) => clip.id),
      );
      const mediaScopedCaptionClips = captionClips.filter(
        (clip) => clip.linkedClipId && selectedMediaIds.has(clip.linkedClipId),
      );
      const clipsToStyle =
        selectedCaptionClips.length > 0
          ? selectedCaptionClips
          : mediaScopedCaptionClips;
      const captionTrack = timeline.captionTracks.find((track) =>
        clipsToStyle.some((clip) =>
          [clip.captionCueId, ...(clip.captionCueIds ?? [])].some(
            (cueId) => cueId && track.cues.some((cue) => cue.id === cueId),
          ),
        ),
      );
      if (!captionTrack || clipsToStyle.length === 0) return;

      const clipByCueId = new Map(
        clipsToStyle.flatMap((clip) =>
          [clip.captionCueId, ...(clip.captionCueIds ?? [])]
            .filter((cueId): cueId is string => Boolean(cueId))
            .map((cueId) => [cueId, clip] as const),
        ),
      );
      const selectedCueIds = captionTrack.cues
        .filter((cue) => clipByCueId.has(cue.id))
        .map((cue) => cue.id);
      if (selectedCueIds.length === 0) return;

      const runs: string[][] = [];
      for (const cueId of selectedCueIds) {
        const sourceIndex = captionTrack.cues.findIndex((cue) => cue.id === cueId);
        const current = runs[runs.length - 1];
        const previousIndex = current
          ? captionTrack.cues.findIndex((cue) => cue.id === current[current.length - 1])
          : -2;
        if (!current || sourceIndex !== previousIndex + 1) runs.push([cueId]);
        else current.push(cueId);
      }

      const history = useHistoryStore.getState();
      const updatedTrack = { ...captionTrack };
      const groupRuns = runs.map((cueIds) => {
        const run = createKineticCaptionRun(
          updatedTrack,
          cueIds,
          effective,
          project?.canvasWidth ?? 1920,
          project?.canvasHeight ?? 1080,
          project?.frameRate ?? 30,
        );
        Object.assign(updatedTrack, run.track);
        return run;
      });
      const newProjections = groupRuns.map((run) => {
        const firstClip = clipByCueId.get(run.cueIds[0]);
        if (!firstClip) throw new Error("Caption projection is missing for a selected cue.");
        const duration = ticksToGroupDurationSeconds(run.startTicks, run.endTicks);
        const projection = createTextClip({
          trackId: firstClip.trackId,
          startTime: run.startTicks / 1_000_000,
          duration,
          text: run.text,
          canvasWidth: project?.canvasWidth ?? 1920,
          canvasHeight: project?.canvasHeight ?? 1080,
          fontFamily: effective.fontFamily,
          fontSize: firstClip.fontSize,
          fontWeight: firstClip.fontWeight,
          color: firstClip.color,
          position: "bottom",
          textRole: "caption",
        });
        projection.linkedClipId = firstClip.linkedClipId;
        projection.captionGroupId = run.group.id;
        projection.captionCueIds = run.cueIds;
        projection.wordTiming = { ...effective.wordTiming, enabled: true };
        projection.templateId = run.templateSnapshot.metadata.id;
        projection.templateSnapshot = run.templateSnapshot;
        projection.resolvedChoreography = run.group.resolvedChoreography;
        projection.kineticOverrides = run.group.kineticOverrides;
        return projection;
      });

      const replacedClipIds = new Set(clipsToStyle.map((clip) => clip.id));
      history.beginTransaction("Apply Kinetic Caption Style");
      try {
        history.execute(new UpdateCaptionTrackCommand(captionTrack, updatedTrack, "Apply Kinetic Caption Style"));
        for (const clipId of replacedClipIds) history.execute(new DeleteClipCommand(clipId));
        for (const projection of newProjections) history.execute(new AddClipCommand(projection));
        history.commitTransaction();
        useUIStore.setState({ selectedClipIds: newProjections.map((projection) => projection.id) });
        setSelectedKineticId(style.id);
        onKineticStyleApplied(style.id);
      } catch (error) {
        history.rollbackTransaction();
        throw error;
      }
    },
    [onKineticStyleApplied, reduceMotion, selectedKineticId],
  );

  return (
    <div className="space-y-1.5">
      {collection === "kinetic" && (
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-text-primary">
            {t("captions.stylePicker.kineticTitle", {
              count: String(KINETIC_CAPTION_PACK.length),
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
          {!hasKineticTarget && (
            <p className="rounded-md border border-border-subtle bg-background/50 px-2.5 py-2 text-[11px] text-text-muted">
              {t("captions.stylePicker.selectCaptionClips")}
            </p>
          )}
          <div className="grid grid-cols-3 gap-1.5">
            {KINETIC_CAPTION_PACK.map((style) => {
              const active = selectedKineticId === style.id;
              return (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => handleApplyKinetic(style)}
                  disabled={!hasKineticTarget}
                  aria-pressed={active}
                  title={`${style.inMotion} → ${style.activeWordMotion} → ${style.outMotion}`}
                  className={`group relative flex aspect-square cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-1 text-left shadow-md transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                    active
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
                      {style.name === "Editorial Key-Word Hit"
                        ? "KEY WORD HIT"
                        : style.name === "Sliding Highlight"
                          ? "SLIDING HIGHLIGHT"
                          : "KINETIC CAPTION"}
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
                      {active ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
