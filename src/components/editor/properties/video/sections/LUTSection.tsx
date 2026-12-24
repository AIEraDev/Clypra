/**
 * LUTSection.tsx
 *
 * Phase 3 / C2: Built-in Colour Preset / LUT Packs + custom 3D `.cube` LUT
 * selector inside the Adjust › Basic tab.
 *
 * - Offline-safe built-in packs (Cinematic, Film, Moody, Editorial) writing
 *   directly into `clip.adjustments` so preview, canvas fallback, and export
 *   share one rendering path.
 * - Import `.cube` files via Tauri dialog into session-scoped `useLutStore`.
 * - Shared intensity slider (0–100%) and Protect Skin Tone toggle.
 * - Clear inline feedback for import errors and missing session LUTs.
 */

import React, { useState, useCallback, useMemo, useEffect } from "react";
import { TrashIcon, UploadIcon } from "@/components/ui/icons";
import type { Clip } from "@/types";
import { CustomSelect } from "@/components/ui/primitives/CustomSelect";
import { useI18n } from "@/i18n";
import { isTauriRuntime } from "@/lib/platform/tauri";
import { useLutStore, reloadLutIfMissing } from "@/store/lutStore";
import {
  COLOR_LOOK_CATEGORIES,
  COLOR_LOOK_PACKS,
  applyColorLookPack,
  clearColorLookPack,
  getActiveColorLookId,
  type ColorLookFilter,
  type ColorLookPreset,
} from "@/features/polish/colorLookPacks";
import { SliderTrack } from "../../primitives/SliderTrack";
import { NumericControl } from "../../primitives/NumericControl";

interface LUTSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: any) => void;
}

