/**
 * Clip Commands Registry
 *
 * Single source of truth for all timeline clip actions.
 * Grouped according to professional NLE standards (Premiere Pro / DaVinci Resolve).
 */

import {
  Trash2,
  Volume2,
  VolumeX,
  Sliders,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  AudioLines,
  Layers,
  Ungroup,
  Link2,
  Sparkles,
  Gauge,
  Snowflake,
  FlipHorizontal2,
  RotateCcw,
  Merge,
  Download,
} from "lucide-react";
import type { ClipCommand, ClipCommandContext } from "./types";
import {
  ClipboardPasteIcon,
  CutIcon,
  DuplicateIcon,
  DeselectAllIcon,
  RenameIcon,
  SelectAllIcon,
  CopyIcon,
  TrashIcon,
  ToolbarSplitIcon,
  SplitAtPlayheadIcon,
} from "@/components/ui/icons";
import type { PlaybackMapping } from "@/types";
import { resolveClipSourceTime } from "@/core/timeline/sourceTime";
import { getPlaybackClock } from "@/hooks/usePlaybackClock";
import { clipboardService } from "@/core/clipboard/clipboardService";
import { EditingActions } from "@/core/interactions";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { toast } from "@/lib/toast";
import { useHistoryStore } from "@/store/historyStore";
import { useProjectStore } from "@/store/projectStore";
import { DetachAudioCommand } from "@/core/history/commands/DetachAudioCommand";
import { SwapClipsCommand } from "@/core/history/commands/SwapClipsCommand";
import { JoinClipsCommand } from "@/core/history/commands/JoinClipsCommand";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import { useMediaJobStore } from "@/store/mediaJobStore";
import { validateGroupSelection } from "@/core/history/commands/CompoundClipCommands";
import { formatSplitMessage } from "@/lib/timeline/clipName";
import { getClipDisplayName } from "@/lib/timeline/clipName";
import { bakeClymatteClip } from "@/features/body-effects";
import { assetHasAudio, clipHasAudio } from "@/core/media/mediaAudioDetection";
import i18n from "@/i18n/i18nInstance";
import { exportAudioClip } from "@/lib/platform/tauri";
import { measureAudioLoudness } from "@/lib/platform/tauri";
import { getActiveAudioClips } from "@/core/timeline/audioClips";
import {
  computeLoudnessNormalizationGainDb,
  DEFAULT_LOUDNESS_TRUE_PEAK_DBTP,
} from "@/core/audio/effectiveAudioState";
import { getClipAudioProperties } from "@/types/audio";

function getTargetClipIds(ctx: ClipCommandContext): string[] {
  if (ctx.selectedClipIds.length > 0) {
    // If a specific clip was clicked and is part of the selection, use full selection.
    // If a clip outside selection was right-clicked, use clicked clip.
    if (ctx.clickedClipId && !ctx.selectedClipIds.includes(ctx.clickedClipId)) {
      return [ctx.clickedClipId];
    }
    return ctx.selectedClipIds;
  }
  return ctx.clickedClipId ? [ctx.clickedClipId] : [];
}
/**
 * Clip kinds that can carry an audible audio stream. Image clips are excluded:
 * image assets have no audio stream (see assetHasAudio in
 * src/core/media/mediaAudioDetection.ts) and clipHasAudio returns false for
 * `kind === "image"`, so audio commands must stay hidden for them.
 *
 * `compound` is included because a compound clip may contain audio-capable
 * children. The isEnabled predicate (clipHasAudio) already gates on whether
 * the clip actually carries audio, so the commands show (possibly disabled)
 * rather than being hidden entirely — consistent with pre-E1 behaviour.
 */
const AUDIO_CAPABLE_KINDS: ReadonlySet<string> = new Set([
  "video",
  "audio",
  "compound",
]);
/**
 * Clip kinds backed by a relinkable filesystem media asset. Effect, overlay and
 * text kinds store preset IDs or inline payloads in `mediaId`, never a media
 * file path, so "Relink Media..." must not appear for them.
 *
 * Sticker clips are intentionally excluded: a sticker's `mediaId` is a catalog
 * provider ID (asset.id.startsWith("sticker-")), not a filesystem path.
 * `promptRelinkMedia` opens a file-picker against that ID, which would open a
 * video/image/audio picker for a non-file asset — wrong behaviour. Sticker
 * replacement is handled through the sticker picker in the properties panel.
 */
const RELINKABLE_KINDS: ReadonlySet<string> = new Set([
  "video",
  "audio",
  "image",
]);
/**
 * Target includes at least one clip that can carry audio. Legacy project clips
 * may omit `kind` entirely; keep audio controls available for those so
 * migrated timelines do not lose mute/volume commands.
 */
function targetsIncludeAudioCapableClip(ctx: ClipCommandContext): boolean {
  return getTargetClipIds(ctx).some((id) =>
    ctx.clips.some((clip) => {
      if (clip.id !== id) return false;
      if (clip.kind === undefined) return !clip.id.startsWith("text-clip-");
      return AUDIO_CAPABLE_KINDS.has(clip.kind);
    }),
  );
}
/**
 * The single right-clicked / selected clip is backed by a relinkable media
 * file. Legacy clips without `kind` keep the command (they are media clips from
 * before typed kinds existed) except the legacy text-clip id prefix.
 */
function targetClipIsRelinkable(ctx: ClipCommandContext): boolean {
  const ids = getTargetClipIds(ctx);
  if (ids.length !== 1) return false;
  const clip = ctx.clips.find((c) => c.id === ids[0]);
  if (!clip || !clip.mediaId) return false;
  if (clip.id.startsWith("text-clip-")) return false;
  if (clip.kind === undefined) return true;
  return RELINKABLE_KINDS.has(clip.kind);
}

function getAudioExportTarget(ctx: ClipCommandContext) {
  const ids = getTargetClipIds(ctx);
  if (ids.length !== 1) return null;
  const clip = ctx.clips.find((candidate) => candidate.id === ids[0]);
  if (!clip || !targetsIncludeAudioCapableClip(ctx)) return null;

  const assets = useProjectStore.getState().mediaAssets;
  const asset = assets.find((candidate) => candidate.id === clip.mediaId);
  if (!asset || !clipHasAudio(clip, asset)) return null;

  const playbackMapping = clip.playbackMapping;
  if (playbackMapping && playbackMapping.kind !== "normal") return null;

  const audioConfig = getActiveAudioClips(
    [clip],
    ctx.tracks,
    assets,
    clip.startTime,
    clip.startTime + clip.duration,
  )[0];
  if (!audioConfig?.path) return null;

  const streamIndex =
    asset.streams?.find((stream) => stream.type === "audio")?.index ?? 0;
  const speed = audioConfig.speed ?? 1;
  return {
    clip,
    audioConfig,
    streamIndex,
    sourceDurationSeconds: audioConfig.duration * speed,
  };
}

