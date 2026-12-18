import React, { useCallback } from "react";
import { Shuffle, Sliders } from "lucide-react";
import { TrashIcon } from "@/components/ui/icons";
import type {
  TransitionTimelineItem,
  TransitionType,
  TransitionEasing,
} from "@/types";
import { useI18n } from "@/i18n";
import { PropertySection } from "../../primitives/PropertySection";
import { SliderTrack } from "../../primitives/SliderTrack";
import { NumericControl } from "../../primitives/NumericControl";
import { PropertySelect } from "../../primitives/PropertySelect";

interface TransitionSectionProps {
  selectedTransition: TransitionTimelineItem;
  updateTransition: (
    id: string,
    updates: Partial<TransitionTimelineItem>,
  ) => void;
  removeTransition: (id: string) => void;
  clearSelection: () => void;
}

const TRANSITION_TYPE_OPTIONS = [
  { value: "fade", label: "Fade" },
  { value: "dissolve", label: "Dissolve" },
];

const EASING_OPTIONS = [
  { value: "linear", label: "Linear" },
  { value: "easeInOut", label: "Ease In / Out" },
];

export const TransitionSection: React.FC<TransitionSectionProps> = ({
  selectedTransition,
  updateTransition,
  removeTransition,
  clearSelection,
}) => {
  const { t } = useI18n();
  const handleTypeChange = useCallback(
    (val: string) => {
      updateTransition(selectedTransition.id, { type: val as TransitionType });
    },
    [selectedTransition.id, updateTransition],
  );

  const handleEasingChange = useCallback(
    (val: string) => {
      updateTransition(selectedTransition.id, {
        easing: val as TransitionEasing,
      });
    },
    [selectedTransition.id, updateTransition],
  );

  const handleDurationChange = useCallback(
    (val: number) => {
      const currentStart = selectedTransition.placement.startTime;
      const currentDuration = selectedTransition.placement.duration;
      const cutTime = currentStart + currentDuration / 2; // Midpoint

      // Calculate new start time based on new duration centered on cut
      const nextStart = cutTime - val / 2;

      updateTransition(selectedTransition.id, {
        placement: {
          ...selectedTransition.placement,
          startTime: nextStart,
          duration: val,
        },
      });
    },
    [selectedTransition, updateTransition],
  );

  const handleDelete = useCallback(() => {
    removeTransition(selectedTransition.id);
    clearSelection();
  }, [selectedTransition.id, removeTransition, clearSelection]);

  return (
    <div className="space-y-3">
      <PropertySection
        title={t("properties.transition.title")}
        icon={<Shuffle className="w-3.5 h-3.5" />}
      >
        <div className="space-y-3">
          {/* Transition Type */}
          <PropertySelect
            label={t("properties.transition.type")}
            value={selectedTransition.type}
            options={TRANSITION_TYPE_OPTIONS}
            onChange={handleTypeChange}
          />

          {/* Easing */}
          <PropertySelect
            label={t("properties.transition.easing")}
            value={selectedTransition.easing}
            options={EASING_OPTIONS}
            onChange={handleEasingChange}
          />

          {/* Duration */}
          <div className="space-y-1">
            <span className="text-[11px] text-text-primary select-none block">
              {t("properties.transition.duration")}
            </span>
            <div className="flex items-center gap-2">
              <SliderTrack
                value={selectedTransition.placement.duration}
                min={0.1}
                max={2.0}
                step={0.1}
                onChange={handleDurationChange}
              />
              <NumericControl
                value={selectedTransition.placement.duration}
                onChange={handleDurationChange}
                step={0.1}
                suffix="s"
                ariaLabel={t("properties.transition.ariaDuration")}
                min={0.1}
                max={2.0}
                inputPosition="text-right"
              />
            </div>
          </div>
        </div>
      </PropertySection>

      {/* Delete Transition Action */}
      <div className="pt-2">
        <button
          onClick={handleDelete}
          className="w-full flex items-center justify-center gap-2 py-2 text-xs font-semibold bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 hover:border-red-500/30 text-red-400 rounded-lg transition-all active:scale-[0.98] cursor-pointer"
        >
          <TrashIcon className="w-3.5 h-3.5" />
          {t("properties.transition.remove")}
        </button>
      </div>
    </div>
  );
};
