import React, { useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { DownloadIcon, PlusIcon, UploadIcon } from "@/components/ui/icons";
import { useI18n } from "@/i18n";
import {
  buildCutRangesFromDeletedWords,
  findFillerWordIndices,
} from "@/features/social-shorts/transcriptEditing";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { useHistoryStore } from "@/store/historyStore";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { SplitClipCommand } from "@/core/history/commands/SplitClipCommand";
import { RippleDeleteRangeCommand } from "@/core/history/commands/RippleDeleteRangeCommand";
import type { Clip, TextClip } from "@/types";
import type { CutRange } from "@/features/social-shorts/transcriptEditing";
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
  const { t } = useI18n();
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

    const updates: Array<{
      clip: TextClip;
      nextText: string;
      nextWords: NonNullable<TextClip["words"]>;
      removed: number;
      cutRanges: CutRange[];
    }> = [];

    for (const clip of captionClips) {
      if (!clip.words || clip.words.length === 0) continue;
      const fillerIndices = findFillerWordIndices(clip.words);
      if (fillerIndices.length === 0) continue;
      const fillerSet = new Set(fillerIndices);
      const cutRanges = buildCutRangesFromDeletedWords(
        clip.words,
        fillerIndices,
        { reason: "filler-word" },
      );
      const nextWords = clip.words.filter((_, i) => !fillerSet.has(i));
      const nextText = nextWords.map((w) => w.word).join(" ");
      updates.push({
        clip,
        nextText,
        nextWords,
        removed: fillerSet.size,
        cutRanges,
      });
    }

    if (updates.length === 0) {
      setFillerStatus(t("captions.toolbar.noFillers"));
      return;
    }

    const frameRate = Math.max(1, useProjectStore.getState().project?.frameRate || 30);
    const history = useHistoryStore.getState();
    let removedCount = 0;
    let cutRangeCount = 0;
    // Merge all cut ranges descending so earlier splits/ripples never shift later timestamps.
    const allRanges: CutRange[] = updates
      .flatMap((u) => u.cutRanges)
      .filter((r) => r.end - r.start > 0.01)
      .sort((a, b) => b.start - a.start);
    const linkedIds = new Set<string>(
      updates
        .map((u) => u.clip.linkedClipId)
        .filter((id): id is string => Boolean(id)),
    );

    history.beginTransaction("Remove Filler Words");
    try {
      for (const entry of updates) {
        removedCount += entry.removed;
        cutRangeCount += entry.cutRanges.length;
        history.execute(
          new UpdateClipCommand(
            entry.clip.id,
            { text: entry.clip.text, words: entry.clip.words } as Partial<TextClip>,
            { text: entry.nextText, words: entry.nextWords } as Partial<TextClip>,
          ),
        );
      }

      // Ripple-cut each filler range out of linked (or overlapping) video/audio clips.
      for (const range of allRanges) {
        const liveClips = useTimelineStore.getState().clips;
        const targetClips = liveClips.filter((c: Clip) => {
          const kind = c.kind || (c as { type?: string }).type;
          if (kind !== "video" && kind !== "audio") return false;
          if (linkedIds.size > 0 && !linkedIds.has(c.id)) return false;
          const start = c.startTime;
          const end = start + c.duration;
          return end > range.start + 0.005 && start < range.end - 0.005;
        });

        const segmentIdsToDelete: string[] = [];
        for (const target of targetClips) {
          const clipStart = target.startTime;
          const clipEnd = clipStart + target.duration;
          let activeClip: Clip | undefined = target;
          if (range.end < clipEnd - 0.01) {
            const splitEndCmd = new SplitClipCommand(activeClip.id, range.end, frameRate, activeClip);
            history.execute(splitEndCmd);
            const leftId = splitEndCmd.getLeftClipId();
            const rightId = splitEndCmd.getRightClipId();
            if (leftId && rightId) {
              void import("@/features/body-effects/bake/clymatteStore")
                .then(({ reconcileSubjectMatteOnSplit }) => {
                  reconcileSubjectMatteOnSplit(activeClip!.id, leftId, rightId);
                })
                .catch(() => undefined);
            }
            activeClip = useTimelineStore
              .getState()
              .clips.find(
                (c) =>
                  c.trackId === target.trackId &&
                  c.startTime <= range.start + 0.02 &&
                  c.startTime + c.duration > range.start + 0.01,
              );
          }
          if (!activeClip) continue;
          if (range.start > activeClip.startTime + 0.01) {
            const splitStartCmd = new SplitClipCommand(
              activeClip.id,
              range.start,
              frameRate,
              activeClip,
            );
            history.execute(splitStartCmd);
            const leftId = splitStartCmd.getLeftClipId();
            const rightId = splitStartCmd.getRightClipId();
            if (leftId && rightId) {
              void import("@/features/body-effects/bake/clymatteStore")
                .then(({ reconcileSubjectMatteOnSplit }) => {
                  reconcileSubjectMatteOnSplit(activeClip!.id, leftId, rightId);
                })
                .catch(() => undefined);
            }
            activeClip = useTimelineStore
              .getState()
              .clips.find(
                (c) =>
                  c.trackId === target.trackId &&
                  c.startTime >= range.start - 0.05 &&
                  c.startTime + c.duration <= range.end + 0.05,
              );
          }
          if (activeClip) {
            segmentIdsToDelete.push(activeClip.id);
          }
        }
        if (segmentIdsToDelete.length > 0) {
          history.execute(new RippleDeleteRangeCommand(segmentIdsToDelete));
        }
      }

      history.commitTransaction();
    } catch (err) {
      history.rollbackTransaction();
      throw err;
    }

    setFillerStatus(
      t("captions.toolbar.removedFillers", {
        count: String(removedCount),
        ranges: String(cutRangeCount),
      }),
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
        {t("captions.toolbar.heading")}
      </div>

      {/* Toolbar buttons */}
      <div className="grid grid-cols-3 gap-1.5">
        <button
          onClick={handleImportClick}
          disabled={!canImport}
          title={t("captions.toolbar.importHint")}
          className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg bg-surface-raised border border-border-default hover:border-accent/40 text-[11px] font-semibold text-text-primary transition-all disabled:opacity-35 disabled:pointer-events-none"
        >
          <UploadIcon className="w-3 h-3 text-accent" />
          {t("captions.toolbar.import")}
        </button>
        <button
          onClick={onExportSrt}
          disabled={!canExport}
          className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg bg-surface-raised border border-border-default hover:border-accent/40 text-[11px] font-semibold text-text-primary transition-all disabled:opacity-35 disabled:pointer-events-none"
        >
          <DownloadIcon className="w-3 h-3 text-accent" />
          {t("captions.toolbar.exportSrt")}
        </button>
        <button
          onClick={onAddCue}
          className="flex items-center justify-center gap-1.5 h-7 px-2 rounded-lg bg-surface-raised border border-border-default hover:border-accent/40 text-[11px] font-semibold text-text-primary transition-all"
        >
          <PlusIcon className="w-3 h-3 text-accent" />
          {t("captions.toolbar.addCue")}
        </button>
      </div>

      {/* Release 9c: One-click Remove Filler Words (atomic undo transaction) */}
      <button
        type="button"
        onClick={handleRemoveFillerWords}
        className="w-full h-7 px-2 rounded-lg bg-surface-raised border border-border-default hover:border-accent/40 text-[11px] font-medium text-text-secondary hover:text-text-primary transition-all cursor-pointer"
      >
        {t("captions.toolbar.removeFillers")}
      </button>
      {fillerStatus && (
        <p className="text-[10px] text-text-muted" role="status">
          {fillerStatus}
        </p>
      )}

      {/* Error banner */}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 p-2 rounded-lg bg-danger/10 border border-danger/25 text-danger text-[11px] leading-snug"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
    </>
  );
};