function getLoudnessTarget(ctx: ClipCommandContext) {
  const target = getAudioExportTarget(ctx);
  if (!target) return null;
  const audio = getClipAudioProperties(target.clip);
  return { ...target, audio };
}

function createLoudnessCommand(targetLufs: -14 | -16): ClipCommand {
  const label =
    targetLufs === -14
      ? "timeline.normalizeAudio.web"
      : "timeline.normalizeAudio.podcast";
  return {
    id:
      targetLufs === -14
        ? "clip.normalizeAudioWeb"
        : "clip.normalizeAudioPodcast",
    label,
    icon: Gauge,
    group: "audio",
    isVisible: (ctx) =>
      getTargetClipIds(ctx).length === 1 && targetsIncludeAudioCapableClip(ctx),
    isEnabled: (ctx) => Boolean(getLoudnessTarget(ctx)),
    disabledReason: (ctx) =>
      getTargetClipIds(ctx).length === 1
        ? "timeline.exportAudio.noAudio"
        : "timeline.exportAudio.selectOne",
    execute: (ctx) => {
      const target = getLoudnessTarget(ctx);
      if (!target) return;
      void (async () => {
        try {
          const result = await measureAudioLoudness({
            sourcePath: target.audioConfig.path,
            sourceStreamIndex: target.streamIndex,
            trimStartSeconds: target.audioConfig.trimIn,
            durationSeconds: target.sourceDurationSeconds,
          });
          const truePeakDbtp = DEFAULT_LOUDNESS_TRUE_PEAK_DBTP;
          const appliedGainDb = computeLoudnessNormalizationGainDb(
            result.integratedLufs,
            result.truePeakDbtp,
            targetLufs,
            truePeakDbtp,
          );
          const nextEffects = {
            ...(target.audio.effects ?? {}),
            loudnessNormalization: {
              enabled: true,
              targetLufs,
              truePeakDbtp,
              measuredLufs: result.integratedLufs,
              measuredTruePeakDbtp: result.truePeakDbtp,
              appliedGainDb,
            },
          };
          useHistoryStore
            .getState()
            .execute(
              new UpdateClipCommand(
                target.clip.id,
                { audioFX: target.clip.audioFX },
                { audioFX: nextEffects },
              ),
            );
          toast.success(i18n.t("timeline.exportAudio.success"));
        } catch (error) {
          console.error("[clipCommands] Loudness analysis failed", error);
          toast.error(i18n.t("timeline.exportAudio.failed"));
        }
      })();
    },
  };
}

/**
 * Compute the timeline duration that corresponds to a given playback speed.
 * Source duration = trimOut − trimIn (the media span consumed by the clip).
 * At 2× the clip occupies half the timeline; at 0.5× it occupies double.
 */
function durationForSpeed(
  clip: { trimIn: number; trimOut: number },
  speed: number,
): number {
  return (clip.trimOut - clip.trimIn) / Math.max(0.001, speed);
}

/**
 * If ripple edit is enabled, shift all clips on the same track that start at
 * or after `clipEndTime` by `deltaTime` seconds.
 * Must be called inside an active history transaction.
 */
function rippleDownstreamIfEnabled(
  clipId: string,
  clipEndTime: number,
  deltaTime: number,
): void {
  const { rippleEditEnabled, clips } = useTimelineStore.getState();
  if (!rippleEditEnabled || Math.abs(deltaTime) < 0.001) return;
  const changedClip = clips.find((c) => c.id === clipId);
  if (!changedClip) return;
  const history = useHistoryStore.getState();
  const downstream = clips
    .filter(
      (c) =>
        c.id !== clipId &&
        c.trackId === changedClip.trackId &&
        c.startTime >= clipEndTime - 0.001,
    )
    .sort((a, b) => a.startTime - b.startTime);
  for (const c of downstream) {
    history.execute(
      new UpdateClipCommand(
        c.id,
        { startTime: c.startTime },
        { startTime: c.startTime + deltaTime },
      ),
    );
  }
}

function getPlayheadTargetClips(
  ctx: ClipCommandContext,
): ClipCommandContext["clips"] {
  const ids = getTargetClipIds(ctx);
  if (ids.length > 0) return ctx.clips.filter((clip) => ids.includes(clip.id));
  return ctx.clips.filter(
    (clip) =>
      ctx.playheadTime > clip.startTime &&
      ctx.playheadTime < clip.startTime + clip.duration,
  );
}

function isWithinPlayhead(
  clip: ClipCommandContext["clips"][number],
  playheadTime: number,
): boolean {
  return (
    playheadTime > clip.startTime &&
    playheadTime < clip.startTime + clip.duration
  );
}

