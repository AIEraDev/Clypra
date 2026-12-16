import React from "react";
import { SlidersHorizontal } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import type { AspectRatio } from "@/types";

interface PresetStripProps {
  onSelectPreset: (ratio: AspectRatio) => void;
  onOpenCustom: () => void;
}

export const PresetStrip: React.FC<PresetStripProps> = ({
  onSelectPreset,
  onOpenCustom,
}) => {
  const { t } = useI18n();

  const presets: {
    ratio: AspectRatio;
    nameKey: string;
    descKey: string;
    tag: string;
    title: string;
    featured?: boolean;
  }[] = [
    {
      ratio: "16:9",
      nameKey: "launch.preset.widescreenName",
      descKey: "launch.preset.widescreenDesc",
      tag: "16:9",
      title: "YouTube • Desktop • 1920×1080",
      featured: true,
    },
    {
      ratio: "9:16",
      nameKey: "launch.preset.verticalName",
      descKey: "launch.preset.verticalDesc",
      tag: "9:16",
      title: "Reels • TikTok • Shorts • 1080×1920",
    },
    {
      ratio: "1:1",
      nameKey: "launch.preset.squareName",
      descKey: "launch.preset.squareDesc",
      tag: "1:1",
      title: "Social Feed • Square • 1080×1080",
    },
    {
      ratio: "21:9",
      nameKey: "launch.preset.ultrawideName",
      descKey: "launch.preset.ultrawideDesc",
      tag: "21:9",
      title: "Cinematic • Anamorphic • 2560×1080",
    },
  ];

  return (
    <section aria-labelledby="presets-heading" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h1
          id="presets-heading"
          className="text-lg font-semibold text-text-primary tracking-tight"
        >
          {t("launch.presetsHeading")}
        </h1>
        <span className="text-xs font-medium text-text-muted">
          {t("launch.presetsSubheading")}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {presets.map((preset) => (
          <button
            key={preset.ratio}
            type="button"
            onClick={() => onSelectPreset(preset.ratio)}
            title={preset.title}
            className={`group rounded-lg p-3 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent border ${
              preset.featured
                ? "bg-surface-elevated border-accent/70 hover:border-accent"
                : "bg-surface-panel border-border-default hover:bg-surface-elevated hover:border-border-strong"
            }`}
          >
            <div className="flex items-center justify-between mb-1">
              <span className="text-[14px] font-semibold text-text-primary group-hover:text-accent transition-colors">
                {t(preset.nameKey)}
              </span>
              <span
                className={`text-[11px] font-medium tabular-nums ${
                  preset.featured ? "text-accent" : "text-text-muted"
                }`}
              >
                {preset.tag}
              </span>
            </div>
            <p className="text-[12px] text-text-muted truncate">
              {t(preset.descKey)}
            </p>
          </button>
        ))}

        {/* Custom Preset Tile */}
        <button
          type="button"
          onClick={onOpenCustom}
          className="group rounded-lg bg-surface-panel/60 border border-dashed border-border-default p-3 text-left hover:bg-surface-elevated hover:border-border-strong transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent flex flex-col justify-center"
        >
          <div className="flex items-center gap-1.5 mb-1">
            <SlidersHorizontal
              className="w-3.5 h-3.5 text-text-muted group-hover:text-text-primary transition-colors"
              aria-hidden="true"
            />
            <span className="text-[14px] font-semibold text-text-primary">
              {t("launch.preset.customName")}
            </span>
          </div>
          <p className="text-[12px] text-text-muted truncate">
            {t("launch.preset.customDesc")}
          </p>
        </button>
      </div>
    </section>
  );
};
