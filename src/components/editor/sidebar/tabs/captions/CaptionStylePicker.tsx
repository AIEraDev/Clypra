import React from "react";
import { AlertCircle, Check, Plus, RefreshCw } from "lucide-react";
import { resolveCaptionPreview } from "@/features/subtitles/captionStyles";
import {
  KINETIC_CAPTION_PRESETS,
  CAPTION_HIGHLIGHT_PRESETS,
  CAPTION_REVEAL_PRESETS,
  CAPTION_EMPHASIS_PRESETS,
} from "@/features/subtitles/kineticCaptions";
import type { CaptionStylePickerProps } from "./types";
import { useI18n } from "@/i18n";
import { applySelectedCaptionMotion } from "./applySelectedCaptionMotion";
import { preloadCaptionFont } from "@/core/fonts/captionFontPreload";
import { CaptionPresetMotionPreview } from "./CaptionPresetMotionPreview";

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
  isApplyingTemplate,
  onApplyTemplate,
  onKineticStyleApplied,
}) => {
  const isLoading = catalogStatus === "loading" && templates.length === 0;
  const { t } = useI18n();
  return (
    <div className="space-y-1.5">
      {(collection === "kinetic" || collection === "highlight" || collection === "reveal" || collection === "emphasis") && (
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-text-primary">
            {collection === "highlight" ? t("captions.tabs.highlight") : collection === "reveal" ? t("captions.tabs.reveal") : collection === "emphasis" ? t("captions.tabs.emphasis") : t("captions.stylePicker.kineticTitle", {
              count: String(KINETIC_CAPTION_PRESETS.length),
            })}
          </h2>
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
                onPointerEnter={() => preview.fontFamily && preloadCaptionFont({
                  family: preview.fontFamily, weight: preview.fontWeight || 700, style: "normal",
                })}
                onFocus={() => preview.fontFamily && preloadCaptionFont({
                  family: preview.fontFamily, weight: preview.fontWeight || 700, style: "normal",
                })}
                onClick={() => {
                  if (selected) {
                    onApplyTemplate(null);
                  } else {
                    onApplyTemplate(template);
                  }
                }}
                disabled={isApplyingTemplate}
                aria-pressed={selected}
                className={`group relative flex aspect-[1.5] cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-1 text-left shadow-md transition-all disabled:cursor-wait disabled:opacity-60 ${
                  selected
                    ? "border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/40"
                    : "border-border-default/70 bg-surface-raised/40 hover:border-accent-primary/50 hover:bg-surface-hover"
                }`}
              >
                <span className="flex min-h-0 flex-1 items-center justify-center overflow-hidden px-1 text-center transition-transform duration-200 group-hover:scale-[1.04]">
                  <span
                    className="max-w-full whitespace-nowrap rounded px-2 py-1 text-[clamp(11px,1.15vw,15px)] leading-tight"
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
                    Stay sharp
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

      {(collection === "kinetic" || collection === "highlight" || collection === "reveal" || collection === "emphasis") && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-3 gap-1.5">
            {(collection === "highlight" ? CAPTION_HIGHLIGHT_PRESETS : collection === "reveal" ? CAPTION_REVEAL_PRESETS : collection === "emphasis" ? CAPTION_EMPHASIS_PRESETS : KINETIC_CAPTION_PRESETS).map((style) => {
              const active = selectedKineticId === style.id;

              return (
                <button
                  key={style.id}
                  type="button"
                  onPointerEnter={() => preloadCaptionFont({ family: style.fontFamily, weight: style.wordTiming.active?.fontWeight ?? 700, style: "normal" })}
                  onFocus={() => preloadCaptionFont({ family: style.fontFamily, weight: style.wordTiming.active?.fontWeight ?? 700, style: "normal" })}
                  onClick={() => {
                    const nextId = active ? null : style.id;
                    onKineticStyleApplied(nextId);
                    if (nextId) applySelectedCaptionMotion(style, reduceMotion);
                  }}
                  aria-pressed={active}
                  className={`group relative flex aspect-[1.5] cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-1 text-left shadow-md transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                    active
                      ? "border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/40 text-white"
                      : "border-border-default/70 bg-surface-raised/40 text-text-secondary hover:border-accent-primary/50 hover:bg-surface-hover hover:text-text-primary"
                  }`}
                >
                  <span className="flex min-h-0 flex-1 items-center justify-center overflow-hidden px-1 text-center">
                    <CaptionPresetMotionPreview style={style} collection={collection} reduceMotion={reduceMotion} />
                  </span>
                  <span className="flex w-full items-center justify-between gap-1 px-0.5">
                    <span className="min-w-0 truncate text-[9px] font-medium text-text-muted transition-colors group-hover:text-text-primary">
                      {style.labelKey ? t(style.labelKey) : style.mode === "word-highlight" ? t("captions.highlight.word") : style.name}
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
