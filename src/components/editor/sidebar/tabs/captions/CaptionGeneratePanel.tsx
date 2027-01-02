import React, { useCallback } from "react";
import { SpinnerIcon, SettingsIcon } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import { useI18n } from "@/i18n";
import { toast } from "@/lib/toast";
import { useCaptionGenerationStore } from "@/store/captionGenerationStore";
import type { CaptionPacingPreset } from "@/features/subtitles/segmentation";
import type { CaptionGeneratePanelProps } from "./types";
/**
 * Section B: Model status, pacing preset selector, and the auto-generate CTA.
 *
 * Owns `isGenerating`, `generationProgress`, `isDownloadingModel`, and the
 * active job ID ref locally (they are only relevant to this panel's visual
 * state). The generation logic itself lives in `useCaptionsTab` and is
 * invoked via the `onGenerate` callback.
 */
export const CaptionGeneratePanel: React.FC<CaptionGeneratePanelProps> = ({
  mode,
  selectedModel,
  captionLanguage,
  isModelDownloaded,
  hasSelectedTemplate,
  hasSelectedMediaClips,
  pacingPreset,
  pacingOptions = ["standard", "kinetic", "phrase", "word"],
  onGenerate,
  onPacingChange,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const {
    status: generationStatus,
    generationProgress,
    beginGeneration,
    setGenerationProgress,
    setActiveJobId,
    finishGeneration,
    cancelActiveJob,
  } = useCaptionGenerationStore();
  const isGenerating =
    generationStatus === "running" || generationStatus === "cancelling";
  const handleCancelGeneration = useCallback(async () => {
    // The panel owns the current job ID (the hook's handleAutoGenerate drives
    // it via the activeJobIdSetter passed into onGenerate). Cancel the
    // in-flight job, then reset our visual state.
    try {
      await cancelActiveJob();
    } catch {
      toast.error(t("common.status.failed"));
    }
  }, [cancelActiveJob, t]);
  const handleGenerate = async () => {
    beginGeneration(t("captions.generator.generating"));
    try {
      await onGenerate(setGenerationProgress, setActiveJobId);
    } finally {
      finishGeneration();
    }
  };
  const disabledReason = !isModelDownloaded
    ? selectedModel
      ? t("captions.generate.reasonModelMissing", { model: selectedModel })
      : t("captions.generate.reasonNoActiveModel")
    : !hasSelectedMediaClips
      ? t("captions.generate.reasonSelectClip")
      : !hasSelectedTemplate
        ? t(mode === "kinetic" ? "captions.generate.reasonSelectKineticStyle" : "captions.generate.reasonSelectStyle")
        : null;
  const isButtonDisabled = isGenerating || Boolean(disabledReason);
  const modelLabel = selectedModel
    ? isModelDownloaded
      ? `${selectedModel} (${captionLanguage})`
      : t("captions.generate.modelUnavailable")
    : t("captions.generate.noActiveModel");

  return (
    <div className="space-y-1.5 p-2 rounded-md bg-surface-raised/40 border border-border-subtle">
      {/* Header */}
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-text-muted/70 flex items-center gap-1.5">
          {modelLabel}
        </span>
        <Button
          type="button"
          onClick={onOpenSettings}
          title={t("captions.settings")}
          aria-label={t("captions.settings")}
          variant="ghost"
          size="sm"
          className="h-auto px-1 text-[11px] text-accent hover:underline"
        >
          <SettingsIcon className="w-3 h-3" />
          {t("captions.generate.manageModel")}
        </Button>
      </div>
      {/* Pacing preset selector */}
      {pacingOptions.length > 0 && (
        <div className="flex flex-col gap-1">
          <label className="text-[10px] font-semibold uppercase text-text-muted/60">
            Pacing & Chunking
          </label>
          <div
            className={`grid gap-1 text-[11px] ${pacingOptions.length === 1 ? "grid-cols-1" : pacingOptions.length === 2 ? "grid-cols-2" : pacingOptions.length === 3 ? "grid-cols-3" : "grid-cols-4"}`}
          >
            {(
              [
                {
                  value: "standard" as CaptionPacingPreset,
                  label: "Standard",
                  title:
                    "Standard 1-2 line broadcast subtitles (38 chars/line)",
                },
                {
                  value: "kinetic" as CaptionPacingPreset,
                  label: "Kinetic",
                  title: "Shorts/Reels punchy word-pop (1-3 words/clip)",
                },
                {
                  value: "phrase" as CaptionPacingPreset,
                  label: "Phrase",
                  title: "Balanced phrase chunks (5-8 words/clip)",
                },
                {
                  value: "word" as CaptionPacingPreset,
                  label: "Word",
                  title: "Single word at a time (1 word/clip)",
                },
              ] as const
            )
              .filter(({ value }) => pacingOptions.includes(value))
              .map(({ value, label, title }) => (
                <button
                  key={value}
                  onClick={() => onPacingChange(value)}
                  className={`rounded-sm border py-1 font-semibold transition-all cursor-pointer hover:bg-accent-primary/40 ${pacingPreset === value ? "border-accent-primary bg-accent-primary/20" : "text-text-muted hover:text-text-primary"}`}
                  title={title}
                >
                  {label}
                </button>
              ))}
          </div>
        </div>
      )}
      {/* Generate and cancel share the same action row. */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            onClick={handleGenerate}
            disabled={isButtonDisabled}
            title={disabledReason ?? undefined}
            variant="secondary"
            size="sm"
            aria-busy={isGenerating}
            className="h-9 min-w-0 flex-1 border border-accent-primary bg-accent-primary/20 text-xs font-bold hover:bg-accent-primary/30 cursor-pointer disabled:cursor-not-allowed"
          >
            {isGenerating && <SpinnerIcon className="w-3.5 h-3.5 shrink-0 animate-spin" />}
            {isGenerating
              ? <span className="truncate" role="status">{generationProgress || t("captions.generator.generating")}</span>
              : mode === "kinetic"
                ? t("captions.generate.kineticAction")
                : t("captions.generate.captionAction")}
          </Button>
          {isGenerating && (
            <Button type="button" onClick={handleCancelGeneration} disabled={generationStatus === "cancelling"}
              variant="secondary" size="sm" className="h-9 shrink-0 px-2 text-xs font-semibold">
              {t("common.actions.cancel")}
            </Button>
          )}
        </div>
        {!isGenerating && disabledReason && (
          <p className="text-[10px] text-text-muted" role="status">
            {disabledReason}
          </p>
        )}
      </div>
    </div>
  );
};
