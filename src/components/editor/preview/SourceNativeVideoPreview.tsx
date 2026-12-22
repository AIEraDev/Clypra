import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { MediaAsset } from "@/types";
import type { EvaluatedScene } from "@/core/evaluation/types";
import { PlaybackClock } from "@/core/playback/PlaybackClock";
import {
  buildNativeFrameRequest,
} from "./nativeVideoPreview";
import { useNativeSurfaceController } from "./useNativeSurfaceController";
import {
  NATIVE_CORE_CONTRACT_VERSION,
  createNativePlaybackFrameDemand,
} from "@/lib/platform/nativeCore";
import { toNativePath } from "@/lib/platform/pathConversion";
import {
  configureNativePlayback,
  configureNativePlaybackRender,
  nativePauseFromAudio,
  nativePlayFromAudio,
  pauseNativeAudio,
  seekNativeAudio,
  setNativeAudioOutput,
  setNativeAudioSpeed,
  submitNativePlaybackDemand,
} from "@/lib/platform/tauri";
import {
  computeSourceAudioWindow,
  NATIVE_AUDIO_TIME_SCALE,
  shouldRefreshSourceAudioWindow,
  syncSourceWindowAudio,
  type SourceAudioWindow,
} from "@/core/audio/nativeAudioTimeline";
import { hideNativeSurfaceWhenIdle } from "@/core/runtime/nativeSurfaceLifecycle";
import { getActiveSessionOrNull } from "@/core/runtime/ProjectSession";
import { dlog, dspan } from "@/lib/devLog";

export interface SourceNativeVideoHandle {
  play: () => void;
  pause: () => void;
  seek: (time: number) => void;
  setSpeed: (speed: number) => void;
  getTime: () => number;
  getState: () => "playing" | "paused" | "stopped";
  playMarkedRegion: () => void;
}

export type SourceNativeVideoAsset = Pick<
  MediaAsset,
  | "id"
  | "name"
  | "path"
  | "duration"
  | "width"
  | "height"
  | "posterFrame"
>;

interface SourceNativeVideoPreviewProps {
  asset: SourceNativeVideoAsset;
  frameRate: number;
  duration: number;
  inPoint: number | null;
  outPoint: number | null;
  playbackSpeed: number;
  overlayOpen?: boolean;
  onStateChange: (snapshot: {
    time: number;
    duration: number;
    isPlaying: boolean;
    speed: number;
  }) => void;
}

function buildSourceEvaluatedScene(
  asset: SourceNativeVideoAsset,
  sourceTime: number,
  width: number,
  height: number,
  frameRate: number,
): EvaluatedScene {
  return {
    metadata: {
      time: sourceTime,
      canvasWidth: width,
      canvasHeight: height,
      frameRate,
      isGap: false,
    },
    visualLayers: [
      {
        layerId: `source-layer-${asset.id}`,
        clipId: `source-clip-${asset.id}`,
        layerType: "media",
        mediaId: asset.id,
        mediaType: "video",
        sourcePath: toNativePath(asset.path),
        sourceTime,
        x: 0,
        y: 0,
        width,
        height,
        rotation: 0,
        opacity: 1,
        zIndex: 0,
        blendMode: "normal",
        role: "primary",
        inTransition: false,
      },
    ],
    audioLayers: [],
    transitions: [],
  };
}

export const SourceNativeVideoPreview = React.forwardRef<
  SourceNativeVideoHandle,
  SourceNativeVideoPreviewProps
