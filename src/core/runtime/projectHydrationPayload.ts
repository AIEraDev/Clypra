import type { MediaAsset, TimelineMarker, TransitionTimelineItem } from "@/types";
import type { Clip, Track } from "@/types";
import type { CaptionTrack } from "@/types/captions";
import type { Gap } from "@/types/gap";

export interface ProjectHydrationSource {
  mediaAssets: MediaAsset[];
  tracks: Track[];
  clips: Clip[];
  transitions: TransitionTimelineItem[];
  gaps?: Gap[];
  markers?: TimelineMarker[];
  captionTracks?: CaptionTrack[];
  mainVideoTrackId?: string | null;
}

/** Preserve every validated timeline lane when crossing into project hydration. */
export function toProjectHydrationPayload(source: ProjectHydrationSource) {
  return {
    mediaAssets: source.mediaAssets,
    tracks: source.tracks,
    clips: source.clips,
    transitions: source.transitions,
    gaps: source.gaps,
    markers: source.markers,
    captionTracks: source.captionTracks,
    mainVideoTrackId: source.mainVideoTrackId,
  };
}
