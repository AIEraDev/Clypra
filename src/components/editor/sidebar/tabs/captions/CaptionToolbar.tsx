import React, { useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { DownloadIcon, PlusIcon, UploadIcon } from "@/components/ui/icons";
import { findFillerWordIndices } from "@/features/social-shorts/transcriptEditing";
import { useTimelineStore } from "@/store/timelineStore";
import { useHistoryStore } from "@/store/historyStore";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import type { TextClip } from "@/types";
import type { CaptionToolbarProps } from "./types";

/**
 * Section D — Import / Export / Add Cue toolbar and error display.
 *
 * The hidden <input type="file"> lives here so the ref is fully co-located
 * with handleFileChange. The parent receives the file-change callback via
 * onFileChange and the import trigger via onImportClick (which clicks the
 * internal ref). The error message is rendered here because it sits
 * visually between the toolbar and the cue list.
 */
export const CaptionToolbar: React.FC<CaptionToolbarProps> = ({
  canImport,
  canExport,
  errorMsg,
  onExportSrt,
  onFileChange,
  onAddCue,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fillerStatus, setFillerStatus] = useState<string | null>(null);

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleRemoveFillerWords = () => {
    const captionClips = useTimelineStore
      .getState()
      .clips.filter(
        (c): c is TextClip =>
          c.kind === "text" && (c as TextClip).textRole === "caption",
      );
    let removedCount = 0;
    for (const clip of captionClips) {
      if (!clip.words || clip.words.length === 0) continue;
      const fillerIdx = new Set(findFillerWordIndices(clip.words));
      if (fillerIdx.size === 0) continue;
      removedCount += fillerIdx.size;
      const nextWords = clip.words.filter((_, i) => !fillerIdx.has(i));
      const nextText = nextWords.map((w) => w.word).join(" ");
      useHistoryStore.getState().execute(
        new UpdateClipCommand(
          clip.id,
          { text: clip.text, words: clip.words } as Partial<TextClip>,
          { text: nextText, words: nextWords } as Partial<TextClip>,
        ),
      );
    }
    setFillerStatus(
      removedCount > 0
        ? `Removed ${removedCount} filler word${removedCount === 1 ? "" : "s"}.`
        : "No filler words found.",
    );
  };

  return (
    <>
      {/* Hidden file input for SRT / VTT import */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={onFileChange}
        accept=".srt,.vtt"
        className="hidden"
      />

      {/* Section label */}
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-widest text-text-muted/70">
        Captions
      </div>

      {/* Toolbar buttons */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          onClick={handleImportClick}
          disabled={!canImport}
          title="Select a published style and a media clip before importing"
          className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg bg-surface-raised border border-border-default hover:border-accent/40 text-[11px] font-semibold text-text-primary transition-all disabled:opacity-35 disabled:pointer-events-none"
        >
          <UploadIcon className="w-3 h-3 text-accent" />
          Import
        </button>
        <button
          onClick={onExportSrt}
          disabled={!canExport}
          className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg bg-surface-raised border border-border-default hover:border-accent/40 text-[11px] font-semibold text-text-primary transition-all disabled:opacity-35 disabled:pointer-events-none"
        >
          <DownloadIcon className="w-3 h-3 text-accent" />
          Export SRT
        </button>
        <button
          onClick={onAddCue}
          className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg bg-surface-raised border border-border-default hover:border-accent/40 text-[11px] font-semibold text-text-primary transition-all"
        >
          <PlusIcon className="w-3 h-3 text-accent" />
          Add Cue
        </button>
      </div>

      {/* Release 9c: One-click Remove Filler Words */}
      <button
        type="button"
        onClick={handleRemoveFillerWords}
        className="w-full h-7 px-2 rounded-lg bg-surface-raised border border-border-default hover:border-accent/40 text-[11px] font-medium text-text-secondary hover:text-text-primary transition-all cursor-pointer"
      >
        Remove Filler Words (um, uh, you know)
      </button>
      {fillerStatus && (
        <p className="text-[10px] text-text-muted">{fillerStatus}</p>
      )}

      {/* Error message */}
      {errorMsg && (
        <div className="flex items-start gap-2 p-2 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-xs">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="flex-1">{errorMsg}</span>
        </div>
      )}
    </>
  );
};
