import React, { useMemo, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import type { Clip } from "@/types";
import { useI18n } from "@/i18n";
import { filterCacheManager } from "@/features/filters/cache/filterCache";
import type { ColorAdjustments } from "@clypra-studio/engine";
import { LUTSection } from "../sections/LUTSection";
import { PropertySectionHeader } from "../../primitives/PropertySectionHeader";
import { SliderTrack } from "../../primitives/SliderTrack";
import {
  extractColorLook,
  buildShotMatchPatch,
  type ColorLookSnapshot,
} from "@/features/polish/shotMatching";
import { GradientSliderControl } from "../../primitives/GradientSliderControl";
import { HSLSection } from "../sections/HSLSection";
import { ColorWheelsSection } from "../sections/ColorWheelsSection";
import { CurvesSection } from "../sections/CurvesSection";
import { ClipMaskSection } from "../../shared/ClipMaskSection";

let copiedColorLook: ColorLookSnapshot | null = null;
const copiedLookListeners = new Set<() => void>();

function setCopiedColorLook(next: ColorLookSnapshot | null): void {
  copiedColorLook = next;
  copiedLookListeners.forEach((listener) => listener());
}

function subscribeCopiedColorLook(listener: () => void): () => void {
  copiedLookListeners.add(listener);
  return () => copiedLookListeners.delete(listener);
}

function getCopiedColorLookSnapshot(): ColorLookSnapshot | null {
  return copiedColorLook;
}

/** Test helper to reset the shared shot-match clipboard cleanly. */
export function resetCopiedColorLookForTest(): void {
  setCopiedColorLook(null);
}

type AdjustSubTab = "basic" | "hsl" | "curves" | "color-wheel" | "mask";

interface VideoAdjustTabProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple?: (fields: Record<string, any>) => void;
}

