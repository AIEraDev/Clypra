import React, { useState } from "react";
import type { CaptionPacingPreset } from "@/features/subtitles/segmentation";
import type { TabProps } from "../../types";
import { useCaptionsTab } from "./useCaptionsTab";
import { CaptionStylePicker } from "./CaptionStylePicker";
import { CaptionGeneratePanel } from "./CaptionGeneratePanel";
import { CaptionTypography } from "./CaptionTypography";
import { CaptionToolbar } from "./CaptionToolbar";
import { CaptionCueList } from "./CaptionCueList";

/**
 * CaptionsTab — thin orchestrator.
 *
 * Calls `useCaptionsTab` for all shared state and handlers, then composes the
 * five section sub-components. No logic lives here beyond wiring props.
 */
export const CaptionsTab: React.FC<TabProps> = () => {
  const ctx = useCaptionsTab();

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
