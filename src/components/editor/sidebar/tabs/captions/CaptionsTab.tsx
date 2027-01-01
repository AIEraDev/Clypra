import React, { useEffect, useState } from "react";
import type { TabProps } from "../../types";
import { useCaptionsTab } from "./useCaptionsTab";
import { CaptionStylePicker } from "./CaptionStylePicker";
import { CaptionGeneratePanel } from "./CaptionGeneratePanel";
import { CaptionTypography } from "./CaptionTypography";
// Cues UI is temporarily hidden.
// import { CaptionToolbar } from "./CaptionToolbar";
// import { CaptionCueList } from "./CaptionCueList";
import { CustomCaptionStyles } from "./CustomCaptionStyles";
import { useI18n } from "@/i18n";
import { SubTabPills } from "@/components/editor/sidebar/SubTabPills";
import { Button } from "@/components/ui/Button";
import { loadCustomCaptionStyles, type CustomCaptionStyle } from "@/features/subtitles/customCaptionStyles";

/**
 * CaptionsTab — thin orchestrator.
 *
 * Calls `useCaptionsTab` for all shared state and handlers, then composes the
 * section sub-components. No caption mutations live here beyond wiring props.
 */
export const CaptionsTab: React.FC<TabProps> = () => {
  const ctx = useCaptionsTab();
  const { t } = useI18n();

  const [activeSection, setActiveSection] = useState<
    "styles" | "kinetic" | "design"
  >("styles");
  const [isCustomCaptionStyleSelected, setIsCustomCaptionStyleSelected] =
    useState(false);
  const [selectedKineticPresetId, setSelectedKineticPresetId] = useState<string | null>(null);
  const [reduceKineticMotion, setReduceKineticMotion] = useState(false);
  const [savedDesigns, setSavedDesigns] = useState<CustomCaptionStyle[]>([]);
  const [selectedDesignId, setSelectedDesignId] = useState<string | null>(null);

  useEffect(() => {
    if (activeSection !== "styles") return;
    let active = true;
    void loadCustomCaptionStyles().then((designs) => {
      if (active) setSavedDesigns(designs);
    });
    return () => { active = false; };
  }, [activeSection]);

  const tabs = [
    { id: "styles", label: t("captions.tabs.styles") },
    { id: "kinetic", label: t("captions.stylePicker.kineticTab") },
    { id: "design", label: t("captions.tabs.design") },
    // { id: "cues", label: t("captions.tabs.cues") },
  ] as const;
  const hasSelectedTemplate =
    !!ctx.selectedTemplateId &&
    ctx.captionTemplates.some(
      (template) => template.id === ctx.selectedTemplateId,
    );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-background overflow-hidden">
      <div className="shrink-0 flex items-center px-2 py-1 border-b border-border/30">
        <SubTabPills
          value={activeSection}
          onChange={setActiveSection}
          ariaLabel={t("captions.tabs.ariaLabel")}
          items={tabs.map((tab) => ({ value: tab.id, label: tab.label }))}
        />
      </div>

      <div
        className="flex-1 min-h-0 overflow-y-auto scrollbar-thin"
      >
        {(activeSection === "styles" || activeSection === "kinetic") && (
          <div className="space-y-2 p-1">
            <CaptionStylePicker
              collection={activeSection === "kinetic" ? "kinetic" : "catalog"}
              templates={ctx.captionTemplates}
              catalogStatus={ctx.captionCatalogStatus}
              catalogError={ctx.captionCatalogError}
              selectedTemplateId={ctx.selectedTemplateId}
              selectedKineticId={selectedKineticPresetId}
              reduceKineticMotion={reduceKineticMotion}
              onReduceKineticMotionChange={setReduceKineticMotion}
              isApplyingTemplate={ctx.isApplyingTemplate}
              onApplyTemplate={(template) => {
                if (!template) {
                  ctx.handleClearCaptionTemplateSelection();
                  return Promise.resolve();
                }
                setSelectedDesignId(null);
                setIsCustomCaptionStyleSelected(false);
                return ctx.handleApplyCaptionTemplate(template);
              }}
              onKineticStyleApplied={setSelectedKineticPresetId}
            />
            {activeSection === "styles" && savedDesigns.length > 0 && (
              <section className="space-y-2 px-2">
                <h3 className="text-sm font-semibold text-text-primary">{t("captions.design.savedTitle")}</h3>
                <div className="grid grid-cols-3 gap-2">
                  {savedDesigns.map((design) => (
                    <button
                      key={design.id}
                      type="button"
                      aria-pressed={selectedDesignId === design.id}
                      className={`flex min-w-0 flex-col overflow-hidden rounded-xl border p-2 text-left text-xs ${selectedDesignId === design.id ? "border-accent-primary bg-accent-primary/20 text-text-primary" : "border-border-default text-text-muted"}`}
                      onClick={() => {
                        if (selectedDesignId === design.id) {
                          setSelectedDesignId(null);
                          return;
                        }
                        ctx.handleClearCaptionTemplateSelection();
                        ctx.handleTypographyChange(design.typography);
                        setSelectedDesignId(design.id);
                        setIsCustomCaptionStyleSelected(true);
                      }}
                    >
                      <span className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-md bg-background">
                        <span
                          className="max-w-full truncate px-1 font-bold"
                          style={{
                            fontFamily: design.typography.fontFamily,
                            color: design.typography.fillColor,
                            backgroundColor: design.typography.hasBackground ? design.typography.backgroundColor : undefined,
                            borderRadius: design.typography.backgroundRadius,
                            textTransform: design.typography.uppercase ? "uppercase" : undefined,
                          }}
                        >Aa</span>
                      </span>
                      <span className="mt-1 w-full truncate">{design.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            {activeSection === "styles" && (
              <CaptionGeneratePanel
                mode="standard"
                selectedModel={ctx.selectedModel}
                captionLanguage={ctx.captionSettings.language || "auto"}
                isModelDownloaded={ctx.isModelDownloaded}
                hasSelectedTemplate={hasSelectedTemplate || !!selectedDesignId}
                hasSelectedMediaClips={ctx.selectedMediaClips.length > 0}
                pacingPreset="phrase"
                pacingOptions={[]}
                onGenerate={(progressSetter, activeJobIdSetter) =>
                  ctx.handleAutoGenerate(
                    progressSetter,
                    activeJobIdSetter,
                    "phrase",
                    !!selectedDesignId,
                  )
                }
                onPacingChange={() => undefined}
                onOpenSettings={ctx.toggleSettingsModal}
              />
            )}
            {activeSection === "kinetic" && (
              <>
                <CaptionGeneratePanel
                  mode="kinetic"
                  selectedModel={ctx.selectedModel}
                  captionLanguage={ctx.captionSettings.language || "auto"}
                  isModelDownloaded={ctx.isModelDownloaded}
                  hasSelectedTemplate={!!selectedKineticPresetId}
                  hasSelectedMediaClips={ctx.selectedMediaClips.length > 0}
                  pacingPreset="kinetic"
                  pacingOptions={[]}
                  onGenerate={(progressSetter, activeJobIdSetter) =>
                    ctx.handleAutoGenerate(
                      progressSetter,
                      activeJobIdSetter,
                      "kinetic",
                      false,
                      selectedKineticPresetId,
                      reduceKineticMotion,
                    )
                  }
                  onPacingChange={() => undefined}
                  onOpenSettings={ctx.toggleSettingsModal}
                />

                <section className="space-y-2 rounded-lg border border-border-default bg-surface-raised/40 p-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-text-primary">
                      {t("captions.director.title")}
                    </h3>
                    <select
                      aria-label={t("captions.director.intensity")}
                      value={ctx.directorIntensity}
                      onChange={(event) =>
                        ctx.setDirectorIntensity(
                          event.target.value as "subtle" | "balanced" | "heavy",
                        )
                      }
                      className="rounded border border-border-default bg-surface-elevated px-2 py-1 text-[11px] text-text-primary"
                    >
                      <option value="subtle">{t("captions.director.subtle")}</option>
                      <option value="balanced">{t("captions.director.balanced")}</option>
                      <option value="heavy">{t("captions.director.heavy")}</option>
                    </select>
                  </div>
                  <Button
                    type="button"
                    onClick={ctx.handleRunDirector}
                    variant="secondary"
                    size="sm"
                    className="w-full border border-accent-primary/50 text-accent-primary hover:bg-accent-primary/10"
                  >
                    {t("captions.director.suggest")}
                  </Button>
                  {ctx.directorMessage && (
                    <p role="status" className="text-[11px] text-text-muted">
                      {ctx.directorMessage}
                    </p>
                  )}
                  {ctx.directorProposals.length > 0 && (
                    <>
                      <div className="space-y-1">
                        {ctx.directorProposals.map((proposal) => (
                          <div
                            key={proposal.id}
                            className="flex items-center justify-between rounded border border-border-subtle px-2 py-1.5 text-[11px]"
                          >
                            <span className="min-w-0 truncate text-text-primary">
                              {proposal.text}
                            </span>
                            <span className="ml-2 shrink-0 text-text-muted">
                              {proposal.score.toFixed(3)}
                              {proposal.hero ? " · Hero" : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                      <Button
                        type="button"
                        onClick={() =>
                          ctx.handleAcceptDirectorProposals(
                            ctx.directorProposals,
                            selectedKineticPresetId ?? undefined,
                          )
                        }
                        variant="secondary"
                        size="sm"
                        className="w-full border border-accent-primary/50 text-accent-primary"
                      >
                        {t("captions.director.acceptAll")}
                      </Button>
                    </>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        {activeSection === "design" && (
          <div className="space-y-3 p-2">
            <CustomCaptionStyles
              typography={ctx.typography}
              onApply={(style) => {
                setSelectedDesignId(null);
                ctx.handleClearCaptionTemplateSelection();
                setIsCustomCaptionStyleSelected(true);
                ctx.handleTypographyChange(style);
              }}
              onSaved={() => setIsCustomCaptionStyleSelected(true)}
            >
              <CaptionTypography
                {...ctx.typography}
                previewText={ctx.selectedCaptionText}
                onStyleChange={(patch) => {
                  setSelectedDesignId(null);
                  ctx.handleClearCaptionTemplateSelection();
                  setIsCustomCaptionStyleSelected(true);
                  ctx.handleTypographyChange(patch);
                }}
                onReset={() => {
                  setIsCustomCaptionStyleSelected(false);
                  ctx.handleResetToDefault();
                }}
              />
            </CustomCaptionStyles>
            <CaptionGeneratePanel
              mode="standard"
              selectedModel={ctx.selectedModel}
              captionLanguage={ctx.captionSettings.language || "auto"}
              isModelDownloaded={ctx.isModelDownloaded}
              hasSelectedTemplate
              hasSelectedMediaClips={ctx.selectedMediaClips.length > 0}
              pacingPreset="phrase"
              pacingOptions={[]}
              onGenerate={(progressSetter, activeJobIdSetter) =>
                ctx.handleAutoGenerate(progressSetter, activeJobIdSetter, "phrase", true)
              }
              onPacingChange={() => undefined}
              onOpenSettings={ctx.toggleSettingsModal}
            />
          </div>
        )}

        {/* Cues UI is temporarily hidden.
        {activeSection === "cues" && (
          <>
            <div className="shrink-0 space-y-2 p-2">
              <CaptionToolbar
                canImport={
                  (isCustomCaptionStyleSelected ||
                    !!ctx.selectedTemplateId) &&
                  ctx.selectedMediaClips.length > 0
                }
                canExport={
                  ctx.cues.length > 0 || ctx.timelineCaptionClips.length > 0
                }
                errorMsg={ctx.errorMsg}
                onExportSrt={() => ctx.handleExport("srt")}
                onFileChange={ctx.handleFileChange}
                onAddCue={ctx.handleAddManualCaption}
              />
            </div>
            <CaptionCueList
              cues={ctx.cues}
              canvasWidth={ctx.canvasWidth}
              canvasHeight={ctx.canvasHeight}
              onCueTextChange={ctx.handleCueTextChange}
              onCueDelete={ctx.handleCueDelete}
              onSeek={ctx.seek}
            />
          </>
        )}
        */}
      </div>
    </div>
  );
};
