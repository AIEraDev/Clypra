/**
 * Keeps other tracks in sync when time is removed from (or added to) the main
 * video track: a voiceover, title or overlay placed against a piece of footage
 * moves with that footage.
 */

import type { Clip, Track } from "@/types";
import type { Gap } from "@/types/gap";
import { detectGaps } from "./gapEngine";

export interface TimeSpan {
  start: number;
  end: number;
}

const EPSILON = 0.0005;

/** Length of the union of `spans` that lies before `time`. */
export function removedBefore(spans: TimeSpan[], time: number): number {
  let total = 0;
  let coveredUntil = Number.NEGATIVE_INFINITY;
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const from = Math.max(span.start, coveredUntil);
    const to = Math.min(span.end, time);
    if (to > from) total += to - from;
    coveredUntil = Math.max(coveredUntil, span.end);
  }
  return total;
}

/** Recomputes gaps on the given tracks, keeping protected gaps protected. */
export function resyncTrackGaps(clips: Clip[], gaps: Gap[], trackIds: Set<string>): Gap[] {
  const next = gaps.filter((gap) => !trackIds.has(gap.trackId));
  for (const trackId of trackIds) {
    const detected = detectGaps(clips.filter((clip) => clip.trackId === trackId), []);
    for (const kept of gaps.filter((gap) => gap.trackId === trackId && gap.protected)) {
      const index = detected.findIndex(
        (gap) =>
          Math.max(gap.startTime, kept.startTime) <
          Math.min(gap.startTime + gap.duration, kept.startTime + kept.duration) - EPSILON,
      );
      if (index < 0) continue;
      const [match] = detected.splice(index, 1);
      next.push({ ...match, id: kept.id, protected: true, type: kept.type, metadata: kept.metadata });
    }
    next.push(...detected);
  }
  return next;
}

/**
 * Moves clips on every other unlocked track. `shiftFor` returns the seconds a
 * clip should move left (negative moves it right). Clips keep their order on a
 * track and never overlap: a blocked clip stops against its neighbour.
 */
export function followMainTrack(input: {
  tracks: Track[];
  clips: Clip[];
  gaps: Gap[];
  mainTrackId: string;
  shiftFor: (clip: Clip) => number;
}): {
  clips: Clip[];
  gaps: Gap[];
  moved: Array<{ id: string; originalStartTime: number }>;
} {
  const { tracks, clips, gaps, mainTrackId, shiftFor } = input;
  const positions = new Map<string, number>();
  const movedTrackIds = new Set<string>();
  const moved: Array<{ id: string; originalStartTime: number }> = [];

  for (const track of tracks) {
    if (track.id === mainTrackId || track.locked) continue;
    const protectedEnds = gaps
      .filter((gap) => gap.trackId === track.id && gap.protected)
      .map((gap) => gap.startTime + gap.duration);
    let floor = 0;

    for (const clip of clips
      .filter((candidate) => candidate.trackId === track.id)
      .sort((a, b) => a.startTime - b.startTime)) {
      const shift = shiftFor(clip);
      let startTime = clip.startTime;
      if (Math.abs(shift) > EPSILON) {
        const barrier = Math.max(0, ...protectedEnds.filter((end) => end <= clip.startTime + EPSILON));
        startTime = Math.max(clip.startTime - shift, floor, barrier);
        if (shift > 0) startTime = Math.min(startTime, clip.startTime);
      }
      if (Math.abs(startTime - clip.startTime) > EPSILON) {
        positions.set(clip.id, startTime);
        movedTrackIds.add(track.id);
        moved.push({ id: clip.id, originalStartTime: clip.startTime });
      }
      floor = Math.max(floor, startTime + clip.duration);
    }
  }

  if (moved.length === 0) return { clips, gaps, moved };

  const nextClips = clips.map((clip) =>
    positions.has(clip.id) ? { ...clip, startTime: positions.get(clip.id)! } : clip,
  );
  return { clips: nextClips, gaps: resyncTrackGaps(nextClips, gaps, movedTrackIds), moved };
}

/** Applies the effect of a finished ripple trim on the main track to the other tracks. */
export function followRippleTrim(input: {
  tracks: Track[];
  clips: Clip[];
  gaps: Gap[];
  mainTrackId: string;
  before: Clip;
  after: Clip;
  side: "left" | "right";
}) {
  const { before, after, side, ...timeline } = input;
  const removed = before.duration - after.duration;
  // A left ripple trim removes (or adds) footage at the clip's head, a right one at its tail.
  const editPoint =
    side === "left" ? before.startTime : before.startTime + Math.min(before.duration, after.duration);

  return followMainTrack({
    ...timeline,
    shiftFor: (clip) => {
      if (removed > 0) return Math.max(0, Math.min(clip.startTime - editPoint, removed));
      return clip.startTime >= editPoint - EPSILON ? removed : 0;
    },
  });
}
