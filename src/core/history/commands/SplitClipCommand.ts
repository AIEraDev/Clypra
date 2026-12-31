/**
 * Split Clip Command
 *
 * Splits a clip at a specific time, creating two clips.
 */

import type { Command } from "../Command";
import { generateCommandId } from "../Command";
import type { Clip, TransitionTimelineItem } from "@/types";
import type { CaptionTrack, CaptionCue } from "@/types/captions";
import type { TextClip } from "@/types";
import { secondsToTicks } from "@/types/captions";
import { generateId } from "@/lib/utils/id";
import { snapToFrameBoundary } from "@/lib/utils/frameTime";
import { resolveClipSourceTime } from "@/core/timeline/sourceTime";

interface TimelineState {
  clips: Clip[];
  transitions?: TransitionTimelineItem[];
  captionTracks?: CaptionTrack[];
  epoch: number;
}

function cloneCaptionTracks(tracks: CaptionTrack[] | undefined): CaptionTrack[] | undefined {
  return tracks ? JSON.parse(JSON.stringify(tracks)) as CaptionTrack[] : undefined;
}

function splitCaptionCueTracks(
  tracks: CaptionTrack[] | undefined,
  clip: Clip,
  splitTime: number,
  rightCueId: string,
): CaptionTrack[] | undefined {
  const captionClip = clip as TextClip;
  if (captionClip.textRole !== "caption" || !captionClip.captionCueId || !tracks) return tracks;
  const sourceCue = tracks.flatMap((track) => track.cues).find((cue) => cue.id === captionClip.captionCueId);
  if (!sourceCue) return tracks;
  const splitTicks = secondsToTicks(splitTime);
  const words = sourceCue.text.trim().split(/\s+/u).filter(Boolean);
  const ratio = (splitTime - clip.startTime) / Math.max(0.001, clip.duration);
  const leftWordCount = words.length > 1
    ? Math.max(1, Math.min(words.length - 1, Math.round(words.length * ratio)))
    : words.length;
  const leftText = words.length > 1 ? words.slice(0, leftWordCount).join(" ") : sourceCue.text;
  const rightText = words.length > 1 ? words.slice(leftWordCount).join(" ") : sourceCue.text;
  const rightCue: CaptionCue = {
    ...sourceCue,
    id: rightCueId,
    startTicks: splitTicks,
    text: rightText,
    groupId: sourceCue.groupId,
  };
  return tracks.map((track) => {
    if (!track.cues.some((cue) => cue.id === sourceCue.id)) return track;
    const originalCue = track.cues.find((cue) => cue.id === sourceCue.id)!;
    const synthetic = track.syntheticWordTicksByCueId?.[originalCue.id];
    const leftTicks = synthetic?.filter((tick) => (tick.startTicks + tick.endTicks) / 2 < splitTicks)
      .map((tick, index) => ({ ...tick, endTicks: Math.min(tick.endTicks, splitTicks), id: `tw_${originalCue.id}_${index}` }));
    const rightTicks = synthetic?.filter((tick) => (tick.startTicks + tick.endTicks) / 2 >= splitTicks)
      .map((tick, index) => ({
        ...tick,
        id: `tw_${rightCueId}_${index}`,
        cueId: rightCueId,
        startTicks: Math.max(tick.startTicks, splitTicks),
      }));
    const syntheticWordTicksByCueId = { ...track.syntheticWordTicksByCueId };
    if (synthetic) {
      syntheticWordTicksByCueId[originalCue.id] = leftTicks ?? [];
      syntheticWordTicksByCueId[rightCueId] = rightTicks ?? [];
    }
    return {
      ...track,
      cues: [
        ...track.cues.map((cue) => cue.id === originalCue.id
          ? { ...cue, endTicks: splitTicks, text: leftText }
          : cue),
        rightCue,
      ].sort((a, b) => a.startTicks - b.startTicks),
      syntheticWordTicksByCueId,
      kineticGroups: track.kineticGroups?.map((group) => group.id === sourceCue.groupId
        ? { ...group, cueIds: group.cueIds.flatMap((id) => id === originalCue.id ? [originalCue.id, rightCueId] : [id]) }
        : group),
      directorDecisions: track.directorDecisions?.map((decision) => decision.groupId === sourceCue.groupId
        ? { ...decision, cueIds: decision.cueIds.flatMap((id) => id === originalCue.id ? [originalCue.id, rightCueId] : [id]) }
        : decision),
    };
  });
}