export const LUTSection: React.FC<LUTSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const { entries, addEntry, removeEntry } = useLutStore();
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<ColorLookFilter>("all");

  // Active LUT is stored on clip.colorGrade
  const colorGrade = selectedClip.colorGrade;
  const activeLutId: string = colorGrade?.lutId ?? "";
  const activeLutPath: string = colorGrade?.lutPath ?? "";
  const isLutMissing = Boolean(
    activeLutId && !entries.some((e) => e.id === activeLutId),
  );
  const intensity = Math.round((colorGrade?.lutIntensity ?? 1) * 100);

  // Automatically reload a persisted `.cube` LUT after app restart if missing
  useEffect(() => {
    if (!isLutMissing || !activeLutPath) return;
    void reloadLutIfMissing(activeLutId, activeLutPath);
  }, [activeLutId, activeLutPath, isLutMissing]);

  // Built-in colour look pack state stored on clip.adjustments
  const adjustments = (selectedClip.adjustments ?? {}) as Record<string, any>;
  const activeLookId = getActiveColorLookId(adjustments);
  const activeLookIntensity = Math.round(
    (typeof adjustments.colorLookIntensity === "number"
      ? adjustments.colorLookIntensity
      : 1) * 100,
  );
  const protectSkinTone: boolean = adjustments?.lut?.protectSkinTone ?? true;

  const visiblePacks = useMemo(
    () =>
      categoryFilter === "all"
        ? COLOR_LOOK_PACKS
        : COLOR_LOOK_PACKS.filter((p) => p.category === categoryFilter),
    [categoryFilter],
  );

  const handleTogglePreset = useCallback(
    (preset: ColorLookPreset) => {
      if (activeLookId === preset.id) {
        handleUpdate("adjustments", clearColorLookPack(adjustments));
      } else {
        handleUpdate(
          "adjustments",
          applyColorLookPack(adjustments, preset, activeLookIntensity / 100),
        );
      }
    },
    [activeLookId, activeLookIntensity, adjustments, handleUpdate],
  );

  const handleResetLook = useCallback(() => {
    handleUpdate("adjustments", clearColorLookPack(adjustments));
  }, [adjustments, handleUpdate]);

  const setActiveLut = useCallback(
    (id: string, explicitPath?: string, explicitSize?: number) => {
      setImportError(null);
      if (!id) {
        // Deselect — clear colorGrade LUT fields
        handleUpdate("colorGrade", {
          ...colorGrade,
          lutId: undefined,
          lutPath: undefined,
          hasLut: 0,
          lutIntensity: 1,
          lutSize: 33,
        });
        return;
      }
      const entry = entries.find((e) => e.id === id);
      handleUpdate("colorGrade", {
        ...colorGrade,
        lutId: id,
        lutPath: explicitPath ?? entry?.path,
        hasLut: 1,
        lutIntensity: intensity / 100,
        lutSize: explicitSize ?? entry?.size ?? 33,
      });
    },
    [colorGrade, entries, handleUpdate, intensity],
  );

  const updateIntensity = useCallback(
    (newIntensity: number) => {
      if (activeLutId) {
        handleUpdate("colorGrade", {
          ...colorGrade,
          lutIntensity: newIntensity / 100,
        });
      } else if (activeLookId) {
        const preset = COLOR_LOOK_PACKS.find((p) => p.id === activeLookId);
        if (preset) {
          handleUpdate(
            "adjustments",
            applyColorLookPack(adjustments, preset, newIntensity / 100),
          );
        }
      }
    },
    [activeLookId, activeLutId, adjustments, colorGrade, handleUpdate],
  );

  const toggleProtectSkinTone = useCallback(
    (enabled: boolean) => {
      handleUpdate("adjustments", {
        ...adjustments,
        lut: { ...(adjustments.lut ?? {}), protectSkinTone: enabled },
      });
    },
    [adjustments, handleUpdate],
  );

  const handleImport = useCallback(async () => {
    if (!isTauriRuntime()) return;
    setIsImporting(true);
    setImportError(null);
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        multiple: false,
        filters: [{ name: "CUBE LUT", extensions: ["cube"] }],
        title: t("properties.lut.importCube"),
      });
      if (!selected || typeof selected !== "string") return;

      // Derive id from file stem (stable within a session)
      const stem =
        selected
          .split(/[/\\]/)
          .pop()
          ?.replace(/\.cube$/i, "") ?? "lut";
      const id = `lut-${stem.toLowerCase().replace(/[^a-z0-9]/g, "-")}`;

      const { invoke } = await import("@tauri-apps/api/core");
      const info = await invoke<{ id: string; title: string; size: number }>(
        "load_lut_cube",
        { lutId: id, filePath: selected },
      );

      addEntry({
        id: info.id,
        name: info.title || stem,
        path: selected,
        size: info.size,
      });

      // Auto-select the imported LUT (persist path for restart reload)
      setActiveLut(info.id, selected, info.size);
    } catch (err) {
      console.error("[LUTSection] Import failed:", err);
      setImportError(t("properties.lut.importError"));
    } finally {
      setIsImporting(false);
    }
  }, [addEntry, setActiveLut, t]);

  const handleRemove = useCallback(
    (id: string) => {
      removeEntry(id);
      if (activeLutId === id) setActiveLut("");
    },
    [activeLutId, removeEntry, setActiveLut],
  );

  const effectiveIntensity = activeLutId ? intensity : activeLookIntensity;
  const hasAnyActiveLook = Boolean(activeLutId || activeLookId);

  return (
    <div className="space-y-4">
      {/* Built-in Colour Preset / LUT Packs */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-text-secondary">
            {t("properties.lut.packs.title")}
          </span>
          {activeLookId && (
            <button
              type="button"
              onClick={handleResetLook}
              className="text-[10px] text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            >
              {t("properties.lut.packs.reset")}
            </button>
          )}
        </div>

        {/* Category Filter Chips */}
        <div className="flex flex-wrap gap-1">
          {COLOR_LOOK_CATEGORIES.map((category) => {
            const isSelected = categoryFilter === category;
            return (
              <button
                key={category}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setCategoryFilter(category)}
                className={`px-2 py-0.5 text-[10px] rounded border transition-colors cursor-pointer ${
                  isSelected
                    ? "bg-accent-primary/20 border-accent-primary text-text-primary font-medium"
                    : "bg-surface-elevated border-border-default text-text-muted hover:text-text-primary"
                }`}
              >
                {t(`properties.lut.packs.category.${category}`)}
              </button>
            );
          })}
        </div>

        {/* Preset Cards */}
        <div className="grid grid-cols-3 gap-1.5">
          {visiblePacks.map((preset) => {
            const isActive = activeLookId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => handleTogglePreset(preset)}
                className={`group rounded border p-1 text-left transition-colors cursor-pointer ${
                  isActive
                    ? "border-accent-primary bg-accent-primary/15 text-text-primary"
                    : "border-border-default bg-surface-elevated text-text-secondary hover:border-border-hover hover:text-text-primary"
                }`}
              >
                <div
                  className="h-6 w-full rounded-sm mb-1"
                  style={{ background: preset.swatch }}
                />
                <div className="text-[10px] leading-tight truncate">
                  {t(`properties.lut.packs.preset.${preset.id}`)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Name row: dropdown + import button */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <label className="text-xs text-text-muted min-w-[60px]">
            {t("properties.lut.name")}
          </label>
          <div className="flex-1 min-w-0">
            <CustomSelect
              aria-label={t("properties.lut.name")}
              value={activeLutId}
              onChange={setActiveLut}
              options={[
                { value: "", label: t("properties.lut.none") },
                ...entries.map((e) => ({ value: e.id, label: e.name })),
              ]}
            />
          </div>

          {/* Import .cube button */}
          <button
            type="button"
            onClick={handleImport}
            disabled={isImporting || !isTauriRuntime()}
            title={t("properties.lut.importCube")}
            aria-label={t("properties.lut.importAria")}
            className="flex items-center justify-center w-7 h-7 rounded bg-surface-elevated border border-border-default text-text-muted hover:bg-surface-hover hover:text-text-primary transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
          >
            <UploadIcon className="w-3.5 h-3.5" />
          </button>

          {/* Remove active LUT from library */}
          {activeLutId && (
            <button
              type="button"
              onClick={() => handleRemove(activeLutId)}
              title={t("properties.lut.remove")}
              aria-label={t("properties.lut.removeAria")}
              className="flex items-center justify-center w-7 h-7 rounded bg-surface-elevated border border-border-default text-text-muted hover:bg-red-500/20 hover:text-red-400 hover:border-red-500/30 transition-colors cursor-pointer shrink-0"
            >
              <TrashIcon className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {importError && (
          <p role="alert" className="text-[10px] text-red-400">
            {importError}
          </p>
        )}
        {isLutMissing && (
          <p role="status" className="text-[10px] text-amber-300">
            {t("properties.lut.missingWarning")}
          </p>
        )}
      </div>

      {/* Intensity slider — scales active .cube LUT or colour preset */}
      <div
        className={`flex items-center gap-2 ${!hasAnyActiveLook ? "opacity-40 pointer-events-none" : ""}`}
      >
        <label className="text-xs text-text-muted min-w-[60px]">
          {t("properties.lut.intensity")}
        </label>
        <div className="flex-1 flex items-center gap-2">
          <SliderTrack
            value={effectiveIntensity}
            min={0}
            max={100}
            step={1}
            disabled={!hasAnyActiveLook}
            onChange={updateIntensity}
          />
          <NumericControl
            value={effectiveIntensity}
            onChange={updateIntensity}
            step={1}
            min={0}
            max={100}
            inputWidth="w-12"
            suffix="%"
            decimals={0}
          />
        </div>
      </div>

      {/* Protect Skin Tone */}
      <div
        className={`flex items-start justify-between gap-4 ${!activeLutId ? "opacity-40 pointer-events-none" : ""}`}
      >
        <div className="flex-1">
          <div className="text-xs text-text-primary font-medium">
            {t("properties.lut.protectSkinTone")}
          </div>
          <div className="text-[10px] text-text-muted mt-0.5">
            {t("properties.lut.protectSkinToneDesc")}
          </div>
        </div>
        <label className="relative inline-flex items-center cursor-pointer">
          <input
            type="checkbox"
            checked={protectSkinTone}
            disabled={!activeLutId}
            onChange={(e) => toggleProtectSkinTone(e.target.checked)}
            className="sr-only peer"
          />
          <div className="w-9 h-5 bg-surface-elevated border border-border-default peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-border-default after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-accent-primary" />
        </label>
      </div>
    </div>
  );
};
