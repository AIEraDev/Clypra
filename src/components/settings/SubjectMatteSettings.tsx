import React, { useEffect, useState } from "react";
import { CustomSelect } from "@/components/ui/primitives/CustomSelect";
import { useSettingsStore } from "@/store/settingsStore";
import type { SubjectMatteEngine, SubjectMatteQuality } from "@/store/settingsTypes";
import { useI18n } from "@/i18n/I18nProvider";
import {
  downloadSubjectMatteModel,
  invalidateSubjectMatteModelVerification,
  verifySubjectMatteModel,
} from "@/features/body-effects/bake/clymatteClient";
import { isTauriRuntime } from "@/lib/platform/tauri";

export const SubjectMatteSettings: React.FC = () => {
  const {
    subjectMatteEngine,
    setSubjectMatteEngine,
    subjectMatteQuality,
    setSubjectMatteQuality,
  } = useSettingsStore();
  const { t } = useI18n();
  const [modnetAvailable, setModnetAvailable] = useState(false);
  const [modnetChecking, setModnetChecking] = useState(true);
  const [modnetDownloading, setModnetDownloading] = useState(false);
  const [modnetError, setModnetError] = useState(false);

  const refreshModnetAvailability = async () => {
    if (!isTauriRuntime()) {
      setModnetChecking(false);
      return;
    }
    setModnetChecking(true);
    invalidateSubjectMatteModelVerification();
    try {
      setModnetAvailable(await verifySubjectMatteModel());
      setModnetError(false);
    } catch {
      setModnetAvailable(false);
      setModnetError(true);
    } finally {
      setModnetChecking(false);
    }
  };

  useEffect(() => {
    void refreshModnetAvailability();
  }, []);

  const handleDownloadModnet = async () => {
    setModnetDownloading(true);
    setModnetError(false);
    try {
      await downloadSubjectMatteModel();
      await refreshModnetAvailability();
    } catch {
      setModnetError(true);
    } finally {
      setModnetDownloading(false);
    }
  };

  const availability = [
    {
      label: t("settings.editor.subjectMatteMediaPipe"),
      status: t("settings.editor.subjectMatteStatusAvailable"),
      available: true,
    },
    {
      label: t("settings.editor.subjectMatteMODNet"),
      status: modnetChecking
        ? t("settings.editor.subjectMatteStatusChecking")
        : modnetAvailable
          ? t("settings.editor.subjectMatteStatusAvailable")
          : t("settings.editor.subjectMatteStatusUnavailable"),
      available: modnetAvailable,
    },
    {
      label: t("settings.editor.subjectMatteRVM"),
      status: t("settings.editor.subjectMatteStatusUnavailable"),
      available: false,
    },
    {
      label: t("settings.editor.subjectMatteSAM2"),
      status: t("settings.editor.subjectMatteStatusUnavailable"),
      available: false,
    },
  ];

  return (
    <section className="rounded-xl border border-border-default/70 bg-surface-card p-5 shadow-xs sm:p-6">
      <div className="border-b border-border-default/60 pb-4">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-text-muted">
          {t("settings.editor.subjectMatteTitle")}
        </h3>
        <p className="mt-1.5 max-w-2xl text-xs leading-5 text-text-muted">
          {t("settings.editor.subjectMatteEngineDesc")}
        </p>
      </div>

      <div className="mt-5 grid grid-cols-1 items-center gap-3 md:grid-cols-[minmax(150px,220px)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="whitespace-nowrap text-sm font-medium leading-tight text-text-primary">
            {t("settings.editor.subjectMatteEngine")}
          </div>
        </div>
        <div className="min-w-0">
          <CustomSelect
            value={subjectMatteEngine}
            onChange={(value) => setSubjectMatteEngine(value as SubjectMatteEngine)}
            options={[
              { value: "auto", label: t("settings.editor.subjectMatteAuto") },
              { value: "mediapipe", label: t("settings.editor.subjectMatteMediaPipe") },
              {
                value: "modnet",
                label: t("settings.editor.subjectMatteMODNet"),
                disabled: !modnetAvailable && subjectMatteEngine !== "modnet",
              },
              { value: "rvm", label: t("settings.editor.subjectMatteRVM"), disabled: true },
              { value: "sam2", label: t("settings.editor.subjectMatteSAM2"), disabled: true },
            ]}
            className="w-full min-w-0"
          />
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 items-center gap-3 md:grid-cols-[minmax(150px,220px)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="text-sm font-medium leading-tight text-text-primary">
            {t("settings.editor.subjectMatteQuality")}
          </div>
          <p className="mt-1 text-xs leading-5 text-text-muted">
            {t("settings.editor.subjectMatteQualityDesc")}
          </p>
        </div>
        <div className="min-w-0">
          <CustomSelect
            value={subjectMatteQuality}
            onChange={(value) => setSubjectMatteQuality(value as SubjectMatteQuality)}
            options={[
              { value: "fast", label: t("settings.editor.subjectMatteQualityFast") },
              { value: "balanced", label: t("settings.editor.subjectMatteQualityBalanced") },
              { value: "high", label: t("settings.editor.subjectMatteQualityHigh") },
            ]}
            className="w-full min-w-0"
          />
        </div>
      </div>

      <p className="mt-5 text-xs leading-5 text-text-muted">
        {t("settings.editor.subjectMatteEngineStatus")}
      </p>

      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {availability.map((model) => (
          <div
            key={model.label}
            className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-elevated/40 px-3 py-2"
          >
            <span className="min-w-0 truncate text-xs text-text-secondary">
              {model.label}
            </span>
            <span
              className={`shrink-0 text-[11px] font-medium ${
                model.available ? "text-accent-primary" : "text-text-muted"
              }`}
            >
              {model.status}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-elevated/40 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <span className="min-w-0 text-xs text-text-muted">
          {modnetChecking
            ? t("settings.editor.subjectMatteMODNetChecking")
            : modnetError
              ? t("settings.editor.subjectMatteMODNetError")
              : modnetAvailable
                ? t("settings.editor.subjectMatteMODNetReady")
                : t("settings.editor.subjectMatteMODNetUnavailable")}
        </span>
        {!modnetAvailable && (
          <button
            type="button"
            onClick={() => void handleDownloadModnet()}
            disabled={!isTauriRuntime() || modnetDownloading || modnetChecking}
            className="shrink-0 self-start rounded-md border border-accent-primary/50 px-2.5 py-1.5 text-xs font-medium text-accent-primary transition-colors hover:bg-accent-primary/10 disabled:cursor-not-allowed disabled:opacity-45 sm:self-auto"
          >
            {modnetDownloading
              ? t("settings.editor.subjectMatteMODNetDownloading")
              : t("settings.editor.subjectMatteMODNetDownload")}
          </button>
        )}
      </div>
    </section>
  );
};
