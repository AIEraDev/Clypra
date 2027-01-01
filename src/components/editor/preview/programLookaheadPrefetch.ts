import { evaluateTimelineSceneCached } from "@/core/evaluation";
import { resolveDrawableTextSources } from "@/core/render/textRenderSourcePolicy";
import type { PrecomputedSceneVersions } from "@/core/evaluation/evaluator";
import { ensureNativeFontsRegistered } from "@/core/fonts/nativeFontRegistry";
import type { NativeRasterBridge } from "@/core/render/nativeRasterBridge";
import type { NativeFrameRequest } from "@/lib/platform/nativeCore";
import { isTauriRuntime, queueNativeFrame } from "@/lib/platform/tauri";
import { getFrameIndexAtTime, getFrameStartTime } from "@/lib/utils/frameTime";
import { perfLogService } from "@/services/perfLogService";
import type {
  Clip,
  MediaAsset,
  Project,
  Track,
  TransitionTimelineItem,
} from "@/types";
import {
  buildNativeFrameRequest,
  buildTestEffectLayer,
  getNativeFrameRequestKey,
} from "./nativeVideoPreview";

// Matches PrefetchPolicy::playback_window=200ms at 30fps.
export const LOOKAHEAD_PRIME_FRAMES = 6;
// Keep the frontend primer from fan-out submitting excessive decode
// requests at once. Priming 6 frames ensures full initial lookahead depth.
const MAX_CONCURRENT_LOOKAHEAD_PRIME_REQUESTS = 6;

export interface ProgramLookaheadPrefetchState {
  textInFlight: Map<string, Promise<void>>;
  textCompleted: Set<string>;
  textFailedAt: Map<string, number>;
  videoInFlight: Map<string, Promise<void>>;
  videoCompleted: Set<string>;
  videoFailedAt: Map<string, number>;
}

export interface ProgramLookaheadRenderState {
  captionTracks: import("@/types/captions").CaptionTrack[];
  project: Project | null | undefined;
  clips: Clip[];
  tracks: Track[];
  mediaAssets: MediaAsset[];
  transitions: TransitionTimelineItem[];
  epoch: number;
  sceneVersions: PrecomputedSceneVersions;
  clock: {
    state: string;
    time: number;
    duration: number;
    frameRate: number;
  };
}

export interface CreateProgramLookaheadPrefetchOptions<
  TState extends ProgramLookaheadRenderState = ProgramLookaheadRenderState,
> {
  isActive: () => boolean;
  getRenderState: () => TState;
  getNativeRenderTarget: (
    state: TState,
    includePlayableCap: boolean,
  ) => { width: number; height: number };
  nativeRasterBridge: NativeRasterBridge;
  prefetchState: ProgramLookaheadPrefetchState;
  getNativePlaybackRenderSnapshotKey: () => string;
  getVisibleRequestGeneration: () => number;
}

export interface ProgramLookaheadPrefetchController {
  primeNativeLookahead: (
    currentFrame: number,
    frameCount: number,
    primeTriggeredBy: string,
  ) => void;
  scheduleUpcomingNativeTextPrefetch: () => void;
  clearScheduledPrefetch: () => void;
}

/**
 * Creates the lookahead and cross-clip prefetch controller for NativeProgramPreview
 * (text/image/lottie prewarming, upcoming video clip pre-seeding, and cold-start
 * lookahead priming).
 */
export function createProgramLookaheadPrefetch<
  TState extends ProgramLookaheadRenderState,
