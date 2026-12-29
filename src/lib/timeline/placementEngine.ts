/**
 * TimelinePlacementEngine — Authoritative Domain Service for Timeline Additions
 *
 * Single source of truth for:
 * • Track index calculation & track creation (video, audio, text, filter, effect)
 * • Clip placement policy & sequence auto-aspect adaptation
 * • Media, text-template, text-effect, plain text, sticker, audio, filter, effect, and transition insertion
 * • PreviewInteractionCoordinator transaction wrapping (pauses preview, commits without auto-resume)
 * • Targeted clip prewarming via ProjectSession
 */

import {
  getInsertIndexForNewTrack,
  getInsertIndexForNewTrackGrouped,
  useTimelineStore,
} from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import { useAudioLibraryStore } from "@/features/audio-library/store/audioLibraryStore";
import { useStickersStore } from "@/features/stickers/store/stickersStore";
import { STARTER_STICKERS } from "@/features/stickers/starterStickers";
import { filterCacheManager } from "@/features/filters/cache/filterCache";
import { generateId } from "@/lib/utils/id";
import { createClipFromAsset } from "@/lib/timeline/timelineClip";
import { createTextClip, resolveTextEffectDefinition, TEXT_PRESETS } from "@/lib/text/textClip";
import { autoAdaptSequenceForFirstVisualClip } from "@/lib/timeline/sequenceAutoAspect";
import {
  DEFAULT_PLACEMENT_POLICY,
  resolveAddToTimelinePlacement,
  resolveDefaultFitModeForAsset,
} from "@/lib/timeline/placementPolicy";
import { getPlaybackClock } from "@/hooks/usePlaybackClock";
import { platform } from "@/core/platform";
import {
  AddClipCommand,
  UpdateClipCommand,
  AddTransitionCommand,
} from "@/core/history/commands";
import type { Clip, MediaAsset, TrackType } from "@/types";
import { resolveTextTemplateArtifact } from "@clypra-studio/engine";
import { getActiveSessionOrNull } from "@/core/runtime/ProjectSession";
import { getPreviewInteractionCoordinator } from "@/core/interactions/PreviewInteractionCoordinator";
import { getFrameStartTime } from "@/lib/utils/frameTime";
import { resolveSticker } from "@/features/stickers/providers/stickerProviders";
import { addClipToTimeline } from "@/features/clips/actions/addClipToTimeline";
import type { StickerRef } from "@/features/stickers/types";
import {
  materializeSoundHitClips,
  type PlannedSoundHit,
  type SoundHitAudioSource,
} from "@/lib/audio/soundHits";
import { isBakedBodyEffectRenderer } from "@/core/render/subjectMatteLayering";
import { autoBakeBodyEffectClip } from "@/features/body-effects/bake/clymatteStore";

export interface TimelinePlacementOptions {
  item: any;
  type: string;
  playheadTime?: number;
  sourceInPoint?: number;
  sourceOutPoint?: number;
  targetTrackId?: string;
}

export interface TimelinePlacementResult {
  success: boolean;
  clipId?: string;
  trackId?: string;
  error?: string;
}

export interface SoundHitPlacementOptions {
  plannedHits: readonly PlannedSoundHit[];
  source: SoundHitAudioSource;
  targetTrackId?: string;
}

function isExternalOrDirectPath(path: string): boolean {
  return (
    path.startsWith("data:") ||
    path.startsWith("http://") ||
    path.startsWith("https://") ||
    path.startsWith("blob:") ||
    path.startsWith("bundled://") ||
    path.startsWith("/") ||
    path.startsWith("file:") ||
    path.startsWith("asset://")
  );
}

async function resolveCachedSticker(stickerId: string) {
  let cached = useStickersStore.getState().getCachedSticker(stickerId);
  if (!cached) {
    try {
      await useStickersStore.getState().initializeCache();
      cached = useStickersStore.getState().getCachedSticker(stickerId);
    } catch {
      // Best-effort
    }
  }
  if (!cached) {
    const starter = STARTER_STICKERS.find((s) => s.id === stickerId);
    if (starter) {
      cached = {
        id: starter.id,
        sha256: `starter-${starter.id}`,
        localImagePath: starter.svgThumbnail,
        localAnimationPath: `bundled://${starter.id}.json`,
        lottieData: starter.lottieData,
        downloadedAt: Date.now(),
        lastAccessedAt: Date.now(),
        sizeBytes: 2048,
        isStarter: true,
      };
    }
  }
  return cached;
}

