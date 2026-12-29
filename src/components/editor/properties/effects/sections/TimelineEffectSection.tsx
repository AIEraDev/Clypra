import React, { useMemo } from "react";
import { AlertCircle, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { FilterIcon } from "@/components/ui/icons";
import type { Clip } from "@/types";
import {
  VIDEO_EFFECT_PARAM_BOUNDS,
  type VideoEffectParamBound,
} from "@/features/video-effects/paramBounds";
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
import {
  autoBakeBodyEffectClip,
  useClymatteStore,
} from "@/features/body-effects/bake/clymatteStore";
import { cancelClymatteBake } from "@/features/body-effects/bake/clymatteClient";
import { isBakedBodyEffectRenderer } from "@/core/render/subjectMatteLayering";
import { useI18n } from "@/i18n";

/** Local inspector parameter bounds for native body-effect renderers. */
const BODY_EFFECT_PARAM_BOUNDS: Record<
  string,
  Record<string, VideoEffectParamBound>
> = {
  body_glow: {
    glowIntensity: { type: "number", min: 0, max: 1 },
    glowRadius: { type: "number", min: 0, max: 64 },
    glowColor: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
  },
};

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
  const { t } = useI18n();
  const bakingClips = useClymatteStore((s) => s.bakingClips);
  const kind = selectedClip.kind;
  const isFilterClip = kind === "filter";
  const isBodyEffectClip = kind === "body-effect";
  const title = isFilterClip ? "Filter Settings" : "Effect Settings";
  const subtitle = isFilterClip
    ? "Timeline Filter"
    : isBodyEffectClip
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
      ? (VIDEO_EFFECT_PARAM_BOUNDS[renderer] ??
          BODY_EFFECT_PARAM_BOUNDS[renderer])
      : undefined;
  const currentParams: Record<string, any> =
    ((selectedClip as any).params as Record<string, any>) || {};
  const matteSourceClipId =
    typeof currentParams.matteSourceClipId === "string"
      ? currentParams.matteSourceClipId
      : undefined;
  const matteArtifact = currentParams.matteArtifact as
    | { status?: string }
    | undefined;
  const activeBake = matteSourceClipId
    ? bakingClips[matteSourceClipId]
    : undefined;
  const showBodyMatteStatus =
    isBodyEffectClip && isBakedBodyEffectRenderer(renderer);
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

        {showBodyMatteStatus && (
          <div className="rounded-lg border border-border-default/70 bg-surface-elevated/60 px-2.5 py-2 text-[11px]">
            {activeBake ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-text-secondary">
                    <Loader2 className="h-3 w-3 animate-spin text-accent" />
                    {t("effects.body.matteAnalyzing", {
                      percent: Math.round(activeBake.progress * 100),
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (!matteSourceClipId) return;
                      useClymatteStore
                        .getState()
                        .cancelBake(matteSourceClipId, activeBake.jobId);
                      void cancelClymatteBake(matteSourceClipId).catch(
                        () => undefined,
                      );
                    }}
                    className="text-[10px] font-medium text-text-muted hover:text-text-primary cursor-pointer"
                  >
                    {t("common.actions.cancel")}
                  </button>
                </div>
                <div className="h-1 w-full overflow-hidden rounded-full bg-surface-raised">
                  <div
                    className="h-full bg-accent transition-all duration-150"
                    style={{
                      width: `${Math.max(4, Math.round(activeBake.progress * 100))}%`,
                    }}
                  />
                </div>
              </div>
            ) : matteArtifact?.status === "ready" ||
              matteArtifact?.status === "legacy" ? (
              <div className="flex items-center gap-1.5 text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{t("effects.body.matteReady")}</span>
              </div>
            ) : matteArtifact?.status === "failed" ? (
              <div className="flex items-center justify-between gap-2 text-amber-300">
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  {t("effects.body.matteFailed")}
                </span>
                <button
                  type="button"
                  onClick={() => void autoBakeBodyEffectClip(selectedClip.id)}
                  className="text-[10px] font-semibold text-accent hover:underline cursor-pointer"
                >
                  {t("effects.body.matteRetry")}
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 text-text-muted">
                <span>{t("effects.body.matteMissingVideo")}</span>
                <button
                  type="button"
                  onClick={() => void autoBakeBodyEffectClip(selectedClip.id)}
                  className="text-[10px] font-semibold text-accent hover:underline cursor-pointer shrink-0"
                >
                  {t("effects.body.matteRetry")}
                </button>
              </div>
            )}
          </div>
        )}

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
              if (bound.type === "string" && key.toLowerCase().includes("color")) {
                const rawColor =
                  typeof currentParams[key] === "string" &&
                  /^#[0-9a-fA-F]{6}$/.test(currentParams[key])
                    ? currentParams[key]
                    : "#00ffff";
                return (
                  <div key={key} className="flex items-center justify-between gap-2.5">
                    <span className="text-[10px] text-text-muted select-none shrink-0 min-w-[72px] truncate">
                      {key}
                    </span>
                    <input
                      type="color"
                      aria-label={key}
                      value={rawColor}
                      onChange={(e) =>
                        handleUpdate("params", {
                          ...currentParams,
                          [key]: e.target.value,
                        })
                      }
                      className="h-6 w-10 rounded border border-border-default bg-transparent cursor-pointer"
                    />
                  </div>
                );
              }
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