>(function SourceNativeVideoPreview(
  {
    asset,
    frameRate,
    duration,
    inPoint,
    outPoint,
    playbackSpeed,
    overlayOpen = false,
    onStateChange,
  },
  ref,
) {
  const safeFrameRate = Number.isFinite(frameRate) && frameRate > 0 ? frameRate : 30;
  const safeDuration =
    Number.isFinite(duration) && duration > 0
      ? duration
      : typeof asset.duration === "number" && asset.duration > 0
        ? asset.duration
        : 0;
  const sourceWidth = asset.width && asset.width > 0 ? asset.width : 1920;
  const sourceHeight = asset.height && asset.height > 0 ? asset.height : 1080;

  const clockRef = useRef<PlaybackClock | null>(null);
  if (!clockRef.current) {
    clockRef.current = new PlaybackClock();
  }

  const [surfaceReadyTick, setSurfaceReadyTick] = useState(0);
  const [renderConfiguredTick, setRenderConfiguredTick] = useState(0);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const loadedAudioWindowRef = useRef<SourceAudioWindow | null>(null);
  const audioSyncInFlightRef = useRef(false);
  const renderConfiguredRef = useRef(false);
  const generationRef = useRef(0);
  const playEpochRef = useRef(0);
  const lastPresentedFrameRef = useRef<number>(-1);
  const disposedRef = useRef(false);
  const inPointRef = useRef(inPoint);
  const outPointRef = useRef(outPoint);
  const onStateChangeRef = useRef(onStateChange);
  inPointRef.current = inPoint;
  outPointRef.current = outPoint;
  onStateChangeRef.current = onStateChange;

  const handleSurfaceReady = useCallback(() => {
    setSurfaceReadyTick((t) => t + 1);
  }, []);

  const surfaceOwnerId = `source-monitor:${asset.id}`;
  const { targetCallback, readyRef, error } = useNativeSurfaceController({
    projectId: surfaceOwnerId,
    clock: clockRef.current,
    viewportReady: true,
    onSurfaceReady: handleSurfaceReady,
  });

  const emitSnapshot = () => {
    const clock = clockRef.current;
    if (!clock) return;
    onStateChangeRef.current({
      time: clock.time,
      duration: safeDuration,
      isPlaying: clock.state === "playing",
      speed: clock.speed,
    });
    getActiveSessionOrNull()?.sourceContext?.notifyExternalState?.();
  };

  // Measure outer container and compute letterboxed/pillarboxed display size
  // so the native GPU surface never stretches the video's aspect ratio.
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const updateSize = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setContainerSize((prev) =>
          Math.abs(prev.width - rect.width) < 1 &&
          Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: rect.width, height: rect.height },
        );
      }
    };
    updateSize();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const fittedSize = (() => {
    if (containerSize.width <= 0 || containerSize.height <= 0) {
      return { width: sourceWidth, height: sourceHeight };
    }
    const scale = Math.min(
      containerSize.width / sourceWidth,
      containerSize.height / sourceHeight,
    );
    return {
      width: Math.max(1, Math.floor(sourceWidth * scale)),
      height: Math.max(1, Math.floor(sourceHeight * scale)),
    };
  })();

  const ensureAudioWindow = async (
    targetTime: number,
    forceSeekAudio: boolean,
  ): Promise<void> => {
    if (!asset.path || safeDuration <= 0 || audioSyncInFlightRef.current) {
      if (forceSeekAudio) {
        const videoClockBeforeMs = targetTime * 1000;
        await seekNativeAudio(
          Math.max(0, Math.round(targetTime * NATIVE_AUDIO_TIME_SCALE)),
          { telemetry: { caller: "SourceNativeVideoPreview.ensureAudioWindow", source: "source-audio-window", videoClockBeforeMs, after: () => ({ videoClockAfterMs: clockRef.current?.time ? clockRef.current.time * 1000 : videoClockBeforeMs }) } },
        ).catch(() => undefined);
      }
      return;
    }

    if (
      !shouldRefreshSourceAudioWindow(
        targetTime,
        loadedAudioWindowRef.current,
        safeDuration,
      )
    ) {
      if (forceSeekAudio) {
        const videoClockBeforeMs = targetTime * 1000;
        await seekNativeAudio(
          Math.max(0, Math.round(targetTime * NATIVE_AUDIO_TIME_SCALE)),
          { telemetry: { caller: "SourceNativeVideoPreview.ensureAudioWindow", source: "source-audio-window", videoClockBeforeMs, after: () => ({ videoClockAfterMs: clockRef.current?.time ? clockRef.current.time * 1000 : videoClockBeforeMs }) } },
        ).catch(() => undefined);
      }
      return;
    }

    audioSyncInFlightRef.current = true;
    const win = computeSourceAudioWindow(targetTime, safeDuration);
    const span = dspan("audio", "source.audio_window_sync", {
      assetId: asset.id,
      windowStart: win.start,
      windowEnd: win.end,
      targetTime,
      forceSeekAudio,
    });
    try {
      await syncSourceWindowAudio(asset, win.start, win.end);
      loadedAudioWindowRef.current = win;
      await setNativeAudioOutput(1, false).catch(() => undefined);
      const clock = clockRef.current;
      const seekTarget =
        clock && clock.state === "playing" ? clock.time : targetTime;
      if (forceSeekAudio || (clock && clock.state === "playing")) {
        const videoClockBeforeMs = seekTarget * 1000;
        await seekNativeAudio(
          Math.max(0, Math.round(seekTarget * NATIVE_AUDIO_TIME_SCALE)),
          { telemetry: { caller: "SourceNativeVideoPreview.ensureAudioWindow", source: "source-audio-window", videoClockBeforeMs, after: () => ({ videoClockAfterMs: clockRef.current?.time ? clockRef.current.time * 1000 : videoClockBeforeMs }) } },
        ).catch(() => undefined);
      }
      span.end({ ok: true });
    } catch (err) {
      dlog.warn("audio", "source.audio_window_sync_failed", {
        assetId: asset.id,
        error: err instanceof Error ? err.message : String(err),
      });
      span.end({ ok: false });
      // Video playback must continue even if audio device/stream is unavailable.
    } finally {
      audioSyncInFlightRef.current = false;
    }
  };

  const presentFrameAtTime = (
    targetTime: number,
    mode: "playback" | "seek",
  ): void => {
    if (disposedRef.current || !readyRef.current || !renderConfiguredRef.current) {
      return;
    }
    const clampedTime = Math.max(
      0,
      safeDuration > 0 ? Math.min(targetTime, safeDuration) : targetTime,
    );
    const frameIndex = Math.max(0, Math.floor(clampedTime * safeFrameRate));
    if (mode === "playback" && frameIndex === lastPresentedFrameRef.current) {
      return;
    }
    lastPresentedFrameRef.current = frameIndex;

    const generation =
      mode === "seek" ? ++generationRef.current : generationRef.current;
    const scene = buildSourceEvaluatedScene(
      asset,
      clampedTime,
      sourceWidth,
      sourceHeight,
      safeFrameRate,
    );
    const request = buildNativeFrameRequest(
      scene,
      surfaceOwnerId,
      frameIndex,
      safeFrameRate,
      sourceWidth,
      sourceHeight,
      [],
      {
        generation,
        mode,
        quality: "full",
        isScrubbing: false,
      },
    );
    if (!request) return;

    dlog.debug("preview", "source.native.demand", {
      assetId: asset.id,
      frameIndex,
      mode,
      generation,
      time: clampedTime,
    });

    void submitNativePlaybackDemand(
      createNativePlaybackFrameDemand(request, {
        cancellationEpoch: generation,
        isScrubbing: false,
        scrubDirection: "stationary",
      }),
    ).catch((err) => {
      dlog.warn("preview", "source.native.demand_failed", {
        assetId: asset.id,
        frameIndex,
        mode,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  };

  // Initialize native render session + initial 60s audio window for this asset
  useEffect(() => {
    // Clear the retained native child-surface before configuring a different
    // asset. Otherwise the previous source frame can remain visible while the
    // new decoder/render graph is still warming up.
    void hideNativeSurfaceWhenIdle().catch(() => undefined);
    disposedRef.current = false;
    renderConfiguredRef.current = false;
    setRenderConfiguredTick((tick) => tick + 1);
    loadedAudioWindowRef.current = null;
    lastPresentedFrameRef.current = -1;
    generationRef.current += 1;
    playEpochRef.current += 1;

    const clock = clockRef.current!;
    clock.pause();
    clock.setDuration(safeDuration);
    clock.setFrameRate(safeFrameRate);
    clock.seek(0);
    clock.setSpeed(playbackSpeed);
    clock.markNativeAudioUnavailable(); // Wall-clock drives smooth source monitor playback

    let cancelled = false;
    const init = async () => {
      const initSpan = dspan("preview", "source.native.init", {
        assetId: asset.id,
        duration: safeDuration,
        frameRate: safeFrameRate,
        width: sourceWidth,
        height: sourceHeight,
      });
      try {
        await configureNativePlayback({
          contractVersion: NATIVE_CORE_CONTRACT_VERSION,
          projectRevision: surfaceOwnerId,
          frameRate: Math.max(1, Math.round(safeFrameRate)),
          durationFrames: Math.max(1, Math.ceil(safeDuration * safeFrameRate)),
          audioTrackCount: 1,
        });
        if (cancelled) return;

        const initialScene = buildSourceEvaluatedScene(
          asset,
          0,
          sourceWidth,
          sourceHeight,
          safeFrameRate,
        );
        const initialRequest = buildNativeFrameRequest(
          initialScene,
          surfaceOwnerId,
          0,
          safeFrameRate,
          sourceWidth,
          sourceHeight,
          [],
          { generation: generationRef.current, mode: "seek", quality: "full" },
        );
        if (initialRequest) {
          await configureNativePlaybackRender(initialRequest);
        }
        if (cancelled) return;
        renderConfiguredRef.current = true;
        // Surface readiness and render configuration are independent async
        // milestones. Bump a second readiness token so frame 0 is submitted
        // even when the surface became ready before configure completed.
        setRenderConfiguredTick((tick) => tick + 1);
        presentFrameAtTime(clock.time, "seek");
        void ensureAudioWindow(0, true);
        emitSnapshot();
        initSpan.end({ ok: true });
      } catch (err) {
        dlog.warn("preview", "source.native.init_failed", {
          assetId: asset.id,
          error: err instanceof Error ? err.message : String(err),
        });
        initSpan.end({ ok: false });
        console.warn("[SourceNativeVideoPreview] Init failed:", err);
      }
    };

    void init();

    return () => {
      cancelled = true;
      disposedRef.current = true;
      clock.pause();
      void pauseNativeAudio().catch(() => undefined);
      void hideNativeSurfaceWhenIdle().catch(() => undefined);
    };
  }, [asset.id, asset.path, safeDuration, safeFrameRate]);

  // Present frame once the native surface finishes configuring
  useEffect(() => {
    if (
      surfaceReadyTick > 0 &&
      renderConfiguredTick > 0 &&
      clockRef.current
    ) {
      presentFrameAtTime(clockRef.current.time, "seek");
    }
  }, [surfaceReadyTick, renderConfiguredTick]);

  // Hide native surface while dropdown menus (speed selector) are open
  useEffect(() => {
    if (overlayOpen) {
      void hideNativeSurfaceWhenIdle().catch(() => undefined);
    } else if (readyRef.current && clockRef.current) {
      presentFrameAtTime(clockRef.current.time, "seek");
    }
  }, [overlayOpen]);

  // Animation loop during playback
  useEffect(() => {
    let rafId: number | null = null;
    const tick = () => {
      const clock = clockRef.current;
      if (!clock || disposedRef.current || clock.state !== "playing") {
        rafId = null;
        return;
      }
      const nowTime = clock.time;
      const outPt = outPointRef.current;
      if (outPt !== null && nowTime >= outPt) {
        clock.pause();
        clock.seek(outPt);
        void nativePauseFromAudio().catch(() => undefined);
        presentFrameAtTime(outPt, "seek");
        emitSnapshot();
        rafId = null;
        return;
      }
      if (safeDuration > 0 && nowTime >= safeDuration) {
        clock.pause();
        clock.seek(safeDuration);
        void nativePauseFromAudio().catch(() => undefined);
        presentFrameAtTime(safeDuration, "seek");
        emitSnapshot();
        rafId = null;
        return;
      }

      presentFrameAtTime(nowTime, "playback");
      void ensureAudioWindow(nowTime, false);
      emitSnapshot();
      rafId = requestAnimationFrame(tick);
    };

    const clock = clockRef.current!;
    const unsub = clock.subscribe(() => {
      if (clock.state === "playing" && rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
      emitSnapshot();
    });

    return () => {
      unsub();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [safeDuration, safeFrameRate, asset.id]);

  const controlMethodsRef = useRef<SourceNativeVideoHandle | null>(null);
  controlMethodsRef.current = {
    play: () => {
      const clock = clockRef.current;
      if (!clock) return;
      const outPt = outPointRef.current;
      const inPt = inPointRef.current;
      if (outPt !== null && clock.time >= outPt) {
        clock.seek(inPt !== null ? inPt : 0);
      } else if (safeDuration > 0 && clock.time >= safeDuration) {
        clock.seek(0);
      }
      const startTime = clock.time;
      const myPlayEpoch = ++playEpochRef.current;
      dlog.debug("preview", "source.native.play", {
        assetId: asset.id,
        time: startTime,
        speed: clock.speed,
      });
      void setNativeAudioSpeed(clock.speed).catch(() => undefined);
      void ensureAudioWindow(startTime, true).then(() => {
        if (disposedRef.current || playEpochRef.current !== myPlayEpoch) {
          return;
        }
        clock.seek(startTime);
        lastPresentedFrameRef.current = -1;
        presentFrameAtTime(startTime, "seek");
        clock.play();
        void nativePlayFromAudio().catch(() => undefined);
        emitSnapshot();
      });
    },
    pause: () => {
      const clock = clockRef.current;
      if (!clock) return;
      playEpochRef.current += 1;
      generationRef.current += 1;
      lastPresentedFrameRef.current = -1;
      const pauseTime = clock.time;
      dlog.debug("preview", "source.native.pause", {
        assetId: asset.id,
        time: pauseTime,
      });
      clock.pause();
      void nativePauseFromAudio()
        .then(() =>
          seekNativeAudio(
            Math.max(0, Math.round(pauseTime * NATIVE_AUDIO_TIME_SCALE)),
            { telemetry: { caller: "SourceNativeVideoPreview.pause", source: "source-preview" } },
          ),
        )
        .catch(() => undefined);
      emitSnapshot();
    },
    seek: (time: number) => {
      const clock = clockRef.current;
      if (!clock) return;
      const clamped = Math.max(
        0,
        safeDuration > 0 ? Math.min(time, safeDuration) : time,
      );
      dlog.debug("preview", "source.native.seek", {
        assetId: asset.id,
        time: clamped,
      });
      clock.seek(clamped);
      presentFrameAtTime(clamped, "seek");
      void ensureAudioWindow(clamped, true);
      emitSnapshot();
    },
    setSpeed: (speed: number) => {
      const clock = clockRef.current;
      if (!clock) return;
      dlog.debug("preview", "source.native.speed", {
        assetId: asset.id,
        speed,
      });
      clock.setSpeed(speed);
      void setNativeAudioSpeed(clock.speed).catch(() => undefined);
      emitSnapshot();
    },
    getTime: () => clockRef.current?.time ?? 0,
    getState: () => clockRef.current?.state ?? "paused",
    playMarkedRegion: () => {
      const clock = clockRef.current;
      if (!clock) return;
      const inPt = inPointRef.current;
      if (inPt !== null) {
        clock.seek(inPt);
      }
      controlMethodsRef.current?.play();
    },
  };

  // Register delegate with session.sourceContext so Space / J / K / L shortcuts work
  useEffect(() => {
    const sourceContext = getActiveSessionOrNull()?.sourceContext;
    if (!sourceContext?.setExternalDelegate) return;
    sourceContext.setExternalDelegate({
      play: () => controlMethodsRef.current?.play(),
      pause: () => controlMethodsRef.current?.pause(),
      seek: (t: number) => controlMethodsRef.current?.seek(t),
      setSpeed: (s: number) => controlMethodsRef.current?.setSpeed(s),
      getTime: () => controlMethodsRef.current?.getTime() ?? 0,
      getDuration: () => safeDuration,
      getState: () => controlMethodsRef.current?.getState() ?? "paused",
      getSpeed: () => clockRef.current?.speed ?? 1,
      playMarkedRegion: () => controlMethodsRef.current?.playMarkedRegion(),
    });
    return () => {
      sourceContext.setExternalDelegate?.(null);
    };
  }, [asset.id, safeDuration]);

  useImperativeHandle(
    ref,
    () => ({
      play: () => controlMethodsRef.current?.play(),
      pause: () => controlMethodsRef.current?.pause(),
      seek: (time: number) => controlMethodsRef.current?.seek(time),
      setSpeed: (speed: number) => controlMethodsRef.current?.setSpeed(speed),
      getTime: () => controlMethodsRef.current?.getTime() ?? 0,
      getState: () => controlMethodsRef.current?.getState() ?? "paused",
      playMarkedRegion: () => controlMethodsRef.current?.playMarkedRegion(),
    }),
    [],
  );

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden"
    >
      {asset.posterFrame && (
        <img
          src={asset.posterFrame}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-contain pointer-events-none"
        />
      )}
      <div
        ref={targetCallback}
        data-testid="source-native-surface"
        // Keep the WebView target transparent until the native presenter has a
        // frame. Its child surface is opaque when presenting, but this DOM
        // target must not cover the asset poster while native frame 0 warms up.
        className="relative z-10 shrink-0"
        style={
          containerSize.width > 0 && containerSize.height > 0
            ? { width: fittedSize.width, height: fittedSize.height }
            : { width: "100%", height: "100%" }
        }
      >
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/75 text-xs text-red-300 p-4 text-center">
            {error}
          </div>
        )}
      </div>
    </div>
  );
});
