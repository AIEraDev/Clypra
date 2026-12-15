import { create } from "zustand";
import type { Clip, Track } from "@/types";

export type TimelineCacheSegmentState = "cached" | "heavy-uncached" | "dropped";

export interface TimelineCacheSegment {
  startTime: number;
  endTime: number;
  state: TimelineCacheSegmentState;
}

/** Bucket duration in seconds for cache/drop tracking. */
export const CACHE_BUCKET_SECONDS = 1;

interface TimelineCacheStoreState {
  cachedBuckets: Record<number, true>;
  droppedBuckets: Record<number, true>;
  recordFrameStatus: (timeSeconds: number, dropped: boolean) => void;
  invalidateRange: (startTime: number, endTime: number) => void;
  reset: () => void;
}

export const useTimelineCacheStore = create<TimelineCacheStoreState>((set) => ({
  cachedBuckets: {},
  droppedBuckets: {},
  recordFrameStatus: (timeSeconds, dropped) => {
    if (!Number.isFinite(timeSeconds) || timeSeconds < 0) return;
    const bucket = Math.floor(timeSeconds / CACHE_BUCKET_SECONDS);
    set((state) => {
      if (dropped) {
        if (state.droppedBuckets[bucket]) return state;
        const nextCached = { ...state.cachedBuckets };
        delete nextCached[bucket];
        return {
          cachedBuckets: nextCached,
          droppedBuckets: { ...state.droppedBuckets, [bucket]: true },
        };
      }
      if (state.cachedBuckets[bucket] && !state.droppedBuckets[bucket]) {
        return state;
      }
      const nextDropped = { ...state.droppedBuckets };
      delete nextDropped[bucket];
      return {
        cachedBuckets: { ...state.cachedBuckets, [bucket]: true },
        droppedBuckets: nextDropped,
      };
    });
  },
  invalidateRange: (startTime, endTime) => {
    const startBucket = Math.max(0, Math.floor(startTime / CACHE_BUCKET_SECONDS));
    const endBucket = Math.max(startBucket, Math.floor(endTime / CACHE_BUCKET_SECONDS));
    set((state) => {
      let changed = false;
      const nextCached = { ...state.cachedBuckets };
      const nextDropped = { ...state.droppedBuckets };
      for (let b = startBucket; b <= endBucket; b++) {
        if (nextCached[b]) {
          delete nextCached[b];
          changed = true;
        }
        if (nextDropped[b]) {
          delete nextDropped[b];
          changed = true;
        }
      }
      return changed
        ? { cachedBuckets: nextCached, droppedBuckets: nextDropped }
        : state;
    });
  },
  reset: () => set({ cachedBuckets: {}, droppedBuckets: {} }),
}));

export function isHeavyClip(clip: Clip): boolean {
  if ((clip.effects?.length ?? 0) > 0) return true;
  if (clip.chromaKey?.enabled) return true;
  if (clip.motionBlur?.enabled) return true;
  if (clip.colorGrade?.hasLut) return true;
  if (clip.playbackMapping && clip.playbackMapping.kind !== "normal") return true;
  return false;
}

/**
 * Computes merged timeline cache segments for the visible viewport [visibleStart, visibleEnd].
 * Heavy sections (2+ concurrent visual clips or heavy GPU effects) that have not been cached
 * smoothly are marked `heavy-uncached`, observed dropped frames are `dropped`, and smoothly
 * presented buckets are `cached`.
 */
export function computeTimelineCacheSegments(
  clips: Clip[],
  tracks: Track[],
  visibleStartTime: number,
  visibleEndTime: number,
  cachedBuckets: Record<number, true>,
  droppedBuckets: Record<number, true>,
): TimelineCacheSegment[] {
  const startBucket = Math.max(0, Math.floor(visibleStartTime / CACHE_BUCKET_SECONDS));
  const endBucket = Math.max(startBucket, Math.ceil(visibleEndTime / CACHE_BUCKET_SECONDS));

  const visualTrackIds = new Set(
    tracks
      .filter(
        (t) =>
          t.visible !== false &&
          (t.type === "video" ||
            t.type === "animated-overlay" ||
            t.type === "text" ||
            t.type === "video-effect" ||
            t.type === "body-effect" ||
            t.type === "adjustment"),
      )
      .map((t) => t.id),
  );

  const segments: TimelineCacheSegment[] = [];

  for (let b = startBucket; b < endBucket; b++) {
    const bStart = b * CACHE_BUCKET_SECONDS;
    const bEnd = bStart + CACHE_BUCKET_SECONDS;

    let state: TimelineCacheSegmentState | null = null;
    if (droppedBuckets[b]) {
      state = "dropped";
    } else if (cachedBuckets[b]) {
      state = "cached";
    } else {
      let overlappingVisualCount = 0;
      let hasHeavy = false;
      for (const clip of clips) {
        if (clip.startTime + clip.duration <= bStart || clip.startTime >= bEnd) {
          continue;
        }
        if (visualTrackIds.size === 0 || visualTrackIds.has(clip.trackId)) {
          overlappingVisualCount++;
        }
        if (isHeavyClip(clip)) {
          hasHeavy = true;
          break;
        }
        if (overlappingVisualCount >= 2) {
          hasHeavy = true;
          break;
        }
      }
      if (hasHeavy) {
        state = "heavy-uncached";
      }
    }

    if (!state) continue;

    const prev = segments[segments.length - 1];
    if (prev && prev.state === state && Math.abs(prev.endTime - bStart) < 1e-6) {
      prev.endTime = bEnd;
    } else {
      segments.push({ startTime: bStart, endTime: bEnd, state });
    }
  }

  return segments;
}
