import React, { useRef } from "react";
import { AlertCircle } from "lucide-react";
import { DownloadIcon, PlusIcon, UploadIcon } from "@/components/ui/icons";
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

  const handleImportClick = () => {
    fileInputRef.current?.click();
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
