/**
 * Clipboard Service
 *
 * Unified clipboard layer for timeline clip copy, cut, paste, and duplicate operations.
 * Shared between keyboard shortcuts, context menus, and toolbar actions.
 */

import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import { getPlaybackClock } from "@/hooks/usePlaybackClock";
import { EditingActions } from "@/core/interactions";
import { generateId } from "@/lib/utils/id";
import { toast } from "@/lib/toast";
import type { Clip } from "@/types";
import { DuplicateClipsCommand } from "@/core/history/commands/DuplicateClipCommand";
import { AddClipCommand } from "@/core/history/commands";
import { PasteAttributesCommand, type PasteAttributeCategory } from "@/core/history/commands/PasteAttributesCommand";
import i18n from "@/i18n/i18nInstance";

/**
 * A clipboard item preserves the complete clip model by default. Only the
 * identity and absolute start position are regenerated when materialized;
 * trackId remains as the source-track preference used by paste routing.
 */
export type CopiedClipItem = Omit<Clip, "id" | "startTime"> & {
  startOffset: number;
};

let clipboard: CopiedClipItem[] = [];
const clipboardListeners = new Set<() => void>();

function notifyClipboardChanged() {
  clipboardListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore
    }
  });
}

function cloneClipData<T>(value: T): T {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Create the one canonical, structurally complete clipboard snapshot. */
function createClipSnapshot(clip: Clip, minStart: number): CopiedClipItem {
  const { id: _id, startTime: _startTime, ...clipData } = cloneClipData(clip);
  void _id;
  void _startTime;
  return {
    ...clipData,
    startOffset: clip.startTime - minStart,
  };
}

/** Materialize a clipboard snapshot with regenerated identity and placement. */
function materializeClip(
  item: CopiedClipItem,
  id: string,
  startTime: number,
  trackId: string,
): Clip {
  const { startOffset: _startOffset, ...clipData } = cloneClipData(item);
  void _startOffset;
  return {
    ...clipData,
    id,
    trackId,
    startTime,
  };
}

export const clipboardService = {
  /** Copy selected clips to clipboard */
  copyClips(clipIds: string[]): boolean {
    if (!clipIds || clipIds.length === 0) return false;
    const store = useTimelineStore.getState();
    const selected = store.clips
      .filter((c) => clipIds.includes(c.id))
      .sort((a, b) => a.startTime - b.startTime);

    if (selected.length === 0) return false;

    const minStart = selected[0].startTime;
    clipboard = selected.map((clip) => createClipSnapshot(clip, minStart));

    notifyClipboardChanged();
    toast.info(`Copied ${clipboard.length} clip${clipboard.length > 1 ? "s" : ""}`);
    return true;
  },

  /** Cut selected clips (copies then removes) */
  cutClips(clipIds: string[], lift = false): boolean {
    if (!clipIds || clipIds.length === 0) return false;
    const copied = this.copyClips(clipIds);
    if (!copied) return false;

    const deleteResult = EditingActions.deleteSelection(clipIds, lift);
    return deleteResult !== null;
  },

  /** Paste clips at playhead or specified target time */
  pasteClips(targetTime?: number, targetTrackId?: string): string[] {
    if (clipboard.length === 0) return [];
    const store = useTimelineStore.getState();
    const uiStore = useUIStore.getState();
    const pasteBaseTime = targetTime ?? getPlaybackClock().time;

    const availableTrackIds = new Set(store.tracks.map((t) => t.id));
    const fallbackTrackId = targetTrackId ?? store.tracks[0]?.id;
    const pastedClipIds: string[] = [];
    const historyStore = useHistoryStore.getState();
    const hasMultiple = clipboard.length > 1;

    if (hasMultiple) {
      historyStore.beginTransaction("Paste Clips");
    }

    try {
      clipboard.forEach((item) => {
        const destinationTrackId =
          targetTrackId || (availableTrackIds.has(item.trackId) ? item.trackId : fallbackTrackId);
        if (!destinationTrackId) return;

        const newId = generateId("clip");
        const newClip = materializeClip(
          item,
          newId,
          Math.max(0, pasteBaseTime + item.startOffset),
          destinationTrackId,
        );

        historyStore.execute(new AddClipCommand(newClip));
        pastedClipIds.push(newId);
      });

      if (hasMultiple) {
        historyStore.commitTransaction();
      }
    } catch (err) {
      if (hasMultiple) {
        historyStore.rollbackTransaction();
      }
      throw err;
    }

    if (pastedClipIds.length > 0) {
      uiStore.clearSelection();
      pastedClipIds.forEach((id, idx) => {
        if (idx === 0) {
          uiStore.selectClip(id);
        } else {
          uiStore.toggleClipSelection(id);
        }
      });
      toast.success(`Pasted ${pastedClipIds.length} clip${pastedClipIds.length > 1 ? "s" : ""}`);
    }

    return pastedClipIds;
  },

  /** Paste selected attribute groups from the first copied clip onto targets. */
  pasteAttributes(targetClipIds: string[], categories: readonly PasteAttributeCategory[]): boolean {
    if (clipboard.length === 0 || targetClipIds.length === 0 || categories.length === 0) return false;
    const store = useTimelineStore.getState();
    const source = materializeClip(clipboard[0], "attribute-source", 0, clipboard[0].trackId);
    const targets = store.clips.filter((clip) => targetClipIds.includes(clip.id));
    if (targets.length === 0) return false;

    useHistoryStore.getState().execute(new PasteAttributesCommand(source, targets, categories));
    toast.success(i18n.t("timeline.pasteAttributes.success"));
    return true;
  },

  /** Duplicate selected clips immediately after their range */
  duplicateClips(clipIds: string[]): string[] {
    if (!clipIds || clipIds.length === 0) return [];
    const store = useTimelineStore.getState();
    const uiStore = useUIStore.getState();
    const selected = store.clips
      .filter((c) => clipIds.includes(c.id))
      .sort((a, b) => a.startTime - b.startTime);

    if (selected.length === 0) return [];

    const command = new DuplicateClipsCommand(selected, store.clips);
    useHistoryStore.getState().execute(command);
    const duplicatedClipIds = command.getDuplicatedClipIds();

    if (duplicatedClipIds.length > 0) {
      uiStore.clearSelection();
      duplicatedClipIds.forEach((id, idx) => {
        if (idx === 0) {
          uiStore.selectClip(id);
        } else {
          uiStore.toggleClipSelection(id);
        }
      });
      toast.success(`Duplicated ${duplicatedClipIds.length} clip${duplicatedClipIds.length > 1 ? "s" : ""}`);
    }

    return duplicatedClipIds;
  },

  /** Check if clipboard has items */
  hasClips(): boolean {
    return clipboard.length > 0;
  },

  /** Get count of items currently in clipboard */
  getClipCount(): number {
    return clipboard.length;
  },

  /** Get snapshot of clipboard items */
  getItems(): CopiedClipItem[] {
    return [...clipboard];
  },

  /** Clear clipboard */
  clear(): void {
    clipboard = [];
    notifyClipboardChanged();
  },

  /** Subscribe to clipboard change events */
  subscribe(listener: () => void): () => void {
    clipboardListeners.add(listener);
    return () => {
      clipboardListeners.delete(listener);
    };
  },
};
