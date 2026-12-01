import React, { useRef, useState, useCallback, useEffect } from "react";
import { AlertCircle, Settings, Sparkles } from "lucide-react";
import { SpinnerIcon } from "@/components/ui/icons";
import { ClypraProgressBar } from "@/components/ui/primitives";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "@/lib/toast";
import type { CaptionPacingPreset } from "@/features/subtitles/segmentation";
import type { CaptionGeneratePanelProps } from "./types";
/**
 * Section B: Model status, pacing preset selector, and the auto-generate CTA.
 *
 * Owns `isGenerating`, `generationProgress`, `isDownloadingModel`, and the
 * active job ID ref locally (they are only relevant to this panel's visual
 * state). The generation logic itself lives in `useCaptionsTab` and is
 * invoked via the `onGenerate` callback.
 */
export const CaptionGeneratePanel: React.FC<CaptionGeneratePanelProps> = ({
  selectedModel,
  captionLanguage,
  isModelDownloaded,
  modelProgressBytes,
  modelTotalBytes,
  hasSelectedTemplate,
  hasSelectedMediaClips,
  pacingPreset,
  onGenerate,
  onDownloadModel,
  onPacingChange,
  onOpenSettings,
}) => {
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState<string | null>(
    null,
  );
  const [isDownloadingModel, setIsDownloadingModel] = useState(false);
  // The active job ID is stored in a ref so the unmount cleanup effect can
  // read the latest value without being part of its dependency array.
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const activeJobIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeJobIdRef.current = activeJobId;
  }, [activeJobId]);
  // Cancel any in-flight Whisper job when this panel unmounts.
  useEffect(() => {
    return () => {
      const jobId = activeJobIdRef.current;
      if (jobId) {
        void invoke("cancel_caption_transcription", { jobId }).catch(
          (error) => {
            console.warn(
              "[CaptionGeneratePanel] Failed to cancel caption job on unmount:",
              error,
            );
          },
        );
      }
    };
  }, []);
  const handleCancelGeneration = useCallback(async () => {
    // The panel owns the current job ID (the hook's handleAutoGenerate drives
    // it via the activeJobIdSetter passed into onGenerate). Cancel the
    // in-flight job, then reset our visual state.
    if (activeJobId) {
      try {
        await invoke("cancel_caption_transcription", { jobId: activeJobId });
      } catch (e) {
        console.warn("[CaptionGeneratePanel] Cancel caption failed:", e);
      }
    }
    setIsGenerating(false);
    setGenerationProgress(null);
    setActiveJobId(null);
    toast.info("Transcription cancelled");
  }, [activeJobId]);
  const handleGenerate = async () => {
    setIsGenerating(true);
    setGenerationProgress("Extracting timeline audio & running Whisper…");
    try {
      await onGenerate(setGenerationProgress, setActiveJobId);
    } finally {
      setIsGenerating(false);
      setGenerationProgress(null);
    }
  };
  const handleDownload = async () => {
    setIsDownloadingModel(true);
    try {
      await onDownloadModel();
    } finally {
      setIsDownloadingModel(false);
    }
  };
  return (
    <div className="space-y-1.5 p-2 rounded-md bg-surface-raised/40 border border-border-subtle">
      {/* Header */}
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-text-muted/70 flex items-center gap-1.5">
          Create captions
        </span>
        <button
          onClick={onOpenSettings}
          className="text-[11px] text-accent hover:underline flex items-center gap-1 font-medium cursor-pointer"
        >
          <Settings className="w-3 h-3" />
          {selectedModel} ({captionLanguage})
        </button>
      </div>
      {/* Model status — stays in the creation flow; settings is only the management surface */}
      {!isModelDownloaded && (
        <div className="flex items-start gap-2 p-2 rounded-md bg-status-warning/8 border border-status-warning/20 text-[11px] text-status-warning">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <div className="flex-1">
            <span className="block">
              Model "{selectedModel}" is required for local generation.
            </span>
            <button
              type="button"
              onClick={handleDownload}
              disabled={isDownloadingModel}
              className="mt-1 inline-flex items-center gap-1 rounded border border-status-warning/40 px-2 py-1 font-semibold disabled:opacity-60 cursor-pointer"
            >
              {isDownloadingModel ? "Downloading…" : "Download model"}
            </button>
            <button
              onClick={onOpenSettings}
              className="ml-2 underline font-semibold cursor-pointer"
            >
              Manage in Settings
            </button>
            {isDownloadingModel && modelTotalBytes > 0 && (
              <span className="ml-2">
                {Math.round((modelProgressBytes / modelTotalBytes) * 100)}%
              </span>
            )}
          </div>
        </div>
      )}
      {/* Media clip requirement hint */}
      {!hasSelectedMediaClips && (
        <p className="rounded-md border border-border-default bg-background/40 p-2 text-[10px] text-text-muted">
          Select a video or audio clip on the timeline to create or import
          captions for it.
        </p>
      )}
      {/* Pacing preset selector */}
      <div className="flex flex-col gap-1">
        <label className="text-[10px] font-semibold uppercase text-text-muted/60">
          Pacing & Chunking
        </label>
        <div className="grid grid-cols-3 gap-1 text-[11px]">
          {(
            [
              {
                value: "standard" as CaptionPacingPreset,
                label: "Standard",
                title: "Standard 1-2 line broadcast subtitles (38 chars/line)",
              },
              {
                value: "kinetic" as CaptionPacingPreset,
                label: "Kinetic",
                title: "Shorts/Reels punchy word-pop (1-3 words/clip)",
              },
              {
                value: "phrase" as CaptionPacingPreset,
                label: "Phrase",
                title: "Balanced phrase chunks (5-8 words/clip)",
              },
            ] as const
          ).map(({ value, label, title }) => (
            <button
              key={value}
              onClick={() => onPacingChange(value)}
              className={`py-1 rounded-sm font-semibold transition-all border cursor-pointer hover:bg-accent-primary/40 ${pacingPreset === value ? "border-accent-primary bg-accent-primary/20" : "text-text-muted hover:text-text-primary"}`}
              title={title}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {/* Generate CTA + progress */}
      <div className="space-y-1.5">
        <button
          onClick={handleGenerate}
          disabled={
            isGenerating ||
            !isModelDownloaded ||
            !hasSelectedTemplate ||
            !hasSelectedMediaClips
          }
          className="w-full h-9 flex items-center justify-center gap-2 rounded-md text-xs font-bold transition-all border border-accent-primary bg-accent-primary/20 disabled:cursor-not-allowed"
        >
          {isGenerating && <SpinnerIcon className="w-3.5 h-3.5 animate-spin" />}
          {isGenerating
            ? generationProgress || "Generating captions…"
            : "Generate captions"}
        </button>
        {isGenerating && (
          <div className="flex items-center gap-2 mt-2">
            <div className="flex-1">
              <ClypraProgressBar
                size="xs"
                variant="gradient"
                animated={true}
                className="px-0.5"
              />
            </div>
            <button
              type="button"
              onClick={handleCancelGeneration}
              className="px-2.5 py-1 text-[11px] font-semibold text-text-secondary hover:text-text-primary bg-surface-hover hover:bg-surface-hover rounded-md border border-border-default transition-colors"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
