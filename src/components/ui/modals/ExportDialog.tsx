/**
 * Export Dialog
 *
 * Export dialog with multi-phase UX:
 *   Configure → Exporting → Complete → Error
 *
 * Features:
 * - Two-column layout: preset card sidebar + config/progress panel
 * - Visual preset cards with resolution badges and quality tier icons
 * - Animated SVG circular progress ring during export
 * - Project summary with live store data
 * - Estimated file size calculation
 * - FFmpeg availability detection
 * - Tauri save dialog integration
 * - Keyboard accessible (Tab/Arrow navigation, Escape to close)
 *
 * Lazy-loaded to reduce initial bundle size.
 * Uses theme-aware styling (respects user's color theme).
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  computeMaxSourceShortSide,
  evaluateDesktopExportQuality,
} from "@/lib/export/exportRecommendation";
import {
  AlertCircle,
  Film,
  Monitor,
  HardDrive,
  RotateCcw,
  Pencil,
  Check,
  XCircle,
  Download,
  CheckCircle2,
  Cloud,
} from "lucide-react";
import { CloseIcon, RevealFolderIcon, RecentIcon } from "@/components/ui/icons";
import { Modal } from "../primitives/Modal";
import { Button } from "../primitives/Button";
import { platform } from "@/core/platform";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { MAX_PROJECT_NAME_LENGTH } from "@/types";
import { toast } from "@/lib/toast";
import { useExportHistoryStore } from "@/store/exportHistoryStore";
import { useI18n } from "@/i18n";
import type {
  MissingAudioAsset,
  MissingImageAsset,
  MissingTextEffect,
  MissingSubjectMatte,
} from "@/lib/export/exportPreflight";

// Import extracted components
import { ProgressRing } from "../primitives/ProgressRing";
import { SuccessCheck } from "../primitives/SuccessCheck";
import {
  ExportPresetCard,
  type ExportPreset,
  type PresetConfig,
} from "../cards/ExportPresetCard";
import {
  QUALITY_TIERS,
  resolveExportDimensions,
} from "@/lib/export/exportDimensions";
import { PRESET_CONFIGS, PRESET_ORDER } from "@/lib/export/exportPresets";
import { SOCIAL_PLATFORM_PRESETS } from "@/features/social-shorts/platformPresets";

// Lazy load video export functionality (code splitting)
const exportVideoModule = () => import("@/lib/export/videoExport");

interface ExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
}

type ExportPhase =
  | "configure"
  | "exporting"
  | "complete"
  | "error"
  | "blocked-missing-effects";

interface VideoExportProgress {
  currentFrame?: number;
  totalFrames?: number;
  progress: number;
  etaSeconds?: number;
  fps?: number;
  rtf?: number;
  status?: string;
}

interface ExportResult {
  totalFrames: number;
  totalTimeMs: number;
  avgTimePerFrameMs: number;
  outputPath?: string;
  cancelled?: boolean;
  degradedTextEffects?: MissingTextEffect[];
}

function getQualityTierForPreset(presetKey: ExportPreset) {
  if (presetKey.startsWith("720p")) {
    return QUALITY_TIERS.find((t) => t.id === "720p") ?? QUALITY_TIERS[0];
  }
  if (presetKey.startsWith("1080p")) {
    return QUALITY_TIERS.find((t) => t.id === "1080p") ?? QUALITY_TIERS[1];
  }
  if (presetKey.startsWith("2k")) {
    return QUALITY_TIERS.find((t) => t.id === "2k") ?? QUALITY_TIERS[2];
  }
  return (
    QUALITY_TIERS.find((t) => t.id === "4k") ??
    QUALITY_TIERS[QUALITY_TIERS.length - 1]
  );
}

// ─── Detail Row ──────────────────────────────────────────────────────────

function DetailRow({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon?: React.FC<{ className?: string }>;
}) {
  return (
    <div className="flex items-center justify-between py-1.5">
      <div className="flex items-center gap-2 text-text-muted">
        {Icon && <Icon className="w-3.5 h-3.5" />}
        <span className="text-[12px]">{label}</span>
      </div>
      <span className="text-[12px] font-medium text-text-primary">{value}</span>
    </div>
  );
}

// Grapheme counting helper
const graphemeSegmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
const countGraphemes = (str: string): number => {
  return Array.from(graphemeSegmenter.segment(str)).length;
};

// Clean version helper to format internal FFmpeg runtime strings into consumer-ready versions
function cleanEngineVersion(ver?: string): string {
  if (!ver) return "";
  return ver
    .replace(/^ffmpeg\s+version\s*/i, "")
    .replace(/^ffmpeg\s*/i, "")
    .split(/\s*Copyright/i)[0]
    .replace(/^v/i, "")
    .trim();
}

// ─── Main Export Dialog ──────────────────────────────────────────────────