function cloneClipSnapshot(clip: Clip): Clip {
  if (typeof structuredClone === "function") return structuredClone(clip);
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

export class SplitClipCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;

  // Generate new IDs for BOTH splits (not just right)
  private leftClipId: string | null = null;
  private rightClipId: string | null = null;
  private originalClipIndex: number = -1;
  private readonly originalClip: Clip;
  private rightCueId: string | null = null;
  private beforeCaptionTracks?: CaptionTrack[];
  private afterCaptionTracks?: CaptionTrack[];

  constructor(
    private readonly clipId: string,
    private readonly splitTime: number,
    private readonly frameRate: number,
    originalClip: Clip,
  ) {
    this.id = generateCommandId();
    this.label = "Split Clip";
    this.timestamp = Date.now();
    this.originalClip = cloneClipSnapshot(originalClip);
  }

  apply(state: TimelineState): TimelineState {
    const clip = state.clips.find((c) => c.id === this.clipId);
    if (!clip) return state;
    this.originalClipIndex = state.clips.findIndex((c) => c.id === this.clipId);
    if (!this.beforeCaptionTracks) this.beforeCaptionTracks = cloneCaptionTracks(state.captionTracks);

    const clipEndTime = clip.startTime + clip.duration;
    if (this.splitTime <= clip.startTime || this.splitTime >= clipEndTime) {
      return state;
    }

    // ✅ SNAP split time to frame boundary BEFORE calculations
    const snappedSplitTime = snapToFrameBoundary(
      this.splitTime,
      this.frameRate,
    );
    if (snappedSplitTime <= clip.startTime || snappedSplitTime >= clipEndTime) {
      return state;
    }

    const timeSinceStart = snappedSplitTime - clip.startTime;
    const leftDuration = timeSinceStart;
    const rightDuration = (clip.startTime + clip.duration) - snappedSplitTime;

    const isReversed = clip.playbackMapping?.kind === "reverse";
    const isFreeze = clip.playbackMapping?.kind === "freeze";

    let leftTrimIn = clip.trimIn;
    let leftTrimOut = clip.trimOut;
    let rightTrimIn = clip.trimIn;
    let rightTrimOut = clip.trimOut;

    if (isFreeze) {
      leftTrimIn = clip.trimIn;
      leftTrimOut = clip.trimOut;
      rightTrimIn = clip.trimIn;
      rightTrimOut = clip.trimOut;
    } else if (isReversed) {
      const splitSourceTime = resolveClipSourceTime(clip, snappedSplitTime).sourceTime;
      leftTrimIn = splitSourceTime;
      leftTrimOut = clip.trimOut;
      rightTrimIn = clip.trimIn;
      rightTrimOut = splitSourceTime;
    } else {
      const splitSourceTime = resolveClipSourceTime(clip, snappedSplitTime).sourceTime;
      leftTrimIn = clip.trimIn;
      leftTrimOut = splitSourceTime;
      rightTrimIn = splitSourceTime;
      rightTrimOut = clip.trimOut;
    }

    // Generate new IDs for BOTH splits
    // This prevents property confusion where effects/volume applied to wrong clip
    if (!this.leftClipId) {
      this.leftClipId = generateId("clip");
    }
    if (!this.rightClipId) {
      this.rightClipId = generateId("clip");
    }
    const isCaptionProjection = (clip as TextClip).textRole === "caption" && Boolean((clip as TextClip).captionCueId);
    if (isCaptionProjection && !this.rightCueId) this.rightCueId = generateId("caption-cue");

    // Partition keyframes and reset inner cut audio fades so splits remain seamless
    const leftVisualKeyframes = clip.visualKeyframes
      ? Object.fromEntries(
          Object.entries(clip.visualKeyframes).map(([prop, kfs]) => [
            prop,
            Array.isArray(kfs)
              ? kfs.filter((kf) => kf.time <= leftDuration + 1e-6)
              : kfs,
          ]),
        )
      : undefined;

    const rightVisualKeyframes = clip.visualKeyframes
      ? Object.fromEntries(
          Object.entries(clip.visualKeyframes).map(([prop, kfs]) => [
            prop,
            Array.isArray(kfs)
              ? kfs
                  .filter((kf) => kf.time >= leftDuration - 1e-6)
                  .map((kf) => ({
                    ...kf,
                    time: Math.max(0, Math.min(rightDuration, kf.time - leftDuration)),
                  }))
              : kfs,
          ]),
        )
      : undefined;

    const leftVolumeKeyframes = clip.volumeKeyframes
      ? clip.volumeKeyframes.filter((kf) => kf.time <= leftDuration + 1e-6)
      : undefined;

    const rightVolumeKeyframes = clip.volumeKeyframes
      ? clip.volumeKeyframes
          .filter((kf) => kf.time >= leftDuration - 1e-6)
          .map((kf) => ({
            ...kf,
            time: Math.max(0, Math.min(rightDuration, kf.time - leftDuration)),
          }))
      : undefined;

    const leftMarkers = clip.markers
      ? clip.markers.filter((m) => m.localTime <= leftDuration + 1e-6)
      : undefined;

    const rightMarkers = clip.markers
      ? clip.markers
          .filter((m) => m.localTime >= leftDuration - 1e-6)
          .map((m) => ({
            ...m,
            localTime: Math.max(0, Math.min(rightDuration, m.localTime - leftDuration)),
          }))
      : undefined;

    // Create LEFT split with new ID
    const leftClip: Clip = {
      ...cloneClipSnapshot(clip),
      id: this.leftClipId,
      duration: leftDuration,
      trimIn: leftTrimIn,
      trimOut: leftTrimOut,
      fadeOut: 0,
      ...(clip.audio
        ? {
            audio: {
              ...clip.audio,
              fadeOut: { duration: 0, curve: clip.audio.fadeOut?.curve ?? "linear" },
            },
          }
        : {}),
      ...(leftVisualKeyframes ? { visualKeyframes: leftVisualKeyframes } : {}),
      ...(leftVolumeKeyframes ? { volumeKeyframes: leftVolumeKeyframes } : {}),
      ...(leftMarkers ? { markers: leftMarkers } : {}),
      ...(isCaptionProjection ? { captionCueId: (clip as TextClip).captionCueId } : {}),
    };

    // Create RIGHT split with new ID
    const rightClip: Clip = {
      ...cloneClipSnapshot(clip),
      id: this.rightClipId,
      startTime: snappedSplitTime, // ✅ Use snapped time
      duration: rightDuration,
      trimIn: rightTrimIn,
      trimOut: rightTrimOut,
      fadeIn: 0,
      ...(clip.audio
        ? {
            audio: {
              ...clip.audio,
              fadeIn: { duration: 0, curve: clip.audio.fadeIn?.curve ?? "linear" },
            },
          }
        : {}),
      ...(rightVisualKeyframes ? { visualKeyframes: rightVisualKeyframes } : {}),
      ...(rightVolumeKeyframes ? { volumeKeyframes: rightVolumeKeyframes } : {}),
      ...(rightMarkers ? { markers: rightMarkers } : {}),
      ...(isCaptionProjection ? { captionCueId: this.rightCueId ?? undefined } : {}),
    };

    const updatedTransitions = state.transitions?.map((t) => {
      let fromItemId = t.fromItemId;
      let toItemId = t.toItemId;
      if (toItemId === this.clipId) {
        toItemId = this.leftClipId!;
      }
      if (fromItemId === this.clipId) {
        fromItemId = this.rightClipId!;
      }
      if (fromItemId !== t.fromItemId || toItemId !== t.toItemId) {
        return { ...t, fromItemId, toItemId };
      }
      return t;
    });

    const nextState: TimelineState = {
      ...state,
      // Remove original clip, add both new splits
      clips: [
        ...state.clips.filter((c) => c.id !== this.clipId),
        leftClip,
        rightClip,
      ],
      captionTracks: this.afterCaptionTracks ?? splitCaptionCueTracks(
        state.captionTracks,
        clip,
        snappedSplitTime,
        this.rightCueId ?? "",
      ),
      epoch: state.epoch + 1, // ✅ Epoch increment inside command
    };

    if (!this.afterCaptionTracks) this.afterCaptionTracks = cloneCaptionTracks(nextState.captionTracks);

    if (updatedTransitions !== undefined) {
      nextState.transitions = updatedTransitions;
    }

    return nextState;
  }

  // Expose both new clip IDs
  getLeftClipId(): string | null {
    return this.leftClipId;
  }

  getRightClipId(): string | null {
    return this.rightClipId;
  }

  // Kept for backward compatibility
  // New code should use getLeftClipId() and getRightClipId()
  getCreatedClipId(): string | null {
    return this.rightClipId; // Return right clip for backward compat
  }

  invert(): Command {
    // Pass both clip IDs and the original splitTime to merge command
    return new MergeSplitClipsCommand(
      this.leftClipId!,
      this.rightClipId!,
      this.originalClip,
      this.frameRate,
      this.splitTime,
      this.originalClipIndex,
      this.beforeCaptionTracks,
      this.afterCaptionTracks,
      this.rightCueId,
    );
  }

  toJSON(): Record<string, any> {
    return {
      type: "SplitClip",
      clipId: this.clipId,
      splitTime: this.splitTime,
      frameRate: this.frameRate,
      originalClip: this.originalClip,
      // Serialize both new IDs
      leftClipId: this.leftClipId,
      rightClipId: this.rightClipId,
      originalClipIndex: this.originalClipIndex,
      beforeCaptionTracks: this.beforeCaptionTracks,
      afterCaptionTracks: this.afterCaptionTracks,
      rightCueId: this.rightCueId,
      // Keep newClipId for backward compatibility with old saved projects
      newClipId: this.rightClipId,
    };
  }

  static fromJSON(data: Record<string, any>): SplitClipCommand {
    const cmd = new SplitClipCommand(
      data.clipId,
      data.splitTime,
      data.frameRate || 30,
      data.originalClip,
    );

    // Migration for old format
    // Old format: only newClipId exists (left kept original ID)
    // New format: both leftClipId and rightClipId exist
    if (data.leftClipId && data.rightClipId) {
      // New format
      cmd.leftClipId = data.leftClipId;
      cmd.rightClipId = data.rightClipId;
    } else if (data.newClipId) {
      // Old format: left kept original ID, right got new ID
      cmd.leftClipId = data.clipId; // Original ID for left (old behavior)
      cmd.rightClipId = data.newClipId;
    }
    cmd.originalClipIndex = data.originalClipIndex ?? -1;
    cmd.beforeCaptionTracks = data.beforeCaptionTracks;
    cmd.afterCaptionTracks = data.afterCaptionTracks;
    cmd.rightCueId = data.rightCueId ?? null;

    return cmd;
  }
}