>(
  options: CreateProgramLookaheadPrefetchOptions<TState>,
): ProgramLookaheadPrefetchController {
  const {
    isActive,
    getRenderState,
    getNativeRenderTarget,
    nativeRasterBridge,
    prefetchState,
    getNativePlaybackRenderSnapshotKey,
    getVisibleRequestGeneration,
  } = options;

  let nativeTextPrefetchTimer: number | null = null;

  const prefetchUpcomingNativeText = (currentFrame: number): void => {
    const state = getRenderState();
    const project = state.project;
    if (!project || !isTauriRuntime()) {
      return;
    }

    const frameRate = Math.max(1, project.frameRate ?? 30);
    const currentTime = getFrameStartTime(currentFrame / frameRate, frameRate);
    const durationFrames = Math.max(
      1,
      Math.ceil(state.clock.duration * frameRate),
    );
    const horizonTime = currentTime + 8;
    const assetMap = new Map(state.mediaAssets.map((a) => [a.id, a]));
    const isRasterClip = (clip: Clip) => {
      if (
        clip.kind === "text" ||
        clip.kind === "text-template" ||
        clip.kind === "image" ||
        clip.kind === "sticker" ||
        clip.kind === "drawing"
      )
        return true;
      const asset = assetMap.get(clip.mediaId);
      return (
        asset?.type === "image" ||
        (clip.mediaId && clip.mediaId.startsWith("sticker-"))
      );
    };
    const upcomingRasterClip = state.clips
      .filter(
        (clip) =>
          isRasterClip(clip) &&
          clip.startTime + clip.duration > currentTime &&
          clip.startTime <= horizonTime,
      )
      .sort((left, right) => left.startTime - right.startTime)[0];
    if (!upcomingRasterClip) return;

    const targetFrame = Math.min(
      durationFrames - 1,
      Math.max(
        currentFrame,
        Math.ceil(upcomingRasterClip.startTime * frameRate),
      ),
    );
    const revision = `${project.id ?? "unknown-project"}:${state.epoch}`;
    const key = `${revision}:${targetFrame}`;
    if (
      prefetchState.textCompleted.has(key) ||
      prefetchState.textInFlight.has(key)
    ) {
      return;
    }
    const previousFailureAt = prefetchState.textFailedAt.get(key) ?? 0;
    if (performance.now() - previousFailureAt < 1000) return;

    const task = (async () => {
      const time = getFrameStartTime(targetFrame / frameRate, frameRate);
      const scene = evaluateTimelineSceneCached(
        time,
        state.clips,
        state.tracks,
        state.mediaAssets,
        project, state.captionTracks,
        state.epoch,
        state.transitions,
        state.sceneVersions,
      );
      const textLayers = resolveDrawableTextSources(scene, "prefetch").map(
        (route) => route.layer,
      );
      const imageLayers = scene.visualLayers.filter(
        (layer) =>
          layer.layerType === "media" &&
          layer.mediaType === "image" &&
          layer.stickerFormat !== "gif" &&
          layer.stickerFormat !== "lottie",
      );
      const stickerLayers = scene.visualLayers.filter(
        (layer) =>
          layer.layerType === "media" &&
          layer.clipKind === "sticker" &&
          layer.stickerFormat === "lottie",
      );
      if (
        textLayers.length === 0 &&
        imageLayers.length === 0 &&
        stickerLayers.length === 0
      )
        return;

      await Promise.all([
        textLayers.length > 0
          ? nativeRasterBridge.prewarmTextAssets(scene, "text-prefetch")
          : Promise.resolve(),
        textLayers.length > 0
          ? ensureNativeFontsRegistered(
              textLayers.map((layer) => layer.fontFamily),
            )
          : Promise.resolve(),
        imageLayers.length > 0
          ? nativeRasterBridge.prewarmImageAssets(scene)
          : Promise.resolve(),
        stickerLayers.length > 0
          ? nativeRasterBridge.prewarmStickerAssets(scene, "sticker-prefetch")
          : Promise.resolve(),
      ]);

      const current = getRenderState();
      if (
        !isActive() ||
        current.project?.id !== project.id ||
        current.epoch !== state.epoch
      ) {
        return;
      }
      prefetchState.textCompleted.add(key);
      while (prefetchState.textCompleted.size > 128) {
        const oldestKey = prefetchState.textCompleted.values().next().value;
        if (oldestKey === undefined) break;
        prefetchState.textCompleted.delete(oldestKey);
      }
      prefetchState.textFailedAt.delete(key);
    })()
      .catch((error) => {
        prefetchState.textFailedAt.set(key, performance.now());
        console.error("[native-preview] text-prefetch-failed", {
          frameIndex: targetFrame,
          revision,
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        prefetchState.textInFlight.delete(key);
      });

    prefetchState.textInFlight.set(key, task);
  };

  /**
   * Cross-clip lookahead pre-seeding:
   * When active playback approaches an upcoming video clip boundary (within 1.5 seconds),
   * evaluate the upcoming clip's initial frame and submit a low-priority background
   * prefetch via queueNativeFrame.
   */
  const prefetchUpcomingNativeVideo = (currentFrame: number): void => {
    const state = getRenderState();
    const project = state.project;
    if (!project || !isTauriRuntime() || state.clock.state !== "playing") {
      return;
    }

    const frameRate = Math.max(1, project.frameRate ?? 30);
    const currentTime = getFrameStartTime(currentFrame / frameRate, frameRate);
    const horizonTime = currentTime + 1.5;
    const assetMap = new Map(state.mediaAssets.map((a) => [a.id, a]));
    const isVideoClip = (clip: Clip) => {
      if (clip.kind === "video") return true;
      const asset = assetMap.get(clip.mediaId);
      return asset?.type === "video";
    };

    const upcomingVideoClip = state.clips
      .filter(
        (clip) =>
          isVideoClip(clip) &&
          clip.startTime > currentTime &&
          clip.startTime <= horizonTime,
      )
      .sort((left, right) => left.startTime - right.startTime)[0];

    if (!upcomingVideoClip) return;

    const targetFrame = Math.ceil(upcomingVideoClip.startTime * frameRate);
    const revision = `${project.id ?? "unknown-project"}:${state.epoch}`;
    const baseKey = `${revision}:video:${upcomingVideoClip.id}:${targetFrame}`;
    let key = baseKey;

    const task = (async () => {
      const time = getFrameStartTime(targetFrame / frameRate, frameRate);
      const scene = evaluateTimelineSceneCached(
        time,
        state.clips,
        state.tracks,
        state.mediaAssets,
        project, state.captionTracks,
        state.epoch,
        state.transitions,
        state.sceneVersions,
      );

      const hasVideo = scene.visualLayers.some(
        (layer) => layer.layerType === "media",
      );
      if (!hasVideo) return;

      const baseRenderTarget = getNativeRenderTarget(state, false);
      const testEffectOverlay =
        typeof window !== "undefined" &&
        (window as unknown as { __CLYPRA_ENABLE_TEST_EFFECT_OVERLAY__?: boolean })
          .__CLYPRA_ENABLE_TEST_EFFECT_OVERLAY__
          ? [
              buildTestEffectLayer(
                targetFrame,
                frameRate,
                (
                  window as unknown as {
                    __CLYPRA_TEST_EFFECT_FIXTURE_PATH__?: string;
                  }
                ).__CLYPRA_TEST_EFFECT_FIXTURE_PATH__,
              ),
            ]
          : undefined;
      const prefetchRequest: NativeFrameRequest | null = buildNativeFrameRequest(
        scene,
        revision,
        targetFrame,
        frameRate,
        baseRenderTarget.width,
        baseRenderTarget.height,
        [],
        {
          mode: "prefetch",
          generation: getVisibleRequestGeneration(),
          ...(testEffectOverlay ? { effectLayers: testEffectOverlay } : {}),
        },
      );

      if (
        !prefetchRequest ||
        prefetchRequest.project.videoLayers.length === 0
      ) {
        return;
      }

      key = `${baseKey}:${getNativeFrameRequestKey(prefetchRequest)}`;
      if (
        prefetchState.videoCompleted.has(key) ||
        prefetchState.videoInFlight.has(key)
      ) {
        return;
      }
      const previousFailureAt = prefetchState.videoFailedAt.get(key) ?? 0;
      if (performance.now() - previousFailureAt < 1000) return;

      await queueNativeFrame(prefetchRequest);

      const current = getRenderState();
      if (
        !isActive() ||
        current.project?.id !== project.id ||
        current.epoch !== state.epoch
      ) {
        return;
      }
      prefetchState.videoCompleted.add(key);
      while (prefetchState.videoCompleted.size > 64) {
        const oldestKey = prefetchState.videoCompleted.values().next().value;
        if (oldestKey === undefined) break;
        prefetchState.videoCompleted.delete(oldestKey);
      }
      prefetchState.videoFailedAt.delete(key);
    })()
      .catch((error) => {
        prefetchState.videoFailedAt.set(key, performance.now());
        console.warn("[native-preview] video-prefetch-failed", {
          frameIndex: targetFrame,
          clipId: upcomingVideoClip.id,
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => {
        prefetchState.videoInFlight.delete(key);
      });

    prefetchState.videoInFlight.set(key, task);
  };

  /**
   * Cold-start lookahead primer (Bug 13 fix).
   * Fires queueNativeFrame for `frameCount` frames starting at `currentFrame`
   * while the clock is still paused so the Rust WorkPlanner has decoded frames
   * ready before the first play demand arrives.
   */
  const primeNativeLookahead = (
    currentFrame: number,
    frameCount: number,
    primeTriggeredBy: string,
  ): void => {
    if (!isTauriRuntime() || !isActive()) return;
    if (getNativePlaybackRenderSnapshotKey() === "") return;
    const state = getRenderState();
    const project = state.project;
    if (!project) return;

    const frameRate = Math.max(1, project.frameRate ?? 30);
    const revision = `${project.id ?? "unknown-project"}:${state.epoch}`;
    let queuedCount = 0;

    const boundedFrameCount = Math.min(
      frameCount,
      MAX_CONCURRENT_LOOKAHEAD_PRIME_REQUESTS,
    );
    for (let i = 0; i < boundedFrameCount; i++) {
      const frameIdx = currentFrame + i;
      const time = getFrameStartTime(frameIdx / frameRate, frameRate);
      const scene = evaluateTimelineSceneCached(
        time,
        state.clips,
        state.tracks,
        state.mediaAssets,
        project, state.captionTracks,
        state.epoch,
        state.transitions,
        state.sceneVersions,
      );
      const hasVideo = scene.visualLayers.some(
        (layer) => layer.layerType === "media",
      );
      if (!hasVideo) continue;

      const baseRenderTarget = getNativeRenderTarget(state, false);
      const primePrefetchRequest = buildNativeFrameRequest(
        scene,
        revision,
        frameIdx,
        frameRate,
        baseRenderTarget.width,
        baseRenderTarget.height,
        [],
        { mode: "prefetch", generation: getVisibleRequestGeneration() },
      );
      if (
        !primePrefetchRequest ||
        primePrefetchRequest.project.videoLayers.length === 0
      ) {
        continue;
      }

      const cacheKey = `${revision}:video:prime:${frameIdx}:${getNativeFrameRequestKey(primePrefetchRequest)}`;
      if (
        prefetchState.videoCompleted.has(cacheKey) ||
        prefetchState.videoInFlight.has(cacheKey)
      ) {
        continue;
      }

      const task = queueNativeFrame(primePrefetchRequest)
        .then(() => {
          const current = getRenderState();
          if (
            !isActive() ||
            current.project?.id !== project.id ||
            current.epoch !== state.epoch
          ) {
            return;
          }
          prefetchState.videoCompleted.add(cacheKey);
          while (prefetchState.videoCompleted.size > 64) {
            const oldest = prefetchState.videoCompleted.values().next().value;
            if (oldest === undefined) break;
            prefetchState.videoCompleted.delete(oldest);
          }
          prefetchState.videoFailedAt.delete(cacheKey);
        })
        .catch((error) => {
          prefetchState.videoFailedAt.set(cacheKey, performance.now());
          const message = error instanceof Error ? error.message : String(error);
          if (!/cancel/i.test(message)) {
            console.warn("[native-preview] lookahead-prime-failed", {
              frameIndex: frameIdx,
              primeTriggeredBy,
              error: message,
            });
          }
        })
        .finally(() => {
          prefetchState.videoInFlight.delete(cacheKey);
        });
      prefetchState.videoInFlight.set(cacheKey, task);
      queuedCount++;
    }

    if (queuedCount > 0) {
      try {
        perfLogService.enqueue({
          kind: "playback-trace",
          sessionId: perfLogService.getSessionId() ?? "unknown",
          timestampEpochMs: Date.now(),
          payload: {
            event: "lookahead-prime",
            frameIndex: currentFrame,
            frameCount: boundedFrameCount,
            primeTriggeredBy,
          },
        });
      } catch {
        // Telemetry must never throw
      }
    }
  };

  // Never start text/video prefetch preparation in the same turn as the first play intent.
  // Give the first native frame and audio clock a head start, then warm upcoming
  // boundaries from an idle timer.
  const scheduleUpcomingNativeTextPrefetch = (): void => {
    if (nativeTextPrefetchTimer !== null) return;
    nativeTextPrefetchTimer = window.setTimeout(() => {
      nativeTextPrefetchTimer = null;
      const current = getRenderState();
      if (!current.project) return;
      const currentFrame = getFrameIndexAtTime(
        current.clock.time,
        current.clock.frameRate,
      );
      prefetchUpcomingNativeText(currentFrame);
      prefetchUpcomingNativeVideo(currentFrame);
    }, 100);
  };

  const clearScheduledPrefetch = (): void => {
    if (nativeTextPrefetchTimer !== null) {
      window.clearTimeout(nativeTextPrefetchTimer);
      nativeTextPrefetchTimer = null;
    }
  };

  return {
    primeNativeLookahead,
    scheduleUpcomingNativeTextPrefetch,
    clearScheduledPrefetch,
  };
}
