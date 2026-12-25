/**
 * ClipMaskSection.tsx
 *
 * Shared geometric SDF mask inspector used by VideoStyleSection,
 * ImageStyleSection, and VideoAdjustTab. Writes `clip.mask`, which is
 * evaluated onto `EvaluatedMediaLayer.mask` and rendered directly inside
 * the native WGSL multi-track blend shader (zero extra texture pass).
 */

import React from "react";
import type { Clip, ClipMaskConfig, ClipMaskShape } from "@/types";
import { useI18n } from "@/i18n";

interface ClipMaskSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: ClipMaskConfig | undefined) => void;
}

const DEFAULT_MASK: ClipMaskConfig = {
  shape: "none",
  size: 0.75,
  feather: 0.05,
  invert: false,
};

const MASK_SHAPES: readonly ClipMaskShape[] = ["none", "rect", "circle", "split"];

export const ClipMaskSection: React.FC<ClipMaskSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const mask: ClipMaskConfig = {
    ...DEFAULT_MASK,
    ...(selectedClip.mask ?? {}),
  };
  const isActive = mask.shape !== "none";

  const shapeLabel = (shape: ClipMaskShape): string => {
    switch (shape) {
      case "none":
        return t("properties.mask.none");
      case "rect":
        return t("properties.mask.rect");
      case "circle":
        return t("properties.mask.circle");
      case "split":
        return t("properties.mask.split");
    }
  };

  const updateMask = (patch: Partial<ClipMaskConfig>) => {
    const next: ClipMaskConfig = { ...mask, ...patch };
    if (next.shape === "none") {
      handleUpdate("mask", undefined);
      return;
    }
    handleUpdate("mask", next);
  };

  return (
    <div className="p-2 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-text-secondary">
          {t("properties.mask.shape")}
        </span>
        {isActive && (
          <button
            type="button"
            onClick={() => handleUpdate("mask", undefined)}
            className="text-[11px] text-text-muted hover:text-text-primary cursor-pointer"
          >
            {t("properties.mask.reset")}
          </button>
        )}
      </div>

      <div className="grid grid-cols-4 gap-1">
        {MASK_SHAPES.map((shape) => {
          const selected = mask.shape === shape;
          return (
            <button
              key={shape}
              type="button"
              onClick={() => updateMask({ shape })}
              aria-pressed={selected}
              className={`py-1.5 px-1 rounded border text-[11px] transition-colors cursor-pointer ${
                selected
                  ? "bg-accent-primary/20 border-accent-primary text-text-primary font-medium"
                  : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              }`}
            >
              {shapeLabel(shape)}
            </button>
          );
        })}
      </div>

      {isActive && (
        <div className="space-y-3 pt-1">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="clip-mask-size"
                className="text-text-secondary"
              >
                {t("properties.mask.size")}
              </label>
              <span className="text-text-muted tabular-nums">
                {Math.round(mask.size * 100)}%
              </span>
            </div>
            <input
              id="clip-mask-size"
              type="range"
              min={5}
              max={100}
              step={1}
              value={Math.round(mask.size * 100)}
              onChange={(e) =>
                updateMask({ size: Number(e.target.value) / 100 })
              }
              className="w-full accent-accent-primary cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="clip-mask-feather"
                className="text-text-secondary"
              >
                {t("properties.mask.feather")}
              </label>
              <span className="text-text-muted tabular-nums">
                {Math.round(mask.feather * 200)}%
              </span>
            </div>
            <input
              id="clip-mask-feather"
              type="range"
              min={0}
              max={50}
              step={1}
              value={Math.round(mask.feather * 100)}
              onChange={(e) =>
                updateMask({ feather: Number(e.target.value) / 100 })
              }
              className="w-full accent-accent-primary cursor-pointer"
            />
          </div>

          <label className="flex items-center justify-between text-xs text-text-secondary cursor-pointer select-none">
            <span>{t("properties.mask.invert")}</span>
            <input
              type="checkbox"
              checked={Boolean(mask.invert)}
              onChange={(e) => updateMask({ invert: e.target.checked })}
              className="accent-accent-primary cursor-pointer"
            />
          </label>
        </div>
      )}
    </div>
  );
};