function findAdjacentClipsAtPlayhead(playheadTime: number): [string, string] | null {
  const { tracks, clips } = useTimelineStore.getState();
  for (const track of tracks) {
    if (track.type === "audio") continue;
    const trackClips = clips.filter((c) => c.trackId === track.id);
    const sorted = [...trackClips].sort((a, b) => a.startTime - b.startTime);
    for (let i = 0; i < sorted.length - 1; i++) {
      const left = sorted[i];
      const right = sorted[i + 1];
      const cutTime = left.startTime + left.duration;
      const isAtCut =
        Math.abs(cutTime - right.startTime) <= 0.001 &&
        Math.abs(playheadTime - cutTime) <= 0.25;
      if (isAtCut) return [left.id, right.id] as const;
    }
  }
  return null;
}

export class TimelinePlacementEngine {
  private static _placementLock: Promise<void> = Promise.resolve();

  /**
   * Insert planned sound hits as ordinary audio clips in one undoable action.
   * The caller is responsible for selecting/downloading the library source and
   * for planning anchors; this method owns track allocation and history.
   */
  static addSoundHitsToTimeline(
    options: SoundHitPlacementOptions,
  ): TimelinePlacementResult {
    const { plannedHits, source } = options;
    if (plannedHits.length === 0) {
      return { success: false, error: "No sound hits to add" };
    }
    if (!source.path || source.duration <= 0 || !Number.isFinite(source.duration)) {
      return { success: false, error: "Sound hit audio source is unavailable" };
    }

    const coordinator = getPreviewInteractionCoordinator();
    const token = coordinator.begin("property-edit", { pauseOnBegin: true });
    try {
      const timeline = useTimelineStore.getState();
      let trackId = options.targetTrackId;
      const requestedTrack = trackId
        ? timeline.tracks.find((track) => track.id === trackId)
        : undefined;
      if (!requestedTrack || requestedTrack.type !== "audio" || requestedTrack.locked) {
        trackId = timeline.tracks.find(
          (track) => track.type === "audio" && !track.locked,
        )?.id;
      }
      if (!trackId) {
        trackId = timeline.insertTrackAt(
          "audio",
          getInsertIndexForNewTrack(timeline.tracks, "audio"),
        );
      }
      if (!trackId) return { success: false, error: "Failed to allocate audio track" };

      const clips = materializeSoundHitClips(plannedHits, source, trackId);
      if (clips.length === 0) {
        return { success: false, error: "Sound hit audio source is unavailable" };
      }

      const history = useHistoryStore.getState();
      history.beginTransaction("Add Sound Hits");
      try {
        for (const clip of clips) history.execute(new AddClipCommand(clip));
        history.commitTransaction();
      } catch (error) {
        history.rollbackTransaction();
        return {
          success: false,
          error: error instanceof Error ? error.message : "Failed to add sound hits",
        };
      }

      return { success: true, clipId: clips[0].id, trackId };
    } finally {
      coordinator.commit(token, false);
    }
  }

