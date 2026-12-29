import React, { useMemo } from "react";
import { Sparkles } from "lucide-react";
import { FilterIcon } from "@/components/ui/icons";
import type { Clip } from "@/types";
import { VIDEO_EFFECT_PARAM_BOUNDS } from "@/features/video-effects/paramBounds";
import {
  clampPackParams,
  resolvePackParamLabel,
  type EffectPackManifestV1,
} from "@/features/video-effects/effectPack";
import { PropertySection } from "../../primitives/PropertySection";
import { SliderTrack } from "../../primitives/SliderTrack";
import { NumericControl } from "../../primitives/NumericControl";
import { EffectUnavailablePlaceholder } from "@/components/ui/EffectUnavailablePlaceholder";
import {
  isEffectUnavailable,
  isFilterUnavailable,
} from "@/lib/catalog/catalogAvailability";

interface TimelineEffectSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: any) => void;
}

export function getEffectIntensityPercent(
  intensity: unknown,
  fallback = 0.8,
): number {
  const raw =
    typeof intensity === "number" && Number.isFinite(intensity)
      ? intensity
      : fallback;
  const normalized = raw > 1 ? raw / 100 : raw;
  return Math.round(Math.min(1, Math.max(0, normalized)) * 100);
}

export const TimelineEffectSection: React.FC<TimelineEffectSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const kind = selectedClip.kind;
  const isFilterClip = kind === "filter";
  const title = isFilterClip ? "Filter Settings" : "Effect Settings";
  const subtitle = isFilterClip
    ? "Timeline Filter"
    : kind === "body-effect"
      ? "Body Effect"
      : "Video Effect";
  const Icon = isFilterClip ? FilterIcon : Sparkles;
  const intensityPercent = useMemo(
    () => getEffectIntensityPercent((selectedClip as any).intensity),
    [selectedClip],
  );
  const packManifest = (selectedClip as any).packManifest as
    | EffectPackManifestV1
    | undefined;
  const renderer = String(
    (selectedClip as any).renderer || selectedClip.mediaId || "",
  );
  const paramBounds =
    !isFilterClip && !packManifest
      ? VIDEO_EFFECT_PARAM_BOUNDS[renderer]
      : undefined;
  const currentParams: Record<string, any> =
    ((selectedClip as any).params as Record<string, any>) || {};
  const effectIdForCheck = String(
    (selectedClip as any).effectId || renderer || selectedClip.id,
  );
  const unavailable = isFilterClip
    ? isFilterUnavailable({ id: effectIdForCheck })
    : isEffectUnavailable({
        id: effectIdForCheck,
        effectId: effectIdForCheck,
        renderer,
        type: isFilterClip ? "filter" : "effect",
      });

  return (
    <PropertySection
      title={title}
      icon={<Icon className="w-3.5 h-3.5 text-accent-soft" />}
    >
      <div className="space-y-3">
        {unavailable && (
          <EffectUnavailablePlaceholder effectId={effectIdForCheck} />
        )}
        <div className="flex items-center justify-between bg-surface-elevated border border-border-default rounded-lg p-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-text-primary truncate">
              {selectedClip.name || subtitle}
            </p>
            <p className="text-[10px] text-text-muted mt-0.5">{subtitle}</p>
          </div>
        </div>

        {/* Compact inline intensity control */}
        <div className="flex items-center gap-2.5">
          <span className="text-[10px] text-text-muted select-none shrink-0 min-w-[52px]">
            Intensity
          </span>
          <SliderTrack
            value={intensityPercent}
            min={0}
            max={100}
            step={1}
            onChange={(val) => handleUpdate("intensity", val / 100)}
          />
          <NumericControl
            value={intensityPercent}
            onChange={(val) => handleUpdate("intensity", val / 100)}
            step={1}
            suffix="%"
            ariaLabel="Effect Intensity"
            min={0}
            max={100}
            inputPosition="text-right"
          />
        </div>

        {packManifest &&
          packManifest.params.map((spec) => {
            if (spec.type !== "float" && spec.type !== "int") return null;
            const min = typeof spec.min === "number" ? spec.min : 0;
            const max = typeof spec.max === "number" ? spec.max : 1;
            const step =
              typeof spec.step === "number"
                ? spec.step
                : spec.type === "int"
                  ? 1
                  : 0.01;
            const rawVal =
              typeof currentParams[spec.id] === "number"
                ? currentParams[spec.id]
                : typeof spec.default === "number"
                  ? spec.default
                  : min;
            const label = resolvePackParamLabel(packManifest, spec);
            return (
              <div key={spec.id} className="flex items-center gap-2.5">
                <span className="text-[10px] text-text-muted select-none shrink-0 min-w-[72px] truncate">
                  {label}
                </span>
                <SliderTrack
                  value={rawVal}
                  min={min}
                  max={max}
                  step={step}
                  onChange={(val) =>
                    handleUpdate(
                      "params",
                      clampPackParams(packManifest, {
                        ...currentParams,
                        [spec.id]: val,
                      }),
                    )
                  }
                />
                <NumericControl
                  value={rawVal}
                  onChange={(val) =>
                    handleUpdate(
                      "params",
                      clampPackParams(packManifest, {
                        ...currentParams,
                        [spec.id]: val,
                      }),
                    )
                  }
                  step={step}
                  suffix={spec.unit}
                  ariaLabel={label}
                  min={min}
                  max={max}
                  inputPosition="text-right"
                />
              </div>
            );
          })}

        {paramBounds &&
          Object.entries(paramBounds)
            .filter(([key]) => key !== "intensity")
            .map(([key, bound]) => {
              if (bound.type !== "number") return null;
              const rawVal =
                typeof currentParams[key] === "number"
                  ? currentParams[key]
                  : bound.min;
              const step = bound.max <= 2 ? 0.01 : 1;
              return (
                <div key={key} className="flex items-center gap-2.5">
                  <span className="text-[10px] text-text-muted select-none shrink-0 min-w-[72px] truncate">
                    {key}
                  </span>
                  <SliderTrack
                    value={rawVal}
                    min={bound.min}
                    max={bound.max}
                    step={step}
                    onChange={(val) =>
                      handleUpdate("params", { ...currentParams, [key]: val })
                    }
                  />
                  <NumericControl
                    value={rawVal}
                    onChange={(val) =>
                      handleUpdate("params", { ...currentParams, [key]: val })
                    }
                    step={step}
                    ariaLabel={key}
                    min={bound.min}
                    max={bound.max}
                    inputPosition="text-right"
                  />
                </div>
              );
            })}
      </div>
    </PropertySection>
  );
};
