/**
 * SubjectMatteSection.tsx
 *
 * Subject-layer controls for text that is composited behind a foreground
 * subject. Matte selection and baking intentionally live here, separate from
 * text styling and finishing controls.
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { TextClip } from "@/types";
import { useI18n } from "@/i18n";
import {
  isTextBehindSubjectEnabled,
  setTextBehindSubjectEnabled,
  resolveSubjectMatteSource,
} from "@/core/render/subjectMatteLayering";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { useSettingsStore } from "@/store/settingsStore";
import { isTauriRuntime } from "@/lib/platform/tauri";
import {
  bakeClymatteClip,
  cancelClymatteBake,
  createClymatteJobId,
  checkClymatteStatus,
  createPersistedMatteArtifact,
  matteModelSignatureForEngine,
  resolveSubjectMatteEngineInfo,
  useClymatteStore,
  onClymatteBakeCompletion,
  invalidateClymatteFrames,
  subjectMatteNeededRange,
} from "@/features/body-effects";
import { findSubjectMatteBenchmarkResults } from "@/features/body-effects/bake/subjectMatteBenchmark";
import { invalidateProgramBodyMaskPipelines } from "@/components/editor/preview/programBodyMaskPipeline";
import { requestPreviewRepaint } from "@/core/preview/previewRepaintCoordinator";
import { usePlaybackStatus } from "@/hooks/usePlaybackClock";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";
import { SliderTrack } from "../../primitives/SliderTrack";
import { CustomSelect } from "@/components/ui/primitives/CustomSelect";
import { useFeatureFlag } from "@/core/config/featureFlags";

interface SubjectMatteSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
}

export const SubjectMatteSection: React.FC<SubjectMatteSectionProps> = ({
  textClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const { isPlaying } = usePlaybackStatus();
  const [isExpanded, setIsExpanded] = useState(true);
  const behindSubject = Boolean((textClip as any).behindSubject);
  const subjectFeather = Math.max(0, Math.min(20, Number((textClip as any).subjectFeather ?? 4)));
  const timelineClips = useTimelineStore((state) => state.clips);
  const timelineTracks = useTimelineStore((state) => state.tracks);
  const mediaAssets = useProjectStore((state) => state.mediaAssets);
  const subjectMatteEngine = useSettingsStore((state) => state.subjectMatteEngine);
  const subjectMatteQuality = useSettingsStore((state) => state.subjectMatteQuality);
  const subjectMatteModelsEnabled = useFeatureFlag("subjectMatteModels");
  const [resolvedMatteEngine, setResolvedMatteEngine] = useState<"mediapipe" | "modnet">(
    subjectMatteEngine === "modnet" ? "modnet" : "mediapipe",
  );
  const [matteEngineStatus, setMatteEngineStatus] = useState<"resolving" | "ready" | "failed">(
    "resolving",
  );
  const [autoFallbackReason, setAutoFallbackReason] = useState<"modnet-unavailable" | "estimated-bake-too-long" | undefined>();
  const [manualBakeEngine, setManualBakeEngine] = useState<"mediapipe" | "modnet" | undefined>();

  const matteSourceCandidates = timelineClips.filter(
    (clip) => clip.id !== textClip.id && (clip.kind === "video" || clip.kind === "image"),
  );
  const selectedMatteSourceId = textClip.subjectMatteSourceClipId ?? "";
  const selectedMatteSource = matteSourceCandidates.find((clip) => clip.id === selectedMatteSourceId);
  const textTrackIndex = timelineTracks.findIndex((track) => track.id === textClip.trackId);
  const matteSourceResolution = useMemo(() => {
    const mediaLayers = matteSourceCandidates.map((clip) => {
      const trackIndex = timelineTracks.findIndex((track) => track.id === clip.trackId);
      const stableTrackIndex = trackIndex >= 0 ? trackIndex : timelineTracks.length;
      return {
        clipId: clip.id,
        layerId: clip.id,
        zIndex: (timelineTracks.length - stableTrackIndex) * 100_000 + (clip.zIndex ?? 0),
        layerType: "media" as const,
        mediaType: clip.kind === "image" ? ("image" as const) : ("video" as const),
      };
    });
    const overlayZIndex = (timelineTracks.length - Math.max(0, textTrackIndex)) * 100_000 + (textClip.zIndex ?? 0);
    return resolveSubjectMatteSource({
      explicitSourceClipId: selectedMatteSourceId || undefined,
      overlayZIndex,
      mediaLayers,
    });
  }, [matteSourceCandidates, selectedMatteSourceId, textClip.zIndex, textTrackIndex, timelineTracks]);
  const effectiveMatteSource = matteSourceResolution.source
    ? matteSourceCandidates.find((clip) => clip.id === matteSourceResolution.source?.clipId)
    : undefined;
  const selectedMatteAsset = effectiveMatteSource
    ? mediaAssets.find((asset) => asset.id === effectiveMatteSource.mediaId)
    : undefined;
  const matteRanges = useMemo(() => {
    if (!effectiveMatteSource) return undefined;
    const consumers = timelineClips
      .filter((clip) =>
        clip.kind === "text" &&
        Boolean((clip as TextClip).behindSubject) &&
        (clip.id === textClip.id || (clip as TextClip).subjectMatteSourceClipId === effectiveMatteSource.id),
      )
      .map((clip) => ({ startTime: clip.startTime, duration: clip.duration }));
    const needed = subjectMatteNeededRange(effectiveMatteSource, consumers, 0);
    const baked = subjectMatteNeededRange(effectiveMatteSource, consumers, 0.5);
    const previous = textClip.subjectMatteArtifact;
    return {
      needed,
      baked: previous && previous.clipHash
        ? {
            startUs: Math.min(previous.startUs, baked.startUs),
            endUs: Math.max(previous.endUs, baked.endUs),
          }
        : baked,
    };
  }, [effectiveMatteSource, textClip.id, textClip.subjectMatteArtifact, timelineClips]);
  const matteBenchmarkSourceFingerprint = useMemo(() => {
    if (!effectiveMatteSource || !selectedMatteAsset) return undefined;
    return [
      selectedMatteAsset.id,
      selectedMatteAsset.size ?? 0,
      selectedMatteAsset.duration ?? 0,
      selectedMatteAsset.width ?? 0,
      selectedMatteAsset.height ?? 0,
      effectiveMatteSource.trimIn ?? 0,
      effectiveMatteSource.trimOut ?? 0,
      effectiveMatteSource.duration,
    ].join("|");
  }, [effectiveMatteSource, selectedMatteAsset]);
  useEffect(() => {
    let current = true;
    setMatteEngineStatus("resolving");
    void resolveSubjectMatteEngineInfo(subjectMatteEngine, {
      quality: subjectMatteQuality,
      sourceFingerprint: matteBenchmarkSourceFingerprint,
      neededDurationSeconds: matteRanges
        ? Math.max(0, (matteRanges.needed.endUs - matteRanges.needed.startUs) / 1_000_000)
        : undefined,
    }).then((resolution) => {
      if (!current) return;
      setResolvedMatteEngine(resolution.engine);
      setAutoFallbackReason(resolution.fallbackReason);
      setMatteEngineStatus("ready");
    }).catch(() => {
      if (current) setMatteEngineStatus("failed");
    });
    return () => { current = false; };
  }, [matteBenchmarkSourceFingerprint, matteRanges, subjectMatteEngine, subjectMatteQuality]);
  useEffect(() => {
    setManualBakeEngine(undefined);
  }, [matteBenchmarkSourceFingerprint, subjectMatteEngine, subjectMatteQuality]);
  const artifactEngine = manualBakeEngine ?? resolvedMatteEngine;
  const expectedMatteArtifact = useMemo(
    () => effectiveMatteSource
      ? createPersistedMatteArtifact(
          effectiveMatteSource,
          selectedMatteAsset,
          matteModelSignatureForEngine(artifactEngine, subjectMatteQuality),
          subjectMatteQuality,
          matteRanges?.baked,
        )
      : undefined,
    [effectiveMatteSource, selectedMatteAsset, artifactEngine, subjectMatteQuality, matteRanges],
  );
  const bakeState = useClymatteStore((state) =>
    effectiveMatteSource ? state.bakingClips[effectiveMatteSource.id] : undefined,
  );
  const [matteStatus, setMatteStatus] = useState<"checking" | "ready" | "missing" | "stale" | "failed" | "no-person" | "unavailable">("missing");

  useEffect(() => useClymatteStore.getState().initProgressListener(), []);

  useEffect(() => onClymatteBakeCompletion((completion) => {
    if (completion.clipId !== effectiveMatteSource?.id || completion.clipHash !== expectedMatteArtifact?.clipHash) return;
    const currentTarget = useTimelineStore.getState().clips.find((clip) => clip.id === textClip.id);
    if (
      completion.targetTextClipId !== textClip.id ||
      !currentTarget?.behindSubject ||
      currentTarget.subjectMatteSourceClipId !== completion.clipId ||
      currentTarget.subjectMatteArtifact?.clipHash !== completion.clipHash
    ) return;
    // Project-level commit already ran in useClymatteStore.setBakeComplete;
    // update local status badge if this panel is still viewing the same clip.
    setMatteStatus(completion.artifact?.status === "no-person" ? "no-person" : "ready");
  }), [effectiveMatteSource?.id, expectedMatteArtifact?.clipHash, textClip.id]);

  useEffect(() => {
    let current = true;
    if (!effectiveMatteSource || !expectedMatteArtifact) {
      setMatteStatus("unavailable");
      return () => { current = false; };
    }
    const persisted = textClip.subjectMatteArtifact;
    if (persisted?.status === "legacy") {
      setMatteStatus("stale");
      return () => { current = false; };
    }
    if (persisted?.status === "no-person") {
      setMatteStatus("no-person");
      return () => { current = false; };
    }
    if (persisted && persisted.clipHash !== expectedMatteArtifact.clipHash) {
      setMatteStatus("stale");
      return () => { current = false; };
    }
    setMatteStatus("checking");
    void checkClymatteStatus(
      effectiveMatteSource.id,
      persisted?.clipHash ?? expectedMatteArtifact.clipHash,
      expectedMatteArtifact.modelSignature,
    )
      .then((status) => {
        if (!current) return;
        setMatteStatus(status.exists ? "ready" : persisted?.status === "failed" ? "failed" : "missing");
      })
      .catch(() => { if (current) setMatteStatus("failed"); });
    return () => { current = false; };
  }, [effectiveMatteSource, expectedMatteArtifact, textClip.subjectMatteArtifact]);

  const handleBakeMatte = useCallback((rebuild = false, engineOverride?: "mediapipe" | "modnet") => {
    const bakeEngine = engineOverride ?? resolvedMatteEngine;
    if (engineOverride) setManualBakeEngine(engineOverride);
    const bakeArtifact = effectiveMatteSource && selectedMatteAsset
      ? createPersistedMatteArtifact(
          effectiveMatteSource,
          selectedMatteAsset,
          matteModelSignatureForEngine(bakeEngine, subjectMatteQuality),
          subjectMatteQuality,
          matteRanges?.baked,
        )
      : undefined;
    if (!effectiveMatteSource || !bakeArtifact || !selectedMatteAsset) return;
    if (!isTauriRuntime() || !selectedMatteAsset.path) {
      setMatteStatus("unavailable");
      return;
    }
    const store = useClymatteStore.getState();
    const previousBake = store.bakingClips[effectiveMatteSource.id];
    if (previousBake && !rebuild) return;
    if (previousBake) {
      store.cancelBake(effectiveMatteSource.id, previousBake.jobId);
      void cancelClymatteBake(effectiveMatteSource.id).catch(() => undefined);
    }
    invalidateClymatteFrames(effectiveMatteSource.id);
    invalidateProgramBodyMaskPipelines();
    const artifact = { ...bakeArtifact, status: "missing" as const };
    const jobId = createClymatteJobId();
    handleUpdate("subjectMatteSourceClipId", effectiveMatteSource.id);
    handleUpdate("subjectMatteArtifact", artifact);
    requestPreviewRepaint("subject-matte-rebuild", "scene");
    store.startBake(effectiveMatteSource.id, jobId, selectedMatteAsset.name, artifact.clipHash, {
      targetTextClipId: textClip.id,
      artifact,
    });
    setMatteStatus("checking");
    void bakeClymatteClip({
      jobId,
      clipId: effectiveMatteSource.id,
      videoPath: selectedMatteAsset.path,
      engine: bakeEngine,
      clipHash: artifact.clipHash,
      modelSignature: artifact.modelSignature,
      modelIdentity: artifact.modelIdentity,
      neededStartSecs: (matteRanges?.needed.startUs ?? artifact.startUs) / 1_000_000,
      neededEndSecs: (matteRanges?.needed.endUs ?? artifact.endUs) / 1_000_000,
      startSecs: artifact.startUs / 1_000_000,
      endSecs: artifact.endUs / 1_000_000,
      fps: artifact.fpsNum / artifact.fpsDen,
      width: artifact.width,
      height: artifact.height,
    }).catch(() => {
      useClymatteStore.getState().setBakeError({ jobId, clipId: effectiveMatteSource.id, progress: 0, elapsedMs: 0, stage: "error:invoke" });
      handleUpdate("subjectMatteArtifact", { ...artifact, status: "failed" });
      setMatteStatus("failed");
    });
  }, [effectiveMatteSource, handleUpdate, matteRanges?.baked, resolvedMatteEngine, selectedMatteAsset, subjectMatteQuality]);

  const handleCancelMatteBake = useCallback(() => {
    if (!effectiveMatteSource) return;
    const activeBake = useClymatteStore.getState().bakingClips[effectiveMatteSource.id];
    if (activeBake) useClymatteStore.getState().cancelBake(effectiveMatteSource.id, activeBake.jobId);
    void cancelClymatteBake(effectiveMatteSource.id).catch(() => undefined);
    invalidateClymatteFrames(effectiveMatteSource.id);
    invalidateProgramBodyMaskPipelines();
    requestPreviewRepaint("subject-matte-cancelled", "scene");
    setMatteStatus("missing");
  }, [effectiveMatteSource]);

  const handleBakeButtonClick = useCallback(() => {
    const rebuilding = matteStatus === "ready" || matteStatus === "stale";
    if (rebuilding && typeof window !== "undefined" && !window.confirm(t("properties.text.behindSubject.rebuildConfirm"))) return;
    void handleBakeMatte(rebuilding);
  }, [handleBakeMatte, matteStatus, t]);
  const matteStatusLabel = matteEngineStatus === "resolving"
    ? t("properties.text.behindSubject.status.checking")
    : matteEngineStatus === "failed"
      ? t("properties.text.behindSubject.status.failed")
      : t(`properties.text.behindSubject.status.${bakeState ? "baking" : matteStatus}`);
  const isBakePausedWhilePlaying = Boolean(bakeState && isPlaying);
  const matteProgress = bakeState ? Math.min(1, Math.max(0, bakeState.progress)) : matteStatus === "ready" ? 1 : 0;
  const handleToggleBehindSubject = useCallback(() => {
    const next = !behindSubject;
    if (next && !isTextBehindSubjectEnabled()) setTextBehindSubjectEnabled(true);
    handleUpdate("behindSubject", next);
  }, [behindSubject, handleUpdate]);

  return (
    <div className="space-y-2.5">
      <button type="button" onClick={() => setIsExpanded((value) => !value)} className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer">
        <span>{t("properties.text.subjectTab")}</span>
        {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
      </button>
      {isExpanded && (
        <div className="space-y-2">
          <label className="flex items-center justify-between text-[11px] text-text-secondary pt-1 cursor-pointer">
            <span>{t("properties.text.behindSubject.title")}</span>
            <input type="checkbox" checked={behindSubject} onChange={handleToggleBehindSubject} className="w-3.5 h-3.5 accent-cyan-400 cursor-pointer" />
          </label>
          {behindSubject && (
            <div className="space-y-1.5 rounded-md border border-border-default bg-surface-elevated/50 p-2">
              <label id={`${textClip.id}-matte-source-label`} htmlFor={`${textClip.id}-matte-source`} className="text-[10px] text-text-secondary block">{t("properties.text.behindSubject.source")}</label>
              <CustomSelect
                id={`${textClip.id}-matte-source`}
                value={selectedMatteSourceId}
                aria-labelledby={`${textClip.id}-matte-source-label`}
                onChange={(value) => { handleUpdate("subjectMatteSourceClipId", value || undefined); handleUpdate("subjectMatteArtifact", undefined); }}
                options={[
                  { value: "", label: t("properties.text.behindSubject.sourceAuto") },
                  ...matteSourceCandidates.map((clip) => ({ value: clip.id, label: clip.name || clip.id })),
                  ...(!selectedMatteSource && selectedMatteSourceId ? [{ value: selectedMatteSourceId, label: t("properties.text.behindSubject.sourceUnavailable") }] : []),
                ]}
                className="w-full"
              />
              <p className="text-[10px] leading-relaxed text-text-muted">{selectedMatteSourceId && !effectiveMatteSource ? t("properties.text.behindSubject.fallback") : t("properties.text.behindSubject.sourceHint")}</p>
              <div className="block rounded border border-border-default/80 bg-surface-input/60 p-2" onDoubleClick={() => handleUpdate("subjectFeather", 4)}>
                <div className="flex items-center justify-between gap-2 text-[10px] text-text-secondary"><span>{t("properties.text.behindSubject.edgeSoftness")}</span><span className="font-medium text-text-primary tabular-nums">{subjectFeather}px</span></div>
                <SliderTrack value={subjectFeather} min={0} max={20} step={1} onChange={(value) => handleUpdate("subjectFeather", value)} ariaLabel={t("properties.text.behindSubject.edgeSoftness")} className="mt-2" />
              </div>
              <div role="status" aria-live="polite" className="rounded border border-border-default/80 bg-surface-input/60 p-2">
                <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-medium text-text-secondary">{t("properties.text.behindSubject.preview")}</span><span className={`text-[10px] font-medium ${matteStatus === "ready" ? "text-emerald-300" : matteStatus === "failed" || matteStatus === "stale" ? "text-amber-300" : "text-text-muted"}`}>{isBakePausedWhilePlaying ? t("properties.text.behindSubject.status.pausedWhilePlaying") : matteStatusLabel}</span></div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-app"><div className={`h-full rounded-full transition-all duration-200 ${matteStatus === "failed" ? "bg-red-400" : "bg-accent-primary"}`} style={{ width: `${matteProgress * 100}%` }} /></div>
                <p className="mt-1.5 text-[10px] leading-relaxed text-text-muted">{matteStatus === "ready" ? t("properties.text.behindSubject.previewReady") : t("properties.text.behindSubject.previewPending")}</p>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1"><span className="text-[10px] text-text-secondary">{isBakePausedWhilePlaying ? t("properties.text.behindSubject.status.pausedWhilePlaying") : matteStatusLabel}{bakeState ? ` · ${Math.round(bakeState.progress * 100)}%` : ""}</span>{bakeState ? <button type="button" onClick={handleCancelMatteBake} className="text-[10px] text-text-muted hover:text-text-primary">{t("properties.text.behindSubject.cancel")}</button> : <button type="button" onClick={handleBakeButtonClick} disabled={!effectiveMatteSource || !isTauriRuntime() || matteStatus === "checking" || matteEngineStatus !== "ready"} className="rounded border border-cyan-400/50 px-2 py-1 text-[10px] text-cyan-200 hover:bg-cyan-500/10 disabled:cursor-not-allowed disabled:opacity-50">{t(matteStatus === "ready" || matteStatus === "stale" ? "properties.text.behindSubject.rebuild" : "properties.text.behindSubject.bake")}</button>}</div>
              {subjectMatteModelsEnabled && subjectMatteEngine === "auto" && resolvedMatteEngine === "mediapipe" && autoFallbackReason && !bakeState && (
                <div className="mt-2 rounded border border-amber-400/40 bg-amber-400/5 p-2" role="status">
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-medium text-amber-200">{t("properties.text.behindSubject.draftQuality")}</span>
                    <span className="text-text-muted">{t(`properties.text.behindSubject.${autoFallbackReason}`)}</span>
                  </div>
                  <button type="button" onClick={() => void handleBakeMatte(false, "modnet")} disabled={!effectiveMatteSource || !selectedMatteAsset || !isTauriRuntime()} className="mt-2 w-full rounded border border-cyan-400/50 px-2 py-1 text-[10px] text-cyan-200 hover:bg-cyan-500/10 disabled:cursor-not-allowed disabled:opacity-50">
                    {t("properties.text.behindSubject.bakeWithMODNet")}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
