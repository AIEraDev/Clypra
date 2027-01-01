/**
 * History Store
 *
 * OWNERSHIP: Undo/redo command journal (persistent domain state)
 * PERSISTENCE: Should be persistent (future: save with project)
 * MUTABILITY: Append-only command log
 *
 * Responsibilities:
 * - Execute commands against timelineStore
 * - Maintain undo/redo stacks
 * - Provide undo/redo operations
 * - Track history state (canUndo, canRedo)
 *
 * Does NOT:
 * - Directly mutate timeline (commands do that)
 * - Own timeline state (timelineStore is source of truth)
 * - Manage runtime resources (ProjectSession handles that)
 * - Increment epoch (commands handle that internally)
 * - Trigger auto-save (middleware handles that automatically)
 *
 * Architecture principle:
 * Commands are pure state transformers: (state) => newState
 * All side effects (epoch increment, auto-save) are encapsulated within commands
 * or handled by middleware. This enables:
 * - Deterministic undo/redo
 * - Command replay for testing
 * - Future: collaborative editing (commands as CRDT operations)
 * - Future: AI orchestration (commands as operation primitives)
 *
 * Bridges the command-based history system with Zustand state management.
 *
 * Architecture:
 *   UI Action → historyStore.execute() → CommandJournal → Command.apply() → timelineStore
 */