/**
 * Merge Split Clips Command (inverse of split)
 *
 * Removes the right clip and restores the left clip to its original state.
 */
class MergeSplitClipsCommand implements Command {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly undoable: boolean = true;
  private readonly originalClip: Clip;
  private readonly beforeCaptionTracks?: CaptionTrack[];
  private readonly afterCaptionTracks?: CaptionTrack[];

  constructor(
    private readonly leftClipId: string,
    private readonly rightClipId: string,
    originalClip: Clip,
    private readonly frameRate: number = 30,
    // TL-BUG-002 fix: Store the exact split time for correct invert()
    private readonly splitTime?: number,
    private readonly originalClipIndex: number = -1,
    beforeCaptionTracks?: CaptionTrack[],
    afterCaptionTracks?: CaptionTrack[],
    private readonly rightCueId?: string | null,
  ) {
    this.id = generateCommandId();
    this.label = "Merge Split Clips";
    this.timestamp = Date.now();
    this.originalClip = cloneClipSnapshot(originalClip);
    this.beforeCaptionTracks = cloneCaptionTracks(beforeCaptionTracks);
    this.afterCaptionTracks = cloneCaptionTracks(afterCaptionTracks);
  }

  apply(state: TimelineState): TimelineState {
    // Remove BOTH split clips and restore original
    const clips = state.clips.filter(
      (c) => c.id !== this.leftClipId && c.id !== this.rightClipId,
    );
    const insertIndex =
      this.originalClipIndex >= 0
        ? Math.min(this.originalClipIndex, clips.length)
        : clips.length;
    clips.splice(insertIndex, 0, cloneClipSnapshot(this.originalClip));
    return {
      ...state,
      clips,
      captionTracks: this.beforeCaptionTracks ?? state.captionTracks,
      epoch: state.epoch + 1, // ✅ Epoch increment inside command
    };
  }

