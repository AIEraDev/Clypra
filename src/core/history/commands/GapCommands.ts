/**
 * Gap Commands
 *
 * History commands for gap operations (insert, remove, resize, protect).
 * Gaps are first-class timeline entities.
 */

import type { Command } from "../Command";
import { generateCommandId } from "../Command";
import type { Gap } from "@/types/gap";
import type { Clip, Track } from "@/types";
import { followMainTrack, removedBefore, resyncTrackGaps } from "@/lib/timeline/followMainTrack";
import { resolvePrimaryVideoTrackId } from "@/lib/timeline/trackTypeConfig";
import { insertGapWithRipple, createGap, removeGapWithRipple, resizeGap } from "@/lib/timeline/gapEngine";

interface TimelineState {
  clips: Clip[];
  gaps: Gap[];
  epoch: number;
}

function cloneClipSnapshot(clip: Clip): Clip {
  if (typeof structuredClone === "function") return structuredClone(clip);
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

function cloneGapSnapshot(gap: Gap): Gap {
  if (typeof structuredClone === "function") return structuredClone(gap);
  return JSON.parse(JSON.stringify(gap)) as Gap;
}

/**
 * Insert Gap Command
 *
 * Inserts a gap at specified position, shifting clips right (ripple)
 */
export class InsertGapCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  private insertedGap: Gap | null = null;
  private shiftedClips: Array<{ id: string; originalStartTime: number }> = [];
  private shiftedGaps: Array<{ id: string; originalStartTime: number }> = [];

  constructor(
    private readonly trackId: string,
    private readonly startTime: number,
    private readonly duration: number,
  ) {
    this.id = generateCommandId();
    this.label = "Insert Gap";
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    // Use insertGapWithRipple with protected gap logic
    const result = insertGapWithRipple(
      this.trackId,
      this.startTime,
      this.duration,
      state.clips,
      state.gaps, // Pass existing gaps to respect protected ones
      "user-insert",
    );

    if (!result.success || !result.gap) {
      console.error("[InsertGapCommand] Failed to insert gap:", result.error);
      return state;
    }

    this.insertedGap = cloneGapSnapshot(result.gap);

    // Store original positions for undo
    this.shiftedClips = result.affectedClipIds!.map((clipId) => {
      const clip = state.clips.find((c) => c.id === clipId);
      return {
        id: clipId,
        originalStartTime: clip!.startTime,
      };
    });

    // Also shift any existing gaps on this track starting at or after this.startTime
    const existingGapsToShift = state.gaps.filter(
      (g) => g.trackId === this.trackId && g.startTime >= this.startTime - 0.001,
    );
    this.shiftedGaps = existingGapsToShift.map((g) => ({
      id: g.id,
      originalStartTime: g.startTime,
    }));

    const updatedGaps = state.gaps.map((g) => {
      if (g.trackId === this.trackId && g.startTime >= this.startTime - 0.001) {
        return {
          ...cloneGapSnapshot(g),
          startTime: g.startTime + this.duration,
        };
      }
      return cloneGapSnapshot(g);
    });
    updatedGaps.push(cloneGapSnapshot(result.gap));

    // Apply the gap insertion and shift affected clips only
    return {
      ...state,
      gaps: updatedGaps,
      clips: state.clips.map((c) => {
        if (result.affectedClipIds!.includes(c.id)) {
          return {
            ...cloneClipSnapshot(c),
            startTime: c.startTime + this.duration,
          };
        }
        return cloneClipSnapshot(c);
      }),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    if (!this.insertedGap) {
      return {
        id: generateCommandId(),
        label: "No-Op",
        timestamp: Date.now(),
        undoable: false,
        apply: (state: any) => state,
        invert: () => this,
      };
    }
    return new RemoveGapCommand(this.insertedGap.id);
  }

  toJSON(): Record<string, any> {
    return {
      type: "InsertGap",
      trackId: this.trackId,
      startTime: this.startTime,
      duration: this.duration,
      insertedGap: this.insertedGap,
      shiftedClips: this.shiftedClips,
      shiftedGaps: this.shiftedGaps,
    };
  }

  static fromJSON(data: Record<string, any>): InsertGapCommand {
    const cmd = new InsertGapCommand(data.trackId, data.startTime, data.duration);
    cmd.insertedGap = data.insertedGap;
    cmd.shiftedClips = data.shiftedClips || [];
    cmd.shiftedGaps = data.shiftedGaps || [];
    return cmd;
  }
}

/**
 * Remove Gap Command
 *
 * Removes a gap, shifting clips left (ripple delete)
 */
export class RemoveGapCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  private removedGap: Gap | null = null;
  private shiftedClips: Array<{ id: string; originalStartTime: number }> = [];
  private shiftedGaps: Array<{ id: string; originalStartTime: number }> = [];

  constructor(private readonly gapId: string) {
    this.id = generateCommandId();
    this.label = "Remove Gap";
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    // Find the gap
    const gap = state.gaps.find((g) => g.id === this.gapId);
    if (!gap) return state;

    this.removedGap = cloneGapSnapshot(gap);

    // Use removeGapWithRipple with protected gap logic
    const result = removeGapWithRipple(gap, state.clips, state.gaps);

    if (!result.success) {
      console.error("[RemoveGapCommand] Failed to remove gap:", result.error);
      return state;
    }

    // Store original positions for undo
    this.shiftedClips = result.affectedClipIds!.map((clipId) => {
      const clip = state.clips.find((c) => c.id === clipId);
      return {
        id: clipId,
        originalStartTime: clip!.startTime,
      };
    });

    // Find gaps on the same track starting after the removed gap and shift left by gap.duration
    const gapEnd = gap.startTime + gap.duration;
    const existingGapsToShift = state.gaps.filter(
      (g) => g.trackId === gap.trackId && g.id !== this.gapId && g.startTime >= gapEnd,
    );
    this.shiftedGaps = existingGapsToShift.map((g) => ({
      id: g.id,
      originalStartTime: g.startTime,
    }));

    const updatedGaps = state.gaps
      .filter((g) => g.id !== this.gapId)
      .map((g) => {
        if (g.trackId === gap.trackId && g.startTime >= gapEnd) {
          return {
            ...cloneGapSnapshot(g),
            startTime: Math.max(0, g.startTime - gap.duration),
          };
        }
        return cloneGapSnapshot(g);
      });

    // Remove gap and shift affected clips
    let nextClips = state.clips.map((c) => {
      if (result.affectedClipIds!.includes(c.id)) {
        return {
          ...cloneClipSnapshot(c),
          startTime: c.startTime - gap.duration,
        };
      }
      return cloneClipSnapshot(c);
    });
    let nextGaps = updatedGaps;

    // Closing a gap on the main video track moves the other tracks with it.
    const tracks = (state as TimelineState & { tracks?: Track[] }).tracks ?? [];
    const mainTrackId = resolvePrimaryVideoTrackId(
      tracks,
      (state as TimelineState & { mainVideoTrackId?: string | null }).mainVideoTrackId,
    );
    if (mainTrackId === gap.trackId) {
      const boundary = state.gaps
        .filter((g) => g.trackId === mainTrackId && g.protected && g.id !== gap.id && g.startTime >= gapEnd - 0.001)
        .reduce((earliest, g) => Math.min(earliest, g.startTime), Number.POSITIVE_INFINITY);
      const followed = followMainTrack({
        tracks,
        clips: nextClips,
        gaps: nextGaps,
        mainTrackId,
        shiftFor: (clip) =>
          clip.startTime < boundary
            ? removedBefore([{ start: gap.startTime, end: gapEnd }], clip.startTime)
            : 0,
      });
      nextClips = followed.clips;
      nextGaps = followed.gaps;
      this.shiftedClips = [...this.shiftedClips, ...followed.moved];
    }

    return {
      ...state,
      gaps: nextGaps,
      clips: nextClips,
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    if (!this.removedGap) {
      throw new Error("Cannot invert RemoveGapCommand: no gap stored");
    }
    return new RestoreGapCommand(this.removedGap, this.shiftedClips, this.shiftedGaps);
  }

  toJSON(): Record<string, any> {
    return {
      type: "RemoveGap",
      gapId: this.gapId,
      removedGap: this.removedGap,
      shiftedClips: this.shiftedClips,
      shiftedGaps: this.shiftedGaps,
    };
  }

  static fromJSON(data: Record<string, any>): RemoveGapCommand {
    const cmd = new RemoveGapCommand(data.gapId);
    cmd.removedGap = data.removedGap;
    cmd.shiftedClips = data.shiftedClips || [];
    cmd.shiftedGaps = data.shiftedGaps || [];
    return cmd;
  }
}

/**
 * Restore Gap Command (inverse of remove)
 */
class RestoreGapCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  constructor(
    gap: Gap,
    originalPositions: Array<{ id: string; originalStartTime: number }>,
    originalGapPositions: Array<{ id: string; originalStartTime: number }> = [],
  ) {
    this.id = generateCommandId();
    this.label = "Restore Gap";
    this.timestamp = Date.now();
    this.gap = cloneGapSnapshot(gap);
    this.originalPositions = originalPositions.map((position) => ({ ...position }));
    this.originalGapPositions = originalGapPositions.map((position) => ({ ...position }));
  }

  private readonly gap: Gap;
  private readonly originalPositions: Array<{ id: string; originalStartTime: number }>;
  private readonly originalGapPositions: Array<{ id: string; originalStartTime: number }>;

  apply(state: TimelineState): TimelineState {
    // Restore gap
    const restoredGap = cloneGapSnapshot(this.gap);

    // Shift clips back to original positions
    const clipsWithRestoredPositions = state.clips.map((c) => {
      const originalPosition = this.originalPositions.find((p) => p.id === c.id);
      if (originalPosition) {
        return {
          ...cloneClipSnapshot(c),
          startTime: originalPosition.originalStartTime,
        };
      }
      return cloneClipSnapshot(c);
    });

    const updatedGaps = state.gaps.map((g) => {
      const orig = this.originalGapPositions?.find((p) => p.id === g.id);
      if (orig) {
        return { ...cloneGapSnapshot(g), startTime: orig.originalStartTime };
      }
      return cloneGapSnapshot(g);
    });
    updatedGaps.push(restoredGap);

    // Tracks that followed the main track need their gaps recomputed.
    const followerTrackIds = new Set(
      clipsWithRestoredPositions
        .filter((c) => c.trackId !== this.gap.trackId && this.originalPositions.some((p) => p.id === c.id))
        .map((c) => c.trackId),
    );

    return {
      ...state,
      gaps: resyncTrackGaps(clipsWithRestoredPositions, updatedGaps, followerTrackIds),
      clips: clipsWithRestoredPositions,
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    return new RemoveGapCommand(this.gap.id);
  }

  toJSON(): Record<string, any> {
    return {
      type: "RestoreGap",
      gap: this.gap,
      originalPositions: this.originalPositions,
      originalGapPositions: this.originalGapPositions,
    };
  }

  static fromJSON(data: Record<string, any>): RestoreGapCommand {
    return new RestoreGapCommand(data.gap, data.originalPositions, data.originalGapPositions || []);
  }
}

/**
 * Resize Gap Command
 *
 * Changes gap duration, shifting clips as needed
 */
export class ResizeGapCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  private originalDuration: number | null = null;
  private shiftedClips: Array<{ id: string; originalStartTime: number }> = [];

  constructor(
    private readonly gapId: string,
    private readonly newDuration: number,
  ) {
    this.id = generateCommandId();
    this.label = "Resize Gap";
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    // Find the gap
    const gap = state.gaps.find((g) => g.id === this.gapId);
    if (!gap) return state;

    this.originalDuration = gap.duration;
    const deltaTime = this.newDuration - gap.duration;

    // Use resizeGap with protected gap logic
    const result = resizeGap(gap, this.newDuration, state.clips, state.gaps);

    if (!result.success || !result.gap) {
      console.error("[ResizeGapCommand] Failed to resize gap:", result.error);
      return state;
    }

    // Store original positions for undo
    this.shiftedClips = result.affectedClipIds!.map((clipId) => {
      const clip = state.clips.find((c) => c.id === clipId);
      return {
        id: clipId,
        originalStartTime: clip!.startTime,
      };
    });

    // Resize gap and shift affected clips only
    return {
      ...state,
      gaps: state.gaps.map((g) => (g.id === this.gapId ? cloneGapSnapshot(result.gap!) : cloneGapSnapshot(g))),
      clips: state.clips.map((c) => {
        if (result.affectedClipIds!.includes(c.id)) {
          return {
            ...cloneClipSnapshot(c),
            startTime: c.startTime + deltaTime,
          };
        }
        return cloneClipSnapshot(c);
      }),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    if (this.originalDuration === null) {
      throw new Error("Cannot invert ResizeGapCommand: no original duration stored");
    }
    return new ResizeGapCommand(this.gapId, this.originalDuration);
  }

  toJSON(): Record<string, any> {
    return {
      type: "ResizeGap",
      gapId: this.gapId,
      newDuration: this.newDuration,
      originalDuration: this.originalDuration,
      shiftedClips: this.shiftedClips,
    };
  }

  static fromJSON(data: Record<string, any>): ResizeGapCommand {
    const cmd = new ResizeGapCommand(data.gapId, data.newDuration);
    cmd.originalDuration = data.originalDuration;
    cmd.shiftedClips = data.shiftedClips || [];
    return cmd;
  }
}

/**
 * Pack Track Command
 *
 * Removes all unprotected gaps and packs clips tightly in one atomic operation.
 * This avoids the double-shift bug that occurs when using multiple RemoveGapCommands.
 */
export class PackTrackCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  private removedGaps: Gap[] = [];
  private clipPositions: Array<{ id: string; originalStartTime: number; newStartTime: number }> = [];
  private gapPositions: Array<{ id: string; originalStartTime: number; newStartTime: number }> = [];

  constructor(private readonly trackId: string) {
    this.id = generateCommandId();
    this.label = "Pack Track";
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    const trackClips = state.clips.filter((c) => c.trackId === this.trackId);
    const trackGaps = state.gaps.filter((g) => g.trackId === this.trackId);

    // Store removed unprotected gaps for undo
    this.removedGaps = trackGaps.filter((g) => !g.protected).map(cloneGapSnapshot);
    const protectedGaps = trackGaps.filter((g) => g.protected);

    // Order clips and protected gaps chronologically so they pack sequentially without collision
    const items = [
      ...trackClips.map((c) => ({ type: "clip" as const, item: c, startTime: c.startTime, duration: c.duration })),
      ...protectedGaps.map((g) => ({ type: "gap" as const, item: g, startTime: g.startTime, duration: g.duration })),
    ].sort((a, b) => a.startTime - b.startTime);

    let currentTime = 0;
    this.clipPositions = [];
    this.gapPositions = [];
    const updatedGapsOnTrack: Gap[] = [];

    for (const item of items) {
      if (item.type === "clip") {
        this.clipPositions.push({
          id: item.item.id,
          originalStartTime: item.item.startTime,
          newStartTime: currentTime,
        });
        currentTime += item.duration;
      } else {
        this.gapPositions.push({
          id: item.item.id,
          originalStartTime: item.item.startTime,
          newStartTime: currentTime,
        });
        updatedGapsOnTrack.push({
          ...cloneGapSnapshot(item.item),
          startTime: currentTime,
        });
        currentTime += item.duration;
      }
    }

    // Apply new positions
    const updatedClips = state.clips.map((c) => {
      const newPosition = this.clipPositions.find((p) => p.id === c.id);
      if (newPosition) {
        return { ...cloneClipSnapshot(c), startTime: newPosition.newStartTime };
      }
      return cloneClipSnapshot(c);
    });

    // Replace gaps on this track with repositioned protected gaps
    const otherTrackGaps = state.gaps.filter((g) => g.trackId !== this.trackId).map(cloneGapSnapshot);
    const updatedGaps = [...otherTrackGaps, ...updatedGapsOnTrack];

    return {
      ...state,
      clips: updatedClips,
      gaps: updatedGaps,
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    return new UnpackTrackCommand(this.trackId, this.removedGaps, this.clipPositions, this.gapPositions);
  }

  toJSON(): Record<string, any> {
    return {
      type: "PackTrack",
      trackId: this.trackId,
      removedGaps: this.removedGaps,
      clipPositions: this.clipPositions,
      gapPositions: this.gapPositions,
    };
  }

  static fromJSON(data: Record<string, any>): PackTrackCommand {
    const cmd = new PackTrackCommand(data.trackId);
    cmd.removedGaps = data.removedGaps || [];
    cmd.clipPositions = data.clipPositions || [];
    cmd.gapPositions = data.gapPositions || [];
    return cmd;
  }
}

/**
 * Unpack Track Command (inverse of pack)
 *
 * Restores removed gaps and original clip positions.
 */
class UnpackTrackCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  constructor(
    private readonly trackId: string,
    gapsToRestore: Gap[],
    originalPositions: Array<{ id: string; originalStartTime: number; newStartTime: number }>,
    originalGapPositions: Array<{ id: string; originalStartTime: number; newStartTime: number }> = [],
  ) {
    this.id = generateCommandId();
    this.label = "Unpack Track";
    this.timestamp = Date.now();
    this.gapsToRestore = gapsToRestore.map(cloneGapSnapshot);
    this.originalPositions = originalPositions.map((position) => ({ ...position }));
    this.originalGapPositions = originalGapPositions.map((position) => ({ ...position }));
  }

  private readonly gapsToRestore: Gap[];
  private readonly originalPositions: Array<{ id: string; originalStartTime: number; newStartTime: number }>;
  private readonly originalGapPositions: Array<{ id: string; originalStartTime: number; newStartTime: number }>;

  apply(state: TimelineState): TimelineState {
    // Restore protected gap positions and add back removed unprotected gaps
    const otherTrackGaps = state.gaps.filter((g) => g.trackId !== this.trackId).map(cloneGapSnapshot);
    const restoredTrackGaps = state.gaps
      .filter((g) => g.trackId === this.trackId)
      .map((g) => {
        const origGap = this.originalGapPositions.find((p) => p.id === g.id);
        if (origGap) {
          return { ...cloneGapSnapshot(g), startTime: origGap.originalStartTime };
        }
        return cloneGapSnapshot(g);
      });

    const restoredGaps = [...otherTrackGaps, ...restoredTrackGaps, ...this.gapsToRestore.map(cloneGapSnapshot)];

    // Restore original clip positions
    const restoredClips = state.clips.map((c) => {
      const originalPosition = this.originalPositions.find((p) => p.id === c.id);
      if (originalPosition) {
        return { ...cloneClipSnapshot(c), startTime: originalPosition.originalStartTime };
      }
      return cloneClipSnapshot(c);
    });

    return {
      ...state,
      clips: restoredClips,
      gaps: restoredGaps,
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    return new PackTrackCommand(this.trackId);
  }

  toJSON(): Record<string, any> {
    return {
      type: "UnpackTrack",
      trackId: this.trackId,
      gapsToRestore: this.gapsToRestore,
      originalPositions: this.originalPositions,
      originalGapPositions: this.originalGapPositions,
    };
  }

  static fromJSON(data: Record<string, any>): UnpackTrackCommand {
    return new UnpackTrackCommand(data.trackId, data.gapsToRestore, data.originalPositions, data.originalGapPositions || []);
  }
}

/**
 * Toggle Gap Protection Command
 *
 * Marks a gap as protected (won't be removed during pack track)
 * Uses position-based lookup to handle undo/redo cycles where gap IDs change
 */
export class ToggleGapProtectionCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  // Store position instead of ID for undo/redo stability
  private gapPosition?: { trackId: string; startTime: number; duration: number };

  constructor(private readonly gapId: string) {
    this.id = generateCommandId();
    this.label = "Toggle Gap Protection";
    this.timestamp = Date.now();
  }

  apply(state: TimelineState): TimelineState {
    // Find gap by ID or position
    let gap = state.gaps.find((g) => g.id === this.gapId);

    // If not found by ID, try finding by position (for undo/redo)
    if (!gap && this.gapPosition) {
      gap = state.gaps.find((g) => g.trackId === this.gapPosition!.trackId && Math.abs(g.startTime - this.gapPosition!.startTime) < 0.001 && Math.abs(g.duration - this.gapPosition!.duration) < 0.001);
    }

    if (!gap) {
      console.warn(`[ToggleGapProtectionCommand] Gap not found: ${this.gapId}`);
      return state;
    }

    // Store position for future lookups
    this.gapPosition = {
      trackId: gap.trackId,
      startTime: gap.startTime,
      duration: gap.duration,
    };

    return {
      ...state,
      gaps: state.gaps.map((g) =>
        g.id === gap!.id
          ? {
              ...cloneGapSnapshot(g),
              protected: !g.protected,
              type: !g.protected ? ("protected" as const) : ("manual" as const),
            }
          : cloneGapSnapshot(g),
      ),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    // Toggle is its own inverse, but pass the position info
    const invertCmd = new ToggleGapProtectionCommand(this.gapId);
    invertCmd.gapPosition = this.gapPosition;
    return invertCmd;
  }

  toJSON(): Record<string, any> {
    return {
      type: "ToggleGapProtection",
      gapId: this.gapId,
      gapPosition: this.gapPosition,
    };
  }

  static fromJSON(data: Record<string, any>): ToggleGapProtectionCommand {
    const cmd = new ToggleGapProtectionCommand(data.gapId);
    cmd.gapPosition = data.gapPosition;
    return cmd;
  }
}