import { create } from "zustand";
import { CommandJournal } from "@/core/history";
import type { Command, CommandJournalState } from "@/core/history";
import { useTimelineStore } from "./timelineStore";
import { useUIStore } from "./uiStore";
import { useProjectStore } from "./projectStore";
import { captionSpeechWords } from "@/features/subtitles/captionSpeechWords";
import { getPreviewInteractionCoordinator } from "@/core/interactions";
import { captionOwnedCommand } from "@/core/captions/captionBarEdits";
import { isCaptionProjection, rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import { LinkedCaptionSpeedCommand } from "@/core/captions/retimeLinkedCaptions";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";

/**
 * History commands update the timeline store with setState directly. That is
 * intentional (the command result is already a complete immutable state), but
 * it also means the timeline auto-save middleware cannot observe the write.
 * Keep persistence attached to the command bridge so property edits made from
 * the Properties panel are saved just like edits made through timeline
 * actions.
 */
function scheduleProjectSaveAfterTimelineMutation(): void {
  try {
    useProjectStore.getState().scheduleAutoSave();
  } catch {
    // History is also used in isolated tests and during startup before the
    // project store is ready. Persistence must not make a command fail.
  }
}

/**
 * Keep a valid selection through history navigation. Property undo/redo is
 * expected to leave the same clip selected so its inspector stays available;
 * only IDs removed by the historical snapshot are discarded.
 */
function reconcileSelectionAfterHistoryMutation(
  timelineState: ReturnType<typeof useTimelineStore.getState>,
): void {
  try {
    const uiState = useUIStore.getState();
    const survivingClipIds = uiState.selectedClipIds.filter((id) =>
      timelineState.clips.some((clip) => clip.id === id),
    );
    if (survivingClipIds.length === uiState.selectedClipIds.length) return;

    useUIStore.setState({
      selectedClipIds: survivingClipIds,
      selectedGapId: survivingClipIds.length > 0 ? null : uiState.selectedGapId,
      selectedTransitionId:
        survivingClipIds.length > 0 ? null : uiState.selectedTransitionId,
    });
  } catch {
    // History is also exercised in isolated startup tests before UI state.
  }
}

interface HistoryStore {
  // Command journal instance
  journal: CommandJournal;

  // Current history state
  state: CommandJournalState;

  // Execute a command
  execute: (command: Command) => void;

  // Undo last command
  undo: () => void;

  // Redo last undone command
  redo: () => void;

  // Begin transaction
  beginTransaction: (label: string) => void;

  // Commit transaction
  commitTransaction: () => void;

  // Rollback transaction
  rollbackTransaction: () => void;

  // Clear history
  clear: () => void;
}

// Create command journal instance
const commandJournal = new CommandJournal({
  maxSize: 100,
  enableCoalescing: true,
  coalescingWindowMs: 500,
});

export const useHistoryStore = create<HistoryStore>((set, get) => {
  // Subscribe to command journal changes
  commandJournal.subscribe((state) => {
    set({ state });
  });

  return {
    journal: commandJournal,
    state: commandJournal.getState(),

    execute: (command) => {
      const { journal } = get();

      // Get current timeline state
      const timelineStore = useTimelineStore.getState();

      // Execute command (command handles epoch increment internally)
      const project = useProjectStore.getState().project;
      const dimensions = { width: project?.canvasWidth ?? 1920, height: project?.canvasHeight ?? 1080, fps: project?.frameRate ?? 30,
        speechWords: timelineStore.captionTracks.some((track) =>
          track.kineticGroups?.some((group) => group.renderMode === "choreography"))
          ? captionSpeechWords(timelineStore.clips, { transcripts: timelineStore.transcripts }) : undefined };
      const batchTrim = command as Command & { setCaptionDimensions?: (value: typeof dimensions) => void };
      batchTrim.setCaptionDimensions?.(dimensions);
      const captionOwned = captionOwnedCommand(command, timelineStore, dimensions);
      const speedClipId = command instanceof UpdateClipCommand ? command.getSpeedChangeClipId() : undefined;
      const hasLinkedCaptions = speedClipId && timelineStore.clips.some((clip) =>
        isCaptionProjection(clip) && clip.linkedClipId === speedClipId);
      const owned = speedClipId && hasLinkedCaptions && captionOwned === command
        ? new LinkedCaptionSpeedCommand(command, speedClipId, dimensions)
        : captionOwned;
      const newState = journal.execute(owned, timelineStore);
      const oldBars = timelineStore.clips.filter(isCaptionProjection);
      const newBars = newState.clips.filter(isCaptionProjection);
      const barsChanged = oldBars.length !== newBars.length ||
        newBars.some((bar, index) => bar !== oldBars[index]);
      if (newState.captionTracks !== timelineStore.captionTracks || barsChanged) {
        newState.clips = rebuildCaptionProjections(newState.clips, newState.captionTracks, dimensions.width, dimensions.height);
      }

      // Apply the command result, then explicitly notify persistence because
      // this direct setState bypasses the timeline middleware wrapper.
      useTimelineStore.setState(newState);
      scheduleProjectSaveAfterTimelineMutation();
    },

    undo: () => {
      getPreviewInteractionCoordinator().cancelActive("undo-redo");
      const { journal } = get();

      if (!journal.canUndo()) return;

      // Get current timeline state
      const timelineStore = useTimelineStore.getState();

      // TL-02 fix: Force epoch to increment monotonically even when restoring historical snapshots,
      // to ensure render caches are properly invalidated after undo.
      const newState = journal.undo(timelineStore);

      // Apply the historical state, then persist the undo.
      const project = useProjectStore.getState().project;
      useTimelineStore.setState({ ...newState, clips: rebuildCaptionProjections(newState.clips, newState.captionTracks,
        project?.canvasWidth, project?.canvasHeight), epoch: timelineStore.epoch + 1 });
      scheduleProjectSaveAfterTimelineMutation();

      reconcileSelectionAfterHistoryMutation(newState);
    },

    redo: () => {
      getPreviewInteractionCoordinator().cancelActive("undo-redo");
      const { journal } = get();

      if (!journal.canRedo()) return;

      // Get current timeline state
      const timelineStore = useTimelineStore.getState();

      // Redo (command handles epoch increment internally)
      const newState = journal.redo(timelineStore);

      // Apply the historical state, then persist the redo.
      const project = useProjectStore.getState().project;
      useTimelineStore.setState({ ...newState, clips: rebuildCaptionProjections(newState.clips, newState.captionTracks,
        project?.canvasWidth, project?.canvasHeight), epoch: timelineStore.epoch + 1 });
      scheduleProjectSaveAfterTimelineMutation();

      reconcileSelectionAfterHistoryMutation(newState);
    },

    beginTransaction: (label) => {
      const { journal } = get();
      journal.beginTransaction(label);
    },

    commitTransaction: () => {
      const { journal } = get();
      const timelineStore = useTimelineStore.getState();
      journal.commitTransaction(timelineStore);
    },

    rollbackTransaction: () => {
      const { journal } = get();
      const timelineStore = useTimelineStore.getState();
      const newState = journal.rollbackTransaction(timelineStore);
      const project = useProjectStore.getState().project;
      useTimelineStore.setState({ ...newState, clips: rebuildCaptionProjections(newState.clips, newState.captionTracks,
        project?.canvasWidth, project?.canvasHeight), epoch: timelineStore.epoch + 1 });
      scheduleProjectSaveAfterTimelineMutation();
    },

    clear: () => {
      const { journal } = get();
      journal.clear();
    },
  };
});