  invert(): Command {
    // TL-BUG-002 fix: Use the stored splitTime (exact) instead of duration / 2 (approximate)
    const exactSplitTime =
      this.splitTime ??
      this.originalClip.startTime + this.originalClip.duration / 2;
    const cmd = new SplitClipCommand(
      this.originalClip.id,
      exactSplitTime,
      this.frameRate,
      this.originalClip,
    );
    // Preserve the same clip IDs so redo produces identical clips
    (cmd as any).leftClipId = this.leftClipId;
    (cmd as any).rightClipId = this.rightClipId;
    (cmd as any).rightCueId = this.rightCueId ?? null;
    (cmd as any).beforeCaptionTracks = cloneCaptionTracks(this.beforeCaptionTracks);
    (cmd as any).afterCaptionTracks = cloneCaptionTracks(this.afterCaptionTracks);
    return cmd;
  }

  toJSON(): Record<string, any> {
    return {
      type: "MergeSplitClips",
      leftClipId: this.leftClipId,
      rightClipId: this.rightClipId,
      originalClip: this.originalClip,
      frameRate: this.frameRate,
      // TL-BUG-002 fix: Serialize splitTime for correct deserialized invert()
      splitTime: this.splitTime,
      originalClipIndex: this.originalClipIndex,
      beforeCaptionTracks: this.beforeCaptionTracks,
      afterCaptionTracks: this.afterCaptionTracks,
      rightCueId: this.rightCueId,
    };
  }

  static fromJSON(data: Record<string, any>): MergeSplitClipsCommand {
    return new MergeSplitClipsCommand(
      data.leftClipId,
      data.rightClipId,
      data.originalClip,
      data.frameRate || 30,
      data.splitTime,
      data.originalClipIndex ?? -1,
      data.beforeCaptionTracks,
      data.afterCaptionTracks,
      data.rightCueId ?? null,
    );
  }
}