export const ExportDialog: React.FC<ExportDialogProps> = ({
  isOpen,
  onClose,
}) => {
  const { t } = useI18n();
  const { project, mediaAssets, renameProject } = useProjectStore();
  const { clips, tracks, transitions, epoch, getTimelineEndTime } =
    useTimelineStore();
  const exportHistory = useExportHistoryStore((state) => state.entries);
  const addExportHistoryEntry = useExportHistoryStore(
    (state) => state.addEntry,
  );

  // State
  const [preset, setPreset] = useState<ExportPreset>("1080p-fast");
  const [outputPath, setOutputPath] = useState<string>("");
  const [phase, setPhase] = useState<ExportPhase>("configure");
  const [progress, setProgress] = useState<VideoExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [blockedEffects, setBlockedEffects] = useState<
    Array<{ clipId: string; clipName: string; styleId: string }>
  >([]);
  const [blockedImageAssets, setBlockedImageAssets] = useState<
    MissingImageAsset[]
  >([]);
  const [blockedAudioAssets, setBlockedAudioAssets] = useState<
    MissingAudioAsset[]
  >([]);
  const [blockedSubjectMattes, setBlockedSubjectMattes] = useState<
    MissingSubjectMatte[]
  >([]);
  const [ffmpegAvailable, setFfmpegAvailable] = useState<boolean | null>(null);
  const [ffmpegVersion, setFfmpegVersion] = useState<string>("");
  const [selectedPlatformId, setSelectedPlatformId] = useState<string | null>(
    null,
  );
  const [mobileExportMode, setMobileExportMode] = useState<"cloud" | "clypra">(
    "cloud",
  );

  // Project Rename State
  const [isEditingName, setIsEditingName] = useState(false);
  const [editNameValue, setEditNameValue] = useState("");
  const [isRenaming, setIsRenaming] = useState(false);

  const isMountedRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  const exportAbortRef = useRef(false);

  // FIX (BUG-C2): Stores the live cancel function provided by exportVideo() once the
  // FFmpeg session is started. Calling it kills the backend process and stops the
  // frame loop — previously the cancel button only reset the UI without stopping FFmpeg.
  const cancelExportFnRef = useRef<(() => Promise<void>) | null>(null);

  const selectedPreset = PRESET_CONFIGS[preset];
  const selectedPlatform =
    SOCIAL_PLATFORM_PRESETS.find((p) => p.id === selectedPlatformId) ?? null;
  const recentProjectExports = exportHistory
    .filter((entry) => entry.projectId === project?.id)
    .slice(0, 4);

  const recordCompletedExport = useCallback(
    (completed: {
      outputPath?: string;
      totalFrames: number;
      totalTimeMs: number;
      degradedTextEffects?: MissingTextEffect[];
    }) => {
      if (!project || !completed.outputPath) return;
      addExportHistoryEntry({
        projectId: project.id,
        projectName: project.name,
        outputPath: completed.outputPath,
        exportedAt: Date.now(),
        totalFrames: completed.totalFrames,
        totalTimeMs: completed.totalTimeMs,
        degradedTextEffects: completed.degradedTextEffects ?? [],
      });
    },
    [addExportHistoryEntry, project],
  );

  const embedProjectCoverArt = useCallback(
    async (videoPath: string) => {
      const thumbnailDataUrl = project?.thumbnail;
      if (
        !platform.isTauri() ||
        !thumbnailDataUrl?.startsWith("data:image/") ||
        !/\.mp4$/i.test(videoPath)
      ) {
        return;
      }
      const thumbnailOutputPath = videoPath.replace(
        /\.mp4$/i,
        "-thumbnail.jpg",
      );
      const { embedVideoCoverArt } = await import("@/lib/platform/tauri");
      await embedVideoCoverArt({
        videoPath,
        thumbnailDataUrl,
        thumbnailOutputPath,
      });
    },
    [project?.thumbnail],
  );

  // Dynamically resolve export dimensions using project aspect ratio and quality tier
  const projectW = project?.canvasWidth || 1920;
  const projectH = project?.canvasHeight || 1080;
  const qualityTier = getQualityTierForPreset(preset);
  const { width: resolvedWidth, height: resolvedHeight } =
    resolveExportDimensions(projectW, projectH, qualityTier);
  const exportWidth = selectedPlatform ? selectedPlatform.width : resolvedWidth;
  const exportHeight = selectedPlatform
    ? selectedPlatform.height
    : resolvedHeight;
  const exportFrameRate = selectedPlatform
    ? selectedPlatform.frameRate
    : (project?.frameRate ?? 30);

  const exportQualityAdvice = useMemo(() => {
    const usedMediaIds = new Set(
      clips
        .map((c) => ("mediaId" in c ? c.mediaId : undefined))
        .filter((id): id is string => Boolean(id)),
    );
    const activeAssets =
      usedMediaIds.size > 0
        ? mediaAssets.filter((asset) => usedMediaIds.has(asset.id))
        : mediaAssets;
    const sourceShortSide = computeMaxSourceShortSide(activeAssets);
    return evaluateDesktopExportQuality(
      sourceShortSide,
      exportWidth,
      exportHeight,
    );
  }, [clips, mediaAssets, exportWidth, exportHeight]);

  // ─── Component Lifecycle & Unmount Teardown ────────────────────────
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      // On unmount (modal close or route change), abort running export & cleanup backend child process
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (cancelExportFnRef.current) {
        cancelExportFnRef.current().catch(console.error);
        cancelExportFnRef.current = null;
      }
    };
  }, []);

  // Safe state dispatchers that prevent updates on unmounted components
  const safeSetProgress = useCallback((p: VideoExportProgress | null) => {
    if (isMountedRef.current) setProgress(p);
  }, []);
  const safeSetPhase = useCallback((p: ExportPhase) => {
    if (isMountedRef.current) setPhase(p);
  }, []);
  const safeSetError = useCallback((e: string | null) => {
    if (isMountedRef.current) setError(e);
  }, []);
  const safeSetResult = useCallback((r: ExportResult | null) => {
    if (isMountedRef.current) setResult(r);
  }, []);

  // ─── Reset state on open ───────────────────────────────────────────
  useEffect(() => {
    if (isOpen) {
      setPhase("configure");
      setProgress(null);
      setError(null);
      setResult(null);
      setBlockedEffects([]);
      setBlockedImageAssets([]);
      setBlockedAudioAssets([]);
      exportAbortRef.current = false;
      setIsEditingName(false);
      setEditNameValue("");
      setIsRenaming(false);
    }
  }, [isOpen]);

  // ─── FFmpeg check ──────────────────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return;

    const checkFFmpeg = async () => {
      if (platform.isCapacitor()) {
        setFfmpegAvailable(false);
        return;
      }
      try {
        const module = await exportVideoModule();
        const available = await module.checkFFmpegAvailable();
        setFfmpegAvailable(available);
        if (available) {
          try {
            const version = await module.getFFmpegVersion();
            setFfmpegVersion(version);
          } catch {
            // Version detection is non-critical
          }
        }
      } catch (err) {
        console.error("[ExportDialog] FFmpeg check failed:", err);
        setFfmpegAvailable(false);
      }
    };

    checkFFmpeg();
  }, [isOpen]);

  // ─── Sequence duration (actual authored content) ───────────────────
  const sequenceDuration = getTimelineEndTime();

  // ─── Estimated file size ───────────────────────────────────────────
  const estimatedFileSize = (() => {
    if (sequenceDuration <= 0) return "—";
    const bytes =
      (selectedPreset.estimatedBitrateMbps * 1_000_000 * sequenceDuration) / 8;
    if (bytes < 1_000_000) return `~${(bytes / 1_000).toFixed(0)} KB`;
    if (bytes < 1_000_000_000) return `~${(bytes / 1_000_000).toFixed(1)} MB`;
    return `~${(bytes / 1_000_000_000).toFixed(2)} GB`;
  })();

  // ─── Format helpers ────────────────────────────────────────────────
  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const formatDuration = (seconds: number): string => {
    if (seconds <= 0) return "0:00";
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    if (hrs > 0)
      return `${hrs}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const formatMs = (ms: number): string => {
    if (ms < 1000) return `${ms.toFixed(0)}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  };

  // ─── Project Rename Handlers ───────────────────────────────────────
  const handleSaveName = useCallback(async () => {
    if (!project) return;
    const trimmed = editNameValue.trim();
    if (!trimmed || trimmed === project.name) {
      setIsEditingName(false);
      return;
    }

    if (countGraphemes(trimmed) > MAX_PROJECT_NAME_LENGTH) {
      return;
    }

    setIsRenaming(true);
    try {
      await renameProject(project.id, trimmed);
      setIsEditingName(false);
    } catch (err) {
      console.error("[ExportDialog] Failed to rename project:", err);
    } finally {
      setIsRenaming(false);
    }
  }, [editNameValue, project, renameProject]);

  const handleCancelRename = useCallback(() => {
    setIsEditingName(false);
  }, []);

  // ─── Output path picker ───────────────────────────────────────────
  const handleSelectOutputPath = useCallback(async () => {
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const ext = "mp4";
      const path = await save({
        defaultPath: `${project?.name || "video"}.${ext}`,
        filters: [{ name: "Video", extensions: [ext] }],
      });
      if (path) setOutputPath(path);
    } catch (err) {
      console.error("[ExportDialog] File picker failed:", err);
    }
  }, [project?.name, selectedPreset.codecValue]);

  // ─── Mobile Project Export Handler ──────────────────────────────────
  const handleExportProjectFile = useCallback(async () => {
    if (!project) return;
    try {
      const { toRustProject } = await import("@/types/serialization");
      const { gaps, markers } = useTimelineStore.getState();

      const rustProject = toRustProject(project, {
        tracks,
        clips,
        transitions,
        gaps,
        markers,
        mediaAssets,
      });

      const blob = new Blob([JSON.stringify(rustProject, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${project.name || "video-project"}.clypra`;
      a.click();
      URL.revokeObjectURL(url);

      // Close the modal upon successful export
      onClose();
    } catch (err) {
      console.error("[ExportDialog] Failed to export project file:", err);
    }
  }, [project, tracks, clips, transitions, mediaAssets, onClose]);

  // ─── Mobile Cloud Export Handler ────────────────────────────────────
  const handleCloudExport = useCallback(async () => {
    if (!project) return;
    setPhase("exporting");
    setError(null);
    setResult(null);
    setProgress(null);

    try {
      const { renderViaCloud } = await import("@/lib/export/cloudExport");
      const videoBlob = await renderViaCloud(
        project,
        {
          clips,
          tracks,
          transitions,
          mediaAssets,
          duration: sequenceDuration,
        },
        (progressInfo) => {
          setProgress({
            progress: progressInfo.progress,
            status: progressInfo.status,
          });
        },
      );

      // Save and share on mobile
      const filename = `${project.name || "video-cloud"}-${Date.now()}.mp4`;
      const sharedPath = await platform.saveAndShareVideo(videoBlob, filename);

      const cloudResult = {
        outputPath: sharedPath,
        totalFrames: Math.round(sequenceDuration * (project?.frameRate ?? 30)),
        totalTimeMs: 0,
        avgTimePerFrameMs: 0,
        cancelled: false,
      };
      setPhase("complete");
      setResult(cloudResult);
      recordCompletedExport(cloudResult);
    } catch (err: any) {
      console.error("[ExportDialog] Cloud render failed:", err);
      setError(err?.message || "Cloud rendering failed.");
      setPhase("error");
    }
  }, [
    project,
    clips,
    tracks,
    transitions,
    mediaAssets,
    sequenceDuration,
    recordCompletedExport,
  ]);

  // ─── Mobile capabilities check ─────────────────────────────────────
  useEffect(() => {
    if (!isOpen) return;

    if (platform.isCapacitor()) {
      const checkMobileCapabilities = async () => {
        try {
          const { isCloudRenderAvailable } =
            await import("@/lib/export/cloudExport");
          const cloudAvailable = await isCloudRenderAvailable();
          if (cloudAvailable) {
            setMobileExportMode("cloud");
          } else {
            setMobileExportMode("clypra");
          }
        } catch (err) {
          console.error("[ExportDialog] Capability check failed:", err);
          setMobileExportMode("clypra");
        }
      };
      checkMobileCapabilities();
    }
  }, [isOpen]);

  // ─── Export handler ────────────────────────────────────────────────
  const handleExport = useCallback(
    async (forceWithBaseTypography: boolean = false) => {
      if (!outputPath || !project) return;

      safeSetPhase("exporting");
      safeSetError(null);
      safeSetResult(null);
      safeSetProgress(null);
      exportAbortRef.current = false;
      cancelExportFnRef.current = null; // clear any stale cancel fn from previous export

      const controller = new AbortController();
      abortControllerRef.current = controller;

      try {
        // 1. Analyze the native zero-copy path only in Tauri. Browser and mobile
        // exports must use their platform-specific compatibility path; invoking a
        // Tauri IPC command there would turn a valid export into a false failure.
        if (platform.isTauri()) {
          const { analyzeNativeTimelineExport, runNativeTimelineExport } =
            await import("@/lib/export/nativeTimelineExport");
          const eligibility = analyzeNativeTimelineExport({
            clips,
            tracks,
            transitions,
            assets: mediaAssets,
            project,
            startTime: 0,
            endTime: sequenceDuration,
            outputPath,
            width: exportWidth,
            height: exportHeight,
            frameRate: exportFrameRate,
            codec: selectedPreset.codecValue as any,
            preset: selectedPreset.preset,
            crf: selectedPreset.crf,
            pixelFormat: selectedPreset.pixelFormat as any,
          });

          if (eligibility.eligible) {
            console.log(
              "[ExportDialog] Fast-Path: Native Hardware Acceleration activated!",
              eligibility.plan,
            );
            const nativeResult = await runNativeTimelineExport(
              eligibility.plan,
              {
                signal: controller.signal,
                onProgress: (p) =>
                  safeSetProgress({
                    currentFrame: p.currentFrame,
                    totalFrames: p.totalFrames,
                    progress: p.progress,
                    fps: p.fps,
                    rtf: p.rtf,
                    etaSeconds: p.etaSeconds,
                  }),
                onSessionReady: (cancel) => {
                  cancelExportFnRef.current = cancel;
                },
              },
            );

            if (!isMountedRef.current) return;

            if (!nativeResult.cancelled) {
              try {
                await embedProjectCoverArt(outputPath);
              } catch (coverArtError) {
                console.warn(
                  "[ExportDialog] Cover art embedding failed:",
                  coverArtError,
                );
              }
              const completedResult = {
                totalFrames: nativeResult.completedFrames,
                totalTimeMs: nativeResult.totalTimeMs,
                avgTimePerFrameMs:
                  nativeResult.totalTimeMs > 0 &&
                  nativeResult.completedFrames > 0
                    ? nativeResult.totalTimeMs / nativeResult.completedFrames
                    : 0,
                outputPath,
              };
              safeSetResult(completedResult);
              recordCompletedExport(completedResult);
              safeSetPhase("complete");
              return;
            } else {
              safeSetPhase("configure");
              return;
            }
          }
        }

        // 2. Fallback to Compositor export for complex layers / overlays
        const { exportVideo } = await exportVideoModule();

        const exportResult = await exportVideo({
          clips,
          tracks,
          transitions,
          assets: mediaAssets,
          project,
          epoch,
          startTime: 0,
          endTime: sequenceDuration,
          outputPath,
          width: exportWidth,
          height: exportHeight,
          // FIX (BUG-5): Explicitly pass frameRate from selected platform or project settings
          // so the user knows exactly what fps the export uses
          frameRate: exportFrameRate,
          codec: selectedPreset.codecValue as any,
          preset: selectedPreset.preset,
          crf: selectedPreset.crf,
          pixelFormat: selectedPreset.pixelFormat as any,
          signal: controller.signal,
          forceExportWithBaseTypography: forceWithBaseTypography,
          directGpuPipe: platform.isTauri(),
          onProgress: (p) => safeSetProgress(p),
          // FIX (BUG-C2): Receive the live cancel function as soon as FFmpeg starts.
          // Storing it in a ref lets handleCancelExport call it at any time.
          onSessionReady: (cancel) => {
            cancelExportFnRef.current = cancel;
          },
        });

        if (!isMountedRef.current) return;

        if (!exportResult.cancelled) {
          try {
            await embedProjectCoverArt(outputPath);
          } catch (coverArtError) {
            console.warn(
              "[ExportDialog] Cover art embedding failed:",
              coverArtError,
            );
          }
          const completedResult = {
            totalFrames: exportResult.totalFrames,
            totalTimeMs: exportResult.totalTimeMs,
            avgTimePerFrameMs: exportResult.avgTimePerFrameMs,
            outputPath,
            degradedTextEffects: exportResult.degradedTextEffects,
          };
          safeSetResult(completedResult);
          recordCompletedExport(completedResult);
          safeSetPhase("complete");
          if (
            exportResult.degradedTextEffects &&
            exportResult.degradedTextEffects.length > 0
          ) {
            toast.warning(
              "Video exported with base typography fallback for uncached effects.",
            );
          } else {
            toast.success("Video exported successfully!");
          }
        } else {
          safeSetPhase("configure");
          toast.info("Export cancelled");
        }
      } catch (err: any) {
        if (!isMountedRef.current) return;
        if (err?.name === "ExportBlockedError" || err?.missingEffects) {
          setBlockedEffects(err.missingEffects || []);
          setBlockedImageAssets(err.missingImageAssets || []);
          setBlockedAudioAssets(err.missingAudioAssets || []);
          setBlockedSubjectMattes(err.missingSubjectMattes || []);
          safeSetPhase("blocked-missing-effects");
          return;
        }
        const msg = err instanceof Error ? err.message : "Export failed";
        safeSetError(msg);
        safeSetPhase("error");
        toast.error(`Export failed: ${msg}`);
      } finally {
        abortControllerRef.current = null;
        cancelExportFnRef.current = null;
      }
    },
    [
      outputPath,
      project,
      clips,
      tracks,
      transitions,
      mediaAssets,
      epoch,
      selectedPreset,
      sequenceDuration,
      exportWidth,
      exportHeight,
      exportFrameRate,
      safeSetPhase,
      safeSetError,
      safeSetResult,
      safeSetProgress,
      recordCompletedExport,
      embedProjectCoverArt,
    ],
  );

  // FIX (BUG-C2): Actually cancel the backend FFmpeg session and stop the frame loop.
  // Previously this only reset the UI; FFmpeg kept running and writing output.
  const handleCancelExport = useCallback(async () => {
    exportAbortRef.current = true;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    if (cancelExportFnRef.current) {
      await cancelExportFnRef.current().catch(() => {});
      cancelExportFnRef.current = null;
    }
    safeSetPhase("configure");
    safeSetProgress(null);
    toast.info("Export cancelled");
  }, [safeSetPhase, safeSetProgress]);

  // ─── Reveal in Finder ──────────────────────────────────────────────
  const handleRevealInFinder = useCallback(async () => {
    if (!outputPath) return;
    try {
      const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
      await revealItemInDir(outputPath);
    } catch (err) {
      console.error("[ExportDialog] Reveal in finder failed:", err);
      toast.error("Failed to reveal export folder");
    }
  }, [outputPath]);

  // ─── Reset for another export ──────────────────────────────────────
  const handleExportAnother = useCallback(() => {
    setPhase("configure");
    setProgress(null);
    setResult(null);
    setError(null);
    setOutputPath("");
  }, []);

  // ─── Truncated path display ────────────────────────────────────────
  const displayPath = outputPath
    ? outputPath.length > 45
      ? "…" + outputPath.slice(-42)
      : outputPath
    : "";

  // ─── Can export check ─────────────────────────────────────────────
  const canExport =
    ffmpegAvailable === true &&
    outputPath.length > 0 &&
    sequenceDuration > 0 &&
    phase === "configure";

  return (
    <Modal
      isOpen={isOpen}
      onClose={phase === "exporting" ? () => {} : onClose}
      title={t("export.video")}
      size="lg"
    >
      <div className="flex flex-col md:flex-row h-full min-h-0">
        {/* ─── Left Sidebar: Preset Cards ─────────────────────────── */}
        <div className="w-full md:w-[200px] shrink-0 md:min-h-0 border-b md:border-b-0 md:border-r border-border-default/70 p-3 flex flex-row md:flex-col gap-2 overflow-x-auto md:overflow-x-hidden md:overflow-y-auto scrollbar-none items-center md:items-stretch">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-text-muted px-0.5 hidden md:block">
            {t("export.preset")}
          </div>

          {PRESET_ORDER.map((key) => {
            const tier = getQualityTierForPreset(key);
            const resolved = resolveExportDimensions(projectW, projectH, tier);
            const dynamicConfig = {
              ...PRESET_CONFIGS[key],
              resolution: `${resolved.width}×${resolved.height}`,
            };
            return (
              <ExportPresetCard
                key={key}
                presetKey={key}
                config={dynamicConfig}
                selected={preset === key}
                disabled={phase === "exporting"}
                onSelect={() => setPreset(key)}
              />
            );
          })}

          {/* Media Engine status — bottom of sidebar */}
          {!platform.isCapacitor() && (
            <div className="hidden md:block mt-auto pt-3 border-t border-border shrink-0">
              {ffmpegAvailable === null && (
                <div className="flex items-center gap-2 px-1">
                  <div className="w-2 h-2 rounded-full bg-text-muted/30 animate-pulse" />
                  <span className="text-[10px] text-text-muted">
                    Checking export engine…
                  </span>
                </div>
              )}
              {ffmpegAvailable === true && (
                <div className="flex items-center gap-2 px-1">
                  <div className="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_4px_--theme(--color-emerald-500/50)]" />
                  <span
                    className="text-[10px] text-text-muted truncate"
                    title={
                      cleanEngineVersion(ffmpegVersion)
                        ? `Clypra Media Engine (Bundled · v${cleanEngineVersion(ffmpegVersion)})`
                        : "Clypra Media Engine (Bundled)"
                    }
                  >
                    {cleanEngineVersion(ffmpegVersion)
                      ? `Export engine ready (v${cleanEngineVersion(ffmpegVersion)})`
                      : "Export engine ready"}
                  </span>
                </div>
              )}
              {ffmpegAvailable === false && (
                <div className="flex items-start gap-2 px-1">
                  <div className="w-2 h-2 rounded-full bg-destructive mt-0.5 shrink-0" />
                  <div>
                    <span className="text-[10px] font-medium text-destructive block">
                      Export engine unavailable
                    </span>
                    <span className="text-[9px] text-text-muted leading-tight block mt-0.5">
                      Please restart Clypra
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ─── Right Panel ────────────────────────────────────────── */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* ═══ PHASE: Configure ═══ */}
          {phase === "configure" && (
            <>
              <div className="flex-1 p-5 space-y-5 overflow-y-auto">
                {/* Project Summary */}
                {project && (
                  <section>
                    <h3 className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-2.5">
                      Project
                    </h3>
                    <div className="rounded-lg border border-border/40 bg-surface-raised/40 p-3 space-y-0.5">
                      <div className="flex items-center justify-between py-1.5 min-h-[32px]">
                        <div className="flex items-center gap-2 text-text-muted">
                          <Film className="w-3.5 h-3.5" />
                          <span className="text-[12px]">Name</span>
                        </div>
                        {isEditingName ? (
                          <div className="flex items-center gap-1.5 flex-1 justify-end pl-4">
                            <input
                              type="text"
                              value={editNameValue}
                              onChange={(e) => setEditNameValue(e.target.value)}
                              onBlur={handleSaveName}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") handleSaveName();
                                if (e.key === "Escape") handleCancelRename();
                              }}
                              autoFocus
                              disabled={isRenaming}
                              maxLength={MAX_PROJECT_NAME_LENGTH}
                              className="w-full max-w-[180px] px-2 py-0.5 rounded bg-surface-input border border-border text-[12px] text-text-primary text-right focus:outline-none focus:border-accent focus:bg-surface-hover transition-all"
                            />
                            <button
                              onClick={handleSaveName}
                              disabled={
                                isRenaming ||
                                !editNameValue.trim() ||
                                countGraphemes(editNameValue) >
                                  MAX_PROJECT_NAME_LENGTH
                              }
                              className="text-accent hover:text-accent-soft disabled:opacity-30 disabled:cursor-not-allowed p-1 rounded hover:bg-surface-hover cursor-pointer flex items-center justify-center shrink-0"
                              title="Save Name"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={handleCancelRename}
                              disabled={isRenaming}
                              className="text-text-muted hover:text-text-primary disabled:opacity-30 disabled:cursor-not-allowed p-1 rounded hover:bg-surface-hover cursor-pointer flex items-center justify-center shrink-0"
                              title="Cancel"
                            >
                              <CloseIcon className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setEditNameValue(project.name);
                              setIsEditingName(true);
                            }}
                            className="group flex items-center gap-1.5 hover:text-accent text-[12px] font-medium text-text-primary transition-colors cursor-pointer text-right max-w-[240px] truncate"
                            title="Click to rename project"
                          >
                            <span className="truncate">{project.name}</span>
                            <Pencil className="w-3.5 h-3.5 text-text-muted group-hover:text-accent opacity-0 group-hover:opacity-100 transition-opacity" />
                          </button>
                        )}
                      </div>
                      <DetailRow
                        label="Duration"
                        value={formatDuration(sequenceDuration)}
                        icon={RecentIcon}
                      />
                      <DetailRow
                        label="Canvas"
                        value={`${project.canvasWidth}×${project.canvasHeight}`}
                        icon={Monitor}
                      />
                      <DetailRow
                        label="Frame Rate"
                        value={`${project.frameRate} fps`}
                      />
                    </div>
                  </section>
                )}

                {/* Export Details */}
                <section>
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <h3 className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                      {t("export.settings")}
                    </h3>
                    {exportQualityAdvice.isBestMatch && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-400 border border-emerald-500/25">
                        {t("export.recommendation.bestMatch")}
                      </span>
                    )}
                  </div>
                  <div className="rounded-lg border border-border/40 bg-surface-raised/40 p-3 space-y-0.5">
                    <DetailRow
                      label="Resolution"
                      value={`${exportWidth}×${exportHeight}`}
                      icon={Monitor}
                    />
                    <DetailRow
                      label="Codec"
                      value={selectedPreset.codecLabel}
                    />
                    <DetailRow
                      label="Quality"
                      value={`CRF ${selectedPreset.crf} / ${selectedPreset.preset}`}
                    />
                    <DetailRow
                      label="Pixel Format"
                      value={selectedPreset.pixelFormat}
                    />
                    {/* FIX (BUG-5): Show the frame rate that will be used in the export */}
                    <DetailRow
                      label="Frame Rate"
                      value={`${exportFrameRate} fps`}
                    />
                    <DetailRow
                      label={t("export.fileSize")}
                      value={estimatedFileSize}
                      icon={HardDrive}
                    />
                  </div>
                  {exportQualityAdvice.isUpscale &&
                    exportQualityAdvice.sourceTier && (
                      <div
                        role="status"
                        className="mt-2.5 flex items-start gap-2.5 p-2.5 rounded-lg border border-amber-500/25 bg-amber-500/8 text-[11px]"
                      >
                        <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <p className="font-semibold text-amber-400">
                            {t("export.recommendation.upscaleTitle", {
                              source: exportQualityAdvice.sourceTier,
                              target: exportQualityAdvice.targetTier,
                            })}
                          </p>
                          <p className="text-text-muted mt-0.5 leading-snug">
                            {t("export.recommendation.upscaleBody", {
                              source: exportQualityAdvice.sourceTier,
                              target: exportQualityAdvice.targetTier,
                            })}
                          </p>
                        </div>
                      </div>
                    )}
                </section>

                {/* Social Platform Delivery Targets (B2) */}
                <section>
                  <h3 className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-2">
                    {t("export.platform.title")}
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedPlatformId(null)}
                      className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                        selectedPlatformId === null
                          ? "bg-accent/15 border-accent text-text-primary font-medium"
                          : "bg-surface-raised/40 border-border/50 text-text-muted hover:text-text-primary"
                      }`}
                    >
                      {t("export.platform.custom")}
                    </button>
                    {SOCIAL_PLATFORM_PRESETS.map((platformPreset) => (
                      <button
                        key={platformPreset.id}
                        type="button"
                        onClick={() => setSelectedPlatformId(platformPreset.id)}
                        className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                          selectedPlatformId === platformPreset.id
                            ? "bg-accent/15 border-accent text-text-primary font-medium"
                            : "bg-surface-raised/40 border-border/50 text-text-muted hover:text-text-primary"
                        }`}
                      >
                        {platformPreset.name}
                      </button>
                    ))}
                  </div>
                  {selectedPlatform && (
                    <div className="mt-2 rounded-lg border border-border/40 bg-surface-raised/30 p-2.5 text-[11px] space-y-1">
                      <div className="flex items-center justify-between text-text-secondary">
                        <span>{t("export.platform.targetSpec")}</span>
                        <span className="font-mono text-text-primary">
                          {selectedPlatform.width}×{selectedPlatform.height} ·{" "}
                          {selectedPlatform.frameRate} fps
                        </span>
                      </div>
                      {sequenceDuration > selectedPlatform.maxDurationSeconds && (
                        <p className="text-amber-400 leading-snug" role="alert">
                          {t("export.platform.durationWarning", {
                            platform: selectedPlatform.name,
                            maxSeconds: String(
                              selectedPlatform.maxDurationSeconds,
                            ),
                          })}
                        </p>
                      )}
                    </div>
                  )}
                </section>

                {/* Output/Sharing section */}
                {platform.isCapacitor() ? (
                  <section>
                    <h3 className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-2.5">
                      Mobile Export
                    </h3>
                    {mobileExportMode === "cloud" && (
                      <div className="rounded-lg border border-accent/20 bg-accent/2 p-4 flex gap-3 items-start">
                        <Cloud className="w-5 h-5 text-accent shrink-0 mt-0.5" />
                        <div>
                          <h4 className="text-xs font-semibold text-text-primary mb-1">
                            Cloud Rendering Fallback
                          </h4>
                          <p className="text-[11px] text-text-muted leading-relaxed">
                            On-device hardware encoding is unsupported or
                            disabled. We will render your project securely on
                            our Cloud Render Worker service and download the
                            finished MP4 video.
                          </p>
                        </div>
                      </div>
                    )}
                    {mobileExportMode === "clypra" && (
                      <div className="rounded-lg border border-amber-500/20 bg-amber-500/2 p-4 flex gap-3 items-start">
                        <Download className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <h4 className="text-xs font-semibold text-text-primary mb-1">
                            Project File Export Fallback
                          </h4>
                          <p className="text-[11px] text-text-muted leading-relaxed">
                            On-device encoding and Cloud Rendering are currently
                            unavailable. You can export the project metadata
                            file (.clypra) and open it on Clypra Desktop to
                            render it at full quality.
                          </p>
                        </div>
                      </div>
                    )}
                  </section>
                ) : (
                  <section>
                    <h3 className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-2.5">
                      Output
                    </h3>
                    <div className="flex items-center gap-2">
                      <div
                        className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-lg border text-[12px] min-w-0 ${outputPath ? "border-border bg-surface-input text-text-primary" : "border-border-subtle bg-surface-panel/40 text-text-muted"}`}
                      >
                        <RevealFolderIcon className="w-3.5 h-3.5 shrink-0 text-text-muted" />
                        <span className="truncate">
                          {displayPath || "No output file selected…"}
                        </span>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleSelectOutputPath}
                        className="shrink-0 text-[12px] cursor-pointer"
                      >
                        Browse
                      </Button>
                    </div>
                  </section>
                )}

                {recentProjectExports.length > 0 && (
                  <section>
                    <h3 className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-2.5 flex items-center gap-1.5">
                      <RecentIcon className="w-3.5 h-3.5" />
                      Recent Exports
                    </h3>
                    <div className="rounded-lg border border-border/40 bg-surface-raised/40 divide-y divide-border-subtle">
                      {recentProjectExports.map((entry) => (
                        <div key={entry.id} className="px-3 py-2.5 text-[11px]">
                          <div className="flex items-center justify-between gap-3">
                            <span
                              className="font-medium text-text-primary truncate"
                              title={entry.outputPath}
                            >
                              {entry.outputPath.split("/").pop() ||
                                entry.outputPath}
                            </span>
                            <span className="text-text-muted shrink-0">
                              {new Date(entry.exportedAt).toLocaleDateString()}
                            </span>
                          </div>
                          <div className="mt-1 text-text-muted">
                            {entry.degradedTextEffects.length > 0
                              ? `Base typography fallback (${entry.degradedTextEffects.length} effect${entry.degradedTextEffects.length === 1 ? "" : "s"})`
                              : `${entry.totalFrames.toLocaleString()} frames`}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Empty timeline warning */}
                {sequenceDuration <= 0 && (
                  <div className="flex items-start gap-3 p-3 bg-amber-500/8 border border-amber-500/20 rounded-lg">
                    <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <p className="text-[12px] font-medium text-amber-400">
                        {t("export.noContent")}
                      </p>
                      <p className="text-[11px] text-text-muted mt-0.5 leading-relaxed">
                        {t("export.addClipsPrompt")}
                      </p>
                    </div>
                  </div>
                )}

                {/* FFmpeg Warning (inline, only if missing and not on Capacitor) */}
                {ffmpegAvailable === false && !platform.isCapacitor() && (
                  <div className="flex items-start gap-3 p-3 bg-destructive/8 border border-destructive/20 rounded-lg">
                    <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                    <div className="flex-1 min-w-0">
                      <p className="text-[12px] font-medium text-destructive">
                        Export Engine Unavailable
                      </p>
                      <p className="text-[11px] text-text-muted mt-0.5 leading-relaxed">
                        The video export engine could not be initialized. Please
                        restart Clypra or contact support if the issue persists.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="px-5 py-3 border-t border-border flex items-center justify-end gap-2 shrink-0">
                <Button
                  variant="ghost"
                  onClick={onClose}
                  className="cursor-pointer"
                >
                  {t("common.actions.cancel")}
                </Button>
                {platform.isCapacitor() ? (
                  <Button
                    variant="default"
                    onClick={
                      mobileExportMode === "cloud"
                        ? handleCloudExport
                        : handleExportProjectFile
                    }
                    disabled={sequenceDuration <= 0}
                    className="min-w-[150px] cursor-pointer"
                    style={{
                      background:
                        sequenceDuration > 0
                          ? "linear-gradient(135deg, var(--color-accent), var(--color-accent-soft))"
                          : undefined,
                    }}
                  >
                    {mobileExportMode === "cloud"
                      ? "Cloud Render Video"
                      : "Export Project File"}
                  </Button>
                ) : (
                  <Button
                    variant="default"
                    onClick={() => handleExport(false)}
                    disabled={!canExport}
                    className="min-w-[100px] cursor-pointer"
                    style={{
                      background: canExport
                        ? "linear-gradient(135deg, var(--color-accent), var(--color-accent-soft))"
                        : undefined,
                    }}
                  >
                    {t("common.actions.export")}
                  </Button>
                )}
              </div>
            </>
          )}

          {/* ═══ PHASE: Exporting ═══ */}
          {phase === "exporting" && (
            <div className="flex-1 min-h-0 overflow-y-auto p-6">
              <div className="min-h-full flex flex-col items-center justify-center space-y-6">
                <ProgressRing progress={progress?.progress || 0} />

                <div className="w-full max-w-[320px] text-center space-y-3">
                  <h3 className="text-[15px] font-semibold text-text-primary tracking-tight">
                    Exporting Video…
                  </h3>

                  {progress && (
                    <div className="space-y-2">
                      {progress.status && (
                        <p className="text-[12px] font-medium text-accent animate-pulse mb-2">
                          {progress.status}
                        </p>
                      )}
                      {progress.currentFrame !== undefined &&
                      progress.totalFrames !== undefined ? (
                        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 p-3 rounded-lg border border-border/40 bg-surface-panel/40 text-[11px]">
                          <div className="text-left text-text-muted">
                            Frames
                          </div>
                          <div className="text-right font-medium text-text-primary tabular-nums">
                            {progress.currentFrame} / {progress.totalFrames}
                          </div>

                          {progress.fps !== undefined && (
                            <>
                              <div className="text-left text-text-muted">
                                Speed
                              </div>
                              <div className="text-right font-medium text-text-primary tabular-nums">
                                {progress.fps.toFixed(1)} fps
                                {progress.rtf !== undefined ? (
                                  <span className="text-text-muted text-[10px] ml-1.5 font-normal">
                                    ({progress.rtf.toFixed(2)}x RTF)
                                  </span>
                                ) : null}
                              </div>
                            </>
                          )}

                          {progress.etaSeconds !== undefined && (
                            <>
                              <div className="text-left text-text-muted">
                                Time Remaining
                              </div>
                              <div className="text-right font-medium text-text-primary tabular-nums">
                                {formatTime(progress.etaSeconds)}
                              </div>
                            </>
                          )}
                        </div>
                      ) : null}
                    </div>
                  )}

                  {/* Cancel button during export */}
                  <div className="pt-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleCancelExport}
                      className="text-[11px] gap-1.5 text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Cancel Export
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ═══ PHASE: Complete ═══ */}
          {phase === "complete" && (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-6 space-y-6 overflow-y-auto">
              <SuccessCheck />

              <div className="w-full max-w-[360px] text-center space-y-4">
                <div>
                  <h3 className="text-[16px] font-bold text-text-primary tracking-tight">
                    {t("export.complete")}
                  </h3>
                  <p className="text-[12px] text-text-muted mt-1 leading-relaxed">
                    Your video has been successfully generated and saved to your
                    device.
                  </p>
                </div>

                {result && (
                  <div className="p-3 rounded-lg border border-border/40 bg-surface-panel/40 text-[11px] space-y-1.5 text-left">
                    {result.totalTimeMs > 0 && (
                      <div className="flex justify-between">
                        <span className="text-text-muted">
                          Total Render Time
                        </span>
                        <span className="font-medium text-text-primary">
                          {formatMs(result.totalTimeMs)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-text-muted">Rendered Frames</span>
                      <span className="font-medium text-text-primary">
                        {result.totalFrames} frames
                      </span>
                    </div>
                    {result.avgTimePerFrameMs > 0 && (
                      <div className="flex justify-between">
                        <span className="text-text-muted">Average Speed</span>
                        <span className="font-medium text-text-primary">
                          {(1000 / result.avgTimePerFrameMs).toFixed(1)} fps (
                          {result.avgTimePerFrameMs.toFixed(1)}ms/f)
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-text-muted">
                        {platform.isCapacitor() ? "Shared File" : "Saved Path"}
                      </span>
                      <span
                        className="font-medium text-accent truncate max-w-[220px]"
                        title={
                          platform.isCapacitor()
                            ? result.outputPath?.split("/").pop()
                            : outputPath
                        }
                      >
                        {platform.isCapacitor()
                          ? result.outputPath?.split("/").pop()
                          : displayPath}
                      </span>
                    </div>
                  </div>
                )}

                {result?.degradedTextEffects &&
                  result.degradedTextEffects.length > 0 && (
                    <div className="w-full max-w-[360px] rounded-lg border border-amber-500/25 bg-amber-500/8 p-3 text-left text-[11px]">
                      <div className="font-semibold text-amber-400">
                        Export completed with base typography fallback
                      </div>
                      <p className="mt-1 text-text-muted leading-relaxed">
                        The following uncached text effects were rendered with
                        their base typography. This result was recorded in
                        export history.
                      </p>
                      <div className="mt-2 space-y-1 text-text-primary">
                        {result.degradedTextEffects.map((effect) => (
                          <div
                            key={`${effect.clipId}-${effect.styleId}`}
                            className="flex justify-between gap-3"
                          >
                            <span className="truncate">
                              {effect.clipName || effect.clipId}
                            </span>
                            <span className="font-mono text-[10px] text-amber-300 shrink-0">
                              {effect.styleId}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                <div className="flex items-center justify-center gap-2 pt-2">
                  {!platform.isCapacitor() && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleRevealInFinder}
                      className="text-[11px]"
                    >
                      Reveal in Finder
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleExportAnother}
                    className="text-[11px] gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Export Another
                  </Button>
                  <Button
                    variant="default"
                    size="sm"
                    onClick={onClose}
                    className="text-[11px]"
                  >
                    Done
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* ═══ PHASE: Error ═══ */}
          {phase === "error" && (
            <div className="flex-1 flex flex-col items-center justify-center p-6 space-y-5">
              <div className="w-16 h-16 rounded-full bg-destructive/10 flex items-center justify-center text-destructive">
                <AlertCircle className="w-8 h-8" />
              </div>

              <div className="w-full max-w-[320px] text-center space-y-4">
                <div>
                  <h3 className="text-[15px] font-bold text-text-primary tracking-tight">
                    {t("export.failed")}
                  </h3>
                  <p className="text-[11px] text-text-muted mt-1 leading-relaxed">
                    An error occurred during the rendering and encoding process.
                  </p>
                </div>

                {error && (
                  <div className="p-3 rounded-lg border border-destructive/20 bg-destructive/5 text-destructive text-[11px] text-left leading-normal font-mono break-all max-h-[120px] overflow-y-auto scrollbar-thin">
                    {error}
                  </div>
                )}

                <div className="flex items-center justify-center gap-2 pt-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleExportAnother}
                    className="text-[11px]"
                  >
                    {t("common.actions.tryAgain")}
                  </Button>
                  <Button
                    variant="default"
                    size="sm"
                    onClick={onClose}
                    className="text-[11px]"
                  >
                    {t("common.actions.close")}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* ═══ PHASE: Blocked - Missing Dependencies ═══ */}
          {phase === "blocked-missing-effects" && (
            <div className="flex-1 flex flex-col items-center justify-center p-6 space-y-5 overflow-y-auto">
              <div className="w-16 h-16 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500">
                <AlertCircle className="w-8 h-8" />
              </div>

              <div className="w-full max-w-[420px] text-center space-y-4">
                <div>
                  <h3 className="text-[15px] font-bold text-text-primary tracking-tight">
                    Export Blocked: Missing Dependencies
                  </h3>
                  <p className="text-[11px] text-text-muted mt-1 leading-relaxed">
                    Clypra prevents silent visual degradation and missing image
                    content.
                    {blockedImageAssets.length > 0 ||
                    blockedAudioAssets.length > 0
                      ? " Restore the missing media assets below before exporting; media cannot be force-exported."
                      : " Restore the dependencies below before exporting, or explicitly force-export with base typography."}
                  </p>
                </div>

                <div className="p-3 rounded-lg border border-amber-500/20 bg-amber-500/5 text-[11px] text-left space-y-2 max-h-[140px] overflow-y-auto scrollbar-thin">
                  {blockedEffects.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex justify-between items-center text-text-primary"
                    >
                      <span className="font-medium truncate max-w-[200px]">
                        "{item.clipName}"
                      </span>
                      <span className="text-amber-400 font-mono text-[10px]">
                        style: {item.styleId}
                      </span>
                    </div>
                  ))}
                  {blockedImageAssets.map((item) => (
                    <div
                      key={`${item.clipId}-${item.assetId}`}
                      className="flex justify-between items-center text-text-primary"
                    >
                      <span className="font-medium truncate max-w-[200px]">
                        "{item.clipName}"
                      </span>
                      <span className="text-amber-400 font-mono text-[10px]">
                        image: {item.assetId}
                      </span>
                    </div>
                  ))}
                  {blockedAudioAssets.map((item) => (
                    <div
                      key={`${item.clipId}-${item.assetId}`}
                      className="flex justify-between items-center text-text-primary"
                    >
                      <span className="font-medium truncate max-w-[200px]">
                        "{item.clipName}"
                      </span>
                      <span className="text-amber-400 font-mono text-[10px]">
                        audio: {item.assetId}
                      </span>
                    </div>
                  ))}
                  {blockedSubjectMattes.map((item) => (
                    <div
                      key={`${item.clipId}-${item.sourceClipId}-${item.reason}`}
                      className="flex justify-between items-center text-text-primary"
                    >
                      <span className="font-medium truncate max-w-[240px]">
                        "{item.clipName}"
                      </span>
                      <span className="text-amber-400 font-mono text-[10px]">
                        matte: {item.reason === "range-not-covered" ? "not baked for export range" : item.reason}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col gap-2 pt-2">
                  <Button
                    variant="default"
                    size="sm"
                    onClick={() => safeSetPhase("configure")}
                    className="text-[11px] w-full"
                  >
                    Cancel Export (Recommended)
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleExport(false)}
                    className="text-[11px] w-full"
                  >
                    {blockedImageAssets.length > 0 ||
                    blockedAudioAssets.length > 0
                      ? "Retry Export"
                      : "Retry Connection"}
                  </Button>
                  {blockedEffects.length > 0 &&
                    blockedImageAssets.length === 0 &&
                    blockedAudioAssets.length === 0 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleExport(true)}
                        className="text-[11px] text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 w-full"
                      >
                        Force Export with Base Typography
                      </Button>
                    )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
