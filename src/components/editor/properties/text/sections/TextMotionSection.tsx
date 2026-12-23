import React, { useCallback, useState } from "react";
import { RotateCcw } from "lucide-react";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";
import type { CinematicMotionConfig, TextClip } from "@/types";
import { resolveCinematicMotion } from "@/lib/text/cinematicMotion";
import { useI18n } from "@/i18n";
import { PropertySelect } from "../../primitives/PropertySelect";
import { PropertySlider } from "../../primitives/PropertySlider";

interface TextMotionSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
}

const EASING_VALUES = ["linear", "ease-in", "ease-out", "ease-in-out"] as const;

export const TextMotionSection: React.FC<TextMotionSectionProps> = ({
  textClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(true);
  const motion = resolveCinematicMotion(textClip.cinematicMotion);

  const updateMotion = useCallback(
    (patch: Partial<CinematicMotionConfig>) => {
      handleUpdate("cinematicMotion", { ...motion, ...patch });
    },
    [handleUpdate, motion],
  );

  const updateFinishingDuration = useCallback(
    (
      key: "revealWipe" | "animatedTracking" | "underlineDrawOn",
      duration: number,
    ) => {
      const finishing = textClip.textFinishing;
      if (!finishing?.[key]) return;
      handleUpdate("textFinishing", {
        ...finishing,
        [key]: { ...finishing[key], duration },
      });
    },
    [handleUpdate, textClip.textFinishing],
  );

  const resetMotion = useCallback(() => {
    handleUpdate("cinematicMotion", undefined);
  }, [handleUpdate]);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setIsExpanded((value) => !value)}
          className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
        >
          <span>{t("properties.text.cinematicMotion")}</span>
          {isExpanded ? (
            <ChevronUpIcon aria-hidden="true" className="w-3.5 h-3.5 text-text-muted" />
          ) : (
            <ChevronDownIcon aria-hidden="true" className="w-3.5 h-3.5 text-text-muted" />
          )}
        </button>
        {textClip.cinematicMotion && (
          <button
            type="button"
            onClick={resetMotion}
            title={t("properties.text.resetCinematicMotion")}
            aria-label={t("properties.text.resetCinematicMotion")}
            className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isExpanded && (
        <div className="space-y-2.5">
          <PropertySlider
            label={t("properties.text.motionSpeed")}
            value={motion.speed}
            min={0.25}
            max={4}
            step={0.05}
            suffix="×"
            decimals={2}
            onChange={(value) => updateMotion({ speed: value })}
          />
          <PropertySelect
            label={t("properties.text.motionEasing")}
            value={motion.easing}
            options={EASING_VALUES.map((value) => ({
              value,
              label: t(`properties.text.easing.${value}`),
            }))}
            onChange={(value) => updateMotion({ easing: value as typeof motion.easing })}
          />
          <PropertySlider
            label={t("properties.text.wordTransition")}
            value={motion.wordTransitionDuration}
            min={0}
            max={0.5}
            step={0.01}
            suffix="s"
            decimals={2}
            onChange={(value) => updateMotion({ wordTransitionDuration: value })}
          />
          {textClip.textFinishing?.revealWipe && (
            <PropertySlider
              label={t("properties.text.revealDuration")}
              value={textClip.textFinishing.revealWipe.duration}
              min={0.1}
              max={Math.max(0.1, textClip.duration)}
              step={0.05}
              suffix="s"
              decimals={2}
              onChange={(value) => updateFinishingDuration("revealWipe", value)}
            />
          )}
          {textClip.textFinishing?.animatedTracking && (
            <PropertySlider
              label={t("properties.text.trackingDuration")}
              value={textClip.textFinishing.animatedTracking.duration}
              min={0.1}
              max={Math.max(0.1, textClip.duration)}
              step={0.05}
              suffix="s"
              decimals={2}
              onChange={(value) => updateFinishingDuration("animatedTracking", value)}
            />
          )}
          {textClip.textFinishing?.underlineDrawOn?.enabled && (
            <PropertySlider
              label={t("properties.text.underlineDuration")}
              value={textClip.textFinishing.underlineDrawOn.duration}
              min={0.1}
              max={Math.max(0.1, textClip.duration)}
              step={0.05}
              suffix="s"
              decimals={2}
              onChange={(value) => updateFinishingDuration("underlineDrawOn", value)}
            />
          )}
        </div>
      )}
    </div>
  );
};
