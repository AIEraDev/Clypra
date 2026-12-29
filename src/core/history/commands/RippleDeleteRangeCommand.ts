import type { Command } from "../Command";
import { generateCommandId } from "../Command";
import type { Clip, Track, TransitionTimelineItem } from "@/types";
import type { Gap } from "@/types/gap";
import { shouldAutoPruneTrack, resolvePrimaryVideoTrackId } from "@/lib/timeline/trackTypeConfig";
import { followMainTrack, removedBefore } from "@/lib/timeline/followMainTrack";

interface TimelineState {
  tracks: Track[];
  clips: Clip[];
  gaps: Gap[];
  transitions?: TransitionTimelineItem[];
  mainVideoTrackId?: string | null;
  epoch: number;
}

type TimelineSnapshot = Pick<
  TimelineState,
  "tracks" | "clips" | "gaps" | "transitions" | "mainVideoTrackId"
>;

function cloneClipSnapshot(clip: Clip): Clip {
  if (typeof structuredClone === "function") return structuredClone(clip);
  return JSON.parse(JSON.stringify(clip)) as Clip;
}

function cloneTransitionSnapshot(
  transition: TransitionTimelineItem,
): TransitionTimelineItem {
  if (typeof structuredClone === "function") return structuredClone(transition);
  return JSON.parse(JSON.stringify(transition)) as TransitionTimelineItem;
}

function cloneSnapshot(state: Partial<TimelineState>): TimelineSnapshot {
  return {
    tracks: (state.tracks ?? []).map((track) => ({ ...track })),
    clips: (state.clips ?? []).map(cloneClipSnapshot),
    gaps: (state.gaps ?? []).map((gap) => ({ ...gap, metadata: gap.metadata ? { ...gap.metadata } : gap.metadata })),
    transitions:
      state.transitions !== undefined
        ? state.transitions.map(cloneTransitionSnapshot)
        : undefined,
    mainVideoTrackId: state.mainVideoTrackId ?? null,
  };
}

class RestoreTimelineSnapshotCommand implements Command {
  readonly id = generateCommandId();
  readonly label = "Restore Ripple Delete";
  readonly timestamp = Date.now();
  readonly undoable = true;
  private replaced: TimelineSnapshot | null = null;

  private readonly snapshot: TimelineSnapshot;

  constructor(snapshot: TimelineSnapshot) {
    this.snapshot = cloneSnapshot(snapshot);
  }

  apply(state: TimelineState): TimelineState {
    this.replaced = cloneSnapshot(state);
    return {
      ...state,
      ...cloneSnapshot({ ...state, ...this.snapshot }),
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    if (!this.replaced) throw new Error("Cannot invert before applying snapshot");
    return new RestoreTimelineSnapshotCommand(this.replaced);
  }
}

/**
 * Removes one or more clips and closes only their occupied time on each track.
 * Removing from the main video track also moves the other tracks with it.
 * Calculating one shift per survivor avoids the repeated/double shifts produced
 * by executing one ripple command per selected clip.
 */
export class RippleDeleteRangeCommand implements Command {
  readonly id = generateCommandId();
  readonly label = "Ripple Delete Clips";
  readonly timestamp = Date.now();
  readonly undoable = true;
  private before: TimelineSnapshot | null = null;

  constructor(private readonly clipIds: string[]) {}

