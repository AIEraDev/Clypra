import React from "react";
import { RotateCcw, Type } from "lucide-react";
import { ClypraColorPicker } from "@clypra/ui-color-picker";
import { PropertySlider } from "@/components/editor/properties/primitives/PropertySlider";
import { FONT_OPTIONS } from "./useCaptionsTab";
import type { CaptionTypographyProps } from "./types";

/**
 * Section C — Custom typography designer.
 *
 * Fine-tunes the selected published style's font, color, stroke, shadow, and
 * background. Receives the full typography state from the hook and reports
 * changes back via `onStyleChange` as a partial patch — the hook merges the
 * patch and broadcasts the resulting TextClip patch to the timeline.
 */
export const CaptionTypography: React.FC<CaptionTypographyProps> = ({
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
  verticalPosition,
  align,
  onStyleChange,
  onReset,
}) => {
  return (
    <div className="space-y-1.5 p-2 rounded-md bg-surface-raised/40 border border-border-subtle">
      {/* Header */}
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-text-muted/70 flex items-center gap-1.5">
          Customize selected style
        </span>
      </div>

      <div className="space-y-2.5 pt-1">
        {/* Font family + size */}
        <div className="grid grid-cols-1 gap-2">
          <div className="flex flex-col gap-1">
            <label className="text-[9px] uppercase font-semibold text-text-muted/60">
              Font Family
            </label>
            <select
              value={fontFamily}
              onChange={(e) => onStyleChange({ fontFamily: e.target.value })}
              className="h-7 px-2 bg-background border border-border-default rounded-md text-xs text-text-primary outline-none"
            >
              {FONT_OPTIONS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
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
