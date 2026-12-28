import React, { useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { CustomSelect } from "@/components/ui/primitives/CustomSelect";
import { useSettingsStore } from "@/store/settingsStore";
import type { SubjectMatteEngine, SubjectMatteQuality } from "@/store/settingsTypes";
import { useI18n } from "@/i18n/I18nProvider";
import {
  benchmarkClymatteEngine,
  downloadSubjectMatteModel,
  invalidateMediaPipeModelVerification,
  invalidateSubjectMatteModelVerification,
  verifyMediaPipeSubjectModel,
  verifySubjectMatteModel,
} from "@/features/body-effects/bake/clymatteClient";
import {
  createSubjectMatteBenchmarkRecord,
  findSubjectMatteBenchmarkResults,
  saveSubjectMatteBenchmarkRecord,
} from "@/features/body-effects/bake/subjectMatteBenchmark";
import {
  BODY_MATTE_MODEL_SIGNATURE,
  MODNET_MATTE_MODEL_SIGNATURE,
  matteMaxDimensionForQuality,
} from "@/features/body-effects/bake/matteArtifact";
import {
  estimateSubjectMatteBakeSeconds,
  selectSubjectMatteEngine,
} from "@/features/body-effects/bake/subjectMatteModels";
import { useFeatureFlag } from "@/core/config/featureFlags";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { isTauriRuntime } from "@/lib/platform/tauri";

export const SubjectMatteSettings: React.FC = () => {
  const {
    subjectMatteEngine,
    setSubjectMatteEngine,
    subjectMatteQuality,
    setSubjectMatteQuality,
  } = useSettingsStore();
  const { t } = useI18n();
  const subjectMatteModelsEnabled = useFeatureFlag("subjectMatteModels");
  const [modnetAvailable, setModnetAvailable] = useState(false);
  const [modnetChecking, setModnetChecking] = useState(true);
  const [modnetDownloading, setModnetDownloading] = useState(false);
  const [modnetDownloadProgress, setModnetDownloadProgress] = useState({
    downloadedBytes: 0,
    totalBytes: 0,
  });
  const [modnetError, setModnetError] = useState(false);
  const [mediaPipeAvailable, setMediaPipeAvailable] = useState(false);
  const [benchmarking, setBenchmarking] = useState(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState(0);
  const [benchmarkMessage, setBenchmarkMessage] = useState<string | null>(null);
  const [benchmarkRevision, setBenchmarkRevision] = useState(0);
  const selectedClipIds = useUIStore((state) => state.selectedClipIds);
  const clips = useTimelineStore((state) => state.clips);
  const mediaAssets = useProjectStore((state) => state.mediaAssets);

  useEffect(() => {
    if (!isTauriRuntime()) return undefined;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void listen<{ model: string; downloadedBytes: number; totalBytes: number }>(
      "subject_matte_model_progress",
      (event) => {
        if (event.payload.model !== "modnet-photographic") return;
        setModnetDownloadProgress({
          downloadedBytes: Math.max(0, event.payload.downloadedBytes),
          totalBytes: Math.max(0, event.payload.totalBytes),
        });
      },
    ).then((dispose) => {
      if (disposed) dispose();
      else unlisten = dispose;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const benchmarkSource = useMemo(() => {
    const selectedVideoClip = selectedClipIds
      .map((clipId) => clips.find((clip) => clip.id === clipId))
      .find((clip) => clip?.kind === "video" && Boolean(clip.mediaId));
    if (!selectedVideoClip) return null;
    const asset = mediaAssets.find((candidate) => candidate.id === selectedVideoClip.mediaId);
    if (!asset || asset.type !== "video" || !asset.path) return null;
    return {
      clipId: selectedVideoClip.id,
      videoPath: asset.path,
      sourceFingerprint: [
        asset.id,
        asset.size ?? 0,
        asset.duration ?? 0,
        asset.width ?? 0,
        asset.height ?? 0,
        selectedVideoClip.trimIn ?? 0,
        selectedVideoClip.trimOut ?? 0,
        selectedVideoClip.duration,
      ].join("|"),
      startSecs: Math.max(0, selectedVideoClip.trimIn ?? 0),
      endSecs: Math.max(
        (selectedVideoClip.trimIn ?? 0) + 0.1,
        (selectedVideoClip.trimIn ?? 0) + selectedVideoClip.duration,
      ),
      name: asset.name,
    };
  }, [clips, mediaAssets, selectedClipIds]);

  const benchmarkResults = useMemo(
    () =>
      benchmarkSource
        ? findSubjectMatteBenchmarkResults(benchmarkSource.sourceFingerprint, undefined, {
            mediapipe: BODY_MATTE_MODEL_SIGNATURE,
            modnet: MODNET_MATTE_MODEL_SIGNATURE,
          })
        : [],
    [benchmarkSource, benchmarkRevision],
  );

  const benchmarkAutoEngine = useMemo(() => {
    if (subjectMatteEngine !== "auto" || benchmarkResults.length === 0) return null;
    return selectSubjectMatteEngine(
      "auto",
      { mediapipe: mediaPipeAvailable, modnet: modnetAvailable },
      { quality: subjectMatteQuality, mode: "export", benchmarks: benchmarkResults },
    );
  }, [benchmarkResults, mediaPipeAvailable, modnetAvailable, subjectMatteEngine, subjectMatteQuality]);

  const modnetEta = useMemo(() => {
    if (!subjectMatteModelsEnabled || !benchmarkSource) return null;
    const benchmark = benchmarkResults.find((result) => result.model === "modnet");
    const seconds = estimateSubjectMatteBakeSeconds(
      Math.max(0.1, benchmarkSource.endSecs - benchmarkSource.startSecs),
      benchmark,
    );
    return seconds === null ? null : Math.max(0, Math.round(seconds));
  }, [benchmarkResults, benchmarkSource, subjectMatteModelsEnabled]);

  const modelLabel = (model: "mediapipe" | "modnet"): string =>
    model === "mediapipe"
      ? t("settings.editor.subjectMatteMediaPipe")
      : t("settings.editor.subjectMatteMODNet");

  const refreshModnetAvailability = async () => {
    if (!isTauriRuntime()) {
      setModnetChecking(false);
      return;
    }
    setModnetChecking(true);
    invalidateMediaPipeModelVerification();
    invalidateSubjectMatteModelVerification();
    try {
      setMediaPipeAvailable(await verifyMediaPipeSubjectModel());
      setModnetAvailable(await verifySubjectMatteModel());
      setModnetError(false);
    } catch {
      setModnetAvailable(false);
      setModnetError(true);
    } finally {
      setModnetChecking(false);
    }
  };

  const handleBenchmark = async () => {
    if (!benchmarkSource || benchmarking) return;
    setBenchmarking(true);
    setBenchmarkProgress(0);
    setBenchmarkMessage(null);
    try {
      const installedModels: Array<"mediapipe" | "modnet"> = [];
      if (mediaPipeAvailable) installedModels.push("mediapipe");
      if (modnetAvailable) installedModels.push("modnet");
      if (installedModels.length === 0) {
        setBenchmarkMessage(t("settings.editor.subjectMatteBenchmarkNoModels"));
        return;
      }
      for (let index = 0; index < installedModels.length; index += 1) {
        const engine = installedModels[index];
        setBenchmarkMessage(
          engine === "modnet"
            ? t("settings.editor.subjectMatteBenchmarkingMODNet")
            : t("settings.editor.subjectMatteBenchmarkingMediaPipe"),
        );
        const result = await benchmarkClymatteEngine({
          sourceFingerprint: benchmarkSource.sourceFingerprint,
          modelFingerprint:
            engine === "modnet"
              ? "modnet-photographic-v1"
              : "mediapipe-selfie-segmentation-v1",
          videoPath: benchmarkSource.videoPath,
          clipId: benchmarkSource.clipId,
          engine,
          startSecs: benchmarkSource.startSecs,
          endSecs: Math.min(benchmarkSource.endSecs, benchmarkSource.startSecs + 10),
          sampleCount: 12,
          width: 512,
          height: 288,
        });
        saveSubjectMatteBenchmarkRecord(createSubjectMatteBenchmarkRecord(result));
        setBenchmarkProgress((index + 1) / installedModels.length);
      }
      setBenchmarkRevision((revision) => revision + 1);
      setBenchmarkMessage(t("settings.editor.subjectMatteBenchmarkComplete"));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setBenchmarkMessage(
        t("settings.editor.subjectMatteBenchmarkError", { reason }),
      );
    } finally {
      setBenchmarking(false);
    }
  };

  useEffect(() => {
    void refreshModnetAvailability();
  }, []);

  const handleDownloadModnet = async () => {
    setModnetDownloading(true);
    setModnetError(false);
    setModnetDownloadProgress({ downloadedBytes: 0, totalBytes: 0 });
    try {
      await downloadSubjectMatteModel();
      await refreshModnetAvailability();
    } catch {
      setModnetError(true);
    } finally {
      setModnetDownloading(false);
    }
  };

  const formatBytes = (bytes: number): string => {
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };
  const formatDuration = (seconds: number): string => {
    if (seconds < 60) return `${seconds}s`;
    return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  };

  const availability = [
    {
      label: t("settings.editor.subjectMatteMediaPipe"),
      status: t("settings.editor.subjectMatteStatusAvailable"),
      available: mediaPipeAvailable,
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
              ? modnetDownloadProgress.totalBytes > 0
                ? t("settings.editor.subjectMatteDownloadProgress", {
                    downloaded: formatBytes(modnetDownloadProgress.downloadedBytes),
                    total: formatBytes(modnetDownloadProgress.totalBytes),
                    percent: Math.min(
                      100,
                      Math.round(
                        (modnetDownloadProgress.downloadedBytes /
                          modnetDownloadProgress.totalBytes) *
                          100,
                      ),
                    ),
                  })
                : t("settings.editor.subjectMatteMODNetDownloading")
              : t("settings.editor.subjectMatteMODNetDownload")}
          </button>
        )}
      </div>

      {subjectMatteModelsEnabled && (
        <div className="mt-4 rounded-lg border border-accent-primary/30 bg-accent-primary/5 px-3.5 py-3">
          <p className="text-xs leading-5 text-text-secondary">
            {t("settings.editor.subjectMatteTierSummary")}
          </p>
          <p className="mt-2 text-[11px] leading-4 text-text-muted">
            {t("settings.editor.subjectMatteQualityDesc")} MODNet {matteMaxDimensionForQuality(subjectMatteQuality)}px.
          </p>
          {modnetEta !== null && (
            <p className="mt-2 text-xs font-medium text-accent-primary">
              {t("settings.editor.subjectMatteEta", {
                duration: formatDuration(modnetEta),
              })}
            </p>
          )}
          {!modnetChecking && !modnetAvailable && (
            <p className="mt-2 text-xs text-text-muted">
              {t("settings.editor.subjectMatteOfflineFallback")}
            </p>
          )}
        </div>
      )}

      <div className="mt-4 rounded-lg border border-border-subtle bg-surface-elevated/40 px-3.5 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-text-primary">
              {t("settings.editor.subjectMatteBenchmarkTitle")}
            </div>
            <p className="mt-1 text-xs leading-5 text-text-muted">
              {t("settings.editor.subjectMatteBenchmarkNoMatte")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleBenchmark()}
            disabled={!isTauriRuntime() || !benchmarkSource || benchmarking}
            className="shrink-0 rounded-md border border-accent-primary/60 bg-accent-primary/5 px-3 py-2 text-xs font-semibold text-accent-primary transition-colors hover:bg-accent-primary/15 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {benchmarking
              ? t("settings.editor.subjectMatteBenchmarking")
              : t("settings.editor.subjectMatteBenchmarkRun")}
          </button>
        </div>
        <div className="mt-3 flex items-center gap-2 rounded-md border border-border-subtle bg-surface-input/50 px-2.5 py-2">
          <span className="shrink-0 text-[11px] font-medium uppercase tracking-wide text-text-muted">
            {t("settings.editor.subjectMatteBenchmarkSourceLabel")}
          </span>
          <span className="min-w-0 truncate text-xs text-text-secondary">
            {benchmarkSource
              ? benchmarkSource.name
              : t("settings.editor.subjectMatteBenchmarkNoSource")}
          </span>
        </div>
        <p className="mt-2 text-[11px] leading-4 text-text-muted">
          {benchmarkSource
            ? t("settings.editor.subjectMatteBenchmarkReadyHint")
            : t("settings.editor.subjectMatteBenchmarkNoSource")}
        </p>
        {benchmarking && (
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-elevated">
            <div
              className="h-full rounded-full bg-accent-primary transition-[width]"
              style={{ width: `${Math.round(benchmarkProgress * 100)}%` }}
            />
          </div>
        )}
        {benchmarkMessage && (
          <p className="mt-2 text-xs text-text-muted">{benchmarkMessage}</p>
        )}
        {benchmarkAutoEngine && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-md border border-accent-primary/30 bg-accent-primary/5 px-3 py-2">
            <span className="text-xs text-text-secondary">
              {t("settings.editor.subjectMatteBenchmarkAutoRecommendation")}
            </span>
            <span className="shrink-0 text-xs font-semibold text-accent-primary">
              {modelLabel(benchmarkAutoEngine)}
            </span>
          </div>
        )}
        {benchmarkResults.length > 0 && (
          <div className="mt-3 space-y-2">
            {benchmarkResults.map((result) => (
              <div
                key={result.model}
                className="rounded-md border border-border-subtle bg-surface-input/35 px-3 py-2.5 text-xs text-text-secondary"
              >
                <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="min-w-0 font-medium text-text-primary">
                    {result.model === "mediapipe"
                      ? t("settings.editor.subjectMatteMediaPipe")
                      : result.model === "modnet"
                        ? t("settings.editor.subjectMatteMODNet")
                        : result.model}
                  </div>
                  <span className="shrink-0 rounded-full bg-accent-primary/10 px-2 py-0.5 text-[10px] font-medium text-accent-primary">
                    {t("settings.editor.subjectMatteBenchmarkMeasured")}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <div className="min-w-0 rounded border border-border-subtle px-2 py-1.5">
                    <div className="truncate text-[10px] uppercase tracking-wide text-text-muted">
                      p95
                    </div>
                    <div className="mt-0.5 font-semibold tabular-nums text-text-primary">
                      {result.latencyP95Ms.toFixed(1)} ms
                    </div>
                  </div>
                  <div className="min-w-0 rounded border border-border-subtle px-2 py-1.5">
                    <div className="truncate text-[10px] uppercase tracking-wide text-text-muted">
                      {t("settings.editor.subjectMatteBenchmarkStability")}
                    </div>
                    <div className="mt-0.5 font-semibold tabular-nums text-text-primary">
                      {Math.round(result.temporalStabilityScore * 100)}%
                    </div>
                  </div>
                  <div className="col-span-2 min-w-0 rounded border border-border-subtle px-2 py-1.5">
                    <div className="text-[10px] uppercase leading-4 tracking-wide text-text-muted">
                      {t("settings.editor.subjectMatteBenchmarkEdgeSmoothness")}
                    </div>
                    <div className="mt-0.5 font-semibold tabular-nums text-text-primary">
                      {Math.round(result.edgeQualityScore * 100)}%
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
