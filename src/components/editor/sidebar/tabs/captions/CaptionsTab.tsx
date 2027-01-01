import React, { useEffect, useState } from "react";
import type { TabProps } from "../../types";
import { useCaptionsTab } from "./useCaptionsTab";
import { CaptionStylePicker } from "./CaptionStylePicker";
import { CaptionGeneratePanel } from "./CaptionGeneratePanel";
import { useI18n } from "@/i18n";
import { SubTabPills } from "@/components/editor/sidebar/SubTabPills";
import { loadCustomCaptionStyles, subscribeCustomCaptionStyles, type CustomCaptionStyle } from "@/features/subtitles/customCaptionStyles";

/** Select a caption look and generate captions. Edit individual captions in Properties. */
export const CaptionsTab: React.FC<TabProps> = () => {
  const ctx = useCaptionsTab();
  const { t } = useI18n();
  const [section, setSection] = useState<"plain" | "kinetic" | "highlight" | "reveal" | "emphasis">("plain");
  const [kineticId, setKineticId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [revealId, setRevealId] = useState<string | null>(null);
  const [emphasisId, setEmphasisId] = useState<string | null>(null);
  const [reduceMotion, setReduceMotion] = useState(() =>
    typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true);
  const [designs, setDesigns] = useState<CustomCaptionStyle[]>([]);
  const [designId, setDesignId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void loadCustomCaptionStyles().then((items) => { if (active && current === request) setDesigns(items); });
    };
    refresh();
    const unsubscribe = subscribeCustomCaptionStyles(refresh);
    return () => { active = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!preference) return;
    const update = () => setReduceMotion(preference.matches);
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);

  const tabs = [
    { value: "plain", label: t("captions.tabs.plain") },
    { value: "kinetic", label: t("captions.stylePicker.kineticTab") },
    { value: "highlight", label: t("captions.tabs.highlight") },
    { value: "reveal", label: t("captions.tabs.reveal") },
    { value: "emphasis", label: t("captions.tabs.emphasis") },
  ] as const;
  const motionId = section === "highlight" ? highlightId : section === "reveal" ? revealId :
    section === "emphasis" ? emphasisId : kineticId;
  const hasTemplate = ctx.captionTemplates.some((template) => template.id === ctx.selectedTemplateId);

  return <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
    <div className="flex shrink-0 items-center border-b border-border/30 px-2 py-1">
      <SubTabPills value={section} onChange={setSection} ariaLabel={t("captions.tabs.ariaLabel")} items={tabs} />
    </div>
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-1 scrollbar-thin">
      <CaptionStylePicker
        key={section}
        collection={section === "plain" ? "catalog" : section}
        templates={ctx.captionTemplates}
        catalogStatus={ctx.captionCatalogStatus}
        catalogError={ctx.captionCatalogError}
        selectedTemplateId={ctx.selectedTemplateId}
        selectedKineticId={motionId}
        reduceKineticMotion={reduceMotion}
        isApplyingTemplate={ctx.isApplyingTemplate}
        onApplyTemplate={(template) => {
          setDesignId(null);
          if (!template) { ctx.handleClearCaptionTemplateSelection(); return Promise.resolve(); }
          return ctx.handleApplyCaptionTemplate(template);
        }}
        onKineticStyleApplied={section === "highlight" ? setHighlightId : section === "reveal" ? setRevealId :
          section === "emphasis" ? setEmphasisId : setKineticId}
      />
      {section === "plain" && designs.length > 0 && <section className="space-y-2 px-2">
        <h3 className="text-sm font-semibold text-text-primary">{t("captions.design.savedTitle")}</h3>
        <div className="grid grid-cols-3 gap-2">
          {designs.map((design) => <button key={design.id} type="button" aria-pressed={designId === design.id}
            className={`flex min-w-0 flex-col overflow-hidden rounded-xl border p-2 text-left text-xs ${designId === design.id ? "border-accent-primary bg-accent-primary/20" : "border-border-default"}`}
            onClick={() => {
              if (designId === design.id) { setDesignId(null); return; }
              ctx.handleClearCaptionTemplateSelection();
              ctx.handleTypographyChange(design.typography);
              setDesignId(design.id);
            }}>
            <span className="flex aspect-square w-full items-center justify-center rounded-md bg-background">
              <span className="px-1 font-bold" style={{ fontFamily: design.typography.fontFamily,
                color: design.typography.fillColor, backgroundColor: design.typography.hasBackground ? design.typography.backgroundColor : undefined,
                borderRadius: design.typography.backgroundRadius }}>Aa</span>
            </span>
            <span className="mt-1 w-full truncate">{design.name}</span>
          </button>)}
        </div>
      </section>}
      <CaptionGeneratePanel
        mode={section === "plain" ? "standard" : "kinetic"}
        selectedModel={ctx.selectedModel}
        captionLanguage={ctx.captionSettings.language || "auto"}
        isModelDownloaded={ctx.isModelDownloaded}
        hasSelectedTemplate={section === "plain" ? hasTemplate || !!designId : !!motionId}
        hasSelectedMediaClips={ctx.selectedMediaClips.length > 0}
        pacingPreset={section === "plain" ? "phrase" : "kinetic"}
        pacingOptions={[]}
        onGenerate={(progress, job) => section === "plain"
          ? ctx.handleAutoGenerate(progress, job, "phrase", !!designId)
          : ctx.handleAutoGenerate(progress, job, "kinetic", false, motionId, reduceMotion)}
        onPacingChange={() => undefined}
        onOpenSettings={ctx.toggleSettingsModal}
      />
    </div>
  </div>;
};
