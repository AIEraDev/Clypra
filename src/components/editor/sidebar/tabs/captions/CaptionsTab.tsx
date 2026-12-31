import React, { useState } from "react";
import type { CaptionPacingPreset } from "@/features/subtitles/segmentation";
import type { TabProps } from "../../types";
import { useCaptionsTab } from "./useCaptionsTab";
import { CaptionStylePicker } from "./CaptionStylePicker";
import { CaptionGeneratePanel } from "./CaptionGeneratePanel";
import { CaptionTypography } from "./CaptionTypography";
import { CaptionToolbar } from "./CaptionToolbar";
import { CaptionCueList } from "./CaptionCueList";
import { useI18n } from "@/i18n";

/**
 * CaptionsTab — thin orchestrator.
 *
 * Calls `useCaptionsTab` for all shared state and handlers, then composes the
 * five section sub-components. No logic lives here beyond wiring props.
 */
export const CaptionsTab: React.FC<TabProps> = () => {
  const ctx = useCaptionsTab();
  const { t } = useI18n();

  // Pacing preset is scoped here (between the tab and the generate panel) so
  // the hook's handleAutoGenerate can read it at call time.
  const [pacingPreset, setPacingPreset] =
    useState<CaptionPacingPreset>("standard");

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-background overflow-hidden">
      {/* ── Scrollable controls area ── */}
      <div className="flex flex-col gap-3 p-2 overflow-y-auto scrollbar-thin">
        {/* Section A — Style picker */}
        <CaptionStylePicker
          templates={ctx.captionTemplates}
          catalogStatus={ctx.captionCatalogStatus}
          catalogError={ctx.captionCatalogError}
          selectedTemplateId={ctx.selectedTemplateId}
          isApplyingTemplate={ctx.isApplyingTemplate}
          onApplyTemplate={ctx.handleApplyCaptionTemplate}
          onRefresh={ctx.loadCaptionTemplates}
        />

        <section className="rounded-lg border border-border-default bg-surface-raised/40 p-2 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-text-primary">{t("captions.director.title")}</h3>
            <select
              aria-label={t("captions.director.intensity")}
              value={ctx.directorIntensity}
              onChange={(event) => ctx.setDirectorIntensity(event.target.value as "subtle" | "balanced" | "heavy")}
              className="rounded border border-border-default bg-surface-elevated px-2 py-1 text-[11px] text-text-primary"
            >
              <option value="subtle">{t("captions.director.subtle")}</option>
              <option value="balanced">{t("captions.director.balanced")}</option>
              <option value="heavy">{t("captions.director.heavy")}</option>
            </select>
          </div>
          <button
            type="button"
            onClick={ctx.handleRunDirector}
            className="w-full rounded-md bg-accent-primary px-3 py-1.5 text-xs font-semibold text-white"
          >
            {t("captions.director.suggest")}
          </button>
          {ctx.directorMessage && <p className="text-[11px] text-text-muted">{ctx.directorMessage}</p>}
          {ctx.directorProposals.length > 0 && (
            <>
              <div className="space-y-1">
                {ctx.directorProposals.map((proposal) => (
                  <div key={proposal.id} className="flex items-center justify-between rounded border border-border-subtle px-2 py-1.5 text-[11px]">
                    <span className="min-w-0 truncate text-text-primary">{proposal.text}</span>
                    <span className="ml-2 shrink-0 text-text-muted">{proposal.score.toFixed(3)}{proposal.hero ? " · Hero" : ""}</span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => ctx.handleAcceptDirectorProposals(ctx.directorProposals)}
                className="w-full rounded-md border border-accent-primary px-3 py-1.5 text-xs font-semibold text-accent-primary"
              >
                {t("captions.director.acceptAll")}
              </button>
            </>
          )}
        </section>

        {/* Section B — Generate panel */}
        <CaptionGeneratePanel
          selectedModel={ctx.selectedModel}
          captionLanguage={ctx.captionSettings.language || "auto"}
          isModelDownloaded={ctx.isModelDownloaded}
          modelProgressBytes={
            ctx.captionSettings.models[ctx.selectedModel]?.progressBytes ?? 0
          }
          modelTotalBytes={
            ctx.captionSettings.models[ctx.selectedModel]?.totalBytes ?? 0
          }
          hasSelectedTemplate={
            !!ctx.selectedTemplateId &&
            ctx.captionTemplates.some((t) => t.id === ctx.selectedTemplateId)
          }
          hasSelectedMediaClips={ctx.selectedMediaClips.length > 0}
          pacingPreset={pacingPreset}
          onGenerate={(progressSetter, activeJobIdSetter) =>
            ctx.handleAutoGenerate(
              progressSetter,
              activeJobIdSetter,
              pacingPreset,
            )
          }
          onDownloadModel={() => ctx.handleDownloadModel()}
          onPacingChange={setPacingPreset}
          onOpenSettings={ctx.toggleSettingsModal}
        />

        {/* Section C — Typography customizer */}
        <CaptionTypography
          {...ctx.typography}
          onStyleChange={ctx.handleTypographyChange}
          onReset={ctx.handleResetToDefault}
        />

        {/* Section D — Toolbar (import / export / add cue + error) */}
        <CaptionToolbar
          canImport={
            !!ctx.selectedTemplateId && ctx.selectedMediaClips.length > 0
          }
          canExport={ctx.cues.length > 0 || ctx.timelineCaptionClips.length > 0}
          errorMsg={ctx.errorMsg}
          onExportSrt={() => ctx.handleExport("srt")}
          onFileChange={ctx.handleFileChange}
          onAddCue={ctx.handleAddManualCaption}
        />
      </div>

      {/* Section E — Cue list */}
      <CaptionCueList
        cues={ctx.cues}
        canvasWidth={ctx.canvasWidth}
        canvasHeight={ctx.canvasHeight}
        onCueTextChange={ctx.handleCueTextChange}
        onCueDelete={ctx.handleCueDelete}
        onSeek={ctx.seek}
      />
    </div>
  );
};
