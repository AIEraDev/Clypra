import React from "react";
import {
  Headphones,
  Minimize2,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import {
  EyeIcon,
  EyeOffIcon,
  LayersIcon,
  LockIcon,
  AccountIcon,
  UnlockIcon,
  VolumeIcon,
  VolumeMuteIcon,
  TrackVideoIcon,
  TrackAudioIcon,
  TrackTextIcon,
  TrackCaptionIcon,
  TrackImageIcon,
  TrackFiltersIcon,
  TrackEffectsIcon,
  TrackStickerIcon,
} from "@/components/ui/icons";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useI18n } from "@/i18n";
import { GapManager } from "@/lib/timeline/gapManager";
import { TIMELINE_TRACK_LABEL_WIDTH_PX } from "@/lib/timeline/timelineViewport";
import {
  getTrackVisualSpec,
  type TrackVisualRole,
  type TrackVisualSpec,
} from "@/lib/timeline/trackTypeConfig";
import type { Track } from "@/types";
import { toggleTrackPropertyWithHistory } from "@/core/history/trackPropertyActions";

interface TrackLabelProps {
  track: Track;
  visualSpec?: TrackVisualSpec;
  onContextMenu?: (e: React.MouseEvent, trackId: string) => void;
}

const TRACK_ROLE_ICONS: Record<TrackVisualRole, typeof TrackVideoIcon> = {
  "a-roll": TrackVideoIcon,
  "b-roll": TrackVideoIcon,
  audio: TrackAudioIcon,
  text: TrackTextIcon,
  sticker: TrackStickerIcon,
  filter: TrackFiltersIcon,
  "video-effect": TrackEffectsIcon,
  "body-effect": AccountIcon,
  "animated-overlay": LayersIcon,
  adjustment: LayersIcon,
};

/**
 * Single track label panel — renders lock/visibility/mute controls.
 *
 * Designed to live inside a CSS Grid as a `sticky left-0` cell so it
 * stays pinned while the clip area scrolls horizontally.
 */
