/**
 * Batch clip commands.
 *
 * Caption generation can produce hundreds or thousands of text clips. Applying
 * one AddClipCommand per cue makes Zustand notify every subscriber for every
 * clip and leaves the editor visibly frozen. This command applies the complete
 * clip list in one state transition while retaining an exact undo snapshot.
 */

import type { Clip } from "@/types";
import type { Command } from "../Command";
import { generateCommandId } from "../Command";

interface TimelineState {
  clips: Clip[];
  epoch: number;
}

function cloneClip(clip: Clip): Clip {
  if (typeof structuredClone === "function") return structuredClone(clip);
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

function cloneClips(clips: Clip[]): Clip[] {
  return clips.map(cloneClip);
}

/** Restore an exact clip snapshot. Used as the inverse of a batch insertion. */
class RestoreClipSnapshotCommand implements Command {
  readonly id = generateCommandId();
  readonly label = "Restore Clips";
  readonly timestamp = Date.now();
  readonly undoable = true;

  constructor(
    private readonly targetClips: Clip[],
    private readonly previousClips: Clip[],
  ) {}

  apply(state: TimelineState): TimelineState {
    return {
      ...state,
      clips: cloneClips(this.targetClips),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    return new RestoreClipSnapshotCommand(
      this.previousClips,
      this.targetClips,
    );
  }
}

export class BatchAddClipsCommand implements Command {
  readonly id = generateCommandId();
  readonly label = "Add Caption Clips";
  readonly timestamp = Date.now();
  readonly undoable = true;

  private beforeClips: Clip[] | null = null;
  private afterClips: Clip[] | null = null;
  private readonly newClips: Clip[];

  constructor(clips: Clip[]) {
    this.newClips = cloneClips(clips);
  }

  apply(state: TimelineState): TimelineState {
    this.beforeClips = cloneClips(state.clips);
    const existingIds = new Set(state.clips.map((clip) => clip.id));
    const additions = this.newClips.filter((clip) => !existingIds.has(clip.id));
    this.afterClips = cloneClips([...state.clips, ...additions]);

    return {
      ...state,
      clips: cloneClips(this.afterClips),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    if (!this.beforeClips || !this.afterClips) {
      throw new Error("Cannot invert BatchAddClipsCommand before apply");
    }
    return new RestoreClipSnapshotCommand(this.beforeClips, this.afterClips);
  }
}
