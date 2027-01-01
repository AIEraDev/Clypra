import React, { useState } from "react";
import { CustomSelect } from "@/components/ui/primitives/CustomSelect";
import { Contrast, RotateCcw, Type } from "lucide-react";
import { ClypraColorPicker } from "@clypra/ui-color-picker";
import { PropertySlider } from "@/components/editor/properties/primitives/PropertySlider";
import { BUNDLED_FONT_FAMILIES } from "@/core/fonts/bundledFontAssets";
import type { CaptionTypographyProps } from "./types";
import { useI18n } from "@/i18n";
import { preloadCaptionFont } from "@/core/fonts/captionFontPreload";

/**
 * Section C — Custom typography designer.
 *
 * Fine-tunes the selected published style's font, color, stroke, shadow, and
 * background. Receives the full typography state from the hook and reports
 * changes back via `onStyleChange` as a partial patch — the hook merges the
 * patch and broadcasts the resulting TextClip patch to the timeline.
 */
export const CaptionTypography: React.FC<CaptionTypographyProps> = ({
  previewText,
  fontFamily,
  fontSize,
  fontWeight,
  uppercase,
  fillColor,
  hasStroke,
  strokeColor,
  strokeWidth,
  hasShadow,
  shadowColor,
  shadowBlur,
  shadowOffsetY,
  hasBackground,
  backgroundColor,
  backgroundPadding,
  backgroundRadius,
  align,
  onStyleChange,
  onReset,
}) => {
  const { t } = useI18n();
  const [showPreviewBackground, setShowPreviewBackground] = useState(true);
  const previewStyle: React.CSSProperties = {
    fontFamily,
    fontSize: `${Math.min(30, Math.max(16, Math.round(fontSize * 0.7)))}px`,
    fontWeight,
    color: fillColor,
    textTransform: uppercase ? "uppercase" : "none",
    textAlign: align,
    WebkitTextStroke: hasStroke ? `${strokeWidth}px ${strokeColor}` : undefined,
    paintOrder: "stroke fill",
    textShadow: hasShadow
      ? `0 ${shadowOffsetY}px ${shadowBlur}px ${shadowColor}`
      : undefined,
    backgroundColor: hasBackground ? backgroundColor : "transparent",
    borderRadius: hasBackground ? `${backgroundRadius}px` : undefined,
    padding: hasBackground ? `${backgroundPadding}px` : undefined,
    maxWidth: "100%",
    overflowWrap: "anywhere",
    lineHeight: 1.1,
  };

  return (
    <div className="space-y-1.5 p-2 rounded-sm">
      <div className="space-y-2.5">
        <div className="sticky top-0 z-20 -mx-2 -mt-1">
          <section
            aria-label={t("captions.design.livePreview")}
            data-testid="caption-typography-live-preview"
            className={`relative flex aspect-auto w-full items-center justify-center overflow-hidden rounded-xl border border-border-default p-[9%] shadow-inner ${
              showPreviewBackground
                ? "bg-[#10141b]"
                : "bg-[linear-gradient(45deg,#252a32_25%,transparent_25%),linear-gradient(-45deg,#252a32_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#252a32_75%),linear-gradient(-45deg,transparent_75%,#252a32_75%)] bg-[length:20px_20px] bg-[position:0_0,0_10px,10px_-10px,-10px_0px] bg-[#15191f]"
            }`}
          >
            <span className="rounded-full border border-accent-primary/30 bg-accent-primary/10 px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-accent-primary absolute top-1 left-1">
              {t("captions.design.livePreview")}
            </span>

            <button
              type="button"
              data-testid="caption-preview-background-toggle"
              aria-label={t(
                showPreviewBackground
                  ? "captions.design.hidePreviewBackground"
                  : "captions.design.showPreviewBackground",
              )}
              aria-pressed={showPreviewBackground}
              title={t(
                showPreviewBackground
                  ? "captions.design.hidePreviewBackground"
                  : "captions.design.showPreviewBackground",
              )}
              onClick={() => setShowPreviewBackground((visible) => !visible)}
              className="absolute top-1 right-1 z-20 flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-black/45 text-white/80 shadow-sm backdrop-blur-sm transition-colors hover:border-white/30 hover:bg-black/65 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
            >
              <Contrast className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            {/* <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_42%,rgba(59,82,104,0.32),transparent_64%),linear-gradient(145deg,rgba(255,255,255,0.035),transparent_45%,rgba(0,0,0,0.28))]"
            /> */}

            {/* <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-[8%] rounded-lg border border-white/10"
            /> */}

            <span
              className="relative z-10 block w-full max-w-full text-center"
              style={previewStyle}
            >
              {previewText?.trim() || t("captions.design.previewSample")}
            </span>
          </section>
        </div>

        {/* Font family + size */}
        <div className="grid grid-cols-1 gap-2">
          <div className="flex flex-col gap-1">
            <label className="text-[9px] uppercase font-semibold text-text-muted/60">
              Font Family
            </label>
            <CustomSelect
              size="xs"
              aria-label="Font Family"
              value={fontFamily}
              options={BUNDLED_FONT_FAMILIES.map((f) => ({
                value: f,
                label: f,
                style: { fontFamily: f },
              }))}
              onChange={(val) => {
                preloadCaptionFont({ family: val, weight: fontWeight, style: "normal" });
                onStyleChange({ fontFamily: val });
              }}
            />
          </div>

          <div className="flex flex-col justify-end">
            <PropertySlider
              label="Font Size"
              min={18}
              max={64}
              step={1}
              value={fontSize}
              suffix="px"
              onChange={(sz) => onStyleChange({ fontSize: sz })}
            />
          </div>
        </div>

        {/* Fill color + uppercase toggle */}
        <div className="grid grid-cols-1 gap-2">
          <div className="flex items-center justify-between p-1.5 bg-background/50 rounded-md border border-border-default">
            <span className="text-[10px] font-semibold text-text-secondary">
              Text Fill
            </span>
            <ClypraColorPicker
              value={fillColor}
              onChange={(c: string) => onStyleChange({ fillColor: c })}
              format="hex"
              availableModes={["solid", "wheel"]}
              showAlpha={true}
              size="sm"
              triggerClassName="min-w-0 h-6 rounded-md shrink-0 bg-surface-raised border-border/60 hover:border-border"
              popoverClassName="z-[100]"
            />
          </div>

          <button
            onClick={() => onStyleChange({ uppercase: !uppercase })}
            className={`flex items-center justify-center gap-1.5 p-1.5 rounded-md border text-[11px] font-semibold transition-all cursor-pointer ${
              uppercase
                ? "bg-accent/15 border-accent-primary/40 text-accent-primary"
                : "bg-background/50 border-border-default text-text-muted hover:text-text-primary"
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            UPPERCASE
          </button>
        </div>

        {/* Outline stroke */}
        <div className="flex flex-col gap-1 p-2 bg-background/40 rounded-md border border-border-subtle">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={hasStroke}
                onChange={(e) =>
                  onStyleChange({
                    hasStroke: e.target.checked,
                    ...(e.target.checked ? {} : {}),
                  })
                }
                className="accent-accent"
              />
              Outline Stroke
            </label>
            {hasStroke && (
              <ClypraColorPicker
                value={strokeColor}
                onChange={(c: string) => onStyleChange({ strokeColor: c })}
                format="hex"
                availableModes={["solid", "wheel"]}
                showAlpha={true}
                size="sm"
                triggerClassName="min-w-0 shrink-0 bg-surface-raised border-border/60 hover:border-border"
                popoverClassName="z-[100]"
              />
            )}
          </div>
          {hasStroke && (
            <div className="pt-1.5 border-t border-border-subtle">
              <PropertySlider
                label="Stroke Width"
                min={1}
                max={8}
                step={1}
                value={strokeWidth}
                suffix="px"
                compact={true}
                onChange={(w) => onStyleChange({ strokeWidth: w })}
              />
            </div>
          )}
        </div>

        {/* Background box / pill */}
        <div className="flex flex-col gap-1 p-2 bg-background/40 rounded-md border border-border-subtle">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-text-primary cursor-pointer">
              <input
                type="checkbox"
                checked={hasBackground}
                onChange={(e) =>
                  onStyleChange({ hasBackground: e.target.checked })
                }
                className="accent-accent"
              />
              Background Box / Pill
            </label>
            {hasBackground && (
              <ClypraColorPicker
                value={backgroundColor}
                onChange={(c: string) => onStyleChange({ backgroundColor: c })}
                format="hex"
                availableModes={["solid", "wheel"]}
                showAlpha={true}
                size="sm"
                triggerClassName="min-w-0 shrink-0 bg-surface-raised border-border/60 hover:border-border"
                popoverClassName="z-[100]"
              />
            )}
          </div>
        </div>

        {/* Reset */}
        <button
          onClick={onReset}
          className="flex items-center justify-center gap-1.5 p-1 text-[10px] text-text-muted hover:text-text-primary transition-colors cursor-pointer"
        >
          <RotateCcw className="w-2 h-2" />
          Reset Typography Defaults
        </button>
      </div>
    </div>
  );
};