export const TrackLabel: React.FC<TrackLabelProps> = ({
  track,
  visualSpec: visualSpecProp,
  onContextMenu,
}) => {
  const { t } = useI18n();
  const { tracks, clips, captionTracks, gaps, mainVideoTrackId } = useTimelineStore();
  const { selectedTrackId, selectTrack } = useUIStore();
  const visualSpec =
    visualSpecProp ??
    getTrackVisualSpec(
      track,
      tracks.length > 0 ? tracks : [track],
      mainVideoTrackId,
    );

  const isEmpty = !clips.some((c) => c.trackId === track.id);
  const hasGaps = gaps.some((g) => g.trackId === track.id && !g.protected);
  const isSelected = selectedTrackId === track.id;
  const isCaptionLane = track.type === "text" && (
    clips.some((clip) => clip.trackId === track.id && clip.kind === "text" && "textRole" in clip && clip.textRole === "caption") ||
    captionTracks.some((caption) => caption.timelineTrackId === track.id)
  );
  const TrackRoleIcon = isCaptionLane ? TrackCaptionIcon : TRACK_ROLE_ICONS[visualSpec.role];
  const roleLabel = isCaptionLane ? t("captions.title") : visualSpec.label;

  return (
    <div
      data-track-label
      className={`group relative flex items-center gap-2 px-2 transition-colors bg-surface-raised ${isSelected ? "bg-timeline-track-selected ring-1 ring-inset ring-timeline-track-active" : "hover:bg-timeline-track-hover"} ${isEmpty ? "opacity-70" : ""} ${track.locked ? "bg-timeline-track-active/60" : ""}`}
      style={{
        height: `${visualSpec.height}px`,
        position: "sticky",
        left: 0,
        zIndex: 49,
        width: `${TIMELINE_TRACK_LABEL_WIDTH_PX}px`,
        minWidth: `${TIMELINE_TRACK_LABEL_WIDTH_PX}px`,
        flexShrink: 0,
      }}
      onClick={() => selectTrack(track.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu?.(e, track.id);
      }}
    >
      <div
        className={`absolute left-0 top-0 h-full w-0.5 ${isSelected ? "bg-timeline-track-label" : "bg-transparent"}`}
      />
      <span
        data-testid={`track-${track.id}-visual-role`}
        className={`pointer-events-none inline-flex h-6 w-6 shrink-0 items-center justify-center rounded ${visualSpec.tone === "primary" ? "text-accent-primary" : visualSpec.tone === "secondary" ? "text-accent-primary/70" : visualSpec.tone === "audio" ? "text-text-muted" : "text-accent-soft/75"}`}
        role="img"
        aria-label={roleLabel}
        title={roleLabel}
      >
        <TrackRoleIcon className="h-4 w-4" aria-hidden="true" />
      </span>
      <button
        onClick={(e) => {
          e.stopPropagation();
          toggleTrackPropertyWithHistory(track.id, "locked");
        }}
        className={`p-1 rounded transition-colors cursor-pointer hover:bg-timeline-button-hover ${track.locked ? "bg-timeline-button-hover text-timeline-track-name" : "text-timeline-button-icon"}`}
        aria-label={
          track.locked ? t("timeline.tracks.unlock") : t("timeline.tracks.lock")
        }
        title={
          track.locked ? t("timeline.tracks.unlock") : t("timeline.tracks.lock")
        }
      >
        {track.locked ? (
          <LockIcon className="w-3 h-3" />
        ) : (
          <UnlockIcon className="w-3 h-3" />
        )}
      </button>

      <button
        onClick={(e) => {
          e.stopPropagation();
          toggleTrackPropertyWithHistory(track.id, "visible");
        }}
        className={`p-1 rounded transition-colors cursor-pointer hover:bg-timeline-button-hover ${track.visible ? "text-timeline-button-icon" : "bg-timeline-button-hover text-timeline-track-name"}`}
        aria-label={
          track.visible ? t("timeline.tracks.hide") : t("timeline.tracks.show")
        }
        title={
          track.visible ? t("timeline.tracks.hide") : t("timeline.tracks.show")
        }
      >
        {track.visible ? (
          <EyeIcon className="w-3 h-3" />
        ) : (
          <EyeOffIcon className="w-3 h-3" />
        )}
      </button>

      {/* Only show mute button for tracks that produce audio */}
      {(track.type === "video" || track.type === "audio") && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            toggleTrackPropertyWithHistory(track.id, "solo");
          }}
          disabled={track.locked}
          className={`p-1 rounded transition-colors ${track.locked ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-timeline-button-hover"} ${track.solo ? "bg-accent-primary/20 text-accent-primary" : "text-timeline-button-icon"}`}
          aria-label={
            track.solo ? t("timeline.tracks.unsolo") : t("timeline.tracks.solo")
          }
          title={
            track.locked
              ? t("Unlock track to solo or unsolo")
              : track.solo
                ? t("timeline.tracks.unsolo")
                : t("timeline.tracks.solo")
          }
        >
          <Headphones className="w-3 h-3" />
        </button>
      )}

      {(track.type === "video" || track.type === "audio") && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            toggleTrackPropertyWithHistory(track.id, "muted");
          }}
          disabled={track.locked}
          className={`p-1 rounded transition-colors ${track.locked ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-timeline-button-hover"} ${track.muted ? "bg-timeline-button-hover text-timeline-track-name" : "text-timeline-button-icon"}`}
          aria-label={
            track.muted
              ? t("timeline.tracks.unmute")
              : t("timeline.tracks.mute")
          }
          title={
            track.locked
              ? t("Unlock track to mute or unmute")
              : track.muted
                ? t("timeline.tracks.unmute")
                : t("timeline.tracks.mute")
          }
        >
          {track.muted ? (
            <VolumeMuteIcon className="w-3 h-3" />
          ) : (
            <VolumeIcon className="w-3 h-3" />
          )}
        </button>
      )}

      {/* Pack Track button - only show if track has unprotected gaps */}
      {hasGaps && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            GapManager.packTrack(track.id);
          }}
          className="p-1 rounded transition-colors cursor-pointer hover:bg-timeline-button-hover text-timeline-button-icon opacity-0 group-hover:opacity-100"
          aria-label={t("timeline.tracks.pack")}
          title={t("Pack track - remove all unprotected gaps")}
        >
          <Minimize2 className="w-3 h-3" />
        </button>
      )}
    </div>
  );
};