export const clipCommands: ClipCommand[] = [
  {
    id: "clip.rename",
    label: "Rename Clip",
    icon: RenameIcon,
    group: "organize",
    isVisible: (ctx) => getTargetClipIds(ctx).length === 1,
    isEnabled: (ctx) => {
      const clip = ctx.clips.find(
        (candidate) => candidate.id === getTargetClipIds(ctx)[0],
      );
      return (
        !!clip && !ctx.tracks.find((track) => track.id === clip.trackId)?.locked
      );
    },
    disabledReason: () => "The clip is on a locked track",
    execute: (ctx) => {
      const clipId = getTargetClipIds(ctx)[0];
      const clip = ctx.clips.find((candidate) => candidate.id === clipId);
      if (!clip) return;

      const currentName = getClipDisplayName(
        clip,
        useProjectStore.getState().mediaAssets,
      );
      const nextName =
        typeof window !== "undefined"
          ? window.prompt("Rename Clip", currentName)
          : null;
      if (nextName === null) return;

      const result = EditingActions.renameClip(clipId, nextName);
      if (result.success) toast.success(`Renamed clip to “${result.name}”`);
      else if (result.error) toast.error(result.error);
    },
  },
  {
    id: "clip.group",
    label: "Group Clips",
    shortcutId: "group-clips",
    shortcutLabel: "Alt+G",
    icon: Layers,
    group: "organize",
    isVisible: (ctx) => getTargetClipIds(ctx).length >= 2,
    isEnabled: (ctx) =>
      validateGroupSelection(
        getTargetClipIds(ctx),
        ctx.clips,
        ctx.tracks,
        ctx.transitions,
      ).valid,
    disabledReason: (ctx) => {
      const validation = validateGroupSelection(
        getTargetClipIds(ctx),
        ctx.clips,
        ctx.tracks,
        ctx.transitions,
      );
      return validation.valid ? undefined : validation.reason;
    },
    execute: (ctx) => {
      const result = EditingActions.groupSelectedClips(getTargetClipIds(ctx));
      if (result.success) toast.success("Grouped clips");
      else if (result.error) toast.error(result.error);
    },
  },
  {
    id: "clip.ungroup",
    label: "Ungroup",
    icon: Ungroup,
    group: "organize",
    isVisible: (ctx) =>
      getTargetClipIds(ctx).some((id) =>
        ctx.clips.some((clip) => clip.id === id && clip.kind === "compound"),
      ),
    isEnabled: (ctx) =>
      getTargetClipIds(ctx).some((id) => {
        const clip = ctx.clips.find((candidate) => candidate.id === id);
        return (
          !!clip &&
          clip.kind === "compound" &&
          !ctx.tracks.find((track) => track.id === clip.trackId)?.locked
        );
      }),
    disabledReason: () => "The compound track is locked",
    execute: (ctx) => {
      const compound = getTargetClipIds(ctx)
        .map((id) => ctx.clips.find((clip) => clip.id === id))
        .find((clip) => clip?.kind === "compound");
      if (!compound) return;
      const result = EditingActions.ungroupClip(compound.id);
      if (result.success) toast.success("Ungrouped clips");
      else if (result.error) toast.error(result.error);
    },
  },
  // ─── Clipboard & Duplication ────────────────────────────────────────────────
  {
    id: "clip.cut",
    label: "Cut",
    shortcutId: "cut-clips",
    shortcutLabel: "⌘X",
    icon: CutIcon,
    group: "clipboard",
    isVisible: (ctx) => getTargetClipIds(ctx).length > 0,
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length === 0) return false;
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return c && !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
      });
    },
    disabledReason: () => "Selected clips are on a locked track",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      clipboardService.cutClips(ids, false);
    },
  },
  {
    id: "clip.copy",
    label: "Copy",
    shortcutId: "copy-clips",
    shortcutLabel: "⌘C",
    icon: CopyIcon,
    group: "clipboard",
    isVisible: () => true,
    isEnabled: (ctx) => getTargetClipIds(ctx).length > 0,
    disabledReason: () => "No clip selected",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      clipboardService.copyClips(ids);
    },
  },
  {
    id: "clip.paste",
    label: "Paste at Playhead",
    shortcutId: "paste-clips",
    shortcutLabel: "⌘V",
    icon: ClipboardPasteIcon,
    group: "clipboard",
    isVisible: () => true,
    isEnabled: () => clipboardService.hasClips(),
    disabledReason: () => "Clipboard is empty",
    execute: (ctx) => {
      clipboardService.pasteClips(
        ctx.playheadTime,
        ctx.clickedTrackId || undefined,
      );
    },
  },
  {
    id: "clip.duplicate",
    label: "Duplicate",
    shortcutId: "duplicate-clips",
    shortcutLabel: "⌘D",
    icon: DuplicateIcon,
    group: "clipboard",
    isVisible: () => true,
    isEnabled: (ctx) => getTargetClipIds(ctx).length > 0,
    disabledReason: () => "No clip selected",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      clipboardService.duplicateClips(ids);
    },
  },

  // ─── Trim & Split ───────────────────────────────────────────────────────────
  {
    id: "clip.splitAllAtPlayhead",
    label: "Split All at Playhead",
    shortcutLabel: "S",
    icon: SplitAtPlayheadIcon,
    group: "trim",
    isVisible: () => true,
    isEnabled: (ctx) =>
      getPlayheadTargetClips(ctx).some(
        (clip) =>
          clip.kind !== "compound" &&
          !ctx.tracks.find((track) => track.id === clip.trackId)?.locked,
      ),
    disabledReason: () => "No unlocked clips under playhead",
    execute: () => {
      const results = EditingActions.splitAllAtPlayhead();
      const successCount = results.filter((result) => result.success).length;
      if (successCount > 0) toast.success(formatSplitMessage(results));
      else toast.info("No clips under playhead to split");
    },
  },
  {
    id: "clip.splitAtPlayhead",
    label: "Split at Playhead",
    shortcutId: "split-selected-at-playhead",
    shortcutLabel: "⌘K",
    icon: SplitAtPlayheadIcon,
    group: "trim",
    isVisible: () => true,
    isEnabled: (ctx) => {
      const targetClips = getPlayheadTargetClips(ctx);
      return targetClips.some((c) => {
        const isUnlocked = !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
        return (
          c.kind !== "compound" &&
          isUnlocked &&
          ctx.playheadTime > c.startTime &&
          ctx.playheadTime < c.startTime + c.duration
        );
      });
    },
    disabledReason: (ctx) => {
      const targetClips = getPlayheadTargetClips(ctx);
      const intersects = targetClips.some(
        (c) =>
          c.kind !== "compound" &&
          !ctx.tracks.find((track) => track.id === c.trackId)?.locked &&
          isWithinPlayhead(c, ctx.playheadTime),
      );
      if (targetClips.some((clip) => clip.kind === "compound"))
        return "Compound clips are move-only; ungroup them before splitting";
      if (
        !intersects &&
        !targetClips.some((clip) => isWithinPlayhead(clip, ctx.playheadTime))
      )
        return "Playhead is outside clip bounds";
      return "Clip is on a locked track";
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const results =
        ids.length > 0
          ? EditingActions.splitSelectedAtPlayhead(ids)
          : EditingActions.splitAtPlayhead();
      if (results.length > 0) {
        const successCount = results.filter((r) => r.success).length;
        if (successCount > 0) {
          toast.success(formatSplitMessage(results));
        } else if (results[0].error) {
          toast.error(results[0].error);
        }
      } else {
        toast.info("Playhead is outside clip bounds");
      }
    },
  },
  {
    id: "clip.trimStartToPlayhead",
    label: "Trim Start to Playhead",
    shortcutId: "delete-left-at-playhead",
    shortcutLabel: "Q",
    icon: ChevronLeft,
    group: "trim",
    isVisible: (ctx) => ctx.selectedClipIds.length <= 1,
    isEnabled: (ctx) => {
      const targetClips = getPlayheadTargetClips(ctx);
      return targetClips.some((c) => {
        const isUnlocked = !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
        return (
          c.kind !== "compound" &&
          isUnlocked &&
          ctx.playheadTime > c.startTime &&
          ctx.playheadTime < c.startTime + c.duration
        );
      });
    },
    disabledReason: (ctx) =>
      getPlayheadTargetClips(ctx).some((clip) => clip.kind === "compound")
        ? "Compound clips are move-only; ungroup them before trimming"
        : "Playhead is outside clip bounds",
    execute: () => {
      const results = EditingActions.deleteLeftAtPlayhead();
      const successCount = results.filter((r) => r.success).length;
      if (successCount > 0) {
        toast.success(
          `Trimmed start on ${successCount} clip${successCount > 1 ? "s" : ""}`,
        );
      } else {
        toast.info("No clips under playhead to trim");
      }
    },
  },
  {
    id: "clip.trimEndToPlayhead",
    label: "Trim End to Playhead",
    shortcutId: "delete-right-at-playhead",
    shortcutLabel: "W",
    icon: ChevronRight,
    group: "trim",
    isVisible: (ctx) => ctx.selectedClipIds.length <= 1,
    isEnabled: (ctx) => {
      const targetClips = getPlayheadTargetClips(ctx);
      return targetClips.some((c) => {
        const isUnlocked = !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
        return (
          c.kind !== "compound" &&
          isUnlocked &&
          ctx.playheadTime > c.startTime &&
          ctx.playheadTime < c.startTime + c.duration
        );
      });
    },
    disabledReason: (ctx) =>
      getPlayheadTargetClips(ctx).some((clip) => clip.kind === "compound")
        ? "Compound clips are move-only; ungroup them before trimming"
        : "Playhead is outside clip bounds",
    execute: () => {
      const results = EditingActions.deleteRightAtPlayhead();
      const successCount = results.filter((r) => r.success).length;
      if (successCount > 0) {
        toast.success(
          `Trimmed end on ${successCount} clip${successCount > 1 ? "s" : ""}`,
        );
      } else {
        toast.info("No clips under playhead to trim");
      }
    },
  },
  {
    id: "clip.rippleDelete",
    label: "Ripple Delete",
    shortcutLabel: "⌫",
    icon: Trash2,
    group: "trim",
    danger: true,
    isVisible: () => true,
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length === 0) return false;
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return c && !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
      });
    },
    disabledReason: () => "Selected clips are on a locked track",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const result = EditingActions.deleteSelection(ids, false);
      if (result) {
        toast.success(
          `Ripple deleted ${result.deletedClipIds.length} clip${result.deletedClipIds.length > 1 ? "s" : ""}`,
        );
      }
    },
  },
  {
    id: "clip.delete",
    label: "Delete / Lift (Leave Gap)",
    shortcutLabel: "⌥⌫",
    icon: TrashIcon,
    group: "trim",
    danger: true,
    isVisible: () => true,
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length === 0) return false;
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return c && !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
      });
    },
    disabledReason: () => "Selected clips are on a locked track",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const result = EditingActions.deleteSelection(ids, true);
      if (result) {
        toast.success(
          `Lift deleted ${result.deletedClipIds.length} clip${result.deletedClipIds.length > 1 ? "s" : ""}`,
        );
      }
    },
  },

  // ─── Audio ──────────────────────────────────────────────────────────────────
  {
    id: "clip.detachAudio",
    label: "Detach Audio",
    icon: AudioLines,
    group: "audio",
    // Only video clips can have an embedded audio stream to detach. Sticker,
    // image, text, filter and effect kinds would previously render this item
    // permanently disabled.
    isVisible: (ctx) =>
      getTargetClipIds(ctx).some((id) =>
        ctx.clips.some(
          (clip) =>
            clip.id === id &&
            // Legacy clips without a typed kind keep the detach affordance;
            // only typed non-video kinds are filtered out.
            (clip.kind === undefined || clip.kind === "video"),
        ),
      ),
    isEnabled: (ctx) => {
      const assets = useProjectStore.getState().mediaAssets;
      return getTargetClipIds(ctx).some((id) => {
        const clip = ctx.clips.find((candidate) => candidate.id === id);
        if (!clip || clip.kind === "audio") return false;
        const track = ctx.tracks.find(
          (candidate) => candidate.id === clip.trackId,
        );
        const asset = assets.find((candidate) => candidate.id === clip.mediaId);
        return (
          track?.type === "video" &&
          !track.locked &&
          asset?.type === "video" &&
          assetHasAudio(asset) &&
          !DetachAudioCommand.isAlreadyDetached(clip, ctx.clips)
        );
      });
    },
    disabledReason: (ctx) => {
      const assets = useProjectStore.getState().mediaAssets;
      const clipId = getTargetClipIds(ctx)[0];
      const clip = ctx.clips.find((candidate) => candidate.id === clipId);
      if (!clip) return "No clip selected";
      const asset = assets.find((candidate) => candidate.id === clip.mediaId);
      if (asset && !assetHasAudio(asset))
        return "Video has no audio stream to detach";
      return "Audio is already detached, the clip has no video source, or its track is locked";
    },
    execute: (ctx) => {
      const assets = useProjectStore.getState().mediaAssets;
      const clipId = getTargetClipIds(ctx)[0];
      const clip = ctx.clips.find((candidate) => candidate.id === clipId);
      if (!clip) return;
      const asset = assets.find((candidate) => candidate.id === clip.mediaId);
      if (!asset) return;
      useHistoryStore
        .getState()
        .execute(
          new DetachAudioCommand(clip, asset.path, ctx.tracks, ctx.clips),
        );
      toast.success("Audio detached");
    },
  },

  {
    id: "clip.toggleMute",
    label: "Mute / Unmute",
    icon: VolumeX,
    group: "audio",
    // Per-kind gate: text, sticker, filter, effect, overlay and compound clips
    // can never be muted, so the item must not render for them.
    isVisible: (ctx) => targetsIncludeAudioCapableClip(ctx),
    isEnabled: (ctx) => {
      const assets = useProjectStore.getState().mediaAssets;
      return getTargetClipIds(ctx).some((id) => {
        const clip = ctx.clips.find((c) => c.id === id);
        if (!clip) return false;
        const asset = assets.find((a) => a.id === clip.mediaId);
        return clipHasAudio(clip, asset);
      });
    },
    disabledReason: (ctx) => {
      if (getTargetClipIds(ctx).length === 0) return "No clip selected";
      return "Selected clip has no audio to mute";
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const store = useTimelineStore.getState();
      const assets = useProjectStore.getState().mediaAssets;
      const targetClips = store.clips.filter(
        (c) =>
          ids.includes(c.id) &&
          clipHasAudio(
            c,
            assets.find((a) => a.id === c.mediaId),
          ),
      );
      if (targetClips.length === 0) return;

      const allMuted = targetClips.every((c) => c.volume === 0);
      const history = useHistoryStore.getState();
      const hasMultiple = targetClips.length > 1;
      if (hasMultiple) history.beginTransaction("Toggle Mute Audio");
      try {
        targetClips.forEach((clip) => {
          history.execute(
            new UpdateClipCommand(
              clip.id,
              { volume: clip.volume },
              { volume: allMuted ? 1.0 : 0.0 },
            ),
          );
        });
        if (hasMultiple) history.commitTransaction();
      } catch (err) {
        if (hasMultiple) history.rollbackTransaction();
        throw err;
      }
      toast.info(
        allMuted
          ? `Unmuted ${targetClips.length} clip(s)`
          : `Muted ${targetClips.length} clip(s)`,
      );
    },
  },
  {
    id: "clip.resetAudioGain",
    label: "Reset Volume to 100%",
    icon: Sliders,
    group: "audio",
    // Same per-kind gate as clip.toggleMute (see targetsIncludeAudioCapableClip).
    isVisible: (ctx) => targetsIncludeAudioCapableClip(ctx),
    isEnabled: (ctx) => {
      const assets = useProjectStore.getState().mediaAssets;
      return getTargetClipIds(ctx).some((id) => {
        const clip = ctx.clips.find((c) => c.id === id);
        if (!clip) return false;
        const asset = assets.find((a) => a.id === clip.mediaId);
        return clipHasAudio(clip, asset);
      });
    },
    disabledReason: (ctx) => {
      if (getTargetClipIds(ctx).length === 0) return "No clip selected";
      return "Selected clip has no audio";
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const store = useTimelineStore.getState();
      const assets = useProjectStore.getState().mediaAssets;
      const targetClips = store.clips.filter(
        (c) =>
          ids.includes(c.id) &&
          clipHasAudio(
            c,
            assets.find((a) => a.id === c.mediaId),
          ),
      );
      if (targetClips.length === 0) return;

      const history = useHistoryStore.getState();
      const hasMultiple = targetClips.length > 1;
      if (hasMultiple) history.beginTransaction("Reset Volume");
      try {
        targetClips.forEach((clip) => {
          history.execute(
            new UpdateClipCommand(
              clip.id,
              { volume: clip.volume },
              { volume: 1.0 },
            ),
          );
        });
        if (hasMultiple) history.commitTransaction();
      } catch (err) {
        if (hasMultiple) history.rollbackTransaction();
        throw err;
      }
      toast.success("Reset clip volume to 100%");
    },
  },

  // ─── Organization ───────────────────────────────────────────────────────────
  {
    id: "clip.swap",
    label: "Swap Clips",
    shortcutId: "swap-clips",
    shortcutLabel: "⌘⇧S",
    icon: ArrowLeftRight,
    group: "organize",
    isVisible: (ctx) => ctx.selectedClipIds.length === 2,
    isEnabled: (ctx) =>
      ctx.selectedClipIds.length === 2 &&
      !SwapClipsCommand.validate(
        {
          clips: ctx.clips,
          tracks: ctx.tracks,
          transitions: ctx.transitions ?? [],
          epoch: 0,
        },
        ctx.selectedClipIds[0],
        ctx.selectedClipIds[1],
      ),
    disabledReason: (ctx) =>
      SwapClipsCommand.validate(
        {
          clips: ctx.clips,
          tracks: ctx.tracks,
          transitions: ctx.transitions ?? [],
          epoch: 0,
        },
        ctx.selectedClipIds[0],
        ctx.selectedClipIds[1],
      ) ?? "Selected clips must be on unlocked tracks",
    execute: () => {
      const result = EditingActions.swapSelectedClips();
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success("Swapped clips");
      }
    },
  },
  {
    id: "clip.exportAudio",
    label: "timeline.exportAudio.label",
    icon: Download,
    group: "audio",
    isVisible: (ctx) =>
      getTargetClipIds(ctx).length === 1 && targetsIncludeAudioCapableClip(ctx),
    isEnabled: (ctx) => Boolean(getAudioExportTarget(ctx)),
    disabledReason: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length !== 1) return "timeline.exportAudio.selectOne";
      const clip = ctx.clips.find((candidate) => candidate.id === ids[0]);
      if (clip?.playbackMapping && clip.playbackMapping.kind !== "normal") {
        return "timeline.exportAudio.unsupportedSpeed";
      }
      const asset = useProjectStore
        .getState()
        .mediaAssets.find((candidate) => candidate.id === clip?.mediaId);
      return asset?.path
        ? "timeline.exportAudio.noAudio"
        : "timeline.exportAudio.loading";
    },
    execute: (ctx) => {
      const target = getAudioExportTarget(ctx);
      if (!target) return;

      void (async () => {
        try {
          const { save } = await import("@tauri-apps/plugin-dialog");
          const { withNativeDialogGuard } = await import("@/core/interactions");
          const defaultName = `${getClipDisplayName(target.clip)}.m4a`;
          const outputPath = await withNativeDialogGuard(() =>
            save({
              defaultPath: defaultName,
              filters: [
                {
                  name: i18n.t("timeline.exportAudio.m4a"),
                  extensions: ["m4a"],
                },
                {
                  name: i18n.t("timeline.exportAudio.wav"),
                  extensions: ["wav"],
                },
              ],
            }),
          );
          if (!outputPath) return;

          await exportAudioClip({
            sourcePath: target.audioConfig.path,
            sourceStreamIndex: target.streamIndex,
            outputPath,
            trimStartSeconds: target.audioConfig.trimIn,
            sourceDurationSeconds: target.sourceDurationSeconds,
            speed: target.audioConfig.speed ?? 1,
            volume: target.audioConfig.volume,
            truePeakDbtp: target.audioConfig.truePeakDbtp,
          });
          toast.success(i18n.t("timeline.exportAudio.success"));
        } catch (error) {
          console.error("[clipCommands] Audio export failed", error);
          toast.error(i18n.t("timeline.exportAudio.failed"));
        }
      })();
    },
  },
  createLoudnessCommand(-14),
  createLoudnessCommand(-16),
  {
    id: "clip.join",
    label: "Join Clips",
    icon: Merge,
    group: "organize",
    isVisible: (ctx) => ctx.selectedClipIds.length === 2,
    isEnabled: (ctx) => {
      if (ctx.selectedClipIds.length !== 2) return false;
      const [first, second] = ctx.selectedClipIds.map((id) =>
        ctx.clips.find((clip) => clip.id === id),
      );
      const left =
        first && second && first.startTime <= second.startTime ? first : second;
      const right = left === first ? second : first;
      return !JoinClipsCommand.validate(
        left,
        right,
        Boolean(
          left && ctx.tracks.find((track) => track.id === left.trackId)?.locked,
        ),
      );
    },
    disabledReason: () => "Select two adjacent clips from the same source",
    execute: (ctx) => {
      const result = EditingActions.joinClips(
        ctx.selectedClipIds[0],
        ctx.selectedClipIds[1],
      );
      if (result.error) toast.error(result.error);
      else toast.success(i18n.t("timeline.join.success"));
    },
  },
  {
    id: "clip.selectAll",
    label: "Select All Clips",
    shortcutId: "select-all",
    shortcutLabel: "⌘A",
    icon: SelectAllIcon,
    group: "organize",
    isVisible: () => true,
    isEnabled: (ctx) => ctx.clips.length > 0,
    disabledReason: () => "Timeline is empty",
    execute: (ctx) => {
      useUIStore.setState({
        selectedClipIds: ctx.clips.map((c) => c.id),
        selectedGapId: null,
      });
    },
  },
  {
    id: "clip.deselectAll",
    label: "Deselect All",
    shortcutId: "deselect-all",
    shortcutLabel: "⌘⇧D",
    icon: DeselectAllIcon,
    group: "organize",
    isVisible: (ctx) => ctx.selectedClipIds.length > 0,
    isEnabled: (ctx) => ctx.selectedClipIds.length > 0,
    disabledReason: () => "Nothing selected",
    execute: () => {
      useUIStore.getState().clearSelection();
    },
  },

  // ─── Media Management ───────────────────────────────────────────────────────
  // {
  //   id: "clip.relinkMedia",
  //   label: "Relink Media...",
  //   icon: Link2,
  //   group: "media",
  //   // Positive per-kind gate: only file-backed media clips can relink. Effect
  //   // presets, overlays and text payloads in mediaId are not filesystem paths.
  //   isVisible: (ctx) => targetClipIsRelinkable(ctx),
  //   isEnabled: (ctx) => {
  //     const ids = getTargetClipIds(ctx);
  //     const clip = ctx.clips.find((c) => c.id === ids[0]);
  //     return !!clip?.mediaId;
  //   },
  //   execute: (ctx) => {
  //     const ids = getTargetClipIds(ctx);
  //     const clip = ctx.clips.find((c) => c.id === ids[0]);
  //     if (clip?.mediaId) {
  //       void useProjectStore.getState().promptRelinkMedia(clip.mediaId);
  //     }
  //   },
  // },
  // {
  //   id: "clip.bakeSubjectMask",
  //   label: "Bake Subject Mask (Render in Place)",
  //   icon: Sparkles,
  //   group: "media",
  //   isVisible: (ctx) => {
  //     const ids = getTargetClipIds(ctx);
  //     if (ids.length !== 1) return false;
  //     const clip = ctx.clips.find((c) => c.id === ids[0]);
  //     if (!clip) return false;
  //     return (
  //       clip.kind === "video" ||
  //       (!clip.id.startsWith("text-clip-") &&
  //         clip.kind !== "text" &&
  //         clip.kind !== "filter" &&
  //         clip.kind !== "audio")
  //     );
  //   },
  //   isEnabled: (ctx) => {
  //     const ids = getTargetClipIds(ctx);
  //     const clip = ctx.clips.find((c) => c.id === ids[0]);
  //     return !!clip && (clip.kind === "video" || !!clip.mediaId);
  //   },
  //   execute: (ctx) => {
  //     const ids = getTargetClipIds(ctx);
  //     const clip = ctx.clips.find((c) => c.id === ids[0]);
  //     if (clip) {
  //       const asset = clip.mediaId
  //         ? useProjectStore
  //             .getState()
  //             .mediaAssets.find((candidate) => candidate.id === clip.mediaId)
  //         : undefined;
  //       const videoPath =
  //         (asset as any)?.path ||
  //         (asset as any)?.url ||
  //         clip.mediaId ||
  //         clip.id;
  //       void bakeClymatteClip({
  //         clipId: clip.id,
  //         videoPath,
  //       });
  //     }
  //   },
  // },

  // ─── Speed & Playback ────────────────────────────────────────────────────────
  {
    id: "clip.freezeFrame",
    label: "Freeze Frame at Playhead",
    icon: Snowflake,
    group: "speed",
    isVisible: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length !== 1) return false;
      const clip = ctx.clips.find((c) => c.id === ids[0]);
      return !!clip && (clip.kind === "video" || clip.kind === "image");
    },
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const clip = ctx.clips.find((c) => c.id === ids[0]);
      if (!clip) return false;
      const isUnlocked = !ctx.tracks.find((t) => t.id === clip.trackId)?.locked;
      return (
        isUnlocked &&
        ctx.playheadTime >= clip.startTime &&
        ctx.playheadTime < clip.startTime + clip.duration
      );
    },
    disabledReason: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const clip = ctx.clips.find((c) => c.id === ids[0]);
      if (!clip) return "No clip selected";
      if (ctx.tracks.find((t) => t.id === clip.trackId)?.locked)
        return "Clip is on a locked track";
      return "Playhead must be inside the clip to freeze a frame";
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const clip = ctx.clips.find((c) => c.id === ids[0]);
      if (!clip) return;

      const history = useHistoryStore.getState();

      // Toggle: if already frozen, unfreeze
      if (clip.playbackMapping?.kind === "freeze") {
        history.execute(
          new UpdateClipCommand(
            clip.id,
            { playbackMapping: clip.playbackMapping },
            { playbackMapping: { kind: "normal", speed: 1 } },
          ),
        );
        toast.info("Clip unfrozen");
        return;
      }

      const clock = getPlaybackClock();
      const { sourceTime } = resolveClipSourceTime(clip, clock.time, {
        clampToRange: true,
      });
      const mapping: PlaybackMapping = {
        kind: "freeze",
        atSourceTime: sourceTime,
      };
      history.execute(
        new UpdateClipCommand(
          clip.id,
          { playbackMapping: clip.playbackMapping },
          { playbackMapping: mapping },
        ),
      );
      toast.success(`Frozen at ${sourceTime.toFixed(3)}s`);
    },
  },
  {
    id: "clip.reverseClip",
    label: "Reverse Clip",
    icon: FlipHorizontal2,
    group: "speed",
    isVisible: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return !!c && (c.kind === "video" || c.kind === "audio");
      });
    },
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return !!c && !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
      });
    },
    disabledReason: () => "Selected clips are on a locked track",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const store = useTimelineStore.getState();
      const history = useHistoryStore.getState();
      const hasMultiple = ids.length > 1;
      if (hasMultiple) history.beginTransaction("Reverse Clips");
      try {
        ids.forEach((id) => {
          const clip = store.clips.find((c) => c.id === id);
          if (!clip) return;
          const currentMapping = clip.playbackMapping;
          const currentSpeed =
            currentMapping?.kind === "normal" ||
            currentMapping?.kind === "reverse"
              ? currentMapping.speed
              : (clip.speed ?? 1);
          const isCurrentlyReversed = currentMapping?.kind === "reverse";
          const mapping: PlaybackMapping = isCurrentlyReversed
            ? { kind: "normal", speed: currentSpeed }
            : { kind: "reverse", speed: currentSpeed };
          // Reverse doesn't change the source span, so duration stays the same.
          // We still sync the legacy speed scalar so the Rust adapter picks it up.
          history.execute(
            new UpdateClipCommand(
              id,
              { playbackMapping: currentMapping, speed: clip.speed },
              { playbackMapping: mapping, speed: currentSpeed },
            ),
          );
        });
        if (hasMultiple) history.commitTransaction();
      } catch (err) {
        if (hasMultiple) history.rollbackTransaction();
        throw err;
      }
      const anyReversed = ids.some((id) => {
        const c = useTimelineStore
          .getState()
          .clips.find((clip) => clip.id === id);
        return c?.playbackMapping?.kind === "reverse";
      });
      toast.info(anyReversed ? "Clips reversed" : "Clips unreversed");
    },
  },
  {
    id: "clip.setSpeedHalf",
    label: "Set Speed 0.5×",
    icon: Gauge,
    group: "speed",
    isVisible: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.some((id) =>
        ctx.clips.some(
          (c) => c.id === id && (c.kind === "video" || c.kind === "audio"),
        ),
      );
    },
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return !!c && !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
      });
    },
    disabledReason: () => "Selected clips are on a locked track",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const store = useTimelineStore.getState();
      const history = useHistoryStore.getState();
      const hasMultiple = ids.length > 1;
      if (hasMultiple) history.beginTransaction("Set Speed 0.5×");
      try {
        ids.forEach((id) => {
          const clip = store.clips.find((c) => c.id === id);
          if (!clip) return;
          const isReversed = clip.playbackMapping?.kind === "reverse";
          const newSpeed = 0.5;
          const mapping: PlaybackMapping = {
            kind: isReversed ? "reverse" : "normal",
            speed: newSpeed,
          };
          const newDuration = durationForSpeed(clip, newSpeed);
          history.execute(
            new UpdateClipCommand(
              id,
              {
                playbackMapping: clip.playbackMapping,
                speed: clip.speed,
                duration: clip.duration,
              },
              {
                playbackMapping: mapping,
                speed: newSpeed,
                duration: newDuration,
              },
            ),
          );
          rippleDownstreamIfEnabled(
            id,
            clip.startTime + clip.duration,
            newDuration - clip.duration,
          );
        });
        if (hasMultiple) history.commitTransaction();
      } catch (err) {
        if (hasMultiple) history.rollbackTransaction();
        throw err;
      }
      toast.info("Speed set to 0.5×");
    },
  },
  {
    id: "clip.setSpeedNormal",
    label: "Reset Speed (1×)",
    icon: RotateCcw,
    group: "speed",
    isVisible: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return !!c && (c.kind === "video" || c.kind === "audio");
      });
    },
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return !!c && !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
      });
    },
    disabledReason: () => "Selected clips are on a locked track",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const store = useTimelineStore.getState();
      const history = useHistoryStore.getState();
      const hasMultiple = ids.length > 1;
      if (hasMultiple) history.beginTransaction("Reset Speed");
      try {
        ids.forEach((id) => {
          const clip = store.clips.find((c) => c.id === id);
          if (!clip) return;
          const newSpeed = 1;
          const newDuration1 = durationForSpeed(clip, newSpeed);
          history.execute(
            new UpdateClipCommand(
              id,
              {
                playbackMapping: clip.playbackMapping,
                speed: clip.speed,
                duration: clip.duration,
              },
              {
                playbackMapping: { kind: "normal", speed: newSpeed },
                speed: newSpeed,
                duration: newDuration1,
              },
            ),
          );
          rippleDownstreamIfEnabled(
            id,
            clip.startTime + clip.duration,
            newDuration1 - clip.duration,
          );
        });
        if (hasMultiple) history.commitTransaction();
      } catch (err) {
        if (hasMultiple) history.rollbackTransaction();
        throw err;
      }
      toast.success("Speed reset to 1×");
    },
  },
  {
    id: "clip.setSpeed2x",
    label: "Set Speed 2×",
    icon: Gauge,
    group: "speed",
    isVisible: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.some((id) =>
        ctx.clips.some(
          (c) => c.id === id && (c.kind === "video" || c.kind === "audio"),
        ),
      );
    },
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.some((id) => {
        const c = ctx.clips.find((clip) => clip.id === id);
        return !!c && !ctx.tracks.find((t) => t.id === c.trackId)?.locked;
      });
    },
    disabledReason: () => "Selected clips are on a locked track",
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const store = useTimelineStore.getState();
      const history = useHistoryStore.getState();
      const hasMultiple = ids.length > 1;
      if (hasMultiple) history.beginTransaction("Set Speed 2×");
      try {
        ids.forEach((id) => {
          const clip = store.clips.find((c) => c.id === id);
          if (!clip) return;
          const isReversed = clip.playbackMapping?.kind === "reverse";
          const newSpeed = 2;
          const mapping: PlaybackMapping = {
            kind: isReversed ? "reverse" : "normal",
            speed: newSpeed,
          };
          const newDuration2 = durationForSpeed(clip, newSpeed);
          history.execute(
            new UpdateClipCommand(
              id,
              {
                playbackMapping: clip.playbackMapping,
                speed: clip.speed,
                duration: clip.duration,
              },
              {
                playbackMapping: mapping,
                speed: newSpeed,
                duration: newDuration2,
              },
            ),
          );
          rippleDownstreamIfEnabled(
            id,
            clip.startTime + clip.duration,
            newDuration2 - clip.duration,
          );
        });
        if (hasMultiple) history.commitTransaction();
      } catch (err) {
        if (hasMultiple) history.rollbackTransaction();
        throw err;
      }
      toast.info("Speed set to 2×");
    },
  },

  // ─── Slip / Slide / Roll (NLE Precision Tools) ─────────────────────────────
  {
    id: "clip.slipEarlier",
    label: "Slip Content Earlier",
    shortcutLabel: "Y + ←",
    icon: ArrowLeftRight,
    group: "trim",
    isVisible: (ctx) => getTargetClipIds(ctx).length === 1,
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length !== 1) return false;
      const clip = ctx.clips.find((c) => c.id === ids[0]);
      return (
        !!clip &&
        clip.kind !== "compound" &&
        !ctx.tracks.find((t) => t.id === clip.trackId)?.locked
      );
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const frameRate = useProjectStore.getState().project?.frameRate ?? 30;
      const res = EditingActions.slipClip(ids[0], -1 / frameRate);
      if (res.success) toast.info("Slipped earlier by 1 frame");
      else if (res.error) toast.error(res.error);
    },
  },
  {
    id: "clip.slipLater",
    label: "Slip Content Later",
    shortcutLabel: "Y + →",
    icon: ArrowLeftRight,
    group: "trim",
    isVisible: (ctx) => getTargetClipIds(ctx).length === 1,
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length !== 1) return false;
      const clip = ctx.clips.find((c) => c.id === ids[0]);
      return (
        !!clip &&
        clip.kind !== "compound" &&
        !ctx.tracks.find((t) => t.id === clip.trackId)?.locked
      );
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const frameRate = useProjectStore.getState().project?.frameRate ?? 30;
      const res = EditingActions.slipClip(ids[0], 1 / frameRate);
      if (res.success) toast.info("Slipped later by 1 frame");
      else if (res.error) toast.error(res.error);
    },
  },
  {
    id: "clip.slideLeft",
    label: "Slide Clip Earlier",
    shortcutLabel: "U + ←",
    icon: ArrowLeftRight,
    group: "trim",
    isVisible: (ctx) => getTargetClipIds(ctx).length === 1,
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length !== 1) return false;
      const clip = ctx.clips.find((c) => c.id === ids[0]);
      return (
        !!clip &&
        clip.kind !== "compound" &&
        !ctx.tracks.find((t) => t.id === clip.trackId)?.locked
      );
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const frameRate = useProjectStore.getState().project?.frameRate ?? 30;
      const res = EditingActions.slideClip(ids[0], -1 / frameRate);
      if (res.success) toast.info("Slid left by 1 frame");
      else if (res.error) toast.error(res.error);
    },
  },
  {
    id: "clip.slideRight",
    label: "Slide Clip Later",
    shortcutLabel: "U + →",
    icon: ArrowLeftRight,
    group: "trim",
    isVisible: (ctx) => getTargetClipIds(ctx).length === 1,
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length !== 1) return false;
      const clip = ctx.clips.find((c) => c.id === ids[0]);
      return (
        !!clip &&
        clip.kind !== "compound" &&
        !ctx.tracks.find((t) => t.id === clip.trackId)?.locked
      );
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const frameRate = useProjectStore.getState().project?.frameRate ?? 30;
      const res = EditingActions.slideClip(ids[0], 1 / frameRate);
      if (res.success) toast.info("Slid right by 1 frame");
      else if (res.error) toast.error(res.error);
    },
  },
  {
    id: "clip.rollEarlier",
    label: "Roll Cut Point Earlier",
    shortcutLabel: "N + ←",
    icon: ArrowLeftRight,
    group: "trim",
    isVisible: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.length === 1 || ids.length === 2;
    },
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length === 1) {
        const clip = ctx.clips.find((c) => c.id === ids[0]);
        return (
          !!clip &&
          clip.kind !== "compound" &&
          !ctx.tracks.find((t) => t.id === clip.trackId)?.locked
        );
      }
      if (ids.length === 2) {
        const [c1, c2] = ids.map((id) => ctx.clips.find((c) => c.id === id));
        return (
          !!c1 &&
          !!c2 &&
          c1.trackId === c2.trackId &&
          c1.kind !== "compound" &&
          c2.kind !== "compound"
        );
      }
      return false;
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const frameRate = useProjectStore.getState().project?.frameRate ?? 30;
      const delta = -1 / frameRate;
      if (ids.length === 1) {
        const clip = ctx.clips.find((c) => c.id === ids[0]);
        if (!clip) return;
        const hasOutgoing = ctx.clips.some(
          (o) =>
            o.trackId === clip.trackId &&
            Math.abs(clip.startTime + clip.duration - o.startTime) < 0.001,
        );
        const res = hasOutgoing
          ? EditingActions.rollClipEdge(clip.id, "outgoing", delta)
          : EditingActions.rollClipEdge(clip.id, "incoming", delta);
        if (res.success) toast.info("Rolled cut point earlier by 1 frame");
        else if (res.error) toast.error(res.error);
      } else if (ids.length === 2) {
        const [c1, c2] = ids.map((id) => ctx.clips.find((c) => c.id === id));
        if (c1 && c2) {
          const [left, right] =
            c1.startTime <= c2.startTime ? [c1, c2] : [c2, c1];
          const res = EditingActions.rollEdit(left.id, right.id, delta);
          if (res.success) toast.info("Rolled cut point earlier by 1 frame");
          else if (res.error) toast.error(res.error);
        }
      }
    },
  },
  {
    id: "clip.rollLater",
    label: "Roll Cut Point Later",
    shortcutLabel: "N + →",
    icon: ArrowLeftRight,
    group: "trim",
    isVisible: (ctx) => {
      const ids = getTargetClipIds(ctx);
      return ids.length === 1 || ids.length === 2;
    },
    isEnabled: (ctx) => {
      const ids = getTargetClipIds(ctx);
      if (ids.length === 1) {
        const clip = ctx.clips.find((c) => c.id === ids[0]);
        return (
          !!clip &&
          clip.kind !== "compound" &&
          !ctx.tracks.find((t) => t.id === clip.trackId)?.locked
        );
      }
      if (ids.length === 2) {
        const [c1, c2] = ids.map((id) => ctx.clips.find((c) => c.id === id));
        return (
          !!c1 &&
          !!c2 &&
          c1.trackId === c2.trackId &&
          c1.kind !== "compound" &&
          c2.kind !== "compound"
        );
      }
      return false;
    },
    execute: (ctx) => {
      const ids = getTargetClipIds(ctx);
      const frameRate = useProjectStore.getState().project?.frameRate ?? 30;
      const delta = 1 / frameRate;
      if (ids.length === 1) {
        const clip = ctx.clips.find((c) => c.id === ids[0]);
        if (!clip) return;
        const hasOutgoing = ctx.clips.some(
          (o) =>
            o.trackId === clip.trackId &&
            Math.abs(clip.startTime + clip.duration - o.startTime) < 0.001,
        );
        const res = hasOutgoing
          ? EditingActions.rollClipEdge(clip.id, "outgoing", delta)
          : EditingActions.rollClipEdge(clip.id, "incoming", delta);
        if (res.success) toast.info("Rolled cut point later by 1 frame");
        else if (res.error) toast.error(res.error);
      } else if (ids.length === 2) {
        const [c1, c2] = ids.map((id) => ctx.clips.find((c) => c.id === id));
        if (c1 && c2) {
          const [left, right] =
            c1.startTime <= c2.startTime ? [c1, c2] : [c2, c1];
          const res = EditingActions.rollEdit(left.id, right.id, delta);
          if (res.success) toast.info("Rolled cut point later by 1 frame");
          else if (res.error) toast.error(res.error);
        }
      }
    },
  },
];