  apply(state: TimelineState): TimelineState {
    this.before = cloneSnapshot(state);
    const selected = new Set(this.clipIds);
    const deleted = state.clips.filter((clip) => selected.has(clip.id));
    if (deleted.length === 0) return state;

    const deletedByTrack = new Map<string, Clip[]>();
    for (const clip of deleted) {
      const track = state.tracks.find((candidate) => candidate.id === clip.trackId);
      if (track?.locked) continue;
      const clips = deletedByTrack.get(clip.trackId) ?? [];
      clips.push(clip);
      deletedByTrack.set(clip.trackId, clips);
    }
    const actuallyDeleted = new Set(Array.from(deletedByTrack.values()).flat().map((clip) => clip.id));

    const clips = state.clips
      .filter((clip) => !actuallyDeleted.has(clip.id))
      .map((clip) => {
        const removed = deletedByTrack.get(clip.trackId);
        if (!removed) return cloneClipSnapshot(clip);
        const lastProtectedBarrier = state.gaps
          .filter((gap) => gap.trackId === clip.trackId && gap.protected && gap.startTime + gap.duration <= clip.startTime + 0.0005)
          .reduce((latest, gap) => Math.max(latest, gap.startTime + gap.duration), 0);
        const shift = removed
          .filter((deletedClip) => deletedClip.startTime < clip.startTime && deletedClip.startTime >= lastProtectedBarrier - 0.0005)
          .reduce((sum, deletedClip) => sum + deletedClip.duration, 0);
        return shift > 0
          ? { ...cloneClipSnapshot(clip), startTime: Math.max(0, clip.startTime - shift) }
          : cloneClipSnapshot(clip);
      });

    let nextClips = clips;
    let nextGaps = state.gaps;
    const mainTrackId = resolvePrimaryVideoTrackId(state.tracks, state.mainVideoTrackId);
    const removedFromMain = mainTrackId ? deletedByTrack.get(mainTrackId) : undefined;
    if (mainTrackId && removedFromMain) {
      // Spans that may close up for a clip at `time`: nothing crosses a protected gap.
      const spansFor = (trackId: string, time: number) => {
        const barrier = state.gaps
          .filter((gap) => gap.trackId === trackId && gap.protected && gap.startTime + gap.duration <= time + 0.0005)
          .reduce((latest, gap) => Math.max(latest, gap.startTime + gap.duration), 0);
        return (deletedByTrack.get(trackId) ?? [])
          .filter((deletedClip) => deletedClip.startTime >= barrier - 0.0005)
          .map((deletedClip) => ({ start: deletedClip.startTime, end: deletedClip.startTime + deletedClip.duration }));
      };
      const followed = followMainTrack({
        tracks: state.tracks,
        clips: state.clips.filter((clip) => !actuallyDeleted.has(clip.id)),
        gaps: state.gaps,
        mainTrackId,
        // A union, so a track with its own deletions is not shifted twice.
        shiftFor: (clip) =>
          removedBefore(
            [...spansFor(mainTrackId, clip.startTime), ...spansFor(clip.trackId, clip.startTime)],
            clip.startTime,
          ),
      });
      const followedStarts = new Map(
        followed.moved.map(({ id }) => [id, followed.clips.find((clip) => clip.id === id)!.startTime]),
      );
      nextClips = clips.map((clip) =>
        followedStarts.has(clip.id) ? { ...clip, startTime: followedStarts.get(clip.id)! } : clip,
      );
      nextGaps = followed.gaps;
    }

    const occupiedTrackIds = new Set(nextClips.map((clip) => clip.trackId));
    // Keep a track if it still has clips OR if its type is non-prunable (autoPrune: false).
    // This is driven purely by TRACK_TYPE_CONFIG — no hardcoded type strings here.
    const tracks = state.tracks.filter(
      (track) => occupiedTrackIds.has(track.id) || !shouldAutoPruneTrack(track, state.tracks, state.mainVideoTrackId),
    );
    const deletedTrackIds = new Set(state.tracks.filter((track) => !tracks.some((candidate) => candidate.id === track.id)).map((track) => track.id));

    let mainVideoTrackId = state.mainVideoTrackId;
    if (mainVideoTrackId && !tracks.some((t) => t.id === mainVideoTrackId)) {
      mainVideoTrackId = resolvePrimaryVideoTrackId(tracks);
    }

    const survivingClipIds = new Set(nextClips.map((clip) => clip.id));
    const nextTransitions =
      state.transitions !== undefined
        ? state.transitions
            .filter(
              (tr) =>
                survivingClipIds.has(tr.fromItemId) &&
                survivingClipIds.has(tr.toItemId) &&
                !deletedTrackIds.has(tr.placement.trackId),
            )
            .map(cloneTransitionSnapshot)
        : undefined;

    return {
      ...state,
      tracks,
      clips: nextClips,
      gaps: nextGaps.filter((gap) => !deletedTrackIds.has(gap.trackId)),
      ...(nextTransitions !== undefined ? { transitions: nextTransitions } : {}),
      mainVideoTrackId,
      epoch: state.epoch + 1,
    };
  }

  invert(): Command {
    if (!this.before) throw new Error("Cannot invert RippleDeleteRangeCommand before apply");
    return new RestoreTimelineSnapshotCommand(this.before);
  }
}
