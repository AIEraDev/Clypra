/** Build-time kill switch for caption track ownership and timeline write-through. */
export function isCaptionOwnershipEnabled(): boolean {
  const override = import.meta.env.VITE_CLYPRA_CAPTION_OWNERSHIP;
  if (override === "1" || override === "true") return true;
  if (override === "0" || override === "false") return false;
  return import.meta.env.DEV || import.meta.env.MODE === "perf";
}

/** Track metadata persisted by the ownership migration remains readable after the write switch is off. */
export function shouldResolveCaptionTracks(
  tracks: readonly import("@/types/captions").CaptionTrack[],
): boolean {
  return isCaptionOwnershipEnabled() || tracks.some((track) => Boolean(track.timelineTrackId));
}
