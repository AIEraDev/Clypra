/**
 * Transform Command
 *
 * Handles undo/redo for clip transform operations (move, scale, rotate).
 */

import type { Command } from "../Command";
import { generateCommandId } from "../Command";
import type { Clip, TextClip } from "@/types";
import { captionGroupForClip } from "@/core/captions/captionOwnership";
import { initialKineticCaptionTransform, transformKineticCaptionGroup } from "@/core/captions/kineticCaptionTransform";
import { synchronizeClipAudioProperties } from "@/types/audio";

/**
 * Timeline state interface (minimal - only what we need).
 */
interface TimelineState {
  clips: Clip[];
  captionTracks?: import("@/types/captions").CaptionTrack[];
  epoch: number;
}

interface TransformSnapshots {
  before?: Clip;
  after?: Clip;
  captionTracksBefore?: import("@/types/captions").CaptionTrack[];
  captionTracksAfter?: import("@/types/captions").CaptionTrack[];
}

function cloneClipSnapshot(clip: Clip): Clip {
  if (typeof structuredClone === "function") return structuredClone(clip);
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

export class TransformClipCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  constructor(
    private readonly clipId: string,
    private readonly oldTransform: Partial<Clip>,
    private readonly newTransform: Partial<Clip>,
    snapshots: TransformSnapshots = {},
  ) {
    this.id = generateCommandId();
    this.label = "Transform Clip";
    this.timestamp = Date.now();
    this.beforeSnapshot = snapshots.before
      ? cloneClipSnapshot(snapshots.before)
      : null;
    this.afterSnapshot = snapshots.after
      ? cloneClipSnapshot(snapshots.after)
      : null;
    this.beforeCaptionTracks = snapshots.captionTracksBefore
      ? structuredClone(snapshots.captionTracksBefore)
      : null;
    this.afterCaptionTracks = snapshots.captionTracksAfter
      ? structuredClone(snapshots.captionTracksAfter)
      : null;
  }

  private beforeSnapshot: Clip | null;
  private afterSnapshot: Clip | null;
  private beforeCaptionTracks: import("@/types/captions").CaptionTrack[] | null;
  private afterCaptionTracks: import("@/types/captions").CaptionTrack[] | null;
  private captionCanvas = { width: 1920, height: 1080 };

  setCaptionDimensions(dimensions: { width: number; height: number }) {
    this.captionCanvas = dimensions;
  }

  getCaptionEdit() {
    if (this.newTransform.startTime === undefined && this.newTransform.duration === undefined) return undefined;
    return { type: "update" as const, clipId: this.clipId, startTime: this.newTransform.startTime,
      duration: this.newTransform.duration };
  }

  apply(state: TimelineState): TimelineState {
    const currentClip = state.clips.find((clip) => clip.id === this.clipId);
    if (!currentClip) return state;

    const captionGroup = currentClip.kind === "text" && state.captionTracks
      ? captionGroupForClip(currentClip as TextClip, state.captionTracks)
      : undefined;
    let captionTracks = this.afterCaptionTracks ?? state.captionTracks;
    if (!this.afterCaptionTracks && captionGroup && currentClip.kind === "text" && !captionGroup.convertedToText) {
      this.beforeCaptionTracks ??= state.captionTracks ? structuredClone(state.captionTracks) : null;
      const before = { ...currentClip, ...this.oldTransform };
      const after = { ...before, ...this.newTransform };
      if (before.x !== after.x || before.y !== after.y || before.width !== after.width ||
          before.height !== after.height || before.rotation !== after.rotation) {
        const initial = captionGroup.transform ?? initialKineticCaptionTransform(
          captionGroup, currentClip, this.captionCanvas.width, this.captionCanvas.height,
        );
        const next = transformKineticCaptionGroup(captionGroup, initial, before, after);
        captionTracks = state.captionTracks?.map((track) => ({
          ...track,
          kineticGroups: track.kineticGroups?.map((group) => group.id === captionGroup.id ? next : group),
        }));
        this.afterCaptionTracks = captionTracks ? structuredClone(captionTracks) : null;
      }
    }

    // Capture complete snapshots on the first application. The constructor
    // remains patch-based for existing callers, but undo/redo no longer
    // reconstructs a clip from a partial property list.
    if (!this.afterSnapshot) {
      if (!this.beforeSnapshot) {
        this.beforeSnapshot = cloneClipSnapshot(currentClip);
      }
      const synchronized = synchronizeClipAudioProperties(currentClip, this.newTransform);
      const linkedSource = currentClip.audio?.linkState === "unlinked" && currentClip.audio.linkedClipId
        ? state.clips.find((candidate) => candidate.id === currentClip.audio?.linkedClipId)
        : undefined;
      const linkOffsetSeconds = this.newTransform.startTime !== undefined && linkedSource
        ? this.newTransform.startTime - linkedSource.startTime
        : synchronized.audio?.linkOffsetSeconds;
      this.afterSnapshot = cloneClipSnapshot({
        ...currentClip,
        ...synchronized,
        ...(synchronized.audio && linkOffsetSeconds !== undefined
          ? { audio: { ...synchronized.audio, linkOffsetSeconds } }
          : {}),
      });
    }

    return {
      ...state,
      clips: state.clips.map((clip) => {
        if (clip.id !== this.clipId) return clip;
        return cloneClipSnapshot(this.afterSnapshot!);
      }),
      captionTracks,
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    return new TransformClipCommand(
      this.clipId,
      this.newTransform,
      this.oldTransform,
      this.beforeSnapshot && this.afterSnapshot
        ? {
            before: this.afterSnapshot,
            after: this.beforeSnapshot,
            ...(this.afterCaptionTracks && this.beforeCaptionTracks
              ? { captionTracksBefore: this.afterCaptionTracks, captionTracksAfter: this.beforeCaptionTracks }
              : {}),
          }
        : {},
    );
  }

  merge(next: Command): Command | null {
    // Allow merging consecutive transforms on the same clip
    if (next instanceof TransformClipCommand && next.clipId === this.clipId) {
      return new TransformClipCommand(
        this.clipId,
        this.oldTransform,
        next.newTransform,
        this.beforeSnapshot ? { before: this.beforeSnapshot } : {},
      );
    }
    return null;
  }
}
