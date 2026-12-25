import React, { useState } from "react";
import { useI18n } from "@/i18n";
import { useTimelineStore } from "@/store/timelineStore";
import { wouldCreateParentCycle } from "@/features/motion-graphics/parenting";
import type { Clip, TrackMatteMode } from "@/types";

interface MotionGraphicsLinksSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: unknown) => void;
}

const MATTE_MODES: TrackMatteMode[] = [
  "alpha",
  "alpha-inverted",
  "luma",
  "luma-inverted",
];

export const MotionGraphicsLinksSection: React.FC<MotionGraphicsLinksSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const clips = useTimelineStore((s) => s.clips);

  const candidates = clips.filter((c) => {
    if (c.id === selectedClip.id) return false;
    const kind = c.kind || (c as { type?: string }).type;
    return kind !== "audio";
  });

  const parentValue = selectedClip.parentClipId ?? "";
  const matteSource = selectedClip.trackMatte?.sourceClipId ?? "";
  const matteMode: TrackMatteMode = selectedClip.trackMatte?.mode ?? "alpha";

  const handleParentChange = (nextParentId: string) => {
    if (!nextParentId) {
      handleUpdate("parentClipId", null);
      return;
    }
    if (wouldCreateParentCycle(clips, selectedClip.id, nextParentId)) {
      return;
    }
    handleUpdate("parentClipId", nextParentId);
  };

  const handleMatteSourceChange = (sourceClipId: string) => {
    if (!sourceClipId) {
      handleUpdate("trackMatte", undefined);
      return;
    }
    handleUpdate("trackMatte", {
      version: 1,
      sourceClipId,
      mode: matteMode,
    });
  };

  const handleMatteModeChange = (mode: TrackMatteMode) => {
    if (!matteSource) return;
    handleUpdate("trackMatte", {
      version: 1,
      sourceClipId: matteSource,
      mode,
    });
  };

  return (
    <div className="border-t border-border-default px-3 py-2 space-y-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between text-[11px] font-semibold text-text-secondary hover:text-text-primary cursor-pointer"
      >
        <span>{t("properties.motionLinks.title")}</span>
        <span className="text-[10px]">{open ? "−" : "+"}</span>
      </button>

      {open && (
        <div className="space-y-2.5 pt-1">
          {/* D2 Parenting */}
          <div className="space-y-1">
            <label
              htmlFor="clip-parent-select"
              className="text-[11px] text-text-secondary block"
            >
              {t("properties.motionLinks.parent")}
            </label>
            <select
              id="clip-parent-select"
              value={parentValue}
              onChange={(e) => handleParentChange(e.target.value)}
              className="w-full px-2 py-1 text-[11px] rounded border border-border-default bg-surface-input text-text-primary"
            >
              <option value="">{t("properties.motionLinks.none")}</option>
              {candidates.map((clip) => {
                const blocked = wouldCreateParentCycle(
                  clips,
                  selectedClip.id,
                  clip.id,
                );
                return (
                  <option key={clip.id} value={clip.id} disabled={blocked}>
                    {clip.name || clip.id}
                  </option>
                );
              })}
            </select>
          </div>

          {/* D4 Track Matte */}
          <div className="space-y-1">
            <label
              htmlFor="clip-matte-source"
              className="text-[11px] text-text-secondary block"
            >
              {t("properties.motionLinks.trackMatte")}
            </label>
            <select
              id="clip-matte-source"
              value={matteSource}
              onChange={(e) => handleMatteSourceChange(e.target.value)}
              className="w-full px-2 py-1 text-[11px] rounded border border-border-default bg-surface-input text-text-primary"
            >
              <option value="">{t("properties.motionLinks.none")}</option>
              {candidates.map((clip) => (
                <option key={clip.id} value={clip.id}>
                  {clip.name || clip.id}
                </option>
              ))}
            </select>

            {matteSource && (
              <div className="grid grid-cols-2 gap-1 pt-1">
                {MATTE_MODES.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleMatteModeChange(mode)}
                    className={`px-2 py-0.5 text-[10px] rounded border transition-colors cursor-pointer ${
                      matteMode === mode
                        ? "bg-accent/15 border-accent text-text-primary font-semibold"
                        : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    {t(`properties.motionLinks.matte.${mode}`)}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
