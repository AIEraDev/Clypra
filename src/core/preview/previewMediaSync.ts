import type { Clip, TransitionTimelineItem } from "@/types";
import { getClipEndTime } from "@/lib/timeline/timelineClip";

export const PREVIEW_MEDIA_LOOKAHEAD_SECONDS = 1.5;
export const PREVIEW_MEDIA_RETENTION_SECONDS = 0.25;

/** Select clips that need to be hydrated around the current preview time. */
export function getPreviewMediaSyncClips(
  clips: Clip[],
  time: number,
  transitions: TransitionTimelineItem[] = [],
): Clip[] {
  return clips.filter((clip) => {
    const clipEnd = getClipEndTime(clip);
    const isCurrent = clip.startTime <= time && time < clipEnd;
    const isUpcoming =
      clip.startTime > time &&
      clip.startTime <= time + PREVIEW_MEDIA_LOOKAHEAD_SECONDS;
    const isRecentlyEnded =
      clipEnd <= time && clipEnd >= time - PREVIEW_MEDIA_RETENTION_SECONDS;

    const isInTransition = transitions.some((transition) => {
      const start = transition.placement.startTime;
      const duration = transition.placement.duration;
      const isActive = time >= start && time <= start + duration;
      return (
        isActive &&
        (transition.fromItemId === clip.id || transition.toItemId === clip.id)
      );
    });

    return isCurrent || isUpcoming || isRecentlyEnded || isInTransition;
  });
}

/** Kept for session-reset compatibility; filtering currently holds no cache. */
export function clearClipFilterCache(): void {
  // No-op for exact filtering.
}