export const VideoAdjustTab: React.FC<VideoAdjustTabProps> = ({
  selectedClip,
  handleUpdate,
  handleUpdateMultiple,
}) => {
  const { t } = useI18n();
  const [activeSubTab, setActiveSubTab] = useState<AdjustSubTab>("basic");
  const [lutOpen, setLutOpen] = useState(true);
  const [adjustOpen, setAdjustOpen] = useState(true);
  const [matchStrength, setMatchStrength] = useState(100);
  const activeCopiedLook = useSyncExternalStore(
    subscribeCopiedColorLook,
    getCopiedColorLookSnapshot,
    getCopiedColorLookSnapshot,
  );

  // Resolve preset parameters
  const presetParams = useMemo(() => {
    if (!selectedClip.filter) return undefined;
    return filterCacheManager.getCached(selectedClip.filter.id)?.filter
      ?.gradingParams;
  }, [selectedClip.filter]);

  const adjustments = selectedClip.adjustments ?? {};

  const updateField = (key: keyof ColorAdjustments, value: any) => {
    const nextAdjustments = { ...adjustments, [key]: value };
    handleUpdate("adjustments", nextAdjustments);
  };

  // Resolve values defensively
  const getVal = (key: keyof ColorAdjustments, defaultVal: number): number => {
    if (key in adjustments) {
      return adjustments[key] as number;
    }
    if (presetParams) {
      if (key === "hue") {
        return presetParams.hueRotate !== undefined
          ? (presetParams.hueRotate * 180) / Math.PI
          : defaultVal;
      }
      if (key in presetParams) {
        return (presetParams as any)[key] as number;
      }
    }
    return defaultVal;
  };

  return (
    <div className="space-y-1.5 select-none text-text-primary relative p-2 pt-0">
      {/* Sticky header: sub-tab switcher */}
      <div className="bg-surface-panel pt-2 sticky top-0 z-10 space-y-1.5">
        <div className="bg-surface-elevated p-0.5 rounded-md flex gap-1 border border-border-default">
          {(["basic", "hsl", "curves", "color-wheel", "mask"] as const).map(
            (tab) => {
              const isLocked = false;
              const labels = {
                basic: t("properties.subtabs.basic"),
                hsl: t("properties.subtabs.hsl"),
                curves: t("properties.subtabs.curves"),
                "color-wheel": t("properties.subtabs.colorWheel"),
                mask: t("properties.subtabs.mask"),
              };

              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => !isLocked && setActiveSubTab(tab)}
                  disabled={isLocked}
                  title={isLocked ? t("common.comingSoon") : undefined}
                  className={`flex-1 py-0.5 text-xs rounded-sm transition-all text-center flex items-center justify-center gap-1 ${
                    isLocked
                      ? "text-text-muted/50 cursor-not-allowed"
                      : activeSubTab === tab
                        ? "bg-accent-primary text-white shadow-sm font-semibold cursor-pointer"
                        : "text-text-secondary hover:text-text-primary hover:bg-surface-hover cursor-pointer"
                  }`}
                >
                  {labels[tab]}
                  {isLocked && (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="w-2.5 h-2.5 shrink-0"
                    >
                      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  )}
                </button>
              );
            },
          )}
        </div>
      </div>

      {/* Basic Sub-tab Content */}
      {activeSubTab === "basic" && (
        <div className="p-3 space-y-3">
          {/* Release 11d / Phase 3 C5: One-Step Shot Matching */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setCopiedColorLook(extractColorLook(selectedClip as any));
                }}
                className="flex-1 px-2 py-1 text-[11px] font-medium rounded border bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary hover:border-cyan-400/60 transition-colors cursor-pointer"
              >
                {activeCopiedLook
                  ? t("properties.adjust.shotMatch.copied")
                  : t("properties.adjust.shotMatch.copy")}
              </button>
              <button
                type="button"
                disabled={!activeCopiedLook}
                onClick={() => {
                  if (!activeCopiedLook) return;
                  const patch = buildShotMatchPatch(
                    activeCopiedLook,
                    matchStrength / 100,
                    selectedClip.colorGrade as Record<string, unknown> | undefined,
                  );
                  if (Object.keys(patch).length === 0) return;
                  if (handleUpdateMultiple) {
                    handleUpdateMultiple(patch);
                  } else {
                    for (const [k, v] of Object.entries(patch)) {
                      handleUpdate(k, v);
                    }
                  }
                }}
                className="flex-1 px-2 py-1 text-[11px] font-medium rounded border bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary hover:border-cyan-400/60 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {t("properties.adjust.shotMatch.apply")}
              </button>
              {activeCopiedLook && (
                <button
                  type="button"
                  onClick={() => setCopiedColorLook(null)}
                  title={t("properties.adjust.shotMatch.clear")}
                  aria-label={t("properties.adjust.shotMatch.clear")}
                  className="p-1 rounded border border-border-default bg-surface-elevated text-text-muted hover:text-text-primary transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            {activeCopiedLook ? (
              <div className="flex items-center gap-2 px-0.5">
                <span className="text-[10px] text-text-secondary whitespace-nowrap">
                  {t("properties.adjust.shotMatch.strength")}
                </span>
                <SliderTrack
                  value={matchStrength}
                  min={0}
                  max={100}
                  step={1}
                  onChange={setMatchStrength}
                  ariaLabel={t("properties.adjust.shotMatch.strength")}
                  className="flex-1"
                />
                <span className="text-[10px] text-text-primary tabular-nums w-8 text-right">
                  {matchStrength}%
                </span>
              </div>
            ) : (
              <p className="text-[10px] text-text-muted px-0.5">
                {t("properties.adjust.shotMatch.emptyHint")}
              </p>
            )}
          </div>

          <div className="h-px bg-border-default/60" />

          {/* LUT Section */}
          <div className="space-y-2">
            <PropertySectionHeader
              title={t("properties.adjust.lut")}
              isCollapsed={!lutOpen}
              onToggleCollapse={() => setLutOpen(!lutOpen)}
            />

            {lutOpen && (
              <LUTSection
                selectedClip={selectedClip}
                handleUpdate={handleUpdate}
              />
            )}
          </div>

          <div className="h-px bg-border-default/60" />

          {/* Adjust Section */}
          <div className="space-y-2">
            <PropertySectionHeader
              title={t("properties.adjust.adjustTitle")}
              isCollapsed={!adjustOpen}
              onToggleCollapse={() => setAdjustOpen(!adjustOpen)}
            />

            {adjustOpen && (
              <div className="pt-2 space-y-4">
                {/* Color Section */}
                <div className="space-y-3">
                  <div className="text-[10px] text-text-muted tracking-wider">
                    {t("properties.adjust.tone")}
                  </div>
                  <GradientSliderControl
                    label={t("properties.adjust.temperature")}
                    value={getVal("temperature", 0)}
                    min={-100}
                    max={100}
                    gradient="temp"
                    onChange={(val) => updateField("temperature", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.tint")}
                    value={getVal("tint", 0)}
                    min={-100}
                    max={100}
                    gradient="tint"
                    onChange={(val) => updateField("tint", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.saturation")}
                    value={getVal("saturation", 0)}
                    min={-100}
                    max={100}
                    gradient="saturation"
                    onChange={(val) => updateField("saturation", val)}
                  />
                </div>

                {/* Lightness Section */}
                <div className="space-y-3">
                  <div className="text-[10px] text-text-muted tracking-wider">
                    {t("properties.adjust.lightness")}
                  </div>
                  <GradientSliderControl
                    label={t("properties.adjust.exposure")}
                    value={getVal("exposure", 0)}
                    min={-100}
                    max={100}
                    onChange={(val) => updateField("exposure", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.contrast")}
                    value={getVal("contrast", 0)}
                    min={-100}
                    max={100}
                    onChange={(val) => updateField("contrast", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.highlight")}
                    value={getVal("highlights", 0)}
                    min={-100}
                    max={100}
                    onChange={(val) => updateField("highlights", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.shadow")}
                    value={getVal("shadows", 0)}
                    min={-100}
                    max={100}
                    onChange={(val) => updateField("shadows", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.whites")}
                    value={getVal("whites", 0)}
                    min={-100}
                    max={100}
                    onChange={(val) => updateField("whites", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.blacks")}
                    value={getVal("blacks", 0)}
                    min={-100}
                    max={100}
                    onChange={(val) => updateField("blacks", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.brilliance")}
                    value={getVal("brilliance", 0)}
                    min={-100}
                    max={100}
                    onChange={(val) => updateField("brilliance", val)}
                  />
                </div>

                {/* Effects Section */}
                <div className="space-y-3">
                  <div className="text-[10px] text-text-muted tracking-wider">
                    {t("properties.adjust.effects")}
                  </div>
                  <GradientSliderControl
                    label={t("properties.adjust.sharpen")}
                    value={getVal("sharpen", 0)}
                    min={0}
                    max={100}
                    onChange={(val) => updateField("sharpen", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.clarity")}
                    value={getVal("clarity", 0)}
                    min={-100}
                    max={100}
                    onChange={(val) => updateField("clarity", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.particles")}
                    value={getVal("particles", 0)}
                    min={0}
                    max={100}
                    onChange={(val) => updateField("particles", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.fade")}
                    value={getVal("fade", 0)}
                    min={0}
                    max={100}
                    onChange={(val) => updateField("fade", val)}
                  />
                  <GradientSliderControl
                    label={t("properties.adjust.vignette")}
                    value={getVal("vignette", 0)}
                    min={0}
                    max={100}
                    onChange={(val) => updateField("vignette", val)}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* HSL Sub-tab */}
      {activeSubTab === "hsl" && (
        <HSLSection selectedClip={selectedClip} handleUpdate={handleUpdate} />
      )}

      {/* Curves Sub-tab (unlocked — monotone spline curves evaluated in WGSL) */}
      {activeSubTab === "curves" && (
        <CurvesSection
          selectedClip={selectedClip}
          handleUpdate={handleUpdate}
        />
      )}

      {/* Color Wheel Sub-tab (unlocked — wired through native GPU uniforms) */}
      {activeSubTab === "color-wheel" && (
        <ColorWheelsSection
          selectedClip={selectedClip}
          handleUpdate={handleUpdate}
        />
      )}

      {/* Mask Sub-tab (unlocked — shared geometric SDF mask) */}
      {activeSubTab === "mask" && (
        <ClipMaskSection
          selectedClip={selectedClip}
          handleUpdate={handleUpdate}
        />
      )}
    </div>
  );
};