  /**
   * Authoritative entry point for adding any item to the timeline.
   * Additions are serialized to prevent concurrent placement races from
   * corrupting track allocation and spawning duplicate tracks.
   */
  static async addToTimeline(
    options: TimelinePlacementOptions,
  ): Promise<TimelinePlacementResult> {
    const previousLock = TimelinePlacementEngine._placementLock;
    let releaseLock: () => void = () => {};
    TimelinePlacementEngine._placementLock = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });

    try {
      await previousLock;
      return await TimelinePlacementEngine._addToTimelineInternal(options);
    } finally {
      releaseLock();
    }
  }

  private static async _addToTimelineInternal(
    options: TimelinePlacementOptions,
  ): Promise<TimelinePlacementResult> {
    const { item, type, sourceInPoint, sourceOutPoint } = options;
    const coordinator = getPreviewInteractionCoordinator();
    const token = coordinator.begin("property-edit", { pauseOnBegin: true });

    try {
      const timelineState = useTimelineStore.getState();
      const projectState = useProjectStore.getState();
      const project = projectState.project;
      const frameRate = project?.frameRate || 30;
      const rawPlayheadTime =
        options.playheadTime ?? getPlaybackClock().time ?? 0;
      const playheadTime = getFrameStartTime(rawPlayheadTime, frameRate);
      const sequenceEndTime = timelineState.getTimelineEndTime();
      const { tracks, clips } = timelineState;

      // ─── 1. Media Assets (Video, Audio, Image) ──────────────────────────────
      if (type === "clips") {
        return await addClipToTimeline(item);
      }

      if (type === "media") {
        let mediaAsset: MediaAsset | undefined =
          item.id && projectState.mediaAssets.find((a) => a.id === item.id);

        if (!mediaAsset && (item.type === "video" || item.type === "audio" || item.type === "image")) {
          mediaAsset = item as MediaAsset;
        }

        if (!mediaAsset) return { success: false, error: "Media asset not found" };

        if (mediaAsset.id.startsWith("sticker-")) {
          const stickerId = mediaAsset.id.replace("sticker-", "");
          const cachedSticker = await resolveCachedSticker(stickerId);
          if (cachedSticker && cachedSticker.localImagePath) {
            let appCache = "";
            try {
              appCache = await platform.appCacheDir();
            } catch {
              appCache = "";
            }
            const relativePath = cachedSticker.localImagePath;
            const absoluteImagePath = isExternalOrDirectPath(relativePath)
              ? relativePath
              : appCache
                ? await platform.joinPaths(appCache, relativePath)
                : relativePath;
            mediaAsset = {
              ...mediaAsset,
              path: absoluteImagePath,
              width: mediaAsset.width || 400,
              height: mediaAsset.height || 400,
            };
          }
        }

        const placement = resolveAddToTimelinePlacement({
          asset: mediaAsset,
          tracks,
          clips,
          playheadTime,
          sequenceEndTime,
        });

        let targetTrackId = options.targetTrackId || placement.targetTrackId;
        if (placement.shouldCreateTrack || !targetTrackId) {
          const latestTracks = useTimelineStore.getState().tracks;
          const insertIndex = getInsertIndexForNewTrack(latestTracks, placement.trackType);
          targetTrackId = timelineState.insertTrackAt(placement.trackType, insertIndex);
        }
        if (!targetTrackId) return { success: false, error: "Failed to allocate track" };

        if (DEFAULT_PLACEMENT_POLICY.autoAdaptSequenceForFirstVisualClip) {
          autoAdaptSequenceForFirstVisualClip({
            project,
            existingClips: clips,
            asset: mediaAsset,
            updateProject: projectState.updateProject,
          });
        }

        const nextProject = useProjectStore.getState().project;
        const newClip = createClipFromAsset({
          asset: mediaAsset,
          trackId: targetTrackId,
          startTime: placement.startTime,
          width: nextProject?.canvasWidth || project?.canvasWidth || 1920,
          height: nextProject?.canvasHeight || project?.canvasHeight || 1080,
          fitMode: resolveDefaultFitModeForAsset(mediaAsset),
        });

        if (sourceInPoint !== undefined || sourceOutPoint !== undefined) {
          const trimIn = sourceInPoint ?? 0;
          const trimOut = sourceOutPoint ?? newClip.duration;
          newClip.trimIn = trimIn;
          newClip.trimOut = trimOut;
          newClip.duration = Math.max(0.1, trimOut - trimIn);
        }

        useHistoryStore.getState().execute(new AddClipCommand(newClip));
        await getActiveSessionOrNull()?.prewarmClip(newClip, placement.startTime);

        return { success: true, clipId: newClip.id, trackId: targetTrackId };
      }

      // ─── 2. Text (Templates, Effects, Presets, Plain) ────────────────────────
      if (type === "text") {
        const isTemplate =
          item.presetType === "template" || Boolean(item.templateId);

        let placement = resolveAddToTimelinePlacement({
          asset: { type: "video", id: item.id || "text-clip", trackType: "text" },
          tracks,
          clips,
          playheadTime,
          sequenceEndTime,
          duration: isTemplate ? undefined : 5.0,
        });

        let targetTrackId = options.targetTrackId || placement.targetTrackId;

        if (isTemplate) {
          const { useTemplateStore } = await import(
            "@/features/text-templates/templateStore"
          );
          const { instantiateTemplate } = await import(
            "@/features/text-templates/instantiateTemplate"
          );
          const store = useTemplateStore.getState();
          const candidates = [
            item.templateData,
            item.injectedData,
            item.templateDefinition?.templateData,
            item.templateDefinition?.lottieData,
            item.templateDefinition,
            store.selectedTemplate?.id === item.templateId ? store.selectedTemplate : null,
            store.templates.find((t) => t.id === item.templateId),
          ].filter(Boolean);

          let resolvedTemplate: any = candidates.find((c) =>
            resolveTextTemplateArtifact(c),
          );
          const summary =
            item.templateDefinition ||
            store.selectedTemplate ||
            store.templates.find((t) => t.id === item.templateId);

          if (!resolvedTemplate && summary?.category && item.templateId) {
            try {
              const { TextEffectsApi } = await import(
                "@/features/text-effects/api/textEffectsApi"
              );
              resolvedTemplate = await TextEffectsApi.getTemplateArtifact(
                summary.category,
                item.templateId,
                item.templateRevisionId ??
                  summary.revisionId ??
                  summary.revision?.revisionId,
              );
            } catch (err) {
              console.error("[PlacementEngine] Failed to fetch pinned template artifact:", err);
            }
          }

          if (!resolvedTemplate) {
            return { success: false, error: "Template artifact unavailable" };
          }

          const artifact = resolveTextTemplateArtifact(resolvedTemplate);
          const duration =
            artifact?.timing.duration ??
            resolvedTemplate.defaultDuration ??
            resolvedTemplate.duration ??
            4;

          const latest = useTimelineStore.getState();
          placement = resolveAddToTimelinePlacement({
            asset: { type: "video", id: item.templateId, trackType: "text" },
            tracks: latest.tracks,
            clips: latest.clips,
            playheadTime,
            sequenceEndTime: latest.getTimelineEndTime(),
            duration,
          });

          targetTrackId = options.targetTrackId || placement.targetTrackId;
          if (placement.shouldCreateTrack || !targetTrackId) {
            const latestTracks = useTimelineStore.getState().tracks;
            targetTrackId = latest.insertTrackAt(
              "text",
              getInsertIndexForNewTrack(latestTracks, "text"),
            );
          }
          if (!targetTrackId) return { success: false, error: "Failed to allocate text track" };

          const templateClip = instantiateTemplate(resolvedTemplate, {
            trackId: targetTrackId,
            startTime: placement.startTime,
            canvasWidth: project?.canvasWidth || 1920,
            canvasHeight: project?.canvasHeight || 1080,
            customization: item.customization,
          });

          useHistoryStore.getState().execute(new AddClipCommand(templateClip));
          await getActiveSessionOrNull()?.prewarmClip(templateClip, placement.startTime);

          return { success: true, clipId: templateClip.id, trackId: targetTrackId };
        }

        if (placement.shouldCreateTrack || !targetTrackId) {
          const latestTracks = useTimelineStore.getState().tracks;
          targetTrackId = timelineState.insertTrackAt(
            "text",
            getInsertIndexForNewTrack(latestTracks, "text"),
          );
        }
        if (!targetTrackId) return { success: false, error: "Failed to allocate text track" };

        let presetConfig = {};
        if (item.id && typeof item.id === "string" && item.id.startsWith("text-")) {
          const presetName = item.name
            ?.toLowerCase()
            .replace(/\s+/g, "") as keyof typeof TEXT_PRESETS;
          if (TEXT_PRESETS[presetName]) presetConfig = TEXT_PRESETS[presetName];
        }

        const styleId = item.styleId ?? (item.presetType === "effect" ? item.id : undefined);
        let effectDefinition = item.effectDefinition;
        if (styleId && !effectDefinition) {
          effectDefinition = resolveTextEffectDefinition(
            styleId,
            (item as any)?.effectDefinition || (item as any),
          );
        }

        const textClip = createTextClip({
          trackId: targetTrackId,
          startTime: placement.startTime,
          duration: 5.0,
          text: item.text || item.name || "Text",
          canvasWidth: project?.canvasWidth || 1920,
          canvasHeight: project?.canvasHeight || 1080,
          textRole: "title",
          ...presetConfig,
          ...(item.fontFamily !== undefined ? { fontFamily: item.fontFamily } : {}),
          ...(item.color !== undefined ? { color: item.color } : {}),
          ...(item.fontSize !== undefined ? { fontSize: item.fontSize } : {}),
          ...(item.fontWeight !== undefined ? { fontWeight: item.fontWeight } : {}),
          ...(item.fontStyle !== undefined ? { fontStyle: item.fontStyle } : {}),
          ...(item.stroke !== undefined ? { stroke: item.stroke } : {}),
          ...(item.shadow !== undefined ? { shadow: item.shadow } : {}),
          ...(item.background !== undefined ? { background: item.background } : {}),
          ...(styleId !== undefined ? { styleId } : {}),
          styleRevisionId:
            item.styleRevisionId ??
            effectDefinition?.revisionId ??
            effectDefinition?.revision?.revisionId,
          styleContentHash:
            item.styleContentHash ??
            effectDefinition?.contentHash ??
            effectDefinition?.revision?.contentHash,
          styleSnapshot: item.styleSnapshot ?? effectDefinition?.scene,
          effectDefinition,
          templateId: item.templateId,
          customization: item.customization,
        });

        useHistoryStore.getState().execute(new AddClipCommand(textClip));
        await getActiveSessionOrNull()?.prewarmClip(textClip, placement.startTime);

        return { success: true, clipId: textClip.id, trackId: targetTrackId };
      }

      // ─── 3. Audio Library & Sounds ──────────────────────────────────────────
      if (type === "audio") {
        const cachedFile = useAudioLibraryStore.getState().getCachedFile(item.id);
        const relativeOrDirectPath = cachedFile?.localPath || item.path || item.localPath || "";
        if (!relativeOrDirectPath) return { success: false, error: "Audio file path missing" };

        let appCache = "";
        try {
          appCache = await platform.appCacheDir();
        } catch {
          appCache = "";
        }
        const absolutePath = isExternalOrDirectPath(relativeOrDirectPath)
          ? relativeOrDirectPath
          : appCache
            ? await platform.joinPaths(appCache, relativeOrDirectPath)
            : relativeOrDirectPath;

        const mediaAsset: MediaAsset = {
          id: `audio-library-${item.id}`,
          name: item.name || "Library Audio",
          path: absolutePath,
          type: "audio",
          duration: cachedFile?.metadata?.duration || Number(item.duration) || 5,
          size: cachedFile?.size || Number(item.size) || 0,
        };

        const latestTracks = useTimelineStore.getState().tracks;
        const latestClips = useTimelineStore.getState().clips;
        const placement = resolveAddToTimelinePlacement({
          asset: mediaAsset,
          tracks: latestTracks,
          clips: latestClips,
          playheadTime,
          sequenceEndTime,
        });

        let targetTrackId = options.targetTrackId || placement.targetTrackId;
        if (placement.shouldCreateTrack || !targetTrackId) {
          const insertIndex = getInsertIndexForNewTrack(
            useTimelineStore.getState().tracks,
            "audio",
          );
          targetTrackId = timelineState.insertTrackAt("audio", insertIndex);
        }
        if (!targetTrackId) return { success: false, error: "Failed to allocate audio track" };

        const audioClip = createClipFromAsset({
          asset: mediaAsset,
          trackId: targetTrackId,
          startTime: placement.startTime,
          width: project?.canvasWidth || 1920,
          height: project?.canvasHeight || 1080,
          fitMode: resolveDefaultFitModeForAsset(mediaAsset),
          audioPath: absolutePath,
        });

        useHistoryStore.getState().execute(new AddClipCommand(audioClip as any));
        return { success: true, clipId: audioClip.id, trackId: targetTrackId };
      }

      // ─── 4. Stickers ────────────────────────────────────────────────────────
      if (type === "stickers") {
        const isBundled = STARTER_STICKERS.some((starter) => starter.id === item.id);
        const stickerRef: StickerRef = item.stickerRef ?? {
          providerId: item.providerId ?? (isBundled ? "bundled" : "catalog"),
          itemId: item.id,
          format:
            isBundled || item.kind === "lottie" || Boolean(item.lottieUrl)
              ? "lottie"
              : item.kind === "gif"
                ? "gif"
                : item.kind === "webp" && item.animated
                  ? "animated-webp"
                  : item.kind === "apng"
                    ? "apng"
                    : "static",
          shape: item.shape,
          license: item.license
            ? {
                spdx: item.license.spdx,
                author: item.license.author,
                attributionRequired: item.license.attributionRequired,
                sourceUrl: item.license.sourceUrl,
                attributionText: item.license.attributionText,
              }
            : undefined,
        };
        const resolution = await resolveSticker(stickerRef);
        if (resolution.kind === "unavailable") {
          return { success: false, error: `Sticker unavailable: ${resolution.reason}` };
        }
        const artifact = resolution.artifact;
        if (artifact.kind !== "lottie" && artifact.kind !== "static" && artifact.kind !== "imported" && artifact.kind !== "shape") {
          return { success: false, error: "Sticker format is not supported for placement" };
        }

        let appCache = "";
        try {
          appCache = await platform.appCacheDir();
        } catch {
          appCache = "";
        }
        const relativePath = artifact.kind === "static" || artifact.kind === "imported"
          ? artifact.localPath
          : artifact.thumbnailPath || "";
        if (!relativePath) return { success: false, error: "Sticker image path missing" };

        const absolutePath = isExternalOrDirectPath(relativePath)
          ? relativePath
          : appCache
            ? await platform.joinPaths(appCache, relativePath)
            : relativePath;
        const isLottie = artifact.kind === "lottie" || artifact.kind === "shape";
        const animationPath = artifact.kind === "lottie" ? artifact.localAnimationPath : undefined;
        const absoluteAnimationPath =
          isLottie && animationPath
            ? isExternalOrDirectPath(animationPath)
              ? animationPath
              : appCache
                ? await platform.joinPaths(appCache, animationPath)
                : animationPath
            : undefined;

        const mediaAsset: MediaAsset = {
          id: `sticker-${item.id}`,
          name: item.name || "Sticker",
          path: absolutePath,
          type: "image",
          duration: 3.0,
          size: 0,
          stickerFormat: isLottie ? "lottie" : "static",
          stickerAnimationPath: absoluteAnimationPath,
          stickerSourceId: item.id,
          stickerRef,
          width: 400,
          height: 400,
        };

        useProjectStore.getState().addMediaAsset(mediaAsset);

        const latestTracks = useTimelineStore.getState().tracks;
        const latestClips = useTimelineStore.getState().clips;
        const placement = resolveAddToTimelinePlacement({
          asset: mediaAsset,
          tracks: latestTracks,
          clips: latestClips,
          playheadTime,
          sequenceEndTime,
        });

        let targetTrackId = options.targetTrackId || placement.targetTrackId;
        if (placement.shouldCreateTrack || !targetTrackId) {
          const insertIndex = getInsertIndexForNewTrack(
            useTimelineStore.getState().tracks,
            placement.trackType,
          );
          targetTrackId = timelineState.insertTrackAt(placement.trackType, insertIndex);
        }
        if (!targetTrackId) return { success: false, error: "Failed to allocate sticker track" };

        const stickerClip = createClipFromAsset({
          asset: mediaAsset,
          trackId: targetTrackId,
          startTime: placement.startTime,
          width: project?.canvasWidth || 1920,
          height: project?.canvasHeight || 1080,
          fitMode: resolveDefaultFitModeForAsset(mediaAsset),
        });

        useHistoryStore.getState().execute(new AddClipCommand(stickerClip));
        await getActiveSessionOrNull()?.prewarmClip(stickerClip, placement.startTime);
        return { success: true, clipId: stickerClip.id, trackId: targetTrackId };
      }

      // ─── 5. Transitions ─────────────────────────────────────────────────────
      if (type === "transitions") {
        const selectedClipIds = useUIStore.getState().selectedClipIds;
        const selectedPair =
          selectedClipIds.length === 2
            ? ([selectedClipIds[0], selectedClipIds[1]] as const)
            : null;
        const pair = selectedPair ?? findAdjacentClipsAtPlayhead(playheadTime);
        if (!pair) {
          useProjectStore
            .getState()
            .showToast(
              "Select two adjacent clips or place the playhead at a cut",
              "warning",
            );
          return { success: false, error: "No adjacent cut found" };
        }

        const transitionType = item?.renderer || item?.category || "fade";
        const transitionDuration =
          item?.duration?.default || Number(item?.duration) || 0.5;
        const renderer = item?.renderer;
        const result = timelineState.createTransitionBetweenClips(
          pair[0],
          pair[1],
          transitionType,
          transitionDuration,
          renderer,
        );

        if (result.error) {
          useProjectStore.getState().showToast(result.error, "warning");
          return { success: false, error: result.error };
        } else if (result.transition) {
          useHistoryStore.getState().execute(new AddTransitionCommand(result.transition));
          useProjectStore
            .getState()
            .showToast(`${item?.name || "Transition"} added between clips`);
          return { success: true };
        }
      }

      // ─── 6. Filters & Video/Body Effects ────────────────────────────────────
      if (type === "filters") {
        const cachedFilter = filterCacheManager.getCached(item.id);
        if (!cachedFilter) {
          useProjectStore.getState().showToast("Filter not downloaded yet", "warning");
          return { success: false, error: "Filter not downloaded" };
        }

        const placement = resolveAddToTimelinePlacement({
          asset: { type: "video", id: item.id, trackType: "filter" },
          tracks,
          clips,
          playheadTime,
          sequenceEndTime,
        });

        let targetTrackId = options.targetTrackId || placement.targetTrackId;
        if (placement.shouldCreateTrack || !targetTrackId) {
          const latestTracks = useTimelineStore.getState().tracks;
          const latestClips = useTimelineStore.getState().clips;
          const insertIndex = getInsertIndexForNewTrackGrouped(
            latestTracks,
            latestClips,
            "filter",
            item.id,
          );
          targetTrackId = timelineState.insertTrackAt("filter", insertIndex);
        }
        if (!targetTrackId) return { success: false, error: "Failed to allocate filter track" };

        const defaultIntensity =
          item.intensity?.default !== undefined ? item.intensity.default / 100 : 0.8;
        const filterClip = {
          id: generateId("filter-clip"),
          trackId: targetTrackId,
          mediaId: item.id,
          startTime: placement.startTime,
          duration: 5.0,
          trimIn: 0,
          trimOut: 5.0,
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          opacity: 1.0,
          rotation: 0,
          kind: "filter" as const,
          name: cachedFilter.filter.name || "Filter",
          intensity: defaultIntensity,
          category: cachedFilter.filter.category,
          url: cachedFilter.filter.url,
          pipeline: cachedFilter.filter.pipeline,
          gradingParams: cachedFilter.filter.gradingParams,
          effectStack: cachedFilter.filter.effectStack,
          lut: cachedFilter.filter.lut,
          lutId: cachedFilter.filter.lut ? cachedFilter.filter.id : undefined,
        };

        useHistoryStore.getState().execute(new AddClipCommand(filterClip as any));
        useProjectStore.getState().showToast(`Added ${cachedFilter.filter.name} filter`);

        return { success: true, clipId: filterClip.id, trackId: targetTrackId };
      }

      if (type === "video-effects" || type === "body-effects") {
        const effectTrackType: TrackType =
          type === "body-effects" ? "body-effect" : "video-effect";

        const placement = resolveAddToTimelinePlacement({
          asset: { type: "video", id: item.id, trackType: effectTrackType },
          tracks,
          clips,
          playheadTime,
          sequenceEndTime,
        });

        let targetTrackId = options.targetTrackId || placement.targetTrackId;
        if (placement.shouldCreateTrack || !targetTrackId) {
          const latestTracks = useTimelineStore.getState().tracks;
          const latestClips = useTimelineStore.getState().clips;
          const insertIndex = getInsertIndexForNewTrackGrouped(
            latestTracks,
            latestClips,
            effectTrackType,
            item.id,
          );
          targetTrackId = timelineState.insertTrackAt(effectTrackType, insertIndex);
        }
        if (!targetTrackId) return { success: false, error: "Failed to allocate effect track" };

        const defaultIntensity =
          item.intensity?.default !== undefined ? item.intensity.default / 100 : 0.8;
        const effectClip = {
          id: generateId(
            type === "body-effects" ? "body-effect-clip" : "video-effect-clip",
          ),
          trackId: targetTrackId,
          mediaId: item.id,
          startTime: placement.startTime,
          duration: 5.0,
          trimIn: 0,
          trimOut: 5.0,
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          opacity: 1.0,
          rotation: 0,
          kind: type === "body-effects" ? ("body-effect" as const) : ("video-effect" as const),
          name: item.name || "Effect",
          intensity: defaultIntensity,
          renderer: item.renderer || item.id,
          params: item.params || {},
          ...(type === "body-effects" && item.requirements
            ? { requirements: item.requirements }
            : {}),
        };

        useHistoryStore.getState().execute(new AddClipCommand(effectClip as any));
        if (
          type === "body-effects" &&
          isBakedBodyEffectRenderer(effectClip.renderer)
        ) {
          void autoBakeBodyEffectClip(effectClip.id);
        }
        useProjectStore.getState().showToast(`Added ${item.name} effect`);

        return { success: true, clipId: effectClip.id, trackId: targetTrackId };
      }

      return { success: false, error: `Unhandled item type: ${type}` };
    } finally {
      coordinator.commit(token, false);
    }
  }
}
