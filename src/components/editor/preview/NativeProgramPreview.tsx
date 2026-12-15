import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Expand, Shrink, Repeat, X, Pencil, Columns2 } from "lucide-react";
import { DrawingOverlay } from "./DrawingOverlay";
import { CompareWipeOverlay } from "./CompareWipeOverlay";
import { useTimelineCacheStore } from "@/core/playback/timelineCacheStatus";
import {
  usePlaybackClock,
  usePlaybackStatus,
  usePlaybackControls,
  useTransportControls,
  getPlaybackClock,
} from "@/hooks/usePlaybackClock";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useUIStore } from "@/store/uiStore";
import { useSettingsStore } from "@/store/settingsStore";
import {
  getActiveSessionOrNull,
  subscribeToSessionChanges,
  type ProjectSession,
} from "@/core/runtime/ProjectSession";
import { appLifecycleCoordinator } from "@/core/runtime/AppLifecycleCoordinator";
import { isProtectedInteractiveElement } from "@/core/selection/selectionCoordinator";
import {
  getPreviewInteractionCoordinator,
  getTransformController,
  type DragGeometry,
} from "@/core/interactions";
import { useViewportState } from "@/hooks/useViewportController";
import { useRecordingStore } from "@/store/recordingStore";
import { PreviewTransport } from "./PreviewTransport";
import { PreviewZoomControl } from "./PreviewZoomControl";
import { useNativeSurfaceController } from "./useNativeSurfaceController";
import { NativeInteractionOverlay } from "../transform/NativeInteractionOverlay";
import {
  beginOrUpdateDragPreview,
  createDragPreviewSessionState,
  endDragPreview,
  resolveDragPreviewRenderClips,
} from "./dragPreviewGeometry";
import {
  setActiveProgramPreviewPresenter,
  getActiveProgramPreviewPresenter,
} from "./programPreviewPresenterState";
import { SafeOverlay } from "../viewport/SafeOverlay";
import { PreviewZoomMinimap } from "./PreviewZoomMinimap";
import {
  useViewportKeyboardShortcuts,
  useViewportWheelZoom,
  useViewportPan,
} from "../viewport/ViewportControls";
import { calculateDisplayTransform } from "@/lib/utils/coordinateSystem";
import { PreviewLayoutManager } from "@/core/preview/PreviewLayoutManager";
import {
  registerPreviewRepaintHandler,
  registerPreviewWakeHandler,
  forceRepaintNativeProgramPreview,
} from "@/core/preview/previewRepaintCoordinator";
export { forceRepaintNativeProgramPreview };
import {
  PreviewQualityManager,
  PreviewQualityTier,
} from "./PreviewQualityManager";
import {
  applyPreviewHardwarePolicy,
  PreviewPerformancePolicyController,
} from "./previewHardwarePolicy";
import { cn } from "@/lib/utils";
import { AspectRatio, type Clip } from "@/types";
import { formatTime } from "@/lib/utils/timeFormatting";
import { refitClipsForCanvasChange } from "@/lib/timeline/refitClips";
import { isClipActiveAtTime } from "@/lib/timeline/timelineClip";
import { useAudioSyncEngine } from "@/hooks/useAudioSyncEngine";
import { toast } from "@/lib/toast";
import { useI18n } from "@/i18n";

import { AspectSelector } from "./AspectSelector";
import { PlaybackSpeedSelector } from "./PlaybackSpeedSelector";
import { VolumeControl } from "./VolumeControl";
import { getCanvasBackgroundLayer } from "./canvasBackground";
import { getFrameIndexAtTime, getFrameStartTime } from "@/lib/utils/frameTime";
import { clampAndSnapProgramTime } from "@/lib/timeline/programTimelineBridge";
import {
  tracePlayback,
  traceSlowPlaybackStage,
  setPlaybackTraceEnabled,
} from "@/core/playback/playbackTrace";
import { traceAudioEvent } from "@/core/playback/audioTrace"; // INVESTIGATION ONLY — remove before Phase 6
import {
  nativePerfCollector,
  setNativePerfPhaseId,
  type NativePerfSpan,
} from "@/core/playback/nativePerfTelemetry";
import type { SeekIntent } from "@/core/playback/seekController";
import {
  cancelNativePreviewRequests,
  isTauriRuntime,
  presentNativeFrame,
  configureNativePlaybackRender,
  updateNativePlaybackRender,
  submitNativePlaybackDemand,
  abandonNativePlaybackDemand,
  getNativeFrameServiceStats,
  getNativeFrameServiceSamples,
  getNativeSyncMetricsSnapshot,
  getNativeGpuStatus,
  getPlaybackPolicy,
  registerNativeRasterAsset,
  renderNativeFrame,
  openNativePlaybackPushStream,
  submitNativePlaybackPushFrame,
  acknowledgeNativePlaybackPushFrame,
  closeNativePlaybackPushStream,
  queueNativeFrame,
  listenForNativePlaybackStats,
  listenForNativePlaybackProgress,
  listenForPerfDriverTransport,
  listenForPerfDriverProbe,
  emitNativeDiagnostic,
  getRuntimeFlagProfile,
  listenForNativeDiagnostics,
  listenForNativePlaybackStartup,
  listenForNativePlaybackDemandPresented,
  listenForNativePlaybackDemandTerminal,
  listenForEngineQoSDecision,
  listenForNativeMaskEviction,
  listenForNativeRasterEviction,
  recordFrontendLaunchMilestones,
  recordColdStartSpan,
  markFirstFramePainted,
  type NativePlaybackStatsPayload,
  type RuntimeFlagProfile,
} from "@/lib/platform/tauri";
import { NativePlaybackWatchdog } from "@/core/playback/nativePlaybackWatchdog";
import { telemetryCollector } from "@/services/telemetryCollector";
import type { TelemetryPreviewContext } from "@/services/telemetryCollector";
import { perfLogService } from "@/services/perfLogService";
import { dlog, dspan, nextFlowId } from "@/lib/devLog";
import { warmBackgroundWorkersAndCachesAtIdle } from "@/services/idleWarmup";

import type { SmartOverlayClip } from "@/types/smartOverlay";
import { KaraokeCaptions } from "@/components/captions/KaraokeCaptions";
import { paintTextLayersToCanvas } from "./nativeTextPreview";
import { useCaptionStore } from "@/store/captionStore";
import type { EvaluatedScene } from "@/core/evaluation/types";
import { makeBodyMaskCacheKey, segmentBodyMask } from "@/features/body-effects";
import { traceCutoutEvent } from "@/core/playback/cutoutPipelineTrace";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useEffectsStore } from "@/features/text-effects/store/effectsStore";
import {
  canPresentPausedFrameOnNativeSurface,
  shouldRenderPausedCanvasDuringNativeHandover,
  shouldRetainNativeSurfaceForPausedCanvasHandover,
} from "./pausedNativeSurfaceEligibility";
import {
  rasterizeNativeEditorOverlay,
  NativeEditorOverlayManager,
} from "./nativeEditorOverlay";
import {
  matchesPausedNativeDemand,
  PAUSED_NATIVE_DEMAND_ACK_TIMEOUT_MS,
  shouldFallbackForPausedNativeDemand,
  createNativeDemandOperationId,
  shouldClearPendingPausedNativeDemandOnTerminal,
  telemetryRequestToken,
} from "./pausedNativeDemandLifecycle";

import {
  evaluateTimelineSceneCached,
  type PrecomputedSceneVersions,
} from "@/core/evaluation/evaluator";
import {
  computeClipVersion,
  computeAssetsVersion,
  computeEffectsStoreVersion,
} from "@/core/evaluation/cache";
import { buildNativePlaybackRenderGraphKey } from "@/core/playback/nativePlaybackSnapshot";
import {
  buildNativeFrameRequest,
  buildTestEffectLayer,
  getNativePreviewBlockers,
  getNativePreviewReadinessBlockers,
  getNativeFrameRequestKey,
  isRenderableNativePreviewFrame,
  isUnchangedFramePayload,
  isExpectedStaleNativePreviewError,
} from "./nativeVideoPreview";
import {
  NativePreviewFrameScheduler,
  type NativePreviewRequestSource,
} from "./nativePreviewScheduler";
import { PlaybackPushBridge } from "./playbackPushBridge";
import {
  AdaptiveReadbackPolicy,
  defaultEmbeddedReadbackLimit,
} from "./adaptiveReadbackPolicy";
import { previewQualificationController } from "@/core/playback/previewPerformanceContract";
import {
  NativeSurfaceOutput,
  WebViewCanvasOutput,
} from "@/core/playback/previewOutputAdapters";
import { ensureNativeFontsRegistered } from "@/core/fonts/nativeFontRegistry";
import {
  decideNativeScrubDemandDispatch,
  type NativeScrubDemandPacingState,
} from "@/core/playback/nativeScrubDemandPacing";
import {
  resolveNativeScrubDemandLifecycle,
  resolveNativeScrubDirection,
  shouldInvalidateNativeScrubDemand,
  type NativeScrubDirection,
  type NativeScrubDemandLifecycleState,
} from "@/core/playback/nativeScrubDemandLifecycle";
import {
  decidePausedNativeDemandAction,
  type PausedNativeDemandIdentity,
} from "@/core/playback/pausedNativeDemandState";
import {
  EMBEDDED_PREVIEW_ONLY,
  NATIVE_PREVIEW_ONLY,
  createNativePlaybackFrameDemand,
  type NativeFrameRequest,
  type NativeRasterLayerSnapshot,
  type NativeSurfacePresentation,
} from "@/lib/platform/nativeCore";
import {
  buildDragPreviewRequest,
  dispatchDragGeometryFrame,
} from "./dragPreviewDemand";
import {
  hideNativeSurfaceWhenIdle,
  presentOnNativeSurface,
} from "@/core/runtime/nativeSurfaceLifecycle";

const CANVAS_DIMENSIONS: Record<
  Exclude<AspectRatio, "original">,
  { width: number; height: number }
> = {
  "16:9": { width: 1920, height: 1080 },
  "9:16": { width: 1080, height: 1920 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
  "21:9": { width: 2520, height: 1080 },
  "4:3": { width: 1440, height: 1080 },
};

function drawNativeFrameToCanvas(
  canvas: HTMLCanvasElement,
  frame: { rgba: ArrayBuffer; width: number; height: number },
): boolean {
  if (
    frame.width <= 0 ||
    frame.height <= 0 ||
    frame.rgba.byteLength !== frame.width * frame.height * 4
  ) {
    return false;
  }

  if (canvas.width !== frame.width) canvas.width = frame.width;
  if (canvas.height !== frame.height) canvas.height = frame.height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return false;

  const image = getReusableCanvasImageData(
    canvas,
    context,
    frame.width,
    frame.height,
  );
  image.data.set(new Uint8ClampedArray(frame.rgba));
  context.putImageData(image, 0, 0);
  return true;
}

const reusableCanvasImages = new WeakMap<
  HTMLCanvasElement,
  { width: number; height: number; image: ImageData }
>();

function getReusableCanvasImageData(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
): ImageData {
  const cached = reusableCanvasImages.get(canvas);
  if (cached?.width === width && cached.height === height) return cached.image;
  const image = context.createImageData(width, height);
  reusableCanvasImages.set(canvas, { width, height, image });
  return image;
}

let hasRecordedFirstFramePainted = false;
let hasRecordedTimelineEvaluate = false;
let hasRecordedFirstFrameRequest = false;
let hasRecordedFirstFrameReceived = false;
let hasRecordedSmoothPlayback = false;
const smoothPlaybackTimestamps: number[] = [];
let lastSmoothFrameKey: string | number | null = null;

function resetSmoothPlaybackTracking(): void {
  smoothPlaybackTimestamps.length = 0;
  lastSmoothFrameKey = null;
}

function onFramePresentedOrPainted(
  isPlaying: boolean,
  targetFps: number = 30,
  frameKey?: string | number,
): void {
  const now = performance.now();
  if (!hasRecordedFirstFramePainted) {
    hasRecordedFirstFramePainted = true;
    (window as any).__clypraFirstFramePainted = true;
    void markFirstFramePainted();
    requestAnimationFrame(() => {
      const firstFramePaintedMs = Math.round(
        performance.timeOrigin + performance.now(),
      );
      const openWallMs = (window as any).__clypraProjectOpenRequestedWallMs;
      const firstFramePaintedFromOpenMs = openWallMs
        ? Math.max(0, firstFramePaintedMs - openWallMs)
        : undefined;
      void recordFrontendLaunchMilestones({
        firstFramePaintedMs,
        firstFramePaintedFromOpenMs,
      });
      // Warm idle caches and workers after first frame paint
      warmBackgroundWorkersAndCachesAtIdle();
      performance.mark("clypra:first_frame_painted");
      if (openWallMs) {
        void recordColdStartSpan(
          "s2_first_frame_painted",
          Math.round(performance.now() * 1000),
          0,
          0,
          false,
          true,
          "preview",
        );
      }
    });
  }

  if (!hasRecordedSmoothPlayback) {
    if (!isPlaying) {
      resetSmoothPlaybackTracking();
      return;
    }
    if (frameKey !== undefined && frameKey !== null) {
      if (frameKey === lastSmoothFrameKey) {
        return;
      }
      lastSmoothFrameKey = frameKey;
    }
    smoothPlaybackTimestamps.push(now);
    while (
      smoothPlaybackTimestamps.length > 0 &&
      now - smoothPlaybackTimestamps[0] > 1100
    ) {
      smoothPlaybackTimestamps.shift();
    }
    if (smoothPlaybackTimestamps.length >= 2) {
      const windowDurationMs = now - smoothPlaybackTimestamps[0];
      if (windowDurationMs >= 980) {
        const frameCount = smoothPlaybackTimestamps.length;
        const currentFps = (frameCount * 1000) / windowDurationMs;
        const threshold = Math.max(15, targetFps * 0.9);
        if (currentFps >= threshold) {
          hasRecordedSmoothPlayback = true;
          const smoothPlaybackAtUs = Math.round(performance.timeOrigin + now);
          void recordFrontendLaunchMilestones({
            smoothPlaybackAtUs,
            smoothPlaybackTargetFps: Math.round(targetFps),
          });
        }
      }
    }
  }
}

/**
 * Module-level registry for the active program preview render-loop wakeup fn.
 *
 * External callers (TopBar, modal overlays) that call `hideNativeSurfaceWhenIdle`
 * must also call `wakeNativeProgramPreviewRenderLoop()` when they are done, so
 * the WebView canvas is repainted with a fresh frame instead of staying black.
 *
 * The function is a no-op when the preview is not mounted or is actively playing
 * (the RAF loop is already running in that case).
 */
let _globalPreviewWakeFn: (() => void) | null = null;

export function wakeNativeProgramPreviewRenderLoop(): void {
  _globalPreviewWakeFn?.();
}

/**
 * WebView readback is a fallback/qualification path, not a full-resolution
 * export path. Keep the transfer bounded even when a large editor viewport or
 * DPR would otherwise make every RGBA frame expensive.
 */
function getWebViewReadbackLimit(): number {
  return defaultEmbeddedReadbackLimit();
}

function capWebViewRenderTarget(
  target: {
    width: number;
    height: number;
    quality: NativeFrameRequest["quality"];
  },
  maxDimension = getWebViewReadbackLimit(),
): typeof target {
  const largest = Math.max(target.width, target.height);
  const limit = maxDimension;
  if (largest <= limit) return target;
  const scale = limit / largest;
  return {
    ...target,
    width: Math.max(1, Math.floor(target.width * scale)),
    height: Math.max(1, Math.floor(target.height * scale)),
  };
}

const MAX_READBACK_WIDTH = 1920;
const MAX_READBACK_HEIGHT = 1080;

function clampReadbackRequest(request: NativeFrameRequest): NativeFrameRequest {
  if (
    request.outputWidth <= MAX_READBACK_WIDTH &&
    request.outputHeight <= MAX_READBACK_HEIGHT
  ) {
    return request;
  }
  const scale = Math.min(
    MAX_READBACK_WIDTH / request.outputWidth,
    MAX_READBACK_HEIGHT / request.outputHeight,
  );
  return {
    ...request,
    outputWidth: Math.max(1, Math.round(request.outputWidth * scale)),
    outputHeight: Math.max(1, Math.round(request.outputHeight * scale)),
  };
}

interface ConnectedProgramTransportProps {
  duration: number;
  frameRate: number;
  disabled: boolean;
  onPlayPause: () => void;
  onSeek: (time: number) => void;
  onScrubStart?: (time: number) => void;
  onScrubUpdate?: (time: number) => void;
  onScrubEnd?: (time: number) => void;
  formatTime: (seconds: number) => string;
  onStepBack: (currentTime: number) => void;
  onStepForward: (currentTime: number) => void;
  speedMenuRef: React.RefObject<HTMLDivElement | null>;
  speedMenuOpen: boolean;
  setSpeedMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  transportSetSpeed: (speed: number) => void;
  aspectMenuRef: React.RefObject<HTMLDivElement | null>;
  aspectMenuOpen: boolean;
  setAspectMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  previewAspectPreset: AspectRatio;
  selectAspectPreset: (preset: AspectRatio) => void;
  canvasWidth: number;
  canvasHeight: number;
  isMuted: boolean;
  setIsMuted: React.Dispatch<React.SetStateAction<boolean>>;
  volume: number;
  setVolume: React.Dispatch<React.SetStateAction<number>>;
  programInPoint: number | null;
  programOutPoint: number | null;
  programLoopEnabled: boolean;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onClearMarks: () => void;
  onToggleLoop: () => void;
}

/**
 * Program transport is a live readout, not a render dependency. Read the
 * same singleton used by the timeline playhead on animation frames so a React
 * subscription or project-lifecycle transition can never leave the controls
 * displaying an obsolete clock snapshot.
 */
function useAuthoritativeProgramTransportClock() {
  const [snapshot, setSnapshot] = useState(() => getPlaybackClock().getState());

  useEffect(() => {
    let rafId = 0;
    let lastPublishedAt = -Infinity;
    const tick = (now: number) => {
      const next = getPlaybackClock().getState();
      // 30Hz is visually smooth for the scrub bar but confines React work to
      // this small transport leaf. State transitions publish immediately.
      if (now - lastPublishedAt >= 1000 / 30) {
        lastPublishedAt = now;
        setSnapshot((previous) => {
          if (
            previous.state === next.state &&
            previous.speed === next.speed &&
            previous.duration === next.duration &&
            Math.abs(previous.time - next.time) < 1 / 120
          ) {
            return previous;
          }
          return next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // The singleton is intentionally resolved inside tick().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return snapshot;
}

const ConnectedProgramTransport: React.FC<ConnectedProgramTransportProps> =
  React.memo((props) => {
    const { t } = useI18n();
    const clockState = useAuthoritativeProgramTransportClock();
    const compareWipeEnabled = useUIStore((s) => s.compareWipeEnabled);
    const toggleCompareWipe = useUIStore((s) => s.toggleCompareWipe);
    return (
      <PreviewTransport
        currentTime={clockState.time}
        duration={props.duration || clockState.duration}
        isPlaying={clockState.state === "playing"}
        disabled={props.disabled}
        frameRate={props.frameRate}
        onPlayPause={props.onPlayPause}
        onSeek={props.onSeek}
        onScrubStart={props.onScrubStart}
        onScrubUpdate={props.onScrubUpdate}
        onScrubEnd={props.onScrubEnd}
        formatTime={props.formatTime}
        inPoint={props.programInPoint}
        outPoint={props.programOutPoint}
        onStepBack={() => props.onStepBack(clockState.time)}
        onStepForward={() => props.onStepForward(clockState.time)}
        leftActions={
          <div className="relative" ref={props.speedMenuRef}>
            <PlaybackSpeedSelector
              playbackSpeed={clockState.speed}
              speedMenuOpen={props.speedMenuOpen}
              setSpeedMenuOpen={props.setSpeedMenuOpen}
              setSpeed={props.transportSetSpeed}
            />
          </div>
        }
        rightActions={
          <>
            <PreviewZoomControl />

            <button
              type="button"
              onClick={toggleCompareWipe}
              disabled={clockState.state === "playing"}
              aria-pressed={compareWipeEnabled}
              title={
                clockState.state === "playing"
                  ? "Pause playback to use Before / After Compare Wipe"
                  : "Before / After Compare Wipe"
              }
              className={`p-1.5 rounded-lg transition-colors flex items-center justify-center ${
                clockState.state === "playing"
                  ? "text-text-muted/40 cursor-not-allowed"
                  : compareWipeEnabled
                    ? "bg-accent text-white shadow-sm"
                    : "text-text-muted hover:text-text-primary hover:bg-white/5"
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>

            <div className="relative shrink-0" ref={props.aspectMenuRef}>
              <AspectSelector
                aspectMenuOpen={props.aspectMenuOpen}
                setAspectMenuOpen={props.setAspectMenuOpen}
                previewAspectPreset={props.previewAspectPreset}
                selectAspectPreset={props.selectAspectPreset}
                canvasWidth={props.canvasWidth}
                canvasHeight={props.canvasHeight}
              />
            </div>

            <div className="hidden @[360px]:block w-px h-4 bg-white/10 mx-0.5" />
            <VolumeControl
              isMuted={props.isMuted}
              setIsMuted={props.setIsMuted}
              volume={props.volume}
              setVolume={props.setVolume}
            />
          </>
        }
      />
    );
  });

export const NativeProgramPreview: React.FC = () => {
  const { t } = useI18n();
  const drawingMode = useUIStore((s) => s.drawingMode);
  const toggleDrawingMode = useUIStore((s) => s.toggleDrawingMode);
  const compareWipeEnabled = useUIStore((s) => s.compareWipeEnabled);
  const compareWipePosition = useUIStore((s) => s.compareWipePosition);
  const karaokeOverlayEnabled = useCaptionStore((s) => s.karaokeOverlayEnabled);
  const project = useProjectStore((s) => s.project);
  const projectInitializing = useProjectStore(
    (s) => s.projectInitialization !== null,
  );
  const updateProject = useProjectStore((s) => s.updateProject);
  const mediaAssets = useProjectStore((s) => s.mediaAssets);
  const tracks = useTimelineStore((s) => s.tracks);
  const clips = useTimelineStore((s) => s.clips);
  const transitions = useTimelineStore((s) => s.transitions);
  const epoch = useTimelineStore((s) => s.epoch);
  const clearSelection = useUIStore((s) => s.clearSelection);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const selectedTransitionId = useUIStore((s) => s.selectedTransitionId);
  const selectedGapId = useUIStore((s) => s.selectedGapId);
  const programInPoint = useUIStore((s) => s.programInPoint);
  const programOutPoint = useUIStore((s) => s.programOutPoint);
  const programLoopEnabled = useUIStore((s) => s.programLoopEnabled);
  const markProgramIn = useUIStore((s) => s.markProgramIn);
  const markProgramOut = useUIStore((s) => s.markProgramOut);
  const setProgramLoopEnabled = useUIStore((s) => s.setProgramLoopEnabled);
  const showSettingsModal = useUIStore((s) => s.showSettingsModal);
  const showExportModal = useUIStore((s) => s.showExportModal);
  const showNewProjectModal = useUIStore((s) => s.showNewProjectModal);
  const showTransferModal = useUIStore((s) => s.showTransferModal);
  const showAccountModal = useUIStore((s) => s.showAccountModal);
  const activeCurveEditor = useUIStore((s) => s.activeCurveEditor);
  const activeOverlayIds = useUIStore((s) => s.activeOverlayIds);

  const isAnyModalOpen = Boolean(
    showSettingsModal ||
    showExportModal ||
    showNewProjectModal ||
    showTransferModal ||
    showAccountModal ||
    activeCurveEditor !== null ||
    activeOverlayIds.length > 0,
  );

  const viewport = useViewportState();

  const previewQuality = useSettingsStore((s) => s.previewQuality);
  const setPreviewQuality = useSettingsStore((s) => s.setPreviewQuality);

  const clock = getPlaybackClock();
  const previewInteractionCoordinator = getPreviewInteractionCoordinator();
  const { state: playbackState } = usePlaybackStatus();
  const { setDuration, setFrameRate } = usePlaybackControls();
  const {
    play: transportPlay,
    pause: transportPause,
    seek: transportSeek,
    beginScrub: transportBeginScrub,
    updateScrub: transportUpdateScrub,
    endScrub: transportEndScrub,
    setSpeed: transportSetSpeed,
    setActiveContext,
  } = useTransportControls();

  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(100);

  const [activeSession, setActiveSession] = useState<ProjectSession | null>(
    () => getActiveSessionOrNull(),
  );

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let mounted = true;
    void getRuntimeFlagProfile()
      .then((profile) => {
        if (mounted) {
          setPlaybackTraceEnabled(profile.trace.enabled);
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let mounted = true;
    let unlisten: (() => void) | undefined;
    void listenForNativeDiagnostics((diagnostic) => {
      if (diagnostic.marker === "perf-phase") {
        setNativePerfPhaseId(
          diagnostic.phaseEvent === "start" ? diagnostic.phaseId ?? null : null,
        );
      }
    }).then((cleanup) => {
      if (mounted) unlisten = cleanup;
      else cleanup();
    });
    return () => {
      mounted = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    return subscribeToSessionChanges(() => {
      const nextSession = getActiveSessionOrNull();
      setActiveSession(nextSession);
      if (nextSession) {
        forceRepaintNativeProgramPreview();
      }
    });
  }, []);

  // Tauri Program Preview has one native A/V authority. Browser Web Audio is
  // retained only for browser preview; native failures must surface through
  // the native diagnostics rather than silently switching playback engines.
  const voiceoverMuteOverride = useRecordingStore(
    (s) => s.voiceoverActive && s.voiceoverMuteProjectAudio,
  );
  useAudioSyncEngine({
    volume,
    muted: isMuted || voiceoverMuteOverride,
    nativeMode: isTauriRuntime(),
  });
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });

  const [previewAspectPreset, setPreviewAspectPreset] =
    useState<AspectRatio>("original");
  const [aspectMenuOpen, setAspectMenuOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const [showSafeOverlay, setShowSafeOverlay] = useState(false);
  const nativeOnlyBlockersKeyRef = useRef("");

  const anyPreviewMenuOpen =
    aspectMenuOpen || speedMenuOpen || qualityMenuOpen;

  const pausedOverlayStateRef = useRef({
    hasSelectedClip: false,
    hasSelectedTransition: false,
    hasSelectedGap: false,
    safeOverlayVisible: false,
    karaokeOverlayVisible: false,
    previewMenuOpen: false,
    isAnyModalOpen: false,
    compareWipeEnabled: false,
  });
  pausedOverlayStateRef.current = {
    hasSelectedClip: selectedClipIds.length > 0,
    hasSelectedTransition: selectedTransitionId !== null,
    hasSelectedGap: selectedGapId !== null,
    safeOverlayVisible: showSafeOverlay,
    karaokeOverlayVisible: karaokeOverlayEnabled,
    previewMenuOpen: anyPreviewMenuOpen,
    isAnyModalOpen,
    compareWipeEnabled,
  };

  // Handover effect moved below canvasEl declaration so it can synchronously
  // paint any cached nativeDisplayedFrameRef frame before hiding the surface.

  // A native child surface is above the WebView. Wake the paused renderer when
  // an overlay begins or stops needing DOM layering so it can immediately
  // choose the correct presenter instead of retaining a stale native frame.
  useEffect(() => {
    forceRepaintNativeProgramPreview();
  }, [
    selectedClipIds,
    selectedTransitionId,
    selectedGapId,
    showSafeOverlay,
    karaokeOverlayEnabled,
    isAnyModalOpen,
    compareWipeEnabled,
    compareWipePosition,
  ]);

  const overlayDismissNonce = useUIStore((s) => s.overlayDismissNonce);
  useEffect(() => {
    if (overlayDismissNonce > 0) {
      setSpeedMenuOpen(false);
      setAspectMenuOpen(false);
    }
  }, [overlayDismissNonce]);

  useEffect(() => {
    let wasPlaying = clock.state === "playing";
    return clock.subscribe((snapshot) => {
      const isNowPlaying = snapshot.state === "playing";
      if (isNowPlaying && !wasPlaying) {
        setSpeedMenuOpen(false);
        setAspectMenuOpen(false);
        nativeDisplayedFrameRef.current = null;
        lastPaintedFrameRef.current = null;
        useUIStore.getState().dismissAllOverlaysForPlayback();
      }
      wasPlaying = isNowPlaying;
    });
  }, [clock]);

  const previewContainerRef = useRef<HTMLDivElement>(null);
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const previewContainerCallback = useCallback(
    (node: HTMLDivElement | null) => {
      previewContainerRef.current = node;
      setContainerEl(node);
      // Measurement belongs to the mounted container. Clear it when the
      // project view leaves the tree so a later session cannot configure the
      // native child surface from a previous session's rectangle.
      if (!node) setDimensions({ width: 0, height: 0 });
    },
    [],
  );

  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const canvasRef = useCallback((node: HTMLCanvasElement | null) => {
    lastPaintedFrameRef.current = null;
    setCanvasEl(node);
  }, []);

  useEffect(() => {
    if ((anyPreviewMenuOpen || isAnyModalOpen) && !compareWipeEnabled) {
      if (
        canvasEl &&
        nativeDisplayedFrameRef.current &&
        (lastPaintedFrameRef.current !== nativeDisplayedFrameRef.current ||
          canvasEl.width !== nativeDisplayedFrameRef.current.width ||
          canvasEl.height !== nativeDisplayedFrameRef.current.height)
      ) {
        if (drawNativeFrameToCanvas(canvasEl, nativeDisplayedFrameRef.current)) {
          lastPaintedFrameRef.current = nativeDisplayedFrameRef.current;
        }
      }
      if (lastPaintedFrameRef.current !== null) {
        void hideNativeSurfaceWhenIdle().catch(() => undefined);
      } else {
        forceRepaintNativeProgramPreview();
      }
    } else {
      forceRepaintNativeProgramPreview();
    }
  }, [anyPreviewMenuOpen, isAnyModalOpen, compareWipeEnabled, canvasEl]);

  const [smartOverlayCanvasEl, setSmartOverlayCanvasEl] =
    useState<HTMLCanvasElement | null>(null);
  const smartOverlayCanvasRefObj = useRef<HTMLCanvasElement | null>(null);
  const smartOverlayCanvasRef = useCallback(
    (node: HTMLCanvasElement | null) => {
      smartOverlayCanvasRefObj.current = node;
      setSmartOverlayCanvasEl(node);
    },
    [],
  );

  const aspectMenuRef = useRef<HTMLDivElement>(null);
  const speedMenuRef = useRef<HTMLDivElement>(null);
  const qualityMenuRef = useRef<HTMLDivElement>(null);
  const qualityManagerRef = useRef<PreviewQualityManager | null>(null);
  // Native frames are authoritative for representable scenes. Retaining the
  // last successful frame prevents media-pool updates or native decode latency
  // from blanking the preview while the next exact frame is being decoded.
  const nativeDisplayedFrameRef = useRef<{
    rgba: ArrayBuffer;
    width: number;
    height: number;
  } | null>(null);
  // The frame payload itself stays compatible with the scheduler contract;
  // retain its correlation key beside it until the canvas paint completes.
  const nativeDisplayedFrameRequestKeyRef = useRef("");
  // Track the last frame object that was actually written to the canvas. Used
  // by the UNCH optimisation to skip redundant `putImageData` calls when the
  // playback head has not advanced and the Rust side returned an UNCH sentinel.
  const lastPaintedFrameRef = useRef<{
    rgba: ArrayBuffer;
    width: number;
    height: number;
  } | null>(null);
  // Persist text-prefetch identity across native surface/canvas effect
  // restarts. Text prewarming is isolated from the visible video decoder path.
  const nativePrefetchStateRef = useRef({
    textInFlight: new Map<string, Promise<void>>(),
    textCompleted: new Set<string>(),
    textFailedAt: new Map<string, number>(),
    videoInFlight: new Map<string, Promise<void>>(),
    videoCompleted: new Set<string>(),
    videoFailedAt: new Map<string, number>(),
  });
  const qualityManagerSigRef = useRef<string>("");
  const previewTelemetryContextRef = useRef<TelemetryPreviewContext>({
    view: "webview",
    surface: "dom-canvas",
    runtimeEnvironment: import.meta.env.DEV ? "development" : "production",
  });
  const previewContextIdRef = useRef(0);
  const lastPreviewContextFingerprintRef = useRef("");
  // Native telemetry is read through the service's bounded sequence cursor.
  // This preserves every retained observation between polls without creating
  // a measurement when the editor is idle.
  const lastNativeSampleSequenceRef = useRef(0);
  const nativeGpuAdapterNameRef = useRef<string | null>(null);
  const nativeGpuDeviceTypeRef = useRef<string | null>(null);
  const previewPerformancePolicyRef = useRef(
    new PreviewPerformancePolicyController(),
  );
  const originalCanvasDimsRef = useRef<{
    projectId: string;
    width: number;
    height: number;
  } | null>(null);
  const prevDurationRef = useRef<number>(0);
  const prevFrameRateRef = useRef<number>(0);
  const isMutedRef = useRef(isMuted);
  const volumeRef = useRef(volume);
  isMutedRef.current = isMuted;
  volumeRef.current = volume;

  const renderStateRef = useRef({
    clips,
    tracks,
    transitions,
    mediaAssets,
    project,
    epoch,
    clock,
    clockState: clock.getState(),
    canvasWidth: project?.canvasWidth ?? 1920,
    canvasHeight: project?.canvasHeight ?? 1080,
    displayWidth: 0,
    displayHeight: 0,
    // viewport transform values live in the ref so the render loop
    // can read fresh values without these triggering an effect restart on pan/zoom.
    scale: 1,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    dpr: window.devicePixelRatio || 1,
    previewQuality,
    // Audit 1.3 fix: version hashes are expensive to compute (O(n log n) sort+hash).
    // Memoize at React-render time (driven by Zustand subscriptions) so the RAF loop
    // can pass them directly to evaluateTimelineSceneCached without rehashing every frame.
    sceneVersions: {
      clipVersion: computeClipVersion(clips, transitions),
      assetsVersion: computeAssetsVersion(mediaAssets),
      effectsStoreVersion: computeEffectsStoreVersion(
        useEffectsStore.getState().definitions,
      ),
    } satisfies PrecomputedSceneVersions,
  });
  // The native render loop is event-driven while paused. React/store changes
  // use this wake-up hook to request exactly one new frame instead of keeping
  // an idle RAF loop alive.
  const wakeNativeRenderLoopRef = useRef<(() => void) | null>(null);
  const [playbackStats, setPlaybackStats] =
    useState<NativePlaybackStatsPayload | null>(null);

  useEffect(() => {
    wakeNativeRenderLoopRef.current?.();
  }, [compareWipeEnabled, compareWipePosition]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForNativePlaybackStats((stats) => {
      setPlaybackStats(stats);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listenForEngineQoSDecision(() => {
      getPlaybackPolicy()
        .then((policy) => {
          previewPerformancePolicyRef.current.updateFromNativeSnapshot(policy);
          forceRepaintNativeProgramPreview();
        })
        .catch(() => {});
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    // Probe native GPU status for accurate hardware telemetry
    if (isTauriRuntime()) {
      getNativeGpuStatus()
        .then((status) => {
          if (status) {
            nativeGpuAdapterNameRef.current = status.adapterName;
            nativeGpuDeviceTypeRef.current = status.deviceType ?? null;
            telemetryCollector.updateFromNativeGpu({
              adapterName: status.adapterName,
              backend: status.backend,
              deviceType: status.deviceType,
              vendorId: status.vendorId,
              deviceId: status.deviceId,
              driver: status.driver,
              driverInfo: status.driverInfo,
              isSoftwareAdapter: status.isSoftwareAdapter,
            });
            forceRepaintNativeProgramPreview();
          }
        })
        .catch(() => {});

      getPlaybackPolicy()
        .then((policy) => {
          previewPerformancePolicyRef.current.updateFromNativeSnapshot(policy);
          forceRepaintNativeProgramPreview();
        })
        .catch(() => {});
    }

    let active = true;
    const flushMetrics = async () => {
      const afterSequence = lastNativeSampleSequenceRef.current;
      const [nativeSync, nativeRender, nativeSampleBatch] = await Promise.all([
        getNativeSyncMetricsSnapshot().catch(() => null),
        getNativeFrameServiceStats().catch(() => null),
        getNativeFrameServiceSamples(afterSequence, 256).catch(() => null),
      ]);
      if (!active) return;

      // A project reset starts the native sequence over. Do not let the old
      // cursor suppress all samples from the new project.
      if (
        nativeSampleBatch &&
        nativeSampleBatch.latestSequence < lastNativeSampleSequenceRef.current
      ) {
        lastNativeSampleSequenceRef.current = 0;
      }

      // Extract current video profile
      const videoAsset = renderStateRef.current.mediaAssets.find(
        (a) => a.type === "video",
      );

      const profile = {
        width:
          videoAsset?.width ||
          renderStateRef.current.project?.canvasWidth ||
          3840,
        height:
          videoAsset?.height ||
          renderStateRef.current.project?.canvasHeight ||
          2160,
        nominalFps: renderStateRef.current.project?.frameRate || 60,
      };

      const samples = nativeSampleBatch?.samples ?? [];
      if (nativeSampleBatch) {
        for (let index = 0; index < samples.length; index += 1) {
          const sample = samples[index];
          // A "lookahead-miss", "cancelled", or "stale" sample is a queue scheduling
          // or transport event (e.g. seeking or scrubbing faster than pre-decode),
          // NOT a GPU or compositor overload. Observing them as dropped causes
          // false backpressure escalation.
          const isTransportDrop =
            sample.dropReason === "lookahead-miss" ||
            sample.dropReason === "cancelled" ||
            sample.dropReason === "stale";
          if (!isTransportDrop) {
            previewPerformancePolicyRef.current.observe(
              {
                totalTimeUs: sample.totalTimeUs,
                dropped: sample.dropped === true,
              },
              nativeGpuAdapterNameRef.current,
              nativeGpuDeviceTypeRef.current,
            );
          }
          const sequence = nativeSampleBatch.firstSequence + index;
          telemetryCollector.recordNativeSyncSnapshot(
            nativeSync,
            { ...(nativeRender ?? {}), lastSample: sample },
            profile,
            previewTelemetryContextRef.current,
            `sequence:${sequence}:${sample.requestId}:${sample.frameIndex}`,
            previewPerformancePolicyRef.current.policyFor(
              nativeGpuAdapterNameRef.current,
              renderStateRef.current.canvasWidth,
              renderStateRef.current.canvasHeight,
              profile.width,
              profile.height,
              nativeGpuDeviceTypeRef.current,
            ).capabilityPolicy,
          );
        }
        lastNativeSampleSequenceRef.current = nativeSampleBatch.nextSequence;
      } else {
        // Compatibility fallback for older desktop binaries that do not yet
        // expose the cursor command. It remains cursor-protected.
        const lastNativeSample = nativeRender?.lastSample;
        const nativeSampleCursor =
          lastNativeSample && nativeRender?.lastSampleSequence !== undefined
            ? `sequence:${nativeRender.lastSampleSequence}:${lastNativeSample.requestId}:${lastNativeSample.frameIndex}`
            : null;
        if (
          nativeSampleCursor &&
          nativeRender?.lastSampleSequence !== undefined &&
          nativeRender.lastSampleSequence > afterSequence
        ) {
          lastNativeSampleSequenceRef.current = nativeRender.lastSampleSequence;
          telemetryCollector.recordNativeSyncSnapshot(
            nativeSync,
            nativeRender,
            profile,
            previewTelemetryContextRef.current,
            nativeSampleCursor,
            previewPerformancePolicyRef.current.policyFor(
              nativeGpuAdapterNameRef.current,
              renderStateRef.current.canvasWidth,
              renderStateRef.current.canvasHeight,
              profile.width,
              profile.height,
              nativeGpuDeviceTypeRef.current,
            ).capabilityPolicy,
          );
        }
      }
    };

    void flushMetrics();
    const interval = window.setInterval(() => void flushMetrics(), 1000);
    return () => {
      active = false;
      window.clearInterval(interval);
      lastNativeSampleSequenceRef.current = 0;
    };
  }, []);
  renderStateRef.current.clips = clips;
  renderStateRef.current.tracks = tracks;
  renderStateRef.current.transitions = transitions;
  renderStateRef.current.mediaAssets = mediaAssets;
  renderStateRef.current.project = project;
  renderStateRef.current.epoch = epoch;
  renderStateRef.current.clock = clock;
  renderStateRef.current.clockState = clock.getState();
  renderStateRef.current.dpr = window.devicePixelRatio || 1;
  renderStateRef.current.previewQuality = previewQuality;
  // Audit 1.3 fix: recompute version hashes here (React-render time) rather than in
  // the RAF loop. Zustand only triggers a React render when the relevant slices change,
  // so this runs at most once per actual timeline/effects change, not 60× per second.
  renderStateRef.current.sceneVersions = {
    clipVersion: computeClipVersion(clips, transitions),
    assetsVersion: computeAssetsVersion(mediaAssets),
    effectsStoreVersion: computeEffectsStoreVersion(
      useEffectsStore.getState().definitions,
    ),
  };

  const canvasWidth = project?.canvasWidth ?? 1920;
  const canvasHeight = project?.canvasHeight ?? 1080;

  useViewportKeyboardShortcuts(
    canvasWidth,
    canvasHeight,
    dimensions.width,
    dimensions.height,
    previewContainerRef as React.RefObject<HTMLElement>,
  );
  useViewportWheelZoom(previewContainerRef as React.RefObject<HTMLElement>);
  const displayTransform = useMemo(() => {
    return PreviewLayoutManager.compute({
      canvasWidth,
      canvasHeight,
      containerWidth: dimensions.width,
      containerHeight: dimensions.height,
      mode: "fit",
      padding: 16,
      zoom: viewport.zoom,
      panX: viewport.panX,
      panY: viewport.panY,
    });
  }, [
    canvasWidth,
    canvasHeight,
    viewport.panX,
    viewport.panY,
    viewport.zoom,
    dimensions.width,
    dimensions.height,
  ]);

  const { scale, offsetX, offsetY, displayWidth, displayHeight } =
    displayTransform;
  const { isPanning, spacePressed } = useViewportPan(
    previewContainerRef as React.RefObject<HTMLElement>,
    { displayWidth, displayHeight },
  );
  const nativeSurfaceViewportReady = displayWidth > 0 && displayHeight > 0;

  // Browser fallback for localhost/editor testing. Tauri continues through
  // the native surface loop below; browser text uses the same timeline
  // evaluator and package-owned renderer, instead of silently showing an
  // empty canvas when no native surface exists.
  useEffect(() => {
    if (isTauriRuntime() || !canvasEl || !project || projectInitializing)
      return;

    let disposed = false;
    let rafId: number | null = null;
    let renderInFlight = false;
    let renderQueued = true;
    let requestVersion = 0;

    const schedule = () => {
      renderQueued = true;
      requestVersion += 1;
      if (renderInFlight) return;
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        void render();
      });
    };

    const render = async () => {
      if (disposed || renderInFlight) return;
      renderInFlight = true;
      const versionAtStart = requestVersion;
      renderQueued = false;
      try {
        const state = renderStateRef.current;
        const frameRate = state.project?.frameRate ?? 30;
        const renderTime = getFrameStartTime(
          state.clock.getState().time,
          frameRate,
        );
        const scene = evaluateTimelineSceneCached(
          renderTime,
          state.clips,
          state.tracks,
          state.mediaAssets,
          state.project,
          state.epoch,
          state.transitions,
          state.sceneVersions,
        );
        // Resizing a canvas reallocates its backing store and clears all
        // drawing state. It is a layout event, not a frame event.
        if (canvasEl.width !== state.canvasWidth)
          canvasEl.width = state.canvasWidth;
        if (canvasEl.height !== state.canvasHeight)
          canvasEl.height = state.canvasHeight;
        if (
          scene.visualLayers.some(
            (layer) =>
              layer.layerType === "text" ||
              layer.layerType === "media" ||
              layer.layerType === "drawing",
          )
        ) {
          await paintTextLayersToCanvas(
            canvasEl,
            scene,
            state.clock.state === "playing"
              ? "visible-playback"
              : "interactive-preview",
            {
              shouldPaint: () => !disposed && versionAtStart === requestVersion,
            },
          );
        } else if (!disposed && versionAtStart === requestVersion) {
          canvasEl
            .getContext("2d")
            ?.clearRect(0, 0, canvasEl.width, canvasEl.height);
        }
      } catch (error) {
        console.error("[browser-preview] text-render-failed", error);
      } finally {
        renderInFlight = false;
        if ((renderQueued || versionAtStart !== requestVersion) && !disposed)
          schedule();
      }
    };

    const unsubscribe = clock.subscribe(() => schedule());
    schedule();
    return () => {
      disposed = true;
      unsubscribe();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [canvasEl, project?.id, projectInitializing, epoch]);

  const nativeSurface = useNativeSurfaceController({
    projectId: project?.id,
    clock,
    viewportReady: nativeSurfaceViewportReady,
    onSurfaceReady: forceRepaintNativeProgramPreview,
  });
  const {
    ready: nativeSurfaceReady,
    error: nativeSurfaceError,
    targetCallback: nativeSurfaceTargetCallback,
    readyRef: nativeSurfaceReadyRef,
    errorRef: nativeSurfaceErrorRef,
    configuredRef: nativeSurfaceConfiguredRef,
    geometrySettledRef: nativeSurfaceGeometrySettledRef,
    readyRevisionRef: nativeSurfaceReadyRevisionRef,
  } = nativeSurface;
  const previewBackgroundLayer = useMemo(() => {
    return getCanvasBackgroundLayer(project?.canvasBackground);
  }, [project?.canvasBackground]);

  renderStateRef.current.displayWidth = displayWidth;
  renderStateRef.current.displayHeight = displayHeight;
  renderStateRef.current.zoom = viewport.zoom;
  renderStateRef.current.canvasWidth = canvasWidth;
  renderStateRef.current.canvasHeight = canvasHeight;
  // keep viewport transform values in sync so the render loop reads
  // them from the ref instead of from its closure (avoids stale values and loop restarts).
  renderStateRef.current.scale = scale;
  renderStateRef.current.offsetX = offsetX;
  renderStateRef.current.offsetY = offsetY;

  const handlePreviewPointerDownCapture = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (isPanning || spacePressed) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      // tracePlayback("preview-pointer-capture", {
      //   pointer: { clientX: e.clientX, clientY: e.clientY },
      //   target: {
      //     tagName: target.tagName,
      //     id: target.id || null,
      //     testId: target.getAttribute("data-testid"),
      //     transformOverlay: Boolean(target.closest("[data-transform-overlay]")),
      //     viewport: Boolean(
      //       target.closest("[data-testid='program-preview-viewport']"),
      //     ),
      //   },
      //   playbackState: clock.state,
      //   currentTime: Number(clock.time.toFixed(3)),
      //   nativeSurfaceReady,
      //   selectedClipIds: useUIStore.getState().selectedClipIds,
      // });
      if (isProtectedInteractiveElement(target)) return;
      clearSelection();
    },
    [clearSelection, isPanning, spacePressed, clock, nativeSurfaceReady],
  );

  const selectAspectPreset = useCallback(
    (p: AspectRatio) => {
      setPreviewAspectPreset(p);
      setAspectMenuOpen(false);

      if (!project) return;

      if (p === "original") {
        if (originalCanvasDimsRef.current) {
          updateProject({
            canvasWidth: originalCanvasDimsRef.current.width,
            canvasHeight: originalCanvasDimsRef.current.height,
            aspectRatio: "original",
          });
          refitClipsForCanvasChange(
            originalCanvasDimsRef.current.width,
            originalCanvasDimsRef.current.height,
            project.canvasWidth,
            project.canvasHeight,
          );
        }
      } else {
        const dims = CANVAS_DIMENSIONS[p];
        updateProject({
          canvasWidth: dims.width,
          canvasHeight: dims.height,
          aspectRatio: p,
        });
        refitClipsForCanvasChange(
          dims.width,
          dims.height,
          project.canvasWidth,
          project.canvasHeight,
        );
      }
    },
    [project, updateProject],
  );

  // guard on projectId instead of truthiness so the ref is always
  // refreshed when the user switches to a different project without unmounting.
  useEffect(() => {
    if (!project) return;
    if (originalCanvasDimsRef.current?.projectId !== project.id) {
      originalCanvasDimsRef.current = {
        projectId: project.id,
        width: project.canvasWidth,
        height: project.canvasHeight,
      };
    }
  }, [project?.id]);

  useEffect(() => {
    if (!project || !originalCanvasDimsRef.current) return;
    if (project.aspectRatio === "original") {
      // include projectId so the stored value is always project-scoped.
      originalCanvasDimsRef.current = {
        projectId: project.id,
        width: project.canvasWidth,
        height: project.canvasHeight,
      };
    }
  }, [
    project?.canvasWidth,
    project?.canvasHeight,
    project?.aspectRatio,
    project?.id,
  ]);

  useEffect(() => {
    if (project?.aspectRatio) {
      setPreviewAspectPreset(project.aspectRatio);
    }
  }, [project?.id, project?.aspectRatio]);

  useEffect(() => {
    nativeDisplayedFrameRef.current = null;
    nativeDisplayedFrameRequestKeyRef.current = "";
    lastPaintedFrameRef.current = null;
  }, [project?.id]);

  useEffect(() => {
    if (!project) return;
    const maxEndTime = clips.reduce((max, clip) => {
      const endTime = clip.startTime + clip.duration;
      return Math.max(max, endTime);
    }, 0);
    const newDuration = maxEndTime > 0 ? maxEndTime : 10;
    const newFrameRate = project.frameRate || 30;
    if (newDuration !== prevDurationRef.current) {
      setDuration(newDuration);
      prevDurationRef.current = newDuration;
    }
    if (newFrameRate !== prevFrameRateRef.current) {
      setFrameRate(newFrameRate);
      prevFrameRateRef.current = newFrameRate;
    }
    // narrow from the full `project` object (unstable reference) to only the
    // specific fields this effect actually reads, preventing spurious re-runs every render.
  }, [project?.id, project?.frameRate, clips, setDuration, setFrameRate]);

  // Sync aspect / size ResizeObserver
  useEffect(() => {
    if (!containerEl) return;

    const updateDimensions = () => {
      const newWidth = containerEl.clientWidth;
      const newHeight = containerEl.clientHeight;

      // Never reset to (0,0) once dimensions have been established.
      // This can happen transiently when the shared previewContainerCallback
      // fires null during the placeholder → main-view commit (the placeholder
      // unmounts before the real container mounts), causing a momentary preview
      // blank that re-shows the loading placeholder.
      if (newWidth === 0 && newHeight === 0) return;

      setDimensions((prev) => {
        if (prev.width === newWidth && prev.height === newHeight) {
          return prev;
        }
        return { width: newWidth, height: newHeight };
      });
    };
    const resizeObserver = new ResizeObserver(updateDimensions);
    resizeObserver.observe(containerEl);
    updateDimensions();
    window.addEventListener("resize", updateDimensions);
    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateDimensions);
    };
  }, [containerEl]);

  useEffect(() => {
    if (!project) return;
    const qmSig = `${project.id}:${canvasWidth}x${canvasHeight}`;
    const dprVal = window.devicePixelRatio || 1;
    if (!qualityManagerRef.current || qualityManagerSigRef.current !== qmSig) {
      qualityManagerRef.current = new PreviewQualityManager({
        sequenceWidth: canvasWidth,
        sequenceHeight: canvasHeight,
        viewportWidth: Math.floor(displayWidth),
        viewportHeight: Math.floor(displayHeight),
        dpr: dprVal,
      });
      qualityManagerSigRef.current = qmSig;
    } else {
      qualityManagerRef.current.updateViewport(
        Math.floor(displayWidth),
        Math.floor(displayHeight),
        dprVal,
      );
    }
    // `canvasWidth`/`canvasHeight` already encode the project canvas dimensions;
    // `project?.id` covers project-switch; no need for the full unstable `project` object.
  }, [project?.id, canvasWidth, canvasHeight, displayWidth, displayHeight]);

  // ── Render loop ──────────────────────────────────────────────────
  useEffect(() => {
    // The desktop editor is the native runtime. Browser rendering is kept out
    // of this component so a missing native runtime cannot silently resurrect a
    // second renderer.
    // The project store exposes the project before session activation so the
    // loading modal can render its progress. Do not start the visible RAF loop
    // in that gap: it would create an unowned bridge and can issue a long
    // stopped-state render while session prewarming is still in progress.
    if (!canvasEl || !project || !isTauriRuntime() || projectInitializing)
      return;

    const capturedSession = getActiveSessionOrNull();
    if (!capturedSession) return;

    // Guard: the render loop is keyed on activeSession?.sessionId as a dep.
    // If the React state (activeSession) and the global session registry have
    // diverged — which happens during a fast project switch where the dep
    // fires before subscribeToSessionChanges has resolved — bail immediately.
    // The dep change will fire again once activeSession catches up, restarting
    // the loop with the correct session.
    if (
      activeSession &&
      capturedSession.sessionId !== activeSession.sessionId
    ) {
      return;
    }

    let rafId: number | null = null;
    let isActive = true;
    let renderInFlight = false;
    let forceRenderNeeded = true;
    let lastRenderedFrameIndex = -1;
    let lastRenderedEpoch = -1;
    let lastRenderedTransportRevision = -1;
    let lastRenderedMediaReadyRevision = -1;
    let lastRenderedPlaybackState: "playing" | "paused" | "stopped" = "stopped";
    let lastRenderedClips = renderStateRef.current.clips;
    let lastRenderedTracks = renderStateRef.current.tracks;
    let lastRenderedTransitions = renderStateRef.current.transitions;
    let lastRenderedProject = renderStateRef.current.project;
    let lastRenderedDisplayWidth = -1;
    let lastRenderedDisplayHeight = -1;
    let lastRenderedZoom = -1;
    let nativeRetryAt = 0;
    let nativeRetryKey = "";
    let nativeFailureKey = "";
    let nativeFailureCount = 0;
    let nativeBlockedKey = "";
    // Track the surface-ready revision so renderLoop() can detect when the
    // native surface becomes newly settled and reset readback circuit-breakers.
    let lastSeenNativeSurfaceReadyRevision =
      nativeSurfaceReadyRevisionRef.current;
    let nativePlaybackInFlight: Promise<void> | null = null;
    let nativePlaybackRenderSnapshotKey = "";
    let nativePlaybackRenderSnapshotInFlight: Promise<void> | null = null;
    let nativePlaybackRenderSnapshotInFlightKey = "";
    let nativePlaybackRenderSnapshotPending: {
      key: string;
      request: NativeFrameRequest;
    } | null = null;
    let nativePlaybackRenderFailed = false;
    let nativePlaybackRenderRetryAt = 0;
    let nativeContinuousFailureStreak = 0;
    let nativeDroppedFrameCount = 0;
    let nativeContinuousBlockedRevision = "";
    let nativeContinuousObservedRevision = "";
    let lastSeekTraceKey = "";
    let lastTracedPlaybackState: string | null = null;
    let frameScheduled = false;
    let lastRenderLoopError = "";
    let lastLoggedMissingTextSignature = "";
    let lastLoggedTextDropSignature = "";
    let nativeReadinessQueueKey = "";
    const adaptiveReadbackPolicy = new AdaptiveReadbackPolicy(
      getWebViewReadbackLimit(),
    );
    const nativeTextPrefetchInFlight =
      nativePrefetchStateRef.current.textInFlight;
    const nativeTextPrefetchCompleted =
      nativePrefetchStateRef.current.textCompleted;
    const nativeTextPrefetchFailedAt =
      nativePrefetchStateRef.current.textFailedAt;
    const nativeVideoPrefetchInFlight =
      nativePrefetchStateRef.current.videoInFlight;
    const nativeVideoPrefetchCompleted =
      nativePrefetchStateRef.current.videoCompleted;
    const nativeVideoPrefetchFailedAt =
      nativePrefetchStateRef.current.videoFailedAt;
    let nativeTextPrefetchTimer: number | null = null;

    let nativeSurfaceShown = false;
    const nativePlaybackWatchdog = new NativePlaybackWatchdog();
    let pendingHandoverSurfaceHide = false;
    let handoverSafetyTimer: number | null = null;
    let unlistenStartupMilestone: (() => void) | null = null;
    let unlistenPlaybackStats: (() => void) | null = null;
    let unlistenPlaybackProgress: (() => void) | null = null;
    let unlistenPerfDriverTransport: (() => void) | null = null;
    let unlistenPerfDriverProbe: (() => void) | null = null;
    let unlistenDemandPresentation: (() => void) | null = null;
    let unlistenDemandTerminal: (() => void) | null = null;
    let lastNativePlaybackRequestKey = "";
    if (isTauriRuntime()) {
      void listenForNativePlaybackStartup(({ stage }) => {
        if (stage === "first-native-frame-presented") {
          nativeSurfaceShown = true;
        }
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenStartupMilestone = fn;
      });

      void listenForNativePlaybackStats((stats) => {
        if (stats.framesRendered > 0) {
          nativeSurfaceShown = true;
        }
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenPlaybackStats = fn;
      });
    }
    let visibleRequestKey = "";
    const seekController =
      capturedSession.transportAuthority?.getSeekController();
    let latestSeekIntent: SeekIntent | null =
      seekController?.getCurrent() ?? null;
    let previousNativeCancellationIntent: {
      time: number;
      isScrubbing: boolean;
    } | null = latestSeekIntent
      ? {
          time: latestSeekIntent.time,
          isScrubbing: latestSeekIntent.isScrubbing,
        }
      : null;
    let visibleRequestGeneration = seekController?.getGeneration() ?? 0;
    let transportRevision = 0;
    let activeTimelineEditStartedAt: number | null = null;
    const sessionNativeRasterBridge = capturedSession?.nativeRasterBridge;
    if (!sessionNativeRasterBridge) {
      console.warn(
        "[native-preview] active session has no native raster bridge",
      );
      return;
    }
    const nativeRasterBridge = sessionNativeRasterBridge;
    if (isTauriRuntime()) {
      void listenForNativePlaybackProgress(({ frameIndex }) => {
        nativePlaybackWatchdog.recordPresentation(frameIndex, performance.now());
        nativeSurfaceShown = true;
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenPlaybackProgress = fn;
      });
      void listenForPerfDriverTransport(({ action }) => {
        const wasPlaying = clock.state === "playing";
        const activeTransportAuthority =
          getActiveSessionOrNull()?.transportAuthority ?? null;
        if (action === "play") {
          activeTransportAuthority?.setActiveContext("program");
          activeTransportAuthority?.play();
        } else if (action === "pause") {
          activeTransportAuthority?.pause();
        }
        if (clock.state === "playing") {
          import("@tauri-apps/api/core").then(({ invoke }) => {
            void invoke("notify_perf_driver_transport_state", { state: clock.state });
          }).catch(() => {});
        }
        void emitNativeDiagnostic({
          marker: "perf-driver-transport-received",
          action: action ?? null,
          transportEntry: "ProjectSession.transportAuthority",
          transportAuthorityAvailable: activeTransportAuthority !== null,
          wasPlaying,
          playbackState: clock.state,
          playbackTimeSeconds: clock.time,
          playbackDurationSeconds: clock.duration,
          transportTimeSeconds: activeTransportAuthority?.getTime() ?? null,
          transportDurationSeconds: activeTransportAuthority?.getDuration() ?? null,
        });
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenPerfDriverTransport = fn;
      });
      void listenForPerfDriverProbe(({ probeId, durationMs = 1_000 }) => {
        const startedAt = performance.now();
        let rafCount = 0;
        const sample = (now: number) => {
          rafCount += 1;
          if (now - startedAt < durationMs) {
            window.requestAnimationFrame(sample);
            return;
          }
          void emitNativeDiagnostic({
            marker: "perf-driver-visibility",
            probeId: probeId ?? null,
            documentVisibilityState: document.visibilityState,
            documentHasFocus: document.hasFocus(),
            rafCount,
            elapsedMs: Number((now - startedAt).toFixed(2)),
          });
        };
        window.requestAnimationFrame(sample);
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenPerfDriverProbe = fn;
      });
    }
    const nativeEditorOverlayManager = new NativeEditorOverlayManager();
    // tracePlayback("playback-loop-start", {
    //   projectId: project.id,
    //   sessionId: capturedSession.sessionId,
    //   surfaceReady: nativeSurfaceReadyRef.current,
    //   surfaceError: nativeSurfaceErrorRef.current,
    // });
    const nativeBodyMaskInFlight = new Map<
      string,
      Promise<NativeRasterLayerSnapshot | null>
    >();
    const nativeBodyMaskAssetsById = new Map<
      string,
      NativeRasterLayerSnapshot
    >();
    const nativeFrontendPerfSpans = new Map<string, NativePerfSpan>();
    let nativeDemandSequence = 0;
    let lastNativeFrameRequest: NativeFrameRequest | null = null;
    let dragTransformDemandInFlight: Promise<void> | null = null;
    let pendingDragTransformRequest: NativeFrameRequest | null = null;
    let nativeScrubDemandPacing: NativeScrubDemandPacingState | null = null;
    let nativeScrubDemandLifecycle: NativeScrubDemandLifecycleState | null =
      null;
    let nativeScrubDemandSnapshotKey = "";
    const createDemandOperationRequest = (
      request: NativeFrameRequest,
      generation: number,
    ): NativeFrameRequest => ({
      ...request,
      generation,
      requestId: createNativeDemandOperationId(
        request.requestId,
        generation,
        ++nativeDemandSequence,
      ),
    });

    const queueNativeDragTransformDemand = (
      request: NativeFrameRequest,
    ): void => {
      pendingDragTransformRequest = request;
      if (dragTransformDemandInFlight !== null) return;

      const next = pendingDragTransformRequest;
      pendingDragTransformRequest = null;
      if (!next) return;

      const flow = nextFlowId();
      const span = dspan(
        "preview",
        "native-transform-demand",
        {
          generation: next.generation,
          frameIndex: next.frameTime.frameIndex,
          rasterLayerCount: next.project.rasterLayers?.length ?? 0,
        },
        flow,
      );
      dlog.debug(
        "preview",
        "native-transform-demand-dispatch",
        {
          generation: next.generation,
          frameIndex: next.frameTime.frameIndex,
        },
        flow,
      );

      dragTransformDemandInFlight = submitNativePlaybackDemand(
        createNativePlaybackFrameDemand(next, {
          cancellationEpoch: next.generation,
          isScrubbing: false,
          scrubDirection: "stationary",
        }),
      )
        .then(() => {
          span.end({ outcome: "acknowledged" });
        })
        .catch((error) => {
          span.end({
            outcome: "error",
            errorName: error instanceof Error ? error.name : "unknown",
          });
        })
        .finally(() => {
          dragTransformDemandInFlight = null;
          const pending = pendingDragTransformRequest;
          pendingDragTransformRequest = null;
          if (pending && isActive) {
            queueNativeDragTransformDemand(pending);
          }
        });
    };
    let pendingPausedNativeDemand: {
      requestKey: string;
      requestId: string;
      generation: number;
      frameIndex: number;
      cancellationEpoch: number;
      isScrubbing: boolean;
      scrubDirection: NativeScrubDirection;
      dispatchedAtMs: number;
      commandAcknowledged: boolean;
      presentation?: NativeSurfacePresentation;
      acknowledgementTimeoutId: number;
    } | null = null;

    const abandonPausedNativeDemand = (
      reason: "superseded" | "ack-timeout" | "submit-failed",
      useDirectFallback: boolean,
      notifyNative = true,
    ) => {
      const pending = pendingPausedNativeDemand;
      if (!pending) return;

      window.clearTimeout(pending.acknowledgementTimeoutId);
      pendingPausedNativeDemand = null;
      const wasSuperseded = reason === "superseded";
      nativeFrontendPerfSpans.get(pending.requestKey)?.finish({
        dropped: true,
        stale: wasSuperseded,
        cancelled: reason === "ack-timeout",
        dropReason:
          reason === "superseded"
            ? "superseded"
            : reason === "submit-failed"
              ? "present-failed"
              : "cancelled",
      });
      nativeFrontendPerfSpans.delete(pending.requestKey);
      lastNativePlaybackRequestKey = "";
      if (notifyNative) {
        const outcome =
          reason === "superseded"
            ? "superseded"
            : reason === "ack-timeout"
              ? "cancelled"
              : "failed";
        void abandonNativePlaybackDemand({
          requestId: pending.requestId,
          frameIndex: pending.frameIndex,
          generation: pending.generation,
          cancellationEpoch: pending.cancellationEpoch,
          isScrubbing: pending.isScrubbing,
          mode: pending.isScrubbing ? "scrub" : "seek",
          scrubDirection: pending.scrubDirection,
          outcome,
          reason,
        }).catch(() => undefined);
        tracePlayback("native-demand-abandoned", {
          operationId: pending.requestId,
          requestKey: telemetryRequestToken(pending.requestKey),
          generation: pending.generation,
          frameIndex: pending.frameIndex,
          scrubDirection: pending.scrubDirection,
          dispatchMode: "exact-interactive-demand",
          reason,
          outcome,
          useDirectFallback,
        });
      }
      if (useDirectFallback) {
        // The next RAF takes the proven direct invoke path. This is a recovery
        // path only; normal paused seeks remain latest-only persistent demands.
        nativePlaybackRenderFailed = true;
        nativePlaybackRenderRetryAt = performance.now() + 1_000;
      }
      forceRenderNeeded = true;
      wakeNativeRenderLoopRef.current?.();
    };

    const settlePausedNativeDemand = () => {
      const pending = pendingPausedNativeDemand;
      const presentation = pending?.presentation;
      if (!pending || !presentation || !pending.commandAcknowledged) return;

      window.clearTimeout(pending.acknowledgementTimeoutId);
      pendingPausedNativeDemand = null;
      const frontendSpan = nativeFrontendPerfSpans.get(pending.requestKey);
      tracePlayback("native-demand-presented", {
        operationId: pending.requestId,
        requestKey: telemetryRequestToken(pending.requestKey),
        generation: pending.generation,
        frameIndex: pending.frameIndex,
        scrubDirection: pending.scrubDirection,
        dispatchMode: "exact-interactive-demand",
        presented: presentation.presented,
        dropped: presentation.dropped,
        terminalDisposition: presentation.terminalDisposition,
        dropReason: presentation.dropReason,
      });
      if (presentation.presented) {
        const settlesCurrentSeek =
          pending.generation === visibleRequestGeneration;
        nativeSurfaceShown = true;
        onFramePresentedOrPainted(
          false,
          project.frameRate ?? 30,
          pending.frameIndex,
        );
        frontendSpan?.finish({
          stageTimings: presentation.timings
            ? {
                decodeUs: presentation.timings.decodeUs,
                decoderMutexWaitUs: presentation.timings.decoderMutexWaitUs,
                actorWaitUs: presentation.timings.actorWaitUs,
                conversionUploadUs: presentation.timings.conversionUploadUs,
                composeUs: presentation.timings.composeUs,
                surfaceAcquireUs: presentation.timings.surfaceAcquireUs,
                gpuQueueWaitUs: presentation.timings.gpuQueueWaitUs,
                submitPresentUs: presentation.timings.submitPresentUs,
                queueResidencyUs: presentation.timings.queueResidencyUs,
              }
            : undefined,
        });
        if (settlesCurrentSeek && clock.isSeeking) {
          const seekLatencyMs = clock.completeSeek();
          if (seekLatencyMs !== null) {
            telemetryCollector.recordSeekSpan(seekLatencyMs, false);
          }
        }
        if (!settlesCurrentSeek) {
          // A paced forward scrub may intentionally retain one older decode
          // long enough to paint it. It improves continuity, but only the
          // latest generation is allowed to settle the seek/playhead state.
          // Clear the dedupe key even when the visual key is unchanged: a
          // pointer event can advance target generation without changing its
          // frame key, and that newer exact target must get its own terminal
          // native operation after this older presentation completes.
          lastNativePlaybackRequestKey = "";
          forceRenderNeeded = true;
          wakeNativeRenderLoopRef.current?.();
        }
      } else {
        lastNativePlaybackRequestKey = "";
        frontendSpan?.finish({
          dropped: presentation.dropped,
          stale: presentation.stale === true,
          dropReason:
            presentation.dropReason ??
            (presentation.dropped ? "present-failed" : undefined),
        });
      }
      nativeFrontendPerfSpans.delete(pending.requestKey);
      forceRenderNeeded = true;
      wakeNativeRenderLoopRef.current?.();
    };

    if (isTauriRuntime()) {
      void listenForNativePlaybackDemandPresented((presentation) => {
        const pending = pendingPausedNativeDemand;
        if (!pending || !matchesPausedNativeDemand(pending, presentation)) {
          return;
        }

        pending.presentation = presentation;
        settlePausedNativeDemand();
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenDemandPresentation = fn;
      });
      void listenForNativePlaybackDemandTerminal((terminal) => {
        const pending = pendingPausedNativeDemand;
        tracePlayback("native-demand-terminal", {
          operationId: terminal.requestId,
          lifecycleRequestId: terminal.lifecycleRequestId,
          generation: terminal.generation,
          frameIndex: terminal.frameIndex,
          scrubDirection:
            terminal.scrubDirection ??
            (pending?.requestId === terminal.requestId
              ? pending.scrubDirection
              : undefined),
          disposition: terminal.disposition,
          outcome: terminal.outcome,
          workload: terminal.workload,
          stage: terminal.stage,
          reason: terminal.reason,
          actorWaitUs: terminal.actorWaitUs,
          actorQueueWaitUs: terminal.actorQueueWaitUs,
          decoderMutexWaitUs: terminal.decoderMutexWaitUs,
          queueResidencyUs: terminal.queueResidencyUs,
          queueHit: terminal.queueHit,
          error: terminal.error,
          surfaceState: terminal.surfaceState,
        });
        if (!pending || !matchesPausedNativeDemand(pending, terminal)) {
          return;
        }
        // Successful and decode-complete outcomes are followed by the
        // matching presentation event. A mailbox supersession has no such
        // event, so release the stale liveness owner immediately and let the
        // next RAF publish the newest scrub target.
        if (!shouldClearPendingPausedNativeDemandOnTerminal(terminal)) {
          return;
        }
        abandonPausedNativeDemand(
          terminal.disposition === "superseded"
            ? "superseded"
            : terminal.stage === "presentation"
              ? "submit-failed"
              : "ack-timeout",
          false,
          false,
        );
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenDemandTerminal = fn;
      });
    }
    const pushRequestKeysByFrameId = new Map<number, string>();
    const pushTimingsByRequestKey = new Map<
      string,
      { receivedAtMs: number; t8EpochUs: bigint }
    >();

    const standaloneVideoCache = new Map<string, HTMLVideoElement>();
    const standaloneImageCache = new Map<string, HTMLImageElement>();

    const getOrCreateStandaloneVideo = (
      clipId: string,
      sourcePath: string,
    ): HTMLVideoElement => {
      let video = standaloneVideoCache.get(clipId);
      if (!video) {
        video = document.createElement("video");
        video.crossOrigin = "anonymous";
        video.preload = "auto";
        video.muted = true;
        video.volume = 0;
        video.playsInline = true;
        video.style.cssText =
          "position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;opacity:0.001;pointer-events:none;";
        video.src = sourcePath;
        document.body.appendChild(video);
        video.load();
        standaloneVideoCache.set(clipId, video);
      } else if (video.src !== sourcePath) {
        video.src = sourcePath;
        video.load();
      }
      return video;
    };

    const getOrCreateStandaloneImage = (
      sourcePath: string,
    ): HTMLImageElement => {
      let img = standaloneImageCache.get(sourcePath);
      if (!img) {
        img = new Image();
        img.crossOrigin = "anonymous";
        img.src = sourcePath;
        standaloneImageCache.set(sourcePath, img);
      }
      return img;
    };

    const ensureVideoReady = async (
      video: HTMLVideoElement,
      targetTime: number,
      timeoutMs = 120,
    ): Promise<boolean> => {
      if (
        Number.isFinite(targetTime) &&
        Math.abs(video.currentTime - targetTime) > 0.04
      ) {
        try {
          video.currentTime = Math.max(0, targetTime);
        } catch {
          // ignore
        }
      }
      if (
        !video.seeking &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
      ) {
        return true;
      }
      return new Promise<boolean>((resolve) => {
        let settled = false;
        const cleanup = () => {
          video.removeEventListener("seeked", onReady);
          video.removeEventListener("loadeddata", onReady);
          video.removeEventListener("canplay", onReady);
          clearTimeout(timer);
        };
        const onReady = () => {
          if (settled) return;
          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            settled = true;
            cleanup();
            resolve(true);
          }
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
        }, timeoutMs);

        video.addEventListener("seeked", onReady, { once: true });
        video.addEventListener("loadeddata", onReady, { once: true });
        video.addEventListener("canplay", onReady, { once: true });
      });
    };

    const getNativeRenderTarget = (
      state: typeof renderStateRef.current,
      isInteracting: boolean,
    ): {
      width: number;
      height: number;
      quality: NativeFrameRequest["quality"];
    } => {
      const manager = qualityManagerRef.current;
      if (!manager) {
        return {
          width: Math.max(1, Math.round(state.canvasWidth)),
          height: Math.max(1, Math.round(state.canvasHeight)),
          quality: "full",
        };
      }

      const tier = manager.selectTierForPreview(
        isInteracting,
        state.previewQuality,
      );
      const profile = manager.getRenderProfile(tier);
      const quality: NativeFrameRequest["quality"] =
        tier === PreviewQualityTier.Interaction
          ? "quarter"
          : tier === PreviewQualityTier.Playback
            ? "half"
            : "full";
      const maxMediaWidth = state.mediaAssets.reduce(
        (max, a) => Math.max(max, a.width ?? 0),
        0,
      );
      const maxMediaHeight = state.mediaAssets.reduce(
        (max, a) => Math.max(max, a.height ?? 0),
        0,
      );
      return applyPreviewHardwarePolicy(
        Math.max(1, profile.maxWidth),
        Math.max(1, profile.maxHeight),
        quality,
        previewPerformancePolicyRef.current.policyFor(
          nativeGpuAdapterNameRef.current,
          state.canvasWidth,
          state.canvasHeight,
          maxMediaWidth,
          maxMediaHeight,
          nativeGpuDeviceTypeRef.current,
        ),
      );
    };

    const GLOBAL_MAX_BODY_MASKS = 16; // ~59MB at 3.68MB/mask — well under the shared 128MB Rust pool

    // Insertion-ordered (JS Maps preserve insertion order), so delete+re-set = LRU touch.
    const globalMaskRegistry = new Map<
      string,
      { baseAssetId: string; time: number }
    >();
    // Index only — never independently decides what to evict.
    const maskIdsByBaseId = new Map<string, Set<string>>();

    function extractMaskTime(assetId: string): number {
      const parts = assetId.split(":");
      return parseFloat(parts[parts.length - 2]) || 0;
    }

    function purgeMaskFromRegistry(assetId: string): void {
      const entry = globalMaskRegistry.get(assetId);
      if (!entry) return;
      globalMaskRegistry.delete(assetId);
      maskIdsByBaseId.get(entry.baseAssetId)?.delete(assetId);
      nativeBodyMaskAssetsById.delete(assetId);
    }

    function touchGlobalMask(
      assetId: string,
      baseAssetId: string,
      time: number,
    ): void {
      if (globalMaskRegistry.has(assetId)) {
        globalMaskRegistry.delete(assetId); // bump recency
      } else {
        let ids = maskIdsByBaseId.get(baseAssetId);
        if (!ids) {
          ids = new Set();
          maskIdsByBaseId.set(baseAssetId, ids);
        }
        ids.add(assetId);
      }
      globalMaskRegistry.set(assetId, { baseAssetId, time });

      while (globalMaskRegistry.size > GLOBAL_MAX_BODY_MASKS) {
        const oldestId = globalMaskRegistry.keys().next().value;
        if (!oldestId) break;
        purgeMaskFromRegistry(oldestId);
      }
    }

    function findNewestMaskForClip(baseAssetId: string): string | null {
      const ids = maskIdsByBaseId.get(baseAssetId);
      if (!ids || ids.size === 0) return null;
      let newestId: string | null = null;
      let newestTime = -Infinity;
      for (const id of ids) {
        const entry = globalMaskRegistry.get(id);
        if (entry && entry.time > newestTime) {
          newestTime = entry.time;
          newestId = id;
        }
      }
      return newestId;
    }

    const ensureNativeBodyMaskAssetRegistered = async (
      baseAssetId: string,
      asset: NativeRasterLayerSnapshot & {
        rgba: Uint8ClampedArray | number[];
      },
      force = false,
    ): Promise<void> => {
      if (!force && globalMaskRegistry.has(asset.assetId)) {
        touchGlobalMask(
          asset.assetId,
          baseAssetId,
          extractMaskTime(asset.assetId),
        );
        return;
      }

      try {
        await registerNativeRasterAsset(asset);
        // Discard massive 3.6MB raw rgba array; keep only ~120-byte metadata
        nativeBodyMaskAssetsById.set(asset.assetId, {
          ...asset,
          rgba: undefined,
        });
        touchGlobalMask(
          asset.assetId,
          baseAssetId,
          extractMaskTime(asset.assetId),
        );
      } catch (err) {
        purgeMaskFromRegistry(asset.assetId);
        throw err;
      }
    };

    /**
     * Promote completed WebView segmentation results into immutable native
     * mask assets. Segmentation remains demand-driven and in-flight work is
     * deduplicated, so a missing mask never blocks or thrashes the preview.
     */
    const rasterizeNativeBodyMasks = async (
      scene: EvaluatedScene,
      videoElements: Map<string, HTMLVideoElement>,
    ): Promise<NativeRasterLayerSnapshot[]> => {
      if (!isTauriRuntime()) return [];
      const assets: NativeRasterLayerSnapshot[] = [];
      const mediaLayers = scene.visualLayers.filter(
        (
          layer,
        ): layer is import("@/core/evaluation/types").EvaluatedMediaLayer =>
          layer.layerType === "media",
      );

      for (const layer of mediaLayers) {
        const bodyEffects = (layer.effects ?? []).filter((effect) => {
          const renderer = (effect.renderer || effect.effectId)
            .replace(/^fx-/, "")
            .replace(/-/g, "_")
            .toLowerCase();
          return (
            effect.intensity > 0.001 &&
            [
              "body_outline",
              "body_glow",
              "body_segmentation_glow",
              "body_particles",
              "body_cutout",
              "subject_cutout",
            ].includes(renderer)
          );
        });
        if (bodyEffects.length === 0) continue;

        let source: CanvasImageSource | null = null;
        let matchType: "exact" | "prefix" | "standalone" | "image" | "none" =
          "none";

        if (layer.mediaType === "image") {
          const img = getOrCreateStandaloneImage(layer.sourcePath);
          if (img.complete && img.naturalWidth > 0) {
            source = img;
            matchType = "image";
          }
        } else {
          source =
            videoElements.get(`${layer.clipId}-${layer.mediaId}`) ?? null;
          if (source) {
            matchType = "exact";
          } else {
            for (const [key, el] of videoElements.entries()) {
              if (key === layer.clipId || key.startsWith(`${layer.clipId}-`)) {
                source = el;
                matchType = "prefix";
                break;
              }
            }
          }
          if (!source && layer.sourcePath) {
            source = getOrCreateStandaloneVideo(layer.clipId, layer.sourcePath);
            matchType = "standalone";
          }
        }

        if (!source) {
          traceCutoutEvent(
            "source",
            `No media source element found for clip '${layer.clipId}' (media: '${layer.mediaId}', type: '${layer.mediaType}')`,
            {
              clipId: layer.clipId,
              mediaId: layer.mediaId,
              mediaType: layer.mediaType,
              availableKeys: Array.from(videoElements.keys()),
            },
            "warn",
          );
          continue;
        }

        if (source instanceof HTMLVideoElement) {
          const targetTime = Math.max(0, layer.sourceTime);
          if (Math.abs(source.currentTime - targetTime) > 0.04) {
            try {
              source.currentTime = targetTime;
            } catch {
              // ignore
            }
          }

          if (source.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
            source.addEventListener(
              "seeked",
              () => {
                if (isActive) scheduleNextFrame();
              },
              { once: true },
            );
            traceCutoutEvent(
              "source",
              `Video element for '${layer.clipId}' buffering frame (readyState: ${source.readyState}); using latest confirmed mask`,
              {
                clipId: layer.clipId,
                readyState: source.readyState,
                matchType,
              },
            );
            for (const effect of bodyEffects) {
              const baseAssetId = `${layer.layerId}_${effect.effectId}`;
              const fallbackId = findNewestMaskForClip(baseAssetId);
              const fallbackAsset = fallbackId
                ? nativeBodyMaskAssetsById.get(fallbackId)
                : null;
              if (fallbackAsset) {
                assets.push({ ...fallbackAsset });
              }
            }
            continue;
          }
        } else if (source instanceof HTMLImageElement) {
          if (!source.complete || source.naturalWidth === 0) {
            traceCutoutEvent(
              "source",
              `Image element for '${layer.clipId}' not loaded yet`,
              { clipId: layer.clipId, sourcePath: layer.sourcePath },
              "warn",
            );
            continue;
          }
        }

        const videoWidth =
          source instanceof HTMLVideoElement
            ? source.videoWidth
            : (source as HTMLImageElement).naturalWidth;
        const videoHeight =
          source instanceof HTMLVideoElement
            ? source.videoHeight
            : (source as HTMLImageElement).naturalHeight;

        traceCutoutEvent(
          "source",
          `Source element ready for '${layer.clipId}' (${videoWidth}x${videoHeight}, match: ${matchType})`,
          {
            clipId: layer.clipId,
            mediaId: layer.mediaId,
            width: videoWidth,
            height: videoHeight,
            matchType,
          },
        );

        const width = Math.max(1, Math.floor(videoWidth || layer.width));
        const height = Math.max(1, Math.floor(videoHeight || layer.height));

        for (const effect of bodyEffects) {
          const renderer = (effect.renderer || effect.effectId)
            .replace(/^fx-/, "")
            .replace(/-/g, "_")
            .toLowerCase();
          const maskKey = makeBodyMaskCacheKey({
            clipId: layer.clipId,
            effectId: effect.effectId,
            renderer,
            time: layer.sourceTime,
            width,
            height,
          });
          const baseAssetId = `${layer.layerId}_${effect.effectId}`;
          const assetId = `${baseAssetId}:${maskKey}`;
          const cachedAsset = nativeBodyMaskAssetsById.get(assetId);
          if (cachedAsset) {
            traceCutoutEvent("segment", `Mask cache HIT for '${assetId}'`, {
              assetId,
              width: cachedAsset.width,
              height: cachedAsset.height,
            });
            touchGlobalMask(assetId, baseAssetId, extractMaskTime(assetId));
            assets.push({ ...cachedAsset, rgba: undefined });
            continue;
          }

          let pending = nativeBodyMaskInFlight.get(assetId);
          if (!pending) {
            traceCutoutEvent(
              "segment",
              `Dispatching AI segmentation for '${assetId}' at time ${layer.sourceTime.toFixed(2)}s`,
              {
                assetId,
                clipId: layer.clipId,
                width,
                height,
                time: layer.sourceTime,
              },
            );
            pending = segmentBodyMask(source, {
              clipId: layer.clipId,
              effectId: effect.effectId,
              renderer,
              time: layer.sourceTime,
              width,
              height,
            })
              .then(async (mask) => {
                if (!mask) {
                  traceCutoutEvent(
                    "segment",
                    `Segmentation returned null mask for '${assetId}'`,
                    { assetId },
                    "warn",
                  );
                  return null;
                }
                // Compute subject pixel coverage
                let nonZeroAlpha = 0;
                const data = mask.data;
                const step = Math.max(4, Math.floor(data.length / 10000) * 4);
                let sampled = 0;
                for (let i = 3; i < data.length; i += step) {
                  sampled++;
                  if (data[i] > 32) nonZeroAlpha++;
                }
                const coveragePercent =
                  sampled > 0
                    ? ((nonZeroAlpha / sampled) * 100).toFixed(1)
                    : "0.0";
                traceCutoutEvent(
                  "segment",
                  `Segmentation completed: ${mask.width}x${mask.height} (coverage: ${coveragePercent}%)`,
                  {
                    assetId,
                    width: mask.width,
                    height: mask.height,
                    coveragePercent: Number(coveragePercent),
                  },
                );

                const nativeAsset: NativeRasterLayerSnapshot & {
                  rgba: Uint8ClampedArray | number[];
                } = {
                  assetId,
                  rgba: mask.data,
                  width: mask.width,
                  height: mask.height,
                  x: 0,
                  y: 0,
                  rotation: 0,
                  opacity: 0,
                  zIndex: -2147483648,
                  blendMode: "normal",
                  isMask: true,
                };
                const bridgeStart = performance.now();
                await ensureNativeBodyMaskAssetRegistered(
                  baseAssetId,
                  nativeAsset,
                );
                traceCutoutEvent(
                  "bridge",
                  `Registered mask asset '${assetId}' (${(nativeAsset.rgba.length / 1024).toFixed(1)} KB) in ${(performance.now() - bridgeStart).toFixed(1)}ms`,
                  {
                    assetId,
                    bytes: nativeAsset.rgba.length,
                  },
                );
                return nativeAsset;
              })
              .catch((err) => {
                traceCutoutEvent(
                  "segment",
                  `Segmentation error for '${assetId}': ${err instanceof Error ? err.message : String(err)}`,
                  {
                    assetId,
                    error: String(err),
                  },
                  "error",
                );
                return null;
              })
              .finally(() => {
                nativeBodyMaskInFlight.delete(assetId);
              });
            nativeBodyMaskInFlight.set(assetId, pending);
            void pending.then(() => {
              // Audit finding 3 fix: use scheduleNextFrame() instead of a raw
              // window.requestAnimationFrame call. The raw call bypassed the
              // frameScheduled guard (risking a concurrent render loop), skipped
              // setting rafId (so unmount cleanup couldn't cancel it), and left
              // frameScheduled in an inconsistent state for the rest of the loop's life.
              if (
                isActive &&
                renderStateRef.current.clock.state !== "playing"
              ) {
                scheduleNextFrame();
              }
            });
          }

          // Fallback during playback or seeking: reuse newest confirmed mask for THIS clip
          const fallbackId = findNewestMaskForClip(baseAssetId);
          const fallbackAsset = fallbackId
            ? nativeBodyMaskAssetsById.get(fallbackId)
            : null;
          if (fallbackAsset) {
            assets.push({ ...fallbackAsset });
          }
        }
      }
      return assets;
    };

    const reRegisterTextAssetsForRequest = async (
      request: NativeFrameRequest,
    ): Promise<boolean> => {
      const references = request.project.rasterLayers ?? [];
      if (references.length === 0) return false;
      const bridgeReferences = references.filter(
        (reference) =>
          reference.isText ||
          reference.assetId.startsWith("native-text:") ||
          reference.assetId.startsWith("native-background:") ||
          reference.assetId.startsWith("native-image:") ||
          reference.assetId.startsWith("native-sticker:") ||
          reference.assetId.startsWith("native-drawing:") ||
          reference.assetId.startsWith("native-smart-overlay:"),
      );
      if (bridgeReferences.length === 0) return false;
      return nativeRasterBridge.reregister(bridgeReferences);
    };

    const ensureNativeRequestFonts = async (
      request: NativeFrameRequest,
    ): Promise<void> => {
      const fontIds = (request.project.textLayers ?? []).map(
        (layer) => layer.fontId,
      );
      if (fontIds.length === 0) return;
      try {
        await ensureNativeFontsRegistered(fontIds);
      } catch (error) {
        console.error("[native-preview] font-registration-failed", {
          fontIds,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    };

    const nativePreviewScheduler = new NativePreviewFrameScheduler({
      maxCacheEntries: 12,
      maxInFlight: 1,
      load: async (rawRequest, signal) => {
        if (signal?.aborted) {
          throw new DOMException(
            "Native preview request cancelled",
            "AbortError",
          );
        }
        const request = clampReadbackRequest(rawRequest);
        // Spans are created at dispatch time (before requestVisible) so that
        // cache hits — which bypass load() entirely — are also recorded.
        // The load() function only handles the actual FFmpeg/GPU readback.
        const render = async () => {
          const readbackStartedAt = performance.now();
          // Look up the span that was registered before requestVisible() was called.
          const requestKey = getNativeFrameRequestKey(request);
          const frontendSpan = nativeFrontendPerfSpans.get(requestKey);
          frontendSpan?.markIpcStarted();
          if (
            !hasRecordedFirstFrameRequest &&
            (window as any).__clypraProjectOpenRequestedWallMs
          ) {
            hasRecordedFirstFrameRequest = true;
            performance.mark("clypra:first_frame_requested");
            void recordColdStartSpan(
              "s2_first_frame_requested",
              Math.round(performance.now() * 1000),
              0,
              0,
              false,
              true,
              "preview",
            );
          }
          const flowId = nextFlowId();
          const frameSpan = dspan(
            "preview",
            "preview.frame.total",
            { frame: request.frameTime.frameIndex },
            flowId,
          );
          const { compareWipeEnabled: wipeOn, compareWipePosition: wipePos } =
            useUIStore.getState();
          const enrichedRequest: NativeFrameRequest = wipeOn
            ? { ...request, compareWipeX: wipePos }
            : request;
          try {
            const res = await renderNativeFrame(
              flowId > 0
                ? { ...enrichedRequest, devlogFlow: flowId }
                : enrichedRequest,
            );
            if (
              !hasRecordedFirstFrameReceived &&
              (window as any).__clypraProjectOpenRequestedWallMs
            ) {
              hasRecordedFirstFrameReceived = true;
              performance.mark("clypra:first_frame_received");
              void recordColdStartSpan(
                "s2_first_frame_received",
                Math.round(performance.now() * 1000),
                0,
                0,
                false,
                true,
                "preview",
              );
            }
            return res;
          } finally {
            frameSpan.end();
            frontendSpan?.markIpcFinished();
            adaptiveReadbackPolicy.recordReadback(
              performance.now() - readbackStartedAt,
            );
          }
        };
        let rgba: ArrayBuffer;
        try {
          await ensureNativeRequestFonts(request);
          rgba = await render();
        } catch (error) {
          if (!(await reRegisterTextAssetsForRequest(request))) throw error;
          rgba = await render();
        }
        if (
          !isRenderableNativePreviewFrame(
            rgba,
            request.outputWidth,
            request.outputHeight,
          )
        ) {
          throw new Error("Native preview returned an invalid frame payload");
        }

        // UNCH sentinel: Rust confirmed the frame is identical to the last
        // delivered one.  Return the currently displayed frame directly so the
        // canvas paint is skipped (drawNativeFrameToCanvas only repaints when
        // the frame reference changes — see the render loop guard).
        // The scheduler will cache the existing frame under the new requestKey
        // as a warm-up for the next identical tick, which is safe and efficient.
        if (isUnchangedFramePayload(rgba)) {
          const existing = nativeDisplayedFrameRef.current;
          if (existing) {
            return existing;
          }
          // Should not happen in practice (UNCH requires a prior delivery), but
          // treat as a miss so the next RAF tick triggers a full render.
          throw new Error(
            "Native preview returned UNCH but no frame has been displayed yet",
          );
        }

        return {
          rgba,
          width: request.outputWidth,
          height: request.outputHeight,
        };
      },
    });

    // Deliberately off by default. This is enabled only for the live Phase 2b
    // benchmark so the invoke bridge remains the unconditional rollback path.
    const previewPushBridgeEnabled =
      import.meta.env.VITE_CLYPRA_PREVIEW_PUSH_BRIDGE === "1";
    let pushBridgeReady = false;
    let pushBridgeOpening: Promise<void> | null = null;
    let pushBridgeFailed = false;
    const playbackPushBridge = previewPushBridgeEnabled
      ? new PlaybackPushBridge({
          paint: (packet) => {
            const requestKey = pushRequestKeysByFrameId.get(
              Number(packet.frameId),
            );
            if (requestKey) {
              nativeFrontendPerfSpans.get(requestKey)?.markIpcFinished();
              nativeDisplayedFrameRequestKeyRef.current = requestKey;
              pushTimingsByRequestKey.set(requestKey, {
                receivedAtMs: performance.now(),
                t8EpochUs: packet.t8EpochUs,
              });
            }
            nativeDisplayedFrameRef.current = {
              rgba: packet.pixels.slice().buffer,
              width: packet.width,
              height: packet.height,
            };
            forceRenderNeeded = true;
            wakeNativeRenderLoopRef.current?.();
          },
          reportWatermark: (watermark) => {
            void acknowledgeNativePlaybackPushFrame(
              watermark.generation,
              watermark.consumedDeliverySeq,
            ).catch(() => undefined);
          },
          onReceiverIdle: () => {
            nativePerfCollector.recordPushBridgeReceiverIdle();
            console.debug("[native-preview] push-receiver-idle");
          },
        })
      : null;

    const ensurePlaybackPushBridge = async (generation: bigint) => {
      if (!playbackPushBridge || pushBridgeFailed) return false;
      playbackPushBridge.beginGeneration(generation);
      if (pushBridgeReady) return true;
      if (!pushBridgeOpening) {
        pushBridgeOpening = openNativePlaybackPushStream(
          generation,
          (packet) => {
            if (playbackPushBridge.receive(packet)) {
              nativePerfCollector.recordPushBridgeFrame();
            } else {
              nativePerfCollector.recordPushBridgeRejectedGeneration();
            }
          },
        )
          .then(() => {
            pushBridgeReady = true;
          })
          .catch((error) => {
            pushBridgeFailed = true;
            console.warn("[native-preview] push-stream-open-failed", error);
          })
          .finally(() => {
            pushBridgeOpening = null;
          });
      }
      await pushBridgeOpening;
      return pushBridgeReady;
    };

    const unsubscribeSeekIntent = seekController?.subscribe((intent) => {
      latestSeekIntent = intent;
      resetSmoothPlaybackTracking();
      visibleRequestGeneration = Math.max(
        visibleRequestGeneration,
        intent.generation,
      );
      nativePreviewScheduler.setVisibleGeneration(intent.generation);
      lastNativePlaybackRequestKey = "";
      const shouldInvalidateNativeWork = shouldInvalidateNativeScrubDemand(
        previousNativeCancellationIntent,
        intent,
      );
      previousNativeCancellationIntent = {
        time: intent.time,
        isScrubbing: intent.isScrubbing,
      };
      if (shouldInvalidateNativeWork) {
        void cancelNativePreviewRequests(intent.generation).catch(
          () => undefined,
        );
      }
      forceRenderNeeded = true;
      wakeNativeRenderLoopRef.current?.();
    });

    const presentNativeSurfaceFrame = async (
      request: NativeFrameRequest,
      isPlaying: boolean,
    ) => {
      const startedAt = performance.now();
      const { compareWipeEnabled: wipeOn, compareWipePosition: wipePos } =
        useUIStore.getState();
      const enrichedRequest: NativeFrameRequest = wipeOn
        ? { ...request, compareWipeX: wipePos }
        : request;
      const present = () => presentNativeFrame(enrichedRequest);
      try {
        await ensureNativeRequestFonts(enrichedRequest);
        // The native surface is process-global and its window can be hidden or
        // reconfigured by the lifecycle effect. Keep presentation in the same
        // operation lane as hide/resize so a stale cleanup cannot hide the
        // surface immediately after this frame is submitted.
        const result = await presentOnNativeSurface(project.id, present);
        useTimelineCacheStore
          .getState()
          .recordFrameStatus(
            request.frameTime.frameIndex / (project.frameRate ?? 30),
            Boolean(result?.dropped),
          );
        onFramePresentedOrPainted(
          isPlaying,
          project.frameRate ?? 30,
          request.frameTime.frameIndex,
        );
        return result;
      } catch (error) {
        if (!(await reRegisterTextAssetsForRequest(request))) throw error;
        const result = await presentOnNativeSurface(project.id, present);
        useTimelineCacheStore
          .getState()
          .recordFrameStatus(
            request.frameTime.frameIndex / (project.frameRate ?? 30),
            Boolean(result?.dropped),
          );
        onFramePresentedOrPainted(
          isPlaying,
          project.frameRate ?? 30,
          request.frameTime.frameIndex,
        );
        return result;
      } finally {
        traceSlowPlaybackStage("native-present", startedAt, {
          frameIndex: request.frameTime.frameIndex,
          textLayerCount: request.project.textLayers?.length ?? 0,
          mode: request.mode,
        });
      }
    };

    const nativePlaybackSnapshotKeyFor = buildNativePlaybackRenderGraphKey;

    const ensureNativePlaybackRenderSnapshot = (
      request: NativeFrameRequest,
    ): void => {
      const key = nativePlaybackSnapshotKeyFor(request);
      if (
        nativePlaybackRenderSnapshotKey === key ||
        nativePlaybackRenderSnapshotInFlightKey === key
      ) {
        return;
      }
      if (nativePlaybackRenderSnapshotInFlight !== null) {
        // Configuration is also latest-value work. A text asset can become
        // available while the previous graph is still being installed; keep
        // only the newest snapshot and avoid concurrent Rust session swaps.
        nativePlaybackRenderSnapshotPending = { key, request };
        return;
      }
      nativePlaybackRenderSnapshotInFlightKey = key;
      nativePlaybackRenderFailed = false;

      // Option 4: Zero-stutter timeline mutations under active playback.
      // If a persistent playback session is already established, update the existing
      // session dynamically instead of tearing down the worker and wiping lookahead.
      const isLiveUpdate = nativePlaybackRenderSnapshotKey !== "";
      const updatePromise = isLiveUpdate
        ? updateNativePlaybackRender(request)
        : configureNativePlaybackRender(request);

      nativePlaybackRenderSnapshotInFlight = updatePromise
        .then(() => {
          nativePlaybackRenderSnapshotKey = key;
          nativePlaybackRenderFailed = false;
          void emitNativeDiagnostic({
            marker: "persistent-render-session-succeeded",
            key,
          });
        })
        .catch((error) => {
          if (isLiveUpdate) {
            // If dynamic update encountered an unrecoverable mismatch, gracefully fall back to configure
            return configureNativePlaybackRender(request).then(() => {
              nativePlaybackRenderSnapshotKey = key;
              nativePlaybackRenderFailed = false;
              void emitNativeDiagnostic({
                marker: "persistent-render-session-succeeded-fallback",
                key,
              });
            });
          }
          nativePlaybackRenderFailed = true;
          void emitNativeDiagnostic({
            marker: "persistent-render-session-failed",
            key,
            error: error instanceof Error ? error.message : String(error),
          });
          console.warn("[native-preview] persistent-render-session-failed", {
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          nativePlaybackRenderSnapshotInFlight = null;
          nativePlaybackRenderSnapshotInFlightKey = "";
          forceRenderNeeded = true;
          const pending = nativePlaybackRenderSnapshotPending;
          nativePlaybackRenderSnapshotPending = null;
          if (pending && isActive) {
            ensureNativePlaybackRenderSnapshot(pending.request);
          }
          // Task 2: Prime lookahead after snapshot settles while paused so
          // frames are decoded before the user presses play.
          if (isActive && renderStateRef.current.clock.state !== "playing") {
            const currentFrame = getFrameIndexAtTime(
              renderStateRef.current.clock.time,
              renderStateRef.current.clock.frameRate,
            );
            primeNativeLookahead(
              currentFrame,
              LOOKAHEAD_PRIME_FRAMES,
              "paused-settle",
            );
          }
        });
    };

    const nativeTextDebugSummary = (request: NativeFrameRequest) =>
      (request.project.textLayers ?? []).map((layer) => ({
        text: layer.text.slice(0, 80),
        fontId: layer.fontId,
        fontWeight: layer.fontWeight,
        fontStyle: layer.fontStyle,
        effectId: layer.effect?.effectId,
        effectVersion: layer.effect?.effectVersion,
      }));

    /**
     * Text has a distinct first-use cost: browser font loading, effect
     * rasterization, and (when needed) native font registration. Warm only
     * that path several seconds before a text boundary so it never competes
     * with the first visible text frame.
     */
    const prefetchUpcomingNativeText = (currentFrame: number): void => {
      const state = renderStateRef.current;
      const project = state.project;
      if (!project || !isTauriRuntime()) {
        return;
      }

      const frameRate = Math.max(1, project.frameRate ?? 30);
      const currentTime = getFrameStartTime(
        currentFrame / frameRate,
        frameRate,
      );
      const durationFrames = Math.max(
        1,
        Math.ceil(state.clock.duration * frameRate),
      );
      const horizonTime = currentTime + 8;
      const assetMap = new Map(state.mediaAssets.map((a) => [a.id, a]));
      const isRasterClip = (clip: (typeof state.clips)[number]) => {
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
        nativeTextPrefetchCompleted.has(key) ||
        nativeTextPrefetchInFlight.has(key)
      ) {
        return;
      }
      const previousFailureAt = nativeTextPrefetchFailedAt.get(key) ?? 0;
      if (performance.now() - previousFailureAt < 1000) return;

      const task = (async () => {
        const time = getFrameStartTime(targetFrame / frameRate, frameRate);
        const scene = evaluateTimelineSceneCached(
          time,
          state.clips,
          state.tracks,
          state.mediaAssets,
          project,
          state.epoch,
          state.transitions,
          state.sceneVersions,
        );
        const textLayers = scene.visualLayers.filter(
          (layer) => layer.layerType === "text",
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

        const current = renderStateRef.current;
        if (
          !isActive ||
          current.project?.id !== project.id ||
          current.epoch !== state.epoch
        ) {
          return;
        }
        nativeTextPrefetchCompleted.add(key);
        while (nativeTextPrefetchCompleted.size > 128) {
          const oldestKey = nativeTextPrefetchCompleted.values().next().value;
          if (oldestKey === undefined) break;
          nativeTextPrefetchCompleted.delete(oldestKey);
        }
        nativeTextPrefetchFailedAt.delete(key);
      })()
        .catch((error) => {
          nativeTextPrefetchFailedAt.set(key, performance.now());
          console.error("[native-preview] text-prefetch-failed", {
            frameIndex: targetFrame,
            revision,
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          nativeTextPrefetchInFlight.delete(key);
        });

      nativeTextPrefetchInFlight.set(key, task);
    };

    /**
     * Cross-clip lookahead pre-seeding:
     * When active playback approaches an upcoming video clip boundary (within 1.5 seconds),
     * evaluate the upcoming clip's initial frame and submit a low-priority background
     * prefetch via queueNativeFrame. This warms the stream decoder actor, primes its forward
     * cache, and deposits the opening frame into NativePreviewFrameQueue so crossing the
     * clip transition hits the cache at ~100% instead of dropping to 0%.
     */
    const prefetchUpcomingNativeVideo = (currentFrame: number): void => {
      const state = renderStateRef.current;
      const project = state.project;
      if (!project || !isTauriRuntime() || state.clock.state !== "playing") {
        return;
      }

      const frameRate = Math.max(1, project.frameRate ?? 30);
      const currentTime = getFrameStartTime(
        currentFrame / frameRate,
        frameRate,
      );
      const horizonTime = currentTime + 1.5;
      const assetMap = new Map(state.mediaAssets.map((a) => [a.id, a]));
      const isVideoClip = (clip: (typeof state.clips)[number]) => {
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
          project,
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
          (window as any).__CLYPRA_ENABLE_TEST_EFFECT_OVERLAY__
            ? [
                buildTestEffectLayer(
                  targetFrame,
                  frameRate,
                  (window as any).__CLYPRA_TEST_EFFECT_FIXTURE_PATH__,
                ),
              ]
            : undefined;
        const prefetchRequest = buildNativeFrameRequest(
          scene,
          revision,
          targetFrame,
          frameRate,
          baseRenderTarget.width,
          baseRenderTarget.height,
          [],
          {
            mode: "prefetch",
            generation: visibleRequestGeneration,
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
          nativeVideoPrefetchCompleted.has(key) ||
          nativeVideoPrefetchInFlight.has(key)
        ) {
          return;
        }
        const previousFailureAt = nativeVideoPrefetchFailedAt.get(key) ?? 0;
        if (performance.now() - previousFailureAt < 1000) return;

        await queueNativeFrame(prefetchRequest);

        const current = renderStateRef.current;
        if (
          !isActive ||
          current.project?.id !== project.id ||
          current.epoch !== state.epoch
        ) {
          return;
        }
        nativeVideoPrefetchCompleted.add(key);
        while (nativeVideoPrefetchCompleted.size > 64) {
          const oldestKey = nativeVideoPrefetchCompleted.values().next().value;
          if (oldestKey === undefined) break;
          nativeVideoPrefetchCompleted.delete(oldestKey);
        }
        nativeVideoPrefetchFailedAt.delete(key);
      })()
        .catch((error) => {
          nativeVideoPrefetchFailedAt.set(key, performance.now());
          console.warn("[native-preview] video-prefetch-failed", {
            frameIndex: targetFrame,
            clipId: upcomingVideoClip.id,
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          nativeVideoPrefetchInFlight.delete(key);
        });

      nativeVideoPrefetchInFlight.set(key, task);
    };

    // Matches PrefetchPolicy::playback_window=200ms at 30fps.
    const LOOKAHEAD_PRIME_FRAMES = 6;
    // Keep the frontend primer from fan-out submitting excessive decode
    // requests at once. Priming 6 frames ensures full initial lookahead depth.
    const MAX_CONCURRENT_LOOKAHEAD_PRIME_REQUESTS = 6;

    /**
     * Cold-start lookahead primer (Bug 13 fix).
     *
     * Fires queueNativeFrame for `frameCount` frames starting at `currentFrame`
     * while the clock is still paused so the Rust WorkPlanner has decoded frames
     * ready before the first play demand arrives.
     *
     * MUST live inside the useEffect closure to share closure-local variables:
     * nativePlaybackRenderSnapshotKey, nativeVideoPrefetchCompleted,
     * nativeVideoPrefetchInFlight, nativeVideoPrefetchFailedAt, visibleRequestGeneration.
     */
    const primeNativeLookahead = (
      currentFrame: number,
      frameCount: number,
      primeTriggeredBy: string,
    ): void => {
      if (!isTauriRuntime() || !isActive) return;
      if (nativePlaybackRenderSnapshotKey === "") return;
      const state = renderStateRef.current;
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
          project,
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
          { mode: "prefetch", generation: visibleRequestGeneration },
        );
        if (
          !primePrefetchRequest ||
          primePrefetchRequest.project.videoLayers.length === 0
        ) {
          continue;
        }

        const cacheKey = `${revision}:video:prime:${frameIdx}:${getNativeFrameRequestKey(primePrefetchRequest)}`;
        if (
          nativeVideoPrefetchCompleted.has(cacheKey) ||
          nativeVideoPrefetchInFlight.has(cacheKey)
        ) {
          continue;
        }

        const task = queueNativeFrame(primePrefetchRequest)
          .then(() => {
            const current = renderStateRef.current;
            if (
              !isActive ||
              current.project?.id !== project.id ||
              current.epoch !== state.epoch
            ) {
              return;
            }
            nativeVideoPrefetchCompleted.add(cacheKey);
            while (nativeVideoPrefetchCompleted.size > 64) {
              const oldest = nativeVideoPrefetchCompleted.values().next().value;
              if (oldest === undefined) break;
              nativeVideoPrefetchCompleted.delete(oldest);
            }
            nativeVideoPrefetchFailedAt.delete(cacheKey);
          })
          .catch((error) => {
            nativeVideoPrefetchFailedAt.set(cacheKey, performance.now());
            console.warn("[native-preview] lookahead-prime-failed", {
              frameIndex: frameIdx,
              primeTriggeredBy,
              error: error instanceof Error ? error.message : String(error),
            });
          })
          .finally(() => {
            nativeVideoPrefetchInFlight.delete(cacheKey);
          });
        nativeVideoPrefetchInFlight.set(cacheKey, task);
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
        const current = renderStateRef.current;
        if (!current.project) return;
        const currentFrame = getFrameIndexAtTime(
          current.clock.time,
          current.clock.frameRate,
        );
        prefetchUpcomingNativeText(currentFrame);
        prefetchUpcomingNativeVideo(currentFrame);
      }, 100);
    };

    const scheduleNextFrame = () => {
      if (!isActive || frameScheduled) return;
      frameScheduled = true;
      rafId = requestAnimationFrame(() => {
        frameScheduled = false;
        void renderLoop();
      });
    };
    wakeNativeRenderLoopRef.current = scheduleNextFrame;
    // Publish to the module-level registry so external callers (TopBar, modals)
    // can force a canvas repaint after hiding the native surface.
    _globalPreviewWakeFn = scheduleNextFrame;
    // Register with previewRepaintCoordinator so external callers (TopBar, modals, overlays)
    // can force a canvas repaint after hiding the native surface.
    const unregisterRepaintHandler = registerPreviewRepaintHandler(() => {
      forceRenderNeeded = true;
      scheduleNextFrame();
    });
    // Also register the wake function so overlay components can call
    // wakeNativeProgramPreviewRenderLoop() via the coordinator without
    // importing from this component directly.
    const unregisterWakeHandler = registerPreviewWakeHandler(scheduleNextFrame);

    // Transform feedback is an ephemeral render concern. Keep it outside
    // renderStateRef and Zustand so a pointer drag cannot invalidate every
    // editor subscriber. The active geometry is merged into a private clip
    // snapshot only at the native scene boundary below.
    const transformController = getTransformController();
    const dragPreviewState = createDragPreviewSessionState();

    const getRenderClips = (
      baseClips: Clip[],
    ): {
      clips: Clip[];
      previewRevision: number;
    } => resolveDragPreviewRenderClips(dragPreviewState, baseClips);

    const submitTransformOnlyDragFrame = (): boolean => {
      const currentState = renderStateRef.current;
      const baseStateChanged =
        currentState.clips !== lastRenderedClips ||
        currentState.tracks !== lastRenderedTracks ||
        currentState.transitions !== lastRenderedTransitions ||
        currentState.project !== lastRenderedProject;
      if (baseStateChanged) {
        // A text edit or another timeline mutation may change the raster asset
        // while the pointer is still down. Let the normal scene/raster path
        // catch up once, then reset forceFullRender once lastNativeFrameRequest
        // reflects the updated frame so the gesture returns to the fast path.
        dragPreviewState.forceFullRender = true;
      }
      if (
        renderStateRef.current.clock.state === "playing" ||
        dragPreviewState.forceFullRender ||
        dragPreviewState.pendingCommit ||
        !dragPreviewState.clipId ||
        !dragPreviewState.geometry ||
        !dragPreviewState.startGeometry ||
        !lastNativeFrameRequest ||
        nativePlaybackRenderSnapshotKey === "" ||
        nativePlaybackRenderSnapshotInFlight !== null ||
        nativePlaybackRenderFailed ||
        nativePlaybackInFlight !== null ||
        pendingPausedNativeDemand !== null
      ) {
        return false;
      }

      const baseRequest = lastNativeFrameRequest;
      const clipId = dragPreviewState.clipId;
      const baseline = dragPreviewState.startGeometry;
      const geometry = dragPreviewState.geometry;
      if (!baseRequest || !clipId || !baseline || !geometry) return false;

      const dragPreviewScale =
        currentState.displayWidth && currentState.canvasWidth
          ? currentState.displayWidth / currentState.canvasWidth
          : currentState.scale || 1;
      const request = buildDragPreviewRequest(
        baseRequest,
        clipId,
        baseline,
        geometry,
        `${baseRequest.requestId}:drag:${dragPreviewState.sessionId}:${dragPreviewState.revision}`,
        visibleRequestGeneration,
        {
          activeGuides: transformController.getActiveGuides(),
          guidePixelReady: nativeEditorOverlayManager.isGuidePixelReady(),
          previewScale: dragPreviewScale,
        },
      );
      if (!request) return false;

      queueNativeDragTransformDemand(request);
      forceRenderNeeded = false;
      return true;
    };

    // Task 3: Track whether the previous RAF was in play state so we can detect the
    // first RAF after a pause→play transition and prime the lookahead buffer eagerly.
    let wasPlayingInLastFrame = false;

    const renderLoop = async () => {
      if (!isActive || renderInFlight) return;
      const wasRenderInFlightAtStart = renderInFlight; // false at this point — guard passed
      renderInFlight = true;
      const renderStartedAt = performance.now();
      let traceFrameIndex = -1;
      let traceTextLayerCount = 0;

      try {
        const state = renderStateRef.current;
        const timeToRender = state.clock.time;
        const playbackState = state.clock.state;
        const isPlaying = playbackState === "playing";
        // Task 3: Detect first RAF after transition to playing.
        const wasPlaying = wasPlayingInLastFrame;
        const justStartedPlaying = isPlaying && !wasPlayingInLastFrame;
        const justStoppedPlaying = !isPlaying && wasPlaying;
        wasPlayingInLastFrame = isPlaying;
        if (justStartedPlaying) {
          nativePlaybackWatchdog.beginPlayback(performance.now());
          lastNativePlaybackRequestKey = "";
        } else if (justStoppedPlaying) {
          nativePlaybackWatchdog.endPlayback();
        }
        const frameRate = state.project?.frameRate ?? 30;
        const frameIndex = getFrameIndexAtTime(timeToRender, frameRate);
        const watchdogIncident = nativePlaybackWatchdog.check(
          isPlaying,
          performance.now(),
          frameIndex,
        );
        if (watchdogIncident) {
          tracePlayback("native-playback-watchdog", { ...watchdogIncident });
          void emitNativeDiagnostic({ ...watchdogIncident }).catch(
            () => undefined,
          );
        }
        if (playbackState !== lastTracedPlaybackState) {
          lastTracedPlaybackState = playbackState;
          // tracePlayback("playback-state", {
          //   projectId: state.project?.id ?? null,
          //   sessionId: capturedSession.sessionId,
          //   playbackState,
          //   time: Number(timeToRender.toFixed(3)),
          //   frameIndex,
          //   nativeClockReady: state.clock.hasNativeClockPosition,
          //   surfaceReady: nativeSurfaceReadyRef.current,
          //   surfacePresenting: nativeSurfaceShown,
          //   renderInFlight,
          // });
        }
        traceFrameIndex = frameIndex;
        // A paused transform drag only changes compositor geometry. Once the
        // persistent native graph is ready, bypass scene evaluation, raster
        // preparation, and full-frame presentation entirely.
        if (!isPlaying && submitTransformOnlyDragFrame()) {
          return;
        }
        const frameStartTime = getFrameStartTime(timeToRender, frameRate);
        const qualificationState = previewQualificationController.getState();
        const nativeRevisionForTarget = `${state.project?.id ?? "unknown-project"}:${state.epoch}`;
        const nativeSurfaceCanOwnPlayback =
          nativeSurfaceReadyRef.current &&
          nativeSurfaceGeometrySettledRef.current &&
          nativeContinuousBlockedRevision !== nativeRevisionForTarget;
        const isScrubbing = Boolean(latestSeekIntent?.isScrubbing);
        const isSettling = Boolean(latestSeekIntent?.isSettling);
        const isInteracting = (!isPlaying && clock.isSeeking) || isScrubbing;
        const baseRenderTarget = getNativeRenderTarget(
          state,
          isInteracting && !isSettling,
        );
        const webViewTargetRequired =
          qualificationState.path === "webview" || !nativeSurfaceCanOwnPlayback;
        const renderTarget = webViewTargetRequired
          ? capWebViewRenderTarget(
              baseRenderTarget,
              adaptiveReadbackPolicy.maxDimension,
            )
          : baseRenderTarget;

        // Dual-lane preview:
        // Lane 1: Low-resolution proxy scrub lane (capped <= 480px, proxy/quarter quality)
        // Lane 2: Full-resolution settled lane (full quality, full dimensions)
        let effectiveRenderTarget = renderTarget;
        const isCoarseSeek = Boolean(
          latestSeekIntent?.allowKeyframeApprox && !isSettling,
        );
        if (isScrubbing || isCoarseSeek) {
          const maxScrubDim = 480;
          const scrubScale = Math.min(
            1,
            maxScrubDim / Math.max(renderTarget.width, renderTarget.height),
          );
          effectiveRenderTarget = {
            width: Math.max(1, Math.round(renderTarget.width * scrubScale)),
            height: Math.max(1, Math.round(renderTarget.height * scrubScale)),
            quality: (latestSeekIntent?.quality === "proxy"
              ? "proxy"
              : "quarter") as NativeFrameRequest["quality"],
          };
        } else if (isSettling) {
          effectiveRenderTarget = {
            ...renderTarget,
            quality: "full" as NativeFrameRequest["quality"],
          };
        }

        const requestIntent = latestSeekIntent
          ? {
              generation: latestSeekIntent.generation,
              mode:
                isPlaying && latestSeekIntent.mode !== "scrub"
                  ? ("playback" as const)
                  : latestSeekIntent.mode,
              quality:
                isScrubbing || isCoarseSeek
                  ? effectiveRenderTarget.quality
                  : isSettling
                    ? ("full" as const)
                    : isPlaying
                      ? effectiveRenderTarget.quality
                      : latestSeekIntent.quality !== "full"
                        ? latestSeekIntent.quality
                        : effectiveRenderTarget.quality,
              velocityPxPerSecond: latestSeekIntent.velocityPxPerSecond,
              requestedAtMs: latestSeekIntent.issuedAtMs,
              isScrubbing: latestSeekIntent.isScrubbing,
              allowKeyframeApprox: isSettling
                ? false
                : (latestSeekIntent.allowKeyframeApprox ??
                  (isScrubbing || isCoarseSeek)),
            }
          : isPlaying
            ? {
                mode: "playback" as const,
                quality: effectiveRenderTarget.quality,
              }
            : isInteracting
              ? {
                  mode: "seek" as const,
                  quality: effectiveRenderTarget.quality,
                  isScrubbing: true,
                  allowKeyframeApprox: true,
                }
              : { quality: effectiveRenderTarget.quality };

        const timeChanged = frameIndex !== lastRenderedFrameIndex;
        const epochChanged = state.epoch !== lastRenderedEpoch;
        const transportChanged =
          transportRevision !== lastRenderedTransportRevision;
        const isFirstFrame = lastRenderedFrameIndex === -1;

        // Hoist all change-detection variables to before the heavy
        // async rasterization and IPC calls. If nothing could have changed visually
        // since the last rendered frame, exit immediately — cutting per-RAF CPU cost
        // to near-zero during steady paused sessions or locked-off playback.
        const clipsChanged = state.clips !== lastRenderedClips;
        const tracksChanged = state.tracks !== lastRenderedTracks;
        const transitionsChanged =
          state.transitions !== lastRenderedTransitions;
        const projectChanged = state.project !== lastRenderedProject;
        if (
          !isFirstFrame &&
          (clipsChanged ||
            tracksChanged ||
            transitionsChanged ||
            projectChanged)
        ) {
          activeTimelineEditStartedAt = performance.now();
        }

        const mediaReadyRevision =
          capturedSession.getPreviewMediaReadyRevision();
        const mediaReadyChanged =
          mediaReadyRevision !== lastRenderedMediaReadyRevision;

        const needsInitialFrame =
          !isPlaying && nativeDisplayedFrameRef.current === null;

        const zoomChanged = state.zoom !== lastRenderedZoom;
        const rawDisplayDimensionsChanged =
          state.displayWidth !== lastRenderedDisplayWidth ||
          state.displayHeight !== lastRenderedDisplayHeight;
        const canReusePausedZoomFrame =
          zoomChanged && !isPlaying && nativeDisplayedFrameRef.current !== null;
        if (canReusePausedZoomFrame) {
          lastRenderedZoom = state.zoom;
          lastRenderedDisplayWidth = state.displayWidth;
          lastRenderedDisplayHeight = state.displayHeight;
        }
        const displayDimensionsChanged =
          rawDisplayDimensionsChanged && !canReusePausedZoomFrame;

        const mightNeedRender =
          isPlaying ||
          timeChanged ||
          epochChanged ||
          transportChanged ||
          isFirstFrame ||
          forceRenderNeeded ||
          needsInitialFrame ||
          clipsChanged ||
          tracksChanged ||
          transitionsChanged ||
          projectChanged ||
          mediaReadyChanged ||
          displayDimensionsChanged;

        if (!mightNeedRender) return;

        const { clips: renderClips, previewRevision } = getRenderClips(
          state.clips,
        );
        const dragPreviewRevisionAtStart = dragPreviewState.revision;
        const dragPreviewGeometryAtStart = dragPreviewState.geometry
          ? { ...dragPreviewState.geometry }
          : null;
        const renderSceneVersions =
          previewRevision > 0
            ? {
                ...state.sceneVersions,
                clipVersion: `${state.sceneVersions.clipVersion}:drag:${dragPreviewState.sessionId}:${previewRevision}`,
              }
            : state.sceneVersions;

        const effectiveFrameRate: 24 | 30 | 60 =
          frameRate === 24 || frameRate === 30 || frameRate === 60
            ? frameRate
            : 30;
        // Only call syncPreviewMedia when something requires it.
        // Previously this ran on every single RAF tick during playback (~60×/s),
        // driving PreviewPlaybackScheduler.reconcile() on every frame (O(n×clips)
        // per tick). During steady-state play, none of the tracked signals change
        // between consecutive frames so the call is pure waste. Gate it behind
        // needsSync so it fires only on meaningful state transitions.
        const playbackStateChanged =
          playbackState !== lastRenderedPlaybackState;
        const needsSync =
          epochChanged ||
          playbackStateChanged ||
          isFirstFrame ||
          clipsChanged ||
          tracksChanged ||
          transitionsChanged ||
          projectChanged;
        if (
          needsSync &&
          typeof capturedSession.syncPreviewMedia === "function"
        ) {
          capturedSession.syncPreviewMedia(
            renderClips,
            state.mediaAssets ?? [],
            state.tracks ?? [],
            {
              time: frameStartTime,
              state: isPlaying ? "playing" : "paused",
              speed: state.clockState?.speed ?? 1,
              muted: true,
              volume: 0,
              frameRate: effectiveFrameRate,
            },
          );
        }

        const evaluationStartedAt = performance.now();
        const scene = evaluateTimelineSceneCached(
          frameStartTime,
          renderClips,
          state.tracks,
          state.mediaAssets,
          state.project,
          state.epoch,
          state.transitions,
          renderSceneVersions,
        );
        traceTextLayerCount = scene.visualLayers.filter(
          (layer) => layer.layerType === "text",
        ).length;
        traceSlowPlaybackStage(
          "visible-scene-evaluation",
          evaluationStartedAt,
          {
            frameIndex,
            playbackState,
            textLayerCount: traceTextLayerCount,
          },
        );
        const bridgeStartedAt = performance.now();
        const nativeBridgeRasters = await nativeRasterBridge.rasterize(scene, {
          frameKey: frameIndex,
          phase: isPlaying ? "visible-playback" : "interactive-preview",
          // Cold text or sticker assets must not block the native playback clock.
          // The bridge returns the previous bitmap/native fallback and
          // publishes the prepared asset for a later frame.
          nonBlockingText:
            isPlaying ||
            Boolean(requestIntent?.isScrubbing) ||
            requestIntent?.mode === "scrub",
          nonBlockingStickers:
            isPlaying ||
            Boolean(requestIntent?.isScrubbing) ||
            requestIntent?.mode === "scrub",
          // Still images with animations (visualKeyframes) go black during
          // playback because registerNativeImageAsset is async. Use the cached
          // snapshot with updated animated transforms while registration settles.
          nonBlockingImages:
            isPlaying ||
            Boolean(requestIntent?.isScrubbing) ||
            requestIntent?.mode === "scrub",
        });
        traceSlowPlaybackStage("visible-raster-bridge", bridgeStartedAt, {
          frameIndex,
          playbackState,
          textLayerCount: traceTextLayerCount,
          rasterLayerCount: nativeBridgeRasters.length,
        });
        // Playback is a latest-frame stream. If the clock advanced while the
        // WebView was rasterizing an integration layer, abandon this work
        // before doing more raster/IPC work or presenting an obsolete frame.
        // Paused seeks remain strict and are checked by targetStillCurrent()
        // after their awaited native response below.
        const playbackTargetStillCurrent = () => {
          const current = renderStateRef.current;
          const isDragging = Boolean(dragPreviewState.clipId);
          if (
            !isDragging &&
            dragPreviewState.revision !== dragPreviewRevisionAtStart
          ) {
            return false;
          }
          if (!isPlaying) {
            return true;
          }
          if (
            current.project?.id !== state.project?.id ||
            current.epoch !== state.epoch ||
            current.clock.state !== "playing"
          ) {
            return false;
          }
          const currentFrame = getFrameIndexAtTime(
            current.clock.time,
            frameRate,
          );
          return Math.abs(currentFrame - frameIndex) <= 1;
        };
        if (!playbackTargetStillCurrent()) {
          forceRenderNeeded = true;
          return;
        }
        const bodyMaskStartedAt = performance.now();
        const nativeBodyMasks = await rasterizeNativeBodyMasks(
          scene,
          capturedSession.getPreviewVideoElements(),
        );
        traceSlowPlaybackStage("visible-body-masks", bodyMaskStartedAt, {
          frameIndex,
          bodyMaskCount: nativeBodyMasks.length,
        });
        const nativeActiveSmartClips = renderClips.filter(
          (clip): clip is SmartOverlayClip =>
            clip.kind === "smart-overlay" &&
            clip.startTime < frameStartTime + 1 / frameRate - 1e-4 &&
            frameStartTime < clip.startTime + clip.duration,
        );
        const smartOverlayStartedAt = performance.now();
        const nativeSmartOverlays =
          await nativeRasterBridge.rasterizeSmartOverlays(
            nativeActiveSmartClips,
            frameStartTime,
            effectiveRenderTarget.width,
            effectiveRenderTarget.height,
            { frameKey: frameIndex },
          );
        traceSlowPlaybackStage(
          "visible-smart-overlays",
          smartOverlayStartedAt,
          {
            frameIndex,
            smartOverlayCount: nativeSmartOverlays.length,
          },
        );
        if (!playbackTargetStillCurrent()) {
          forceRenderNeeded = true;
          return;
        }
        const currentSelectedClipIds = useUIStore.getState().selectedClipIds;
        const allClips =
          renderClips.length > 0 ? renderClips : (state.clips ?? []);
        const selectedClips =
          !isPlaying && currentSelectedClipIds.length > 0
            ? allClips.filter(
                (c) =>
                  currentSelectedClipIds.includes(c.id) &&
                  isClipActiveAtTime(c, state.clock.currentTime),
              )
            : [];
        const activeGuides = transformController.getActiveGuides();
        const overlayNeeded =
          !isPlaying &&
          (selectedClips.length > 0 ||
            pausedOverlayStateRef.current.safeOverlayVisible ||
            activeGuides !== null);
        if (overlayNeeded) {
          void nativeEditorOverlayManager.ensureGuidePixelRegistered();
        }
        const projectCanvasWidth = state.canvasWidth || 1920;
        const projectCanvasHeight = state.canvasHeight || 1080;
        const previewScale =
          state.displayWidth && state.canvasWidth
            ? state.displayWidth / state.canvasWidth
            : state.scale || 1;
        const nativeEditorOverlay = overlayNeeded
          ? await nativeEditorOverlayManager.getOrRegisterOverlay({
              canvasWidth: projectCanvasWidth,
              canvasHeight: projectCanvasHeight,
              previewScale,
              selectedClips,
              safeOverlayVisible:
                pausedOverlayStateRef.current.safeOverlayVisible,
              activeGuides,
              frameIndex,
              currentTime: state.clock.currentTime,
            })
          : null;
        if (!overlayNeeded && nativeEditorOverlayManager.hasActiveOverlay()) {
          void nativeEditorOverlayManager.cleanupLingeringAssets();
        }
        const nativeOverlaySupported =
          !overlayNeeded || nativeEditorOverlay !== null;

        if (
          nativeEditorOverlay &&
          nativeEditorOverlayManager.getLastUploadDurationMs() > 0
        ) {
          tracePlayback("native-overlay-registered", {
            assetId: nativeEditorOverlay.assetId,
            rasterizeMs: Number(
              nativeEditorOverlayManager
                .getLastRasterizeDurationMs()
                .toFixed(2),
            ),
            uploadMs: Number(
              nativeEditorOverlayManager.getLastUploadDurationMs().toFixed(2),
            ),
            frameIndex,
          });
        }

        const nativeRasterLayers = [
          ...nativeBridgeRasters,
          ...nativeBodyMasks,
          ...nativeSmartOverlays,
          ...(nativeEditorOverlay ? [nativeEditorOverlay] : []),
        ];
        const t0Eval = performance.now();
        const testEffectOverlay =
          typeof window !== "undefined" &&
          (window as any).__CLYPRA_ENABLE_TEST_EFFECT_OVERLAY__
            ? [
                buildTestEffectLayer(
                  frameIndex,
                  frameRate,
                  (window as any).__CLYPRA_TEST_EFFECT_FIXTURE_PATH__,
                ),
              ]
            : undefined;
        const rawNativeRequest = buildNativeFrameRequest(
          scene,
          `${state.project?.id ?? "unknown-project"}:${state.epoch}`,
          frameIndex,
          frameRate,
          effectiveRenderTarget.width,
          effectiveRenderTarget.height,
          nativeRasterLayers,
          {
            ...requestIntent,
            ...(testEffectOverlay ? { effectLayers: testEffectOverlay } : {}),
          },
        );
        const { compareWipeEnabled: wipeActive, compareWipePosition: wipeRatio } =
          useUIStore.getState();
        const nativeRequest =
          rawNativeRequest && wipeActive
            ? { ...rawNativeRequest, compareWipeX: wipeRatio }
            : rawNativeRequest;
        if (nativeRequest && !dragPreviewState.clipId) {
          lastNativeFrameRequest = nativeRequest;
        } else if (
          nativeRequest &&
          dragPreviewState.forceFullRender &&
          dragPreviewGeometryAtStart &&
          dragPreviewState.revision === dragPreviewRevisionAtStart
        ) {
          lastNativeFrameRequest = nativeRequest;
          dragPreviewState.startGeometry = {
            x: dragPreviewGeometryAtStart.x,
            y: dragPreviewGeometryAtStart.y,
            width: dragPreviewGeometryAtStart.width,
            height: dragPreviewGeometryAtStart.height,
            rotation: dragPreviewGeometryAtStart.rotation ?? 0,
          };
          dragPreviewState.forceFullRender = false;
        }
        const t1Eval = performance.now();
        if (
          !hasRecordedTimelineEvaluate &&
          (window as any).__clypraProjectOpenRequestedWallMs
        ) {
          hasRecordedTimelineEvaluate = true;
          performance.mark("clypra:timeline_evaluate");
          void recordColdStartSpan(
            "s2_timeline_evaluate",
            Math.round(t0Eval * 1000),
            Math.round((t1Eval - t0Eval) * 1000),
            Math.round((t1Eval - t0Eval) * 1000),
            false,
            true,
            "preview",
          );
        }
        const sceneTextLayers = scene.visualLayers.filter(
          (layer) => layer.layerType === "text",
        );
        const missingTextSignature = sceneTextLayers
          .map((layer) => `${layer.layerId}|${layer.text}`)
          .join("\u001f");
        if (
          !nativeRequest &&
          sceneTextLayers.length > 0 &&
          missingTextSignature !== lastLoggedMissingTextSignature
        ) {
          lastLoggedMissingTextSignature = missingTextSignature;
          console.error("[native-preview] text-request-not-built", {
            frameIndex,
            textLayerCount: sceneTextLayers.length,
            blockers: getNativePreviewBlockers(scene, nativeRasterLayers),
          });
        }
        // Do not queue a speculative native video frame from the visible RAF.
        // `queue_native_frame` uses the same decoder mutex as presentation, so
        // launching it immediately before the visible request can freeze the
        // surface several seconds before a text/media boundary. Decoder cold
        // starts are handled during project/session initialization; text and
        // other WebView assets use their isolated prewarm paths below.
        scheduleUpcomingNativeTextPrefetch();
        // Present the frame that was actually evaluated. Building a second
        // look-ahead scene here doubles WebView rasterization and IPC exactly
        // when the renderer is already behind. Native queue/prefetch remains
        // responsible for bounded decode warm-up; this loop is latest-frame
        // only and must never make the visible frame wait for another frame.
        const nativePlaybackRequest = nativeRequest;
        const nativeRequestKey = nativeRequest
          ? getNativeFrameRequestKey(nativeRequest)
          : "";
        if (state.clock.isSeeking) {
          const seekTraceKey = `${playbackState}:${frameIndex}:${nativeRequestKey || "no-native-request"}`;
          if (seekTraceKey !== lastSeekTraceKey) {
            lastSeekTraceKey = seekTraceKey;
          }
        } else {
          lastSeekTraceKey = "";
        }
        // When the native surface transitions to ready/settled (geometry just
        // configured by the Rust IPC), clear all readback circuit-breakers so
        // the first frame gets a clean decode attempt. This handles the common
        // cold-start case where the FFmpeg decoder wasn't ready yet when the
        // very first renderLoop() iteration fired.
        const currentNativeSurfaceReadyRevision =
          nativeSurfaceReadyRevisionRef.current;
        if (
          currentNativeSurfaceReadyRevision !==
          lastSeenNativeSurfaceReadyRevision
        ) {
          lastSeenNativeSurfaceReadyRevision =
            currentNativeSurfaceReadyRevision;
          nativeRetryAt = 0;
          nativeRetryKey = "";
          nativeFailureKey = "";
          nativeFailureCount = 0;
          nativeBlockedKey = "";
          forceRenderNeeded = true;
        }
        if (nativeRequestKey !== nativeRetryKey) {
          nativeRetryKey = nativeRequestKey;
          nativeRetryAt = 0;
          nativeFailureKey = nativeRequestKey;
          nativeFailureCount = 0;
          nativeBlockedKey = "";
        }
        if (nativeRequestKey !== visibleRequestKey) {
          visibleRequestKey = nativeRequestKey;
          // Continuous playback frames belong to the same generation run.
          // Only paused frame steps or timeline edits bump generation to fence
          // exact-frame display.
          if (!isPlaying) {
            visibleRequestGeneration += 1;
            nativePreviewScheduler.setVisibleGeneration();
          }
        }
        const seekGeneration = seekController?.getGeneration() ?? 0;
        if (seekGeneration > visibleRequestGeneration) {
          visibleRequestGeneration = seekGeneration;
          nativePreviewScheduler.setVisibleGeneration(visibleRequestGeneration);
        }
        const interactionGeneration =
          previewInteractionCoordinator.getGeneration().revision;
        if (interactionGeneration > visibleRequestGeneration) {
          visibleRequestGeneration = interactionGeneration;
          nativePreviewScheduler.setVisibleGeneration(visibleRequestGeneration);
        }
        const targetGeneration = visibleRequestGeneration;
        // One session-owned epoch fences every asynchronous transport result.
        // Scheduler generations only describe frame demand; they cannot prove
        // a native audio position belongs to the current play/seek run.
        const targetTransportEpoch =
          capturedSession.transportAuthority?.getTransportEpoch() ?? 0;
        // Architectural invariant: Video playback is independent of audio readiness.
        // Audio is an independent renderer that joins the PlaybackTimeline when its
        // clips are installed — it must never block the timeline from advancing.
        // PlaybackClock.time now advances via wall-clock even before CPAL delivers its
        // first position sample, so no audio gate is needed here.
        // See: docs/preview/NATIVE_SURFACE_ARCHITECTURE.md — §Playback Architecture
        const nativePlaybackPath =
          isTauriRuntime() && Boolean(nativePlaybackRequest) && isPlaying;
        const nativePausedPath =
          isTauriRuntime() && Boolean(nativeRequest) && !isPlaying;

        // The retained native surface owns every desktop frame state. A paused
        // frame and playback both use the exact request evaluated for this tick.
        const nativePlaybackRequestKey = nativePlaybackRequest
          ? getNativeFrameRequestKey(nativePlaybackRequest)
          : nativeRequestKey;
        const nativeOnlyMode = isTauriRuntime() && NATIVE_PREVIEW_ONLY;
        const nativeBlockers = nativeRequest
          ? []
          : getNativePreviewBlockers(scene, nativeRasterLayers);
        const nativeReadinessBlockers =
          getNativePreviewReadinessBlockers(nativeBlockers);
        const nativeUnsupportedBlockers = nativeBlockers.filter(
          (blocker) => !nativeReadinessBlockers.includes(blocker),
        );
        // A raster is an asynchronous dependency, not an unsupported scene.
        // Keep the canvas representation usable while the bridge publishes its
        // asset, then request a retry instead of hard-blocking native preview.
        const nativeOnlySceneBlocked =
          nativeOnlyMode &&
          !nativeRequest &&
          nativeUnsupportedBlockers.length > 0;
        if (nativeReadinessBlockers.length > 0) {
          const readinessKey = nativeReadinessBlockers.join("\n");
          if (nativeReadinessQueueKey !== readinessKey) {
            nativeReadinessQueueKey = readinessKey;
            telemetryCollector.recordFallbackEvent(
              "native-wgpu-preview",
              "webview-canvas-readiness-queue",
              "native-raster-asset-pending",
            );
          }
          window.setTimeout(() => {
            if (isActive) scheduleNextFrame();
          }, 50);
        } else {
          nativeReadinessQueueKey = "";
        }
        // Audit 4.6 fix: read nativeSurfaceReadyRef.current (imperative ref) rather than
        // the React state `nativeSurfaceReady` to avoid having the state in the effect deps.
        const nativeSurfaceReadyNow = nativeSurfaceReadyRef.current;
        const nativeSurfaceErrorNow = nativeSurfaceErrorRef.current;
        if (nativeOnlyMode) {
          const blockers = [
            ...nativeUnsupportedBlockers,
            ...(nativeSurfaceErrorNow
              ? [
                  `The retained native wgpu surface failed to initialize: ${nativeSurfaceErrorNow}`,
                ]
              : []),
          ];
          const blockerKey = blockers.join("\n");
          if (nativeOnlyBlockersKeyRef.current !== blockerKey) {
            nativeOnlyBlockersKeyRef.current = blockerKey;
            if (blockers.length > 0) {
              // Persist the renderer-path failure with the session. Blocker
              // prose may include project-defined identifiers, so telemetry
              // records only a stable subsystem category.
              const blockedSubsystem = scene.visualLayers.some(
                (layer) => layer.layerType === "media",
              )
                ? "media-or-composition"
                : sceneTextLayers.length > 0
                  ? "text"
                  : "sticker-or-raster";
              telemetryCollector.recordFallbackEvent(
                "native-wgpu-preview",
                "native-preview-blocked",
                `${blockedSubsystem}-unsupported`,
              );
              toast.error(["Native-only preview", ...blockers].join("\n"), {
                id: "native-only-preview-blocked",
                duration: 6000,
              });
            } else {
              toast.dismiss("native-only-preview-blocked");
            }
          }
        } else if (nativeOnlyBlockersKeyRef.current) {
          nativeOnlyBlockersKeyRef.current = "";
          toast.dismiss("native-only-preview-blocked");
        }
        const nativeRevision = `${state.project?.id ?? "unknown-project"}:${state.epoch}`;
        if (nativeRevision !== nativeContinuousObservedRevision) {
          nativeContinuousObservedRevision = nativeRevision;
          nativeContinuousFailureStreak = 0;
          nativeContinuousBlockedRevision = "";
        }
        const nativeSurfaceUsable =
          !EMBEDDED_PREVIEW_ONLY &&
          nativeSurfaceReadyNow &&
          nativeSurfaceGeometrySettledRef.current &&
          nativeContinuousBlockedRevision !== nativeRevision;
        const qualification = previewQualificationController.getState();
        const qualificationForcesWebView =
          qualification.status === "running" &&
          qualification.path === "webview";
        // Do not make the CPU readback path race native-surface startup. On
        // affected macOS sessions the temporary fallback spent ~700ms moving a
        // full RGBA frame through IPC, even though the retained surface became
        // usable moments later. Keep the neutral/last canvas frame until that
        // transition completes; explicit GPU errors and qualification runs
        // remain eligible for the compatibility renderer.
        const deferWebViewFallbackForNativeStartup =
          !EMBEDDED_PREVIEW_ONLY &&
          isTauriRuntime() &&
          isPlaying &&
          Boolean(nativePlaybackRequest) &&
          !nativeSurfaceUsable &&
          !nativeSurfaceErrorNow &&
          !qualificationForcesWebView &&
          nativeUnsupportedBlockers.length === 0;
        const nativeSurfaceOwnsCurrentFrame =
          nativeSurfaceShown &&
          lastNativePlaybackRequestKey === nativePlaybackRequestKey &&
          nativeSurfaceUsable;
        // The native GPU child-surface (Metal/D3D12 NSView) sits above WebView
        // DOM. Playback can always use it; a paused frame can use it only when
        // no editor overlay needs DOM layering above the image.
        const pausedNativeSurfaceEligible =
          nativePausedPath &&
          canPresentPausedFrameOnNativeSurface({
            surfaceUsable: nativeSurfaceUsable,
            qualificationForcesWebView,
            nativeOverlaySupported,
            ...pausedOverlayStateRef.current,
            hasSelectedClip: currentSelectedClipIds.length > 0,
            isAnyModalOpen: pausedOverlayStateRef.current.isAnyModalOpen,
          });
        // The nativeSurfaceNeedsHide block below (lines ~4021-4049) already
        // gates native-surface hide on isAnyModalOpen. Do NOT add an extra
        // !isAnyModalOpen guard here: it would prevent the path from becoming
        // true again after the overlay closes, deadlocking native re-engagement.
        const nativeDirectSurfacePath =
          nativeSurfaceUsable &&
          Boolean(nativeRequest) &&
          (nativePlaybackPath || pausedNativeSurfaceEligible) &&
          !qualificationForcesWebView &&
          !pausedOverlayStateRef.current.compareWipeEnabled;
        setActiveProgramPreviewPresenter(
          nativeDirectSurfacePath ? "native-surface" : "dom-canvas",
        );
        if (nativeDirectSurfacePath && pendingHandoverSurfaceHide) {
          pendingHandoverSurfaceHide = false;
          if (handoverSafetyTimer !== null) {
            window.clearTimeout(handoverSafetyTimer);
            handoverSafetyTimer = null;
          }
        }
        const outputAdapter = nativeDirectSurfacePath
          ? NativeSurfaceOutput
          : WebViewCanvasOutput;
        // When an overlay is open during playback the render loop should idle
        // on the nativeSurfaceNeedsHide path — not reroute frames to WebView
        // readback. Routing via captureNativePreviewFrame while nativeSurfaceShown
        // is false creates a stuck-canvas state that persists after overlay close.
        // isAnyModalOpen must NOT appear here; the hide block already covers it.
        const nativeReadbackFallbackPath =
          isPlaying &&
          nativePlaybackPath &&
          (!nativeSurfaceUsable || qualificationForcesWebView) &&
          !deferWebViewFallbackForNativeStartup;
        // Keep the presenter decision explicit in telemetry. A slow bridge
        // sample is otherwise indistinguishable from a native surface that
        // was expected to engage but never did. Use distinct codes so forced-bridge
        // sessions (VITE_CLYPRA_NATIVE_SURFACE=0) are distinguishable from
        // default native sessions and qualification runs.
        const presenterFallbackReason = EMBEDDED_PREVIEW_ONLY
          ? "embedded-only-flag"
          : qualificationForcesWebView
            ? "qualification"
            : nativeSurfaceErrorNow
              ? "surface-creation-failed"
              : !nativeSurfaceReadyNow
                ? "surface-not-ready"
                : !nativeSurfaceGeometrySettledRef.current
                  ? "resize"
                  : nativeContinuousBlockedRevision === nativeRevision
                    ? "device-lost"
                    : "unknown";
        const telemetryScenario =
          qualification.status === "running"
            ? "qualification"
            : isPlaying
              ? "playback"
              : clock.isSeeking
                ? "seek"
                : "paused-interaction";
        const telemetryContextBase = {
          sessionId: capturedSession.sessionId,
          qualificationRunId:
            qualification.status === "running"
              ? (qualification.runId ?? undefined)
              : undefined,
          scenario: telemetryScenario as
            "playback" | "seek" | "paused-interaction" | "qualification",
          runtimeEnvironment: import.meta.env.DEV
            ? ("development" as const)
            : ("production" as const),
        };
        previewTelemetryContextRef.current = nativeDirectSurfacePath
          ? {
              view: outputAdapter.path,
              surface: outputAdapter.surface,
              presenterMode: "native-surface",
              ...telemetryContextBase,
            }
          : {
              view: outputAdapter.path,
              surface: outputAdapter.surface,
              presenterMode: "bridge",
              presenterFallbackReason: nativeReadbackFallbackPath
                ? presenterFallbackReason
                : undefined,
              ...telemetryContextBase,
            };
        const visualLayers = scene.visualLayers;
        const previewContext = previewTelemetryContextRef.current;
        // Native preview stream telemetry keys decoders by clipId (the same
        // identifier sent as `layer_id`), not by the shared media asset ID.
        // Keep this join exact so the offline linter can reconcile frontend
        // preview contexts with native frame samples.
        const streamKeys = visualLayers
          .flatMap((layer) =>
            layer.layerType === "media" && layer.mediaType === "video"
              ? [layer.clipId]
              : [],
          )
          .filter(Boolean)
          .sort();
        const previewContextFingerprint = JSON.stringify({
          presenterMode: previewContext.presenterMode,
          fallbackReason: previewContext.presenterFallbackReason,
          surface: previewContext.surface,
          canvasWidth,
          canvasHeight,
          frameRate,
          streamKeys,
        });
        if (
          previewContextFingerprint !== lastPreviewContextFingerprintRef.current
        ) {
          lastPreviewContextFingerprintRef.current = previewContextFingerprint;
          previewContextIdRef.current += 1;
          const userAgent =
            typeof navigator !== "undefined" ? navigator.userAgent : "";
          const kind = !nativeDirectSurfacePath
            ? "dom_canvas"
            : userAgent.includes("Mac")
              ? "native_metal_surface"
              : userAgent.includes("Linux")
                ? "native_vulkan_surface"
                : "native_d3d_surface";
          perfLogService.recordPreviewContext({
            previewContextId: previewContextIdRef.current,
            kind,
            role: "program",
            surface: {
              width: canvasWidth,
              height: canvasHeight,
              dpr:
                typeof window !== "undefined" ? window.devicePixelRatio : 1,
            },
            pipeline: nativeDirectSurfacePath
              ? ["hardware_decode", "native_import", "wgpu_compositor", "native_presenter"]
              : ["cpu_download", "ipc_bridge", "dom_canvas"],
            fpsTarget: frameRate,
            streamKeys,
            presenterMode: nativeDirectSurfacePath
              ? "native-surface"
              : "bridge",
            fallbackReason: previewContext.presenterFallbackReason,
          });
        }
        // Capture composition complexity from the evaluated scene—not clip
        // metadata—so hidden, transparent, and non-active layers never skew
        // the media/multi-stack cohort that is persisted with this session.
        const mediaLayers = visualLayers.filter(
          (layer) => layer.layerType === "media",
        );
        const activeAudioClipCount = renderClips.filter(
          (clip) =>
            clip.kind === "audio" &&
            clip.startTime < frameStartTime + 1 / frameRate &&
            frameStartTime < clip.startTime + clip.duration,
        ).length;
        telemetryCollector.recordCompositionSample({
          previewContext: previewTelemetryContextRef.current,
          visualLayerCount: visualLayers.length,
          mediaLayerCount: mediaLayers.length,
          videoLayerCount: mediaLayers.filter(
            (layer) => layer.mediaType === "video",
          ).length,
          imageLayerCount: mediaLayers.filter(
            (layer) => layer.mediaType === "image",
          ).length,
          textLayerCount: visualLayers.filter(
            (layer) => layer.layerType === "text",
          ).length,
          stickerLayerCount: mediaLayers.filter(
            (layer) => layer.clipKind === "sticker",
          ).length,
          activeAudioClipCount,
        });
        // A paused frame may stay on the child surface only for the clean
        // program monitor. Any DOM overlay takes the canvas bridge so it
        // remains visible above the native child surface.
        if (!isPlaying) {
          nativePlaybackRenderFailed = false;
        }
        // Establish the persistent native graph on the first paused native
        // frame, including text/image-only projects. Transform drags can then
        // use compact compositor demands without rebuilding the scene.
        if (
          !isPlaying &&
          nativeSurfaceUsable &&
          !qualificationForcesWebView &&
          nativePlaybackRenderSnapshotKey === "" &&
          nativePlaybackRenderSnapshotInFlight === null &&
          nativeRequest !== null
        ) {
          void emitNativeDiagnostic({
            marker: "eager-render-snapshot-called",
            videoLayers: nativeRequest.project.videoLayers.length,
          });
          ensureNativePlaybackRenderSnapshot(nativeRequest);
        } else if (
          !isPlaying &&
          nativePlaybackRenderSnapshotKey === "" &&
          nativePlaybackRenderSnapshotInFlight === null
        ) {
          void emitNativeDiagnostic({
            marker: "eager-render-snapshot-skipped",
            nativeSurfaceUsable,
            qualificationForcesWebView,
            hasNativeRequest: nativeRequest !== null,
            videoLayerCount: nativeRequest?.project?.videoLayers?.length ?? 0,
            nativeBlockers,
          });
        }
        const nativeSurfaceNeedsHide =
          nativeSurfaceShown &&
          (!nativeDirectSurfacePath ||
            !nativeSurfaceUsable ||
            (!nativeRequest && !nativeSurfaceOwnsCurrentFrame) ||
            pausedOverlayStateRef.current.isAnyModalOpen);
        if (nativeSurfaceNeedsHide) {
          const retainForPausedCanvasHandover =
            shouldRetainNativeSurfaceForPausedCanvasHandover({
              isPaused: !isPlaying,
              surfaceShown: nativeSurfaceShown,
              surfaceUsable: nativeSurfaceUsable,
              hasNativeRequest: nativeRequest !== null,
              nativeDirectSurfacePath,
            });
          if (
            !nativeSurfaceUsable ||
            !nativeRequest ||
            (pausedOverlayStateRef.current.isAnyModalOpen &&
              lastPaintedFrameRef.current !== null)
          ) {
            // Unrecoverable surface error, empty scene, or modal open with canvas already painted: hide immediately
            if (handoverSafetyTimer !== null) {
              window.clearTimeout(handoverSafetyTimer);
              handoverSafetyTimer = null;
            }
            pendingHandoverSurfaceHide = false;
            nativeSurfaceShown = false;
            lastNativePlaybackRequestKey = "";
            void hideNativeSurfaceWhenIdle().catch(() => undefined);
          } else if (
            retainForPausedCanvasHandover &&
            !pendingHandoverSurfaceHide
          ) {
            // Handover from native playback to paused canvas readback:
            // Retain the native surface until the first paused readback frame
            // is painted onto canvasEl to eliminate stale-frame flash.
            pendingHandoverSurfaceHide = true;
            tracePlayback("native-pause-handover-retained", {
              frameIndex,
              hasSelectedClip: pausedOverlayStateRef.current.hasSelectedClip,
            });
            if (handoverSafetyTimer !== null) {
              window.clearTimeout(handoverSafetyTimer);
            }
            handoverSafetyTimer = window.setTimeout(() => {
              if (pendingHandoverSurfaceHide) {
                // Never trade an unusually slow paused readback for a black
                // program monitor. The existing native pixels are truthful
                // visual continuity until canvas paint completes; the trace
                // makes the delayed handover observable without changing its
                // ownership state.
                tracePlayback("native-pause-handover-slow", { frameIndex });
              }
            }, 1000);
          }
        }
        const clampedNativeRequestKey = nativeRequest
          ? getNativeFrameRequestKey(clampReadbackRequest(nativeRequest))
          : "";
        const cachedNativeFrame =
          nativeRequestKey !== ""
            ? (nativePreviewScheduler.getCached(nativeRequestKey) ??
              (clampedNativeRequestKey !== "" &&
              clampedNativeRequestKey !== nativeRequestKey
                ? nativePreviewScheduler.getCached(clampedNativeRequestKey)
                : null))
            : null;
        const nativePausedReadbackPath = nativePausedPath;
        const nativeFrameNeedsRetry =
          nativePausedReadbackPath &&
          Boolean(nativeRequest) &&
          !cachedNativeFrame &&
          nativeBlockedKey !== nativeRequestKey &&
          performance.now() >= nativeRetryAt;
        const targetStillCurrent = (
          requireExactFrame: boolean = !isPlaying,
        ) => {
          const current = renderStateRef.current;
          const isDragging = Boolean(dragPreviewState.clipId);
          const generationMatches =
            visibleRequestGeneration === targetGeneration ||
            (!isPlaying && nativeDisplayedFrameRef.current === null);
          const currentFrameIndex = getFrameIndexAtTime(
            current.clock.time,
            frameRate,
          );
          const matches =
            isActive &&
            generationMatches &&
            current.project?.id === state.project?.id &&
            current.epoch === state.epoch &&
            current.clock.state === playbackState &&
            (isDragging ||
              dragPreviewState.revision === dragPreviewRevisionAtStart) &&
            (!requireExactFrame || currentFrameIndex === frameIndex);
          return matches;
        };

        // Continuous native presentation is intentionally non-blocking. The
        // render loop keeps the last accepted native frame while one request is
        // in flight, preventing native decode latency from stalling playback.
        if (
          (nativeDirectSurfacePath || nativeReadbackFallbackPath) &&
          nativeRequest &&
          (isPlaying ? !cachedNativeFrame : true) &&
          nativeBlockedKey !== nativeRequestKey &&
          performance.now() >= nativeRetryAt &&
          (!nativeReadbackFallbackPath ||
            !isPlaying ||
            adaptiveReadbackPolicy.canDispatchPlayback()) &&
          !nativePlaybackInFlight
        ) {
          const requestToPresent = isPlaying
            ? (nativePlaybackRequest ?? nativeRequest)
            : nativeRequest;
          if (requestToPresent) {
            const requestKey = getNativeFrameRequestKey(requestToPresent);
            if (requestKey !== lastNativePlaybackRequestKey) {
              const requestSource: NativePreviewRequestSource = {
                requestKey,
                frameIndex: requestToPresent.frameTime.frameIndex,
                request: requestToPresent,
                generation: targetGeneration,
              };

              if (
                !isPlaying &&
                nativeSurfaceUsable &&
                !qualificationForcesWebView
              ) {
                ensureNativePlaybackRenderSnapshot(requestToPresent);
              }

              if (
                nativePlaybackRenderFailed &&
                performance.now() >= nativePlaybackRenderRetryAt
              ) {
                nativePlaybackRenderFailed = false;
              }

              const isReversePlayback = isPlaying && clock.speed < 0;
              const persistentNativePlaybackEligible =
                isPlaying &&
                !isReversePlayback &&
                nativeSurfaceUsable &&
                !qualificationForcesWebView &&
                !nativePlaybackRenderFailed;
              const pausedSnapshotKey =
                nativePlaybackSnapshotKeyFor(requestToPresent);
              const persistentNativePausedEligible =
                !isPlaying &&
                pausedNativeSurfaceEligible &&
                !nativePlaybackRenderFailed &&
                nativePlaybackRenderSnapshotKey === pausedSnapshotKey &&
                nativePlaybackRenderSnapshotInFlight === null;
              if (persistentNativePlaybackEligible) {
                // Playback, like project snapshot replacement, is a distinct
                // native lifecycle. A later paused scrub must never reuse an
                // epoch from the prior interaction.
                nativeScrubDemandLifecycle = null;
                nativeScrubDemandPacing = null;
                nativeScrubDemandSnapshotKey = "";
                ensureNativePlaybackRenderSnapshot(requestToPresent);
                const snapshotKey =
                  nativePlaybackSnapshotKeyFor(requestToPresent);
                if (
                  (nativePlaybackRenderSnapshotKey === snapshotKey &&
                    nativePlaybackRenderSnapshotInFlight === null) ||
                  (nativePlaybackRenderSnapshotKey !== "" && isPlaying)
                ) {
                  // Rust owns the active decode/present operation and keeps
                  // one latest pending demand. This command contains only
                  // dynamic layer values; it never sends paths or the full
                  // project snapshot and it does not wait for presentation.
                  const playbackDemandRequest = {
                    ...requestToPresent,
                    generation: targetGeneration,
                  };
                  if (latestSeekIntent?.scrubSpanId) {
                    const demandDelayUs = Math.max(
                      0,
                      Math.round(
                        (performance.now() - latestSeekIntent.issuedAtMs) *
                          1000,
                      ),
                    );
                    telemetryCollector.recordScrubDemandDispatched(
                      latestSeekIntent.scrubSpanId,
                      demandDelayUs,
                    );
                  }
                  // Task 3: Prime the lookahead buffer on the first RAF after play
                  // starts so decoded frames are ready before frame deadlines arrive.
                  if (
                    justStartedPlaying &&
                    nativePlaybackRenderSnapshotKey !== ""
                  ) {
                    primeNativeLookahead(
                      frameIndex + 1,
                      LOOKAHEAD_PRIME_FRAMES,
                      "play-intent",
                    );
                  }
                  void submitNativePlaybackDemand(
                    createNativePlaybackFrameDemand(playbackDemandRequest),
                  ).catch((error) => {
                    const msg =
                      error instanceof Error ? error.message : String(error);
                    // Do not trip failure lockout if a live snapshot update is actively in flight
                    if (
                      !msg.includes("not configured") &&
                      nativePlaybackRenderSnapshotInFlight === null
                    ) {
                      nativePlaybackRenderFailed = true;
                      nativePlaybackRenderRetryAt = performance.now() + 1000;
                      nativePlaybackRenderSnapshotKey = "";
                    }
                    lastNativePlaybackRequestKey = "";
                    forceRenderNeeded = true;
                    console.warn("[native-preview] demand-submit-failed", {
                      frameIndex: requestToPresent.frameTime.frameIndex,
                      error: msg,
                    });
                  });
                  // Note: nativeSurfaceShown is set once the native surface actually presents
                  // (via first-native-frame-presented or playback stats), avoiding black flashes.
                  lastNativePlaybackRequestKey = requestKey;

                  // ── Native surface fire-and-forget: release render lock early ──────────
                  // Rust owns frame delivery from this point. Holding renderInFlight
                  // through the remaining async work (body-mask AI segmentation,
                  // smart-overlay rasterization, WebView canvas bookkeeping) silently
                  // drops every RAF tick that fires during that 15–30 ms window.
                  // On a 60fps project this means every other frame is dropped whenever
                  // bridge work exceeds the 16 ms budget — the primary cause of visible
                  // playback jank on the native surface path.
                  //
                  // Commit tracking state now so the next renderLoop() starts from a
                  // correct baseline and skips re-rendering the frame we just submitted.
                  // Release the lock and schedule the next VSync-aligned RAF immediately.
                  // The finally block still executes for tracing; its scheduleNextFrame()
                  // call is a no-op because frameScheduled is already true.
                  if (state.clock.isSeeking) {
                    const seekLatencyMs = state.clock.completeSeek();
                    if (seekLatencyMs !== null) {
                      telemetryCollector.recordSeekSpan(seekLatencyMs, false);
                    }
                  }
                  lastRenderedClips = state.clips;
                  lastRenderedTracks = state.tracks;
                  lastRenderedTransitions = state.transitions;
                  lastRenderedProject = state.project;
                  lastRenderedDisplayWidth = state.displayWidth;
                  lastRenderedDisplayHeight = state.displayHeight;
                  lastRenderedZoom = state.zoom;
                  lastRenderedFrameIndex = frameIndex;
                  lastRenderedEpoch = state.epoch;
                  lastRenderedTransportRevision = transportRevision;
                  lastRenderedMediaReadyRevision = mediaReadyRevision;
                  lastRenderedPlaybackState = playbackState;
                  forceRenderNeeded = false;
                  renderInFlight = false;
                  scheduleNextFrame();
                  return;
                }
              } else if (persistentNativePausedEligible) {
                if (nativeScrubDemandSnapshotKey !== pausedSnapshotKey) {
                  nativeScrubDemandSnapshotKey = pausedSnapshotKey;
                  nativeScrubDemandLifecycle = null;
                  nativeScrubDemandPacing = null;
                }
                const previousScrubFrameIndex =
                  nativeScrubDemandLifecycle?.lastFrameIndex ?? null;
                const scrubDirection = isScrubbing
                  ? resolveNativeScrubDirection(
                      previousScrubFrameIndex,
                      requestToPresent.frameTime.frameIndex,
                    )
                  : "stationary";
                const scrubLifecycle = resolveNativeScrubDemandLifecycle(
                  nativeScrubDemandLifecycle,
                  targetGeneration,
                  requestToPresent.frameTime.frameIndex,
                  isScrubbing,
                );
                nativeScrubDemandLifecycle = scrubLifecycle.next;
                const scrubDemandPacing = decideNativeScrubDemandDispatch(
                  nativeScrubDemandPacing,
                  requestToPresent.frameTime.frameIndex,
                  isScrubbing,
                  performance.now(),
                );
                nativeScrubDemandPacing = scrubDemandPacing.next;
                if (!scrubDemandPacing.shouldDispatch) {
                  // Keep the currently accepted frame decode alive. The next
                  // render tick submits the latest forward target after the
                  // bounded pacing interval, rather than cancelling it now.
                  forceRenderNeeded = true;
                  renderInFlight = false;
                  scheduleNextFrame();
                  return;
                }
                const desiredPausedDemand: PausedNativeDemandIdentity = {
                  requestKey,
                  generation: targetGeneration,
                  frameIndex: requestToPresent.frameTime.frameIndex,
                  cancellationEpoch: scrubLifecycle.cancellationEpoch,
                  isScrubbing,
                };
                const activePausedDemand = pendingPausedNativeDemand
                  ? {
                      requestKey: pendingPausedNativeDemand.requestKey,
                      generation: pendingPausedNativeDemand.generation,
                      frameIndex: pendingPausedNativeDemand.frameIndex,
                      cancellationEpoch:
                        pendingPausedNativeDemand.cancellationEpoch,
                      isScrubbing: pendingPausedNativeDemand.isScrubbing,
                    }
                  : null;
                const pausedDemandAction = decidePausedNativeDemandAction(
                  activePausedDemand,
                  desiredPausedDemand,
                );
                if (pausedDemandAction === "hold") {
                  // The native worker owns the active decode. Preserve it until
                  // a terminal event; the next RAF will publish the latest
                  // desired target instead of replacing the settle candidate.
                  forceRenderNeeded = true;
                  renderInFlight = false;
                  scheduleNextFrame();
                  return;
                }
                // Paused P0 seeks use the same bounded Rust-owned latest-only
                // worker as playback. The invoke below only replaces a demand;
                // presentation acknowledgement arrives asynchronously after the
                // exact frame reaches the native surface.
                const pausedDemandRequest = createDemandOperationRequest(
                  requestToPresent,
                  targetGeneration,
                );
                const frontendSpan = nativePerfCollector.isEnabled()
                  ? nativePerfCollector.begin(pausedDemandRequest, {
                      view: "native",
                      surface: "native-surface",
                      presenterMode: "native-surface",
                      runtimeEnvironment: import.meta.env.DEV
                        ? "development"
                        : "production",
                      sessionId: capturedSession.sessionId,
                      qualificationRunId:
                        previewQualificationController.getState().runId ??
                        undefined,
                      scenario: clock.isSeeking ? "seek" : "paused-interaction",
                    })
                  : null;
                frontendSpan?.markDispatchStarted();
                frontendSpan?.markIpcStarted();
                if (frontendSpan) {
                  nativeFrontendPerfSpans.set(requestKey, frontendSpan);
                }
                if (pausedDemandAction === "replace") {
                  abandonPausedNativeDemand("superseded", false);
                }
                pendingPausedNativeDemand = {
                  requestKey,
                  requestId: pausedDemandRequest.requestId,
                  generation: targetGeneration,
                  frameIndex: requestToPresent.frameTime.frameIndex,
                  cancellationEpoch: scrubLifecycle.cancellationEpoch,
                  isScrubbing,
                  scrubDirection,
                  dispatchedAtMs: performance.now(),
                  commandAcknowledged: false,
                  acknowledgementTimeoutId: window.setTimeout(() => {
                    if (
                      pendingPausedNativeDemand?.requestKey === requestKey &&
                      shouldFallbackForPausedNativeDemand(
                        pendingPausedNativeDemand.dispatchedAtMs,
                        performance.now(),
                      )
                    ) {
                      abandonPausedNativeDemand("ack-timeout", true);
                    }
                  }, PAUSED_NATIVE_DEMAND_ACK_TIMEOUT_MS),
                };
                tracePlayback("native-demand-dispatched", {
                  // requestId is the end-to-end operation identifier: the
                  // same value reaches Rust, the presentation event, and the
                  // frontend seek span.
                  operationId: pausedDemandRequest.requestId,
                  requestKey: telemetryRequestToken(requestKey),
                  generation: targetGeneration,
                  frameIndex: requestToPresent.frameTime.frameIndex,
                  scrubDirection,
                  dispatchMode: "exact-interactive-demand",
                });
                nativePlaybackInFlight = submitNativePlaybackDemand(
                  createNativePlaybackFrameDemand(pausedDemandRequest, {
                    cancellationEpoch: scrubLifecycle.cancellationEpoch,
                    isScrubbing,
                    scrubDirection,
                  }),
                )
                  .then(() => {
                    nativeFrontendPerfSpans.get(requestKey)?.markIpcFinished();
                    if (pendingPausedNativeDemand?.requestKey === requestKey) {
                      pendingPausedNativeDemand.commandAcknowledged = true;
                      tracePlayback("native-demand-acknowledged", {
                        operationId: pausedDemandRequest.requestId,
                        requestKey: telemetryRequestToken(requestKey),
                        generation: targetGeneration,
                        frameIndex: requestToPresent.frameTime.frameIndex,
                        scrubDirection,
                        dispatchMode: "exact-interactive-demand",
                      });
                      settlePausedNativeDemand();
                    }
                  })
                  .catch((error) => {
                    if (pendingPausedNativeDemand?.requestKey === requestKey) {
                      abandonPausedNativeDemand("submit-failed", true);
                    }
                    forceRenderNeeded = true;
                    console.warn(
                      "[native-preview] paused-demand-submit-failed",
                      {
                        frameIndex: requestToPresent.frameTime.frameIndex,
                        error:
                          error instanceof Error
                            ? error.message
                            : String(error),
                      },
                    );
                  })
                  .finally(() => {
                    nativePlaybackInFlight = null;
                  });
                // The request key suppresses duplicate RAF submissions, but
                // `nativeSurfaceShown` remains false until Rust emits the
                // matching presentation event above.
                lastNativePlaybackRequestKey = requestKey;
                lastRenderedClips = state.clips;
                lastRenderedTracks = state.tracks;
                lastRenderedTransitions = state.transitions;
                lastRenderedProject = state.project;
                lastRenderedDisplayWidth = state.displayWidth;
                lastRenderedDisplayHeight = state.displayHeight;
                lastRenderedZoom = state.zoom;
                lastRenderedFrameIndex = frameIndex;
                lastRenderedEpoch = state.epoch;
                lastRenderedTransportRevision = transportRevision;
                lastRenderedMediaReadyRevision = mediaReadyRevision;
                lastRenderedPlaybackState = playbackState;
                forceRenderNeeded = false;
                renderInFlight = false;
                scheduleNextFrame();
                return;
              } else if (
                !isPlaying &&
                pausedNativeSurfaceEligible &&
                !nativePlaybackRenderFailed &&
                nativePlaybackRenderSnapshotInFlight !== null
              ) {
                // Snapshot configuration is the only normal prerequisite for
                // a paused P0 demand. Keep the existing pixels visible and
                // wait one RAF rather than paying a synchronous direct invoke.
                forceRenderNeeded = true;
                renderInFlight = false;
                scheduleNextFrame();
                return;
              } else if (nativeSurfaceUsable && !qualificationForcesWebView) {
                const tracePresentation = isFirstFrame || !isPlaying;
                if (tracePresentation) {
                  // tracePlayback("native-present-start", {
                  //   projectId: state.project?.id ?? null,
                  //   sessionId: capturedSession.sessionId,
                  //   frameIndex: requestToPresent.frameTime.frameIndex,
                  //   requestKey,
                  //   playbackState,
                  //   audioClockReady: nativeAudioClockReady,
                  //   surfaceReady: nativeSurfaceReadyNow,
                  //   surfaceGeometrySettled:
                  //     nativeSurfaceGeometrySettledRef.current,
                  // });
                }
                const baseDirectRequest = isReversePlayback
                  ? {
                      ...requestToPresent,
                      mode: "scrub" as const,
                      isScrubbing: true,
                    }
                  : requestToPresent;
                const directOperationRequest = createDemandOperationRequest(
                  baseDirectRequest,
                  targetGeneration,
                );
                const frontendSpan = nativePerfCollector.isEnabled()
                  ? nativePerfCollector.begin(directOperationRequest, {
                      view: "native",
                      surface: "native-surface",
                      presenterMode: "native-surface",
                      runtimeEnvironment: import.meta.env.DEV
                        ? "development"
                        : "production",
                      sessionId: capturedSession.sessionId,
                      qualificationRunId:
                        previewQualificationController.getState().runId ??
                        undefined,
                      scenario:
                        previewQualificationController.getState().status ===
                        "running"
                          ? "qualification"
                          : isPlaying
                            ? "playback"
                            : "seek",
                    })
                  : null;
                frontendSpan?.markDispatchStarted();
                frontendSpan?.markIpcStarted();
                tracePlayback("native-demand-dispatched", {
                  operationId: directOperationRequest.requestId,
                  requestKey: telemetryRequestToken(requestKey),
                  generation: targetGeneration,
                  frameIndex: requestToPresent.frameTime.frameIndex,
                  dispatchMode: "direct-invoke",
                });
                if (latestSeekIntent?.scrubSpanId) {
                  const demandDelayUs = Math.max(
                    0,
                    Math.round(
                      (performance.now() - latestSeekIntent.issuedAtMs) * 1000,
                    ),
                  );
                  telemetryCollector.recordScrubDemandDispatched(
                    latestSeekIntent.scrubSpanId,
                    demandDelayUs,
                  );
                }
                nativePlaybackInFlight = presentNativeSurfaceFrame(
                  directOperationRequest,
                  isPlaying,
                )
                  .then((presentation) => {
                    frontendSpan?.markIpcFinished();
                    tracePlayback("native-demand-presented", {
                      operationId: directOperationRequest.requestId,
                      requestKey: telemetryRequestToken(requestKey),
                      generation: targetGeneration,
                      frameIndex: requestToPresent.frameTime.frameIndex,
                      dispatchMode: "direct-invoke",
                      presented: presentation.presented,
                      dropped: presentation.dropped,
                      stale: presentation.stale,
                      dropReason: presentation.dropReason,
                    });
                    const timings = presentation.timings;
                    if (timings && timings.totalUs >= 16_667) {
                      // tracePlayback("native-present-stages", {
                      //   projectId: state.project?.id ?? null,
                      //   sessionId: capturedSession.sessionId,
                      //   frameIndex: requestToPresent.frameTime.frameIndex,
                      //   totalMs: Number((timings.totalUs / 1000).toFixed(2)),
                      //   decodeMs: Number((timings.decodeUs / 1000).toFixed(2)),
                      //   decoderWaitMs: Number(
                      //     (timings.decoderMutexWaitUs / 1000).toFixed(2),
                      //   ),
                      //   conversionUploadMs: Number(
                      //     (timings.conversionUploadUs / 1000).toFixed(2),
                      //   ),
                      //   composeMs: Number(
                      //     (timings.composeUs / 1000).toFixed(2),
                      //   ),
                      //   surfaceAcquireMs: Number(
                      //     (timings.surfaceAcquireUs / 1000).toFixed(2),
                      //   ),
                      //   submitPresentMs: Number(
                      //     (timings.submitPresentUs / 1000).toFixed(2),
                      //   ),
                      //   queueHit: timings.queueHit,
                      // });
                    }
                    if (tracePresentation) {
                      // tracePlayback("native-present-result", {
                      //   projectId: state.project?.id ?? null,
                      //   sessionId: capturedSession.sessionId,
                      //   frameIndex: requestToPresent.frameTime.frameIndex,
                      //   requestKey,
                      //   playbackState,
                      //   presented: presentation.presented,
                      //   dropped: presentation.dropped,
                      //   stale: presentation.stale,
                      //   frameAgeTicks: presentation.frameAgeTicks,
                      //   audioPositionTicks: presentation.audioPositionTicks,
                      // });
                    }
                    if (!presentation.presented) {
                      // tracePlayback(
                      //   presentation.stale
                      //     ? "native-frame-stale"
                      //     : "native-frame-dropped",
                      //   {
                      //     projectId: state.project?.id ?? null,
                      //     sessionId: capturedSession.sessionId,
                      //     frameIndex: requestToPresent.frameTime.frameIndex,
                      //     playbackState,
                      //     dropped: presentation.dropped,
                      //     stale: presentation.stale,
                      //     frameAgeTicks: presentation.frameAgeTicks,
                      //     audioPositionTicks: presentation.audioPositionTicks,
                      //   },
                      // );
                      const droppedTextLayers =
                        requestToPresent.project.textLayers ?? [];
                      const droppedTextSignature = droppedTextLayers
                        .map(
                          (layer) =>
                            `${layer.text}|${layer.fontId}|${layer.fontWeight ?? ""}|${layer.effect?.effectId ?? ""}`,
                        )
                        .join("\u001f");
                      if (
                        droppedTextLayers.length > 0 &&
                        droppedTextSignature !== lastLoggedTextDropSignature
                      ) {
                        lastLoggedTextDropSignature = droppedTextSignature;
                        console.warn("[native-preview] text-surface-dropped", {
                          frameIndex: requestToPresent.frameTime.frameIndex,
                          dropped: presentation.dropped,
                          stale: presentation.stale,
                          frameAgeTicks: presentation.frameAgeTicks,
                          audioPositionTicks: presentation.audioPositionTicks,
                          textLayers: nativeTextDebugSummary(requestToPresent),
                        });
                      }
                      frontendSpan?.finish({
                        dropped:
                          presentation.dropped &&
                          presentation.dropReason !== "lookahead-miss" &&
                          presentation.dropReason !== "cancelled" &&
                          presentation.dropReason !== "stale",
                        stale: presentation.stale === true,
                        dropReason:
                          presentation.dropReason ??
                          (presentation.dropped ? "present-failed" : undefined),
                      });
                      lastNativePlaybackRequestKey = "";
                      if (presentation.dropped) {
                        // A "lookahead-miss" is a queue scheduling event: the
                        // background decoder hadn't produced the frame yet, so
                        // the compositor uses the closest queued frame. It is
                        // NOT a visual frame drop and must not inflate the
                        // dropped-frame counter shown to users.
                        if (presentation.dropReason !== "lookahead-miss") {
                          nativeDroppedFrameCount += 1;
                        }
                        if (
                          isPlaying &&
                          nativePlaybackRenderSnapshotInFlight === null &&
                          capturedSession.transportAuthority?.isCurrentTransportEpoch(
                            targetTransportEpoch,
                          ) &&
                          typeof presentation.audioPositionTicks === "number" &&
                          presentation.audioPositionTicks > 0 &&
                          typeof presentation.frameAgeTicks === "number" &&
                          presentation.frameAgeTicks > 60_000
                        ) {
                          clock.setNativeClockPosition(
                            presentation.audioPositionTicks / 1_000_000,
                            clock.speed,
                          );
                        }
                      }
                    } else {
                      frontendSpan?.finish({
                        stageTimings: timings
                          ? {
                              decodeUs: timings.decodeUs,
                              decoderMutexWaitUs: timings.decoderMutexWaitUs,
                              actorWaitUs: timings.actorWaitUs,
                              conversionUploadUs: timings.conversionUploadUs,
                              composeUs: timings.composeUs,
                              surfaceAcquireUs: timings.surfaceAcquireUs,
                              gpuQueueWaitUs: timings.gpuQueueWaitUs,
                              submitPresentUs: timings.submitPresentUs,
                            }
                          : undefined,
                      });
                      if (latestSeekIntent?.scrubSpanId) {
                        const elapsedSinceInputUs = Math.max(
                          0,
                          Math.round(
                            (performance.now() - latestSeekIntent.issuedAtMs) *
                              1000,
                          ),
                        );
                        if (latestSeekIntent.isScrubbing) {
                          telemetryCollector.recordScrubProxyFramePresented(
                            latestSeekIntent.scrubSpanId,
                            elapsedSinceInputUs,
                          );
                        }
                        if (latestSeekIntent.isSettling) {
                          let avErrorUs: number | undefined;
                          if (
                            typeof presentation.audioPositionTicks ===
                              "number" &&
                            presentation.audioPositionTicks > 0
                          ) {
                            const audioSecs =
                              presentation.audioPositionTicks / 1_000_000;
                            const frameSecs =
                              requestToPresent.frameTime.ticks /
                              requestToPresent.frameTime.timescale;
                            avErrorUs = Math.round(
                              Math.abs(frameSecs - audioSecs) * 1_000_000,
                            );
                          }
                          telemetryCollector.finishScrubSpan(
                            latestSeekIntent.scrubSpanId,
                            {
                              settledFrameUs: elapsedSinceInputUs,
                              correct: true,
                              avErrorUs,
                            },
                          );
                          latestSeekIntent.isSettling = false;
                        }
                        if (timings?.actorWaitUs) {
                          telemetryCollector.recordScrubActorWait(
                            latestSeekIntent.scrubSpanId,
                            timings.actorWaitUs,
                          );
                        }
                      }
                      if (activeTimelineEditStartedAt !== null) {
                        const editTotalUs = Math.round(
                          (performance.now() - activeTimelineEditStartedAt) *
                            1000,
                        );
                        telemetryCollector.recordPreviewInteraction({
                          interaction: {
                            id: `timeline-edit-${Date.now()}`,
                            name: "timeline-edit",
                            outcome: "completed",
                          },
                          totalTimeUs: editTotalUs,
                          previewContext: previewTelemetryContextRef.current,
                        });
                        activeTimelineEditStartedAt = null;
                      }
                      const current = renderStateRef.current;
                      const currentRequestIsStillAuthoritative =
                        requestKey === nativeRequestKey || isPlaying;
                      // A stopped clock is the normal state immediately after
                      // project load. A successfully presented frame must be
                      // accepted there as the initial still, and it should
                      // remain visible while a play/pause/seek transition is
                      // waiting for its replacement.
                      const canRetainPausedSurface =
                        !isPlaying &&
                        canPresentPausedFrameOnNativeSurface({
                          surfaceUsable: nativeSurfaceUsable,
                          qualificationForcesWebView:
                            previewQualificationController.getState().status ===
                              "running" &&
                            previewQualificationController.getState().path ===
                              "webview",
                          nativeOverlaySupported,
                          ...pausedOverlayStateRef.current,
                          hasSelectedClip: currentSelectedClipIds.length > 0,
                          isAnyModalOpen:
                            pausedOverlayStateRef.current.isAnyModalOpen,
                        });
                      const canRetainPresentedSurface =
                        isActive &&
                        !pausedOverlayStateRef.current.compareWipeEnabled &&
                        nativeSurfaceGeometrySettledRef.current &&
                        current.project?.id === state.project?.id &&
                        current.epoch === state.epoch &&
                        (isPlaying || canRetainPausedSurface);
                      if (
                        canRetainPresentedSurface &&
                        currentRequestIsStillAuthoritative
                      ) {
                        nativeSurfaceShown = true;
                      } else if (
                        canRetainPresentedSurface &&
                        presentation.presented
                      ) {
                        // The request may have become non-authoritative while
                        // it was in flight, but its frame is still valid visual
                        // continuity. Leave the retained surface visible until
                        // the newer request is presented.
                        // tracePlayback("surface-retain-presented-frame", {
                        //   projectId: state.project?.id ?? null,
                        //   frameIndex: requestToPresent.frameTime.frameIndex,
                        //   playbackState,
                        //   currentPlaybackState: current.clock.state,
                        // });
                      }
                    }
                  })
                  .catch((error) => {
                    if (isExpectedStaleNativePreviewError(error)) {
                      // A newer playback tick can invalidate a request while
                      // native decode is still unwinding. This is expected
                      // latest-frame behavior, not a renderer fault.
                      frontendSpan?.markIpcFinished();
                      frontendSpan?.finish({ stale: true });
                      lastNativePlaybackRequestKey = "";
                      forceRenderNeeded = true;
                      return;
                    }
                    console.error("[native-preview] surface-present-failed", {
                      frameIndex: requestToPresent.frameTime.frameIndex,
                      requestKey,
                      textLayers: nativeTextDebugSummary(requestToPresent),
                      error:
                        error instanceof Error ? error.message : String(error),
                    });
                    frontendSpan?.markIpcFinished();
                    frontendSpan?.finish({ dropped: true });
                    nativeContinuousFailureStreak += 1;
                    lastNativePlaybackRequestKey = "";
                    if (nativeContinuousFailureStreak >= 3) {
                      nativeContinuousBlockedRevision = nativeRevision;
                    }
                    nativeRetryAt = performance.now() + 250;
                    if (isActive && nativeSurfaceShown) {
                      nativeSurfaceShown = false;
                      lastNativePlaybackRequestKey = "";
                      void hideNativeSurfaceWhenIdle().catch(() => undefined);
                    }
                  })
                  .finally(() => {
                    nativePlaybackInFlight = null;
                  });
              } else {
                // Non-authoritative readback path used by native-surface
                // recovery and by paused/seeking editor interaction.
                if (latestSeekIntent?.scrubSpanId) {
                  const demandDelayUs = Math.max(
                    0,
                    Math.round(
                      (performance.now() - latestSeekIntent.issuedAtMs) * 1000,
                    ),
                  );
                  telemetryCollector.recordScrubDemandDispatched(
                    latestSeekIntent.scrubSpanId,
                    demandDelayUs,
                  );
                }
                const readbackRequest = clampReadbackRequest(
                  requestSource.request,
                );
                const readbackRequestKey =
                  readbackRequest === requestSource.request
                    ? requestKey
                    : getNativeFrameRequestKey(readbackRequest);
                const readbackSource: NativePreviewRequestSource = {
                  ...requestSource,
                  requestKey: readbackRequestKey,
                  request: readbackRequest,
                };
                adaptiveReadbackPolicy.markPlaybackDispatch();
                // Capture the policy at dispatch time. `recordReadback()` can
                // adapt the next request before this promise settles, but the
                // telemetry must describe the frame that was actually sent.
                const presentation = adaptiveReadbackPolicy.presentationAt(
                  clock.speed,
                  effectiveFrameRate,
                );
                const dispatchedReadbackPolicy = {
                  readbackMaxDimension: adaptiveReadbackPolicy.maxDimension,
                  readbackTier: adaptiveReadbackPolicy.currentTier,
                  readbackCadenceFps: presentation.cadenceFps,
                  playbackSpeed: clock.speed,
                  readbackSourceFrameStride:
                    presentation.sourceFramesPerPresentation,
                };
                // Create the span BEFORE requestVisible() so cache hits —
                // which never enter load() — are recorded too.
                if (nativePerfCollector.isEnabled()) {
                  const playbackSpan = nativePerfCollector.begin(
                    readbackSource.request,
                    {
                      view: "webview",
                      surface: "dom-canvas",
                      presenterMode: "bridge",
                      presenterFallbackReason,
                      runtimeEnvironment: import.meta.env.DEV
                        ? "development"
                        : "production",
                      sessionId: capturedSession.sessionId,
                      qualificationRunId:
                        previewQualificationController.getState().runId ??
                        undefined,
                      scenario:
                        previewQualificationController.getState().status ===
                        "running"
                          ? "qualification"
                          : "playback",
                    },
                    dispatchedReadbackPolicy,
                  );
                  playbackSpan.markDispatchStarted();
                  nativeFrontendPerfSpans.set(readbackRequestKey, playbackSpan);
                }
                if (previewPushBridgeEnabled && !pushBridgeFailed) {
                  const generation = BigInt(targetGeneration);
                  void ensurePlaybackPushBridge(generation).then((ready) => {
                    if (
                      !ready ||
                      !isActive ||
                      renderStateRef.current.clock.state !== "playing"
                    )
                      return;
                    // The push stream is fenced by the playback generation.
                    // `readbackRequest` can originate from an older cache
                    // key with no generation field; stamp the target before
                    // it crosses Rust so a valid frame is never rejected as
                    // generation zero.
                    const pushRequest = {
                      ...readbackRequest,
                      generation: targetGeneration,
                    };
                    void ensureNativeRequestFonts(pushRequest)
                      .then(() => {
                        // Correlate source identity separately from delivery
                        // sequence: Rust may supersede source frames before
                        // they receive a monotonically increasing delivery id.
                        pushRequestKeysByFrameId.set(
                          pushRequest.frameTime.frameIndex,
                          readbackRequestKey,
                        );
                        nativeFrontendPerfSpans
                          .get(readbackRequestKey)
                          ?.markIpcStarted();
                        return submitNativePlaybackPushFrame(pushRequest);
                      })
                      .catch((error) => {
                        pushBridgeFailed = true;
                        console.warn(
                          "[native-preview] push-frame-submit-failed",
                          error,
                        );
                      });
                  });
                } else {
                  nativePlaybackInFlight = nativePreviewScheduler
                    .requestVisible(readbackSource)
                    .then((frame) => {
                      const current = renderStateRef.current;
                      if (
                        isActive &&
                        current.project?.id === state.project?.id &&
                        current.epoch === state.epoch &&
                        current.clock.state === "playing"
                      ) {
                        if (frame) {
                          nativeDisplayedFrameRef.current = frame;
                          nativeDisplayedFrameRequestKeyRef.current =
                            readbackRequestKey;
                        }
                        nativeContinuousFailureStreak = 0;
                        forceRenderNeeded = true;
                      } else {
                        // The bridge response was received but a newer target
                        // owns presentation; close its trace as superseded.
                        const frontendSpan =
                          nativeFrontendPerfSpans.get(readbackRequestKey);
                        frontendSpan?.finish({
                          ...dispatchedReadbackPolicy,
                          stale: true,
                        });
                        nativeFrontendPerfSpans.delete(readbackRequestKey);
                      }
                    })
                    .catch((error) => {
                      const frontendSpan =
                        nativeFrontendPerfSpans.get(readbackRequestKey);
                      frontendSpan?.finish({
                        ...dispatchedReadbackPolicy,
                        stale: true,
                        cancelled:
                          error instanceof DOMException &&
                          error.name === "AbortError",
                      });
                      nativeFrontendPerfSpans.delete(readbackRequestKey);
                      nativeContinuousFailureStreak += 1;
                      lastNativePlaybackRequestKey = "";
                      if (nativeContinuousFailureStreak >= 3) {
                        nativeContinuousBlockedRevision = nativeRevision;
                      }
                      nativeRetryAt = performance.now() + 250;
                    })
                    .finally(() => {
                      nativePlaybackInFlight = null;
                    });
                }
              }
            }
          }
        }

        const needsRender =
          isPlaying ||
          timeChanged ||
          epochChanged ||
          transportChanged ||
          isFirstFrame ||
          forceRenderNeeded ||
          needsInitialFrame ||
          nativeFrameNeedsRetry ||
          clipsChanged ||
          tracksChanged ||
          transitionsChanged ||
          projectChanged ||
          (mediaReadyChanged &&
            (!nativePausedPath || nativeBlockedKey === nativeRequestKey));

        if (needsRender) {
          lastRenderedClips = state.clips;
          lastRenderedTracks = state.tracks;
          lastRenderedTransitions = state.transitions;
          lastRenderedProject = state.project;
          lastRenderedDisplayWidth = state.displayWidth;
          lastRenderedDisplayHeight = state.displayHeight;
          lastRenderedZoom = state.zoom;
          lastRenderedFrameIndex = frameIndex;
          lastRenderedEpoch = state.epoch;
          lastRenderedTransportRevision = transportRevision;
          lastRenderedMediaReadyRevision = mediaReadyRevision;
          lastRenderedPlaybackState = playbackState;
          if (forceRenderNeeded) forceRenderNeeded = false;

          const nativeFrameReady =
            !isTauriRuntime() ||
            nativeRequest === null ||
            cachedNativeFrame !== null ||
            isPlaying ||
            nativeSurfaceOwnsCurrentFrame ||
            nativeDirectSurfacePath;
          if (state.clock.isSeeking && nativeFrameReady) {
            const seekLatencyMs = state.clock.completeSeek();
            if (seekLatencyMs !== null) {
              // The embedded canvas is the presentation boundary. This is
              // input-to-visible-frame latency, not merely seek IPC time.
              telemetryCollector.recordSeekSpan(seekLatencyMs, false);
            }
          }
        }

        // Native Tauri preview uses the retained surface for playback and a
        // clean paused program monitor. Readback remains mandatory whenever
        // an editor overlay needs DOM layering or the surface is unavailable.
        if (
          needsRender &&
          (!nativeSurfaceShown ||
            shouldRenderPausedCanvasDuringNativeHandover(
              pendingHandoverSurfaceHide,
            )) &&
          !nativeOnlySceneBlocked &&
          !nativeDirectSurfacePath &&
          !deferWebViewFallbackForNativeStartup
        ) {
          try {
            // Hold the previous native image while a new seek is decoding. It
            // is visual continuity only; `cachedNativeFrame` remains the
            // separate exact-target readiness signal below.
            let exactNativeFrame = cachedNativeFrame;
            let nativeFrame =
              exactNativeFrame ??
              (nativePausedPath || nativePlaybackPath
                ? nativeDisplayedFrameRef.current
                : null);
            const requestForRender = nativeRequest;

            const canUseNativePreview =
              isTauriRuntime() &&
              requestForRender !== null &&
              !cachedNativeFrame &&
              // Paused seeks await an exact native frame. Continuous native
              // playback is scheduled asynchronously in nativePlaybackInFlight
              // and never blocks the RAF render loop.
              !isPlaying &&
              !nativeDirectSurfacePath &&
              performance.now() >= nativeRetryAt &&
              nativeBlockedKey !== nativeRequestKey;

            if (
              canUseNativePreview &&
              requestForRender &&
              !nativeDirectSurfacePath
            ) {
              const readbackRequest = clampReadbackRequest(requestForRender);
              const readbackRequestKey =
                readbackRequest === requestForRender
                  ? nativeRequestKey
                  : getNativeFrameRequestKey(readbackRequest);
              try {
                const visibleSource: NativePreviewRequestSource = {
                  requestKey: readbackRequestKey,
                  frameIndex,
                  request: readbackRequest,
                  generation: targetGeneration,
                };
                // Capture policy at dispatch time and create the span before
                // requestVisible() so cache hits are recorded, not just misses.
                const pausedReadbackPolicy = {
                  readbackMaxDimension: adaptiveReadbackPolicy.maxDimension,
                  readbackTier: adaptiveReadbackPolicy.currentTier,
                  readbackCadenceFps: adaptiveReadbackPolicy.targetCadenceFps,
                };
                if (nativePerfCollector.isEnabled()) {
                  const pausedSpan = nativePerfCollector.begin(
                    readbackRequest,
                    {
                      view: "webview",
                      surface: "dom-canvas",
                      presenterMode: "bridge",
                      presenterFallbackReason: "paused-exact-frame",
                      runtimeEnvironment: import.meta.env.DEV
                        ? "development"
                        : "production",
                      sessionId: capturedSession.sessionId,
                      qualificationRunId:
                        previewQualificationController.getState().runId ??
                        undefined,
                      scenario:
                        previewQualificationController.getState().status ===
                        "running"
                          ? "qualification"
                          : readbackRequest.mode === "scrub"
                            ? "scrub"
                            : readbackRequest.mode === "frameStep"
                              ? "paused-interaction"
                              : "seek",
                    },
                    pausedReadbackPolicy,
                  );
                  pausedSpan.markDispatchStarted();
                  nativeFrontendPerfSpans.set(readbackRequestKey, pausedSpan);
                }
                if (latestSeekIntent?.scrubSpanId) {
                  const demandDelayUs = Math.max(
                    0,
                    Math.round(
                      (performance.now() - latestSeekIntent.issuedAtMs) * 1000,
                    ),
                  );
                  telemetryCollector.recordScrubDemandDispatched(
                    latestSeekIntent.scrubSpanId,
                    demandDelayUs,
                  );
                }
                const loadedFrame =
                  await nativePreviewScheduler.requestVisible(visibleSource);
                // A seek or play action may have happened while native decode
                // was awaiting FFmpeg/GPU readback. Never commit that stale
                // response to the current program canvas.
                if (!targetStillCurrent()) {
                  const frontendSpan =
                    nativeFrontendPerfSpans.get(readbackRequestKey);
                  frontendSpan?.finish({ stale: true });
                  nativeFrontendPerfSpans.delete(readbackRequestKey);
                  return;
                }
                exactNativeFrame = loadedFrame;
                nativeFrame = loadedFrame;
                nativeDisplayedFrameRef.current = loadedFrame;
                nativeDisplayedFrameRequestKeyRef.current = readbackRequestKey;
                nativeRetryAt = 0;
              } catch (error) {
                // Keep the last native frame visible for this render boundary, then
                // retry this exact request. One failed readback must not
                // permanently disable paused seeking.
                nativeFrame = null;
                const stale = isExpectedStaleNativePreviewError(error);
                if (stale) {
                  // Stale paused work is expected during rapid scrubbing. It
                  // must not trip the renderer circuit breaker or show a
                  // native-only failure toast for an obsolete frame.
                  const frontendSpan =
                    nativeFrontendPerfSpans.get(readbackRequestKey);
                  frontendSpan?.finish({ stale: true });
                  nativeFrontendPerfSpans.delete(readbackRequestKey);
                  nativeRetryAt = 0;
                  return;
                }
                if (nativeFailureKey !== nativeRequestKey) {
                  nativeFailureKey = nativeRequestKey;
                  nativeFailureCount = 0;
                }
                nativeFailureCount += 1;
                // ── Readback failure diagnostic ──
                console.warn(
                  "%c[preview-diag] readback FAILED",
                  "color:#ef4444;font-weight:bold",
                  {
                    attempt: nativeFailureCount,
                    error:
                      error instanceof Error ? error.message : String(error),
                    frameIndex,
                    surfaceReady: nativeSurfaceReadyRef.current,
                    surfaceGeometrySettled:
                      nativeSurfaceGeometrySettledRef.current,
                    willBlock: nativeFailureCount >= 3,
                  },
                );
                if (nativeFailureCount >= 3) {
                  // Repeated invalid payloads are a native-renderer failure, not
                  // a reason to hammer FFmpeg/wgpu every RAF. Wait until the user
                  // changes the target or explicitly seeks again.
                  nativeBlockedKey = nativeRequestKey;
                }
                const frontendSpan =
                  nativeFrontendPerfSpans.get(readbackRequestKey);
                frontendSpan?.finish({
                  stale,
                  cancelled:
                    error instanceof DOMException &&
                    error.name === "AbortError",
                });
                nativeFrontendPerfSpans.delete(readbackRequestKey);
                const isPlaybackOrTransition =
                  isPlaying ||
                  state.clock.state === "playing" ||
                  deferWebViewFallbackForNativeStartup ||
                  !targetStillCurrent();
                const isEofHiccup =
                  error instanceof Error &&
                  error.message.includes("No frame found at") &&
                  timeToRender >= (state.project?.duration ?? 0) - 0.1;
                if (
                  nativeOnlyMode &&
                  !isPlaybackOrTransition &&
                  !stale &&
                  !isEofHiccup
                ) {
                  toast.error(
                    [
                      "Native-only preview",
                      "Native GPU frame rendering failed for the current frame.",
                      error instanceof Error ? error.message : String(error),
                    ].join("\n"),
                    { id: "native-only-preview-blocked", duration: 6000 },
                  );
                }
              }
            }

            // Do not speculative-prefetch paused readback frames. Each item would
            // trigger a full GPU composition plus RGBA readback, and all requests
            // for one source serialize on its decoder mutex. On a seek this turns
            // eight background frames into visible latency for the next target.
            // Playback prefetch uses the retained native surface path instead.

            if (!targetStillCurrent()) {
              return;
            }

            let canvasPaintMs: number | undefined;
            if (nativeFrame && canvasEl) {
              if (
                nativeFrame !== lastPaintedFrameRef.current ||
                canvasEl.width !== nativeFrame.width ||
                canvasEl.height !== nativeFrame.height
              ) {
                const canvasPaintStarted = performance.now();
                const drawn = drawNativeFrameToCanvas(canvasEl, nativeFrame);
                if (!drawn) {
                  throw new Error(
                    "Native preview returned a frame that could not be drawn to the preview canvas",
                  );
                }
                lastPaintedFrameRef.current = nativeFrame;
                canvasPaintMs = performance.now() - canvasPaintStarted;
                onFramePresentedOrPainted(
                  isPlaying,
                  state.project?.frameRate ?? 30,
                  timeToRender,
                );
              } else {
                canvasPaintMs = 0;
              }
              // Handover complete: The DOM canvas has the current paused frame.
              // Ensure the native child surface is hidden whenever DOM canvas owns presentation.
              if (
                pendingHandoverSurfaceHide ||
                (nativeSurfaceShown && !nativeDirectSurfacePath)
              ) {
                if (handoverSafetyTimer !== null) {
                  window.clearTimeout(handoverSafetyTimer);
                  handoverSafetyTimer = null;
                }
                pendingHandoverSurfaceHide = false;
                nativeSurfaceShown = false;
                lastNativePlaybackRequestKey = "";
                tracePlayback("native-pause-handover-canvas-painted", {
                  frameIndex,
                });
                void hideNativeSurfaceWhenIdle().catch(() => undefined);
              }
              if (
                latestSeekIntent?.scrubSpanId &&
                latestSeekIntent.isScrubbing
              ) {
                const elapsedSinceInputUs = Math.max(
                  0,
                  Math.round(
                    (performance.now() - latestSeekIntent.issuedAtMs) * 1000,
                  ),
                );
                telemetryCollector.recordScrubProxyFramePresented(
                  latestSeekIntent.scrubSpanId,
                  elapsedSinceInputUs,
                );
              }
            }
            // Browser/local development has no retained native surface. Paint
            // evaluated text layers through the same package-backed raster
            // bridge so Program Preview is functional before Tauri starts.
            // When nativeFrame is null and native child surface is not shown in Tauri,
            // also fall back to canvas drawing so stickers and text are never left unpainted.
            const needsCanvasFallback =
              !isTauriRuntime() || (!nativeFrame && !nativeSurfaceShown);
            if (
              needsCanvasFallback &&
              canvasEl &&
              scene.visualLayers.some(
                (layer) =>
                  layer.layerType === "text" ||
                  layer.layerType === "media" ||
                  layer.layerType === "drawing",
              )
            ) {
              const browserPaintStarted = performance.now();
              await paintTextLayersToCanvas(
                canvasEl,
                scene,
                isPlaying ? "visible-playback" : "interactive-preview",
                { shouldPaint: targetStillCurrent },
              );
              canvasPaintMs = performance.now() - browserPaintStarted;
            }
            if (nativeFrame && canvasEl) {
              const paintedRequestKey =
                nativeDisplayedFrameRequestKeyRef.current || nativeRequestKey;
              const frontendSpan =
                nativeFrontendPerfSpans.get(paintedRequestKey);
              if (frontendSpan) {
                const pushTimings =
                  pushTimingsByRequestKey.get(paintedRequestKey);
                const nowEpochUs = BigInt(
                  Math.round(
                    (performance.timeOrigin + performance.now()) * 1_000,
                  ),
                );
                frontendSpan.finish({
                  canvasPaintMs,
                  transport: pushTimings ? "push-channel" : "invoke",
                  transportReceiveMs: pushTimings
                    ? Math.max(
                        0,
                        Number(
                          BigInt(
                            Math.round(
                              (performance.timeOrigin +
                                pushTimings.receivedAtMs) *
                                1_000,
                            ),
                          ) - pushTimings.t8EpochUs,
                        ) / 1_000,
                      )
                    : undefined,
                  frameAgeAtPaintMs: pushTimings
                    ? Math.max(
                        0,
                        Number(nowEpochUs - pushTimings.t8EpochUs) / 1_000,
                      )
                    : undefined,
                });
                nativeFrontendPerfSpans.delete(paintedRequestKey);
                pushTimingsByRequestKey.delete(paintedRequestKey);
              }
              if (latestSeekIntent?.scrubSpanId) {
                const elapsedSinceInputUs = Math.max(
                  0,
                  Math.round(
                    (performance.now() - latestSeekIntent.issuedAtMs) * 1000,
                  ),
                );
                if (latestSeekIntent.isScrubbing) {
                  telemetryCollector.recordScrubProxyFramePresented(
                    latestSeekIntent.scrubSpanId,
                    elapsedSinceInputUs,
                  );
                }
                if (latestSeekIntent.isSettling) {
                  telemetryCollector.finishScrubSpan(
                    latestSeekIntent.scrubSpanId,
                    {
                      settledFrameUs: elapsedSinceInputUs,
                      correct: true,
                    },
                  );
                  latestSeekIntent.isSettling = false;
                }
              }
              if (activeTimelineEditStartedAt !== null) {
                const editTotalUs = Math.round(
                  (performance.now() - activeTimelineEditStartedAt) * 1000,
                );
                telemetryCollector.recordPreviewInteraction({
                  interaction: {
                    id: `timeline-edit-${Date.now()}`,
                    name: "timeline-edit",
                    outcome: "completed",
                  },
                  totalTimeUs: editTotalUs,
                  previewContext: previewTelemetryContextRef.current,
                });
                activeTimelineEditStartedAt = null;
              }
            }

            // Smart overlays are already rasterized into the native request. The
            // separate overlay canvas must stay clear to avoid double rendering.
            const smartCanvas = smartOverlayCanvasRefObj.current;
            smartCanvas
              ?.getContext("2d")
              ?.clearRect(0, 0, smartCanvas.width, smartCanvas.height);

            if (!targetStillCurrent()) {
              return;
            }

            // was in-flight (e.g. rapid project switch, React Strict Mode remount).
            // Without this, post-await code would write into a torn-down WebGL context.
            if (!isActive) return;

            const nativeFrameReady =
              !isTauriRuntime() ||
              nativeRequest === null ||
              exactNativeFrame !== null ||
              isPlaying ||
              nativeSurfaceOwnsCurrentFrame;
            if (state.clock.isSeeking && nativeFrameReady) {
              const seekLatencyMs = state.clock.completeSeek();
              if (seekLatencyMs !== null) {
                telemetryCollector.recordSeekSpan(seekLatencyMs, false);
              }
            }
          } catch (error) {
            console.error("[native-preview] paused-frame-failed", {
              frameIndex,
              requestKey: nativeRequestKey,
              textLayers: nativeRequest
                ? nativeTextDebugSummary(nativeRequest)
                : [],
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const currentState = renderStateRef.current;
        const currentFrameIndex = getFrameIndexAtTime(
          currentState.clock.time,
          currentState.clock.frameRate,
        );
        const errorKey = `${currentState.project?.id ?? "unknown-project"}:${currentState.epoch}:${currentFrameIndex}:${message}`;
        if (errorKey !== lastRenderLoopError) {
          lastRenderLoopError = errorKey;
          console.error("[native-preview] render-loop-failed", {
            frameIndex: currentFrameIndex,
            requestKey: lastNativePlaybackRequestKey || undefined,
            error: message,
          });
        }
        forceRenderNeeded = true;
        nativeRetryAt = performance.now() + 250;
      } finally {
        if (renderStateRef.current.clock.state === "playing") {
          traceSlowPlaybackStage("visible-render-loop", renderStartedAt, {
            frameIndex: traceFrameIndex,
            playbackState: renderStateRef.current.clock.state,
            textLayerCount: traceTextLayerCount,
            renderInFlightAtStart: wasRenderInFlightAtStart,
          });
        }
        renderInFlight = false;
        const latest = renderStateRef.current;
        const hasPendingVisualChange =
          latest.clock.state === "playing" ||
          forceRenderNeeded ||
          latest.clips !== lastRenderedClips ||
          latest.tracks !== lastRenderedTracks ||
          latest.transitions !== lastRenderedTransitions ||
          latest.project !== lastRenderedProject ||
          getFrameIndexAtTime(latest.clock.time, latest.clock.frameRate) !==
            lastRenderedFrameIndex;
        if (hasPendingVisualChange) {
          // always schedule via requestAnimationFrame (scheduleNextFrame).
          // The previous path used window.setTimeout(callback, delay) when the render
          // overshot the project frame interval, attempting to re-align the next wakeup
          // with the audio-clock frame boundary. This was counter-productive:
          //   • setTimeout is not VSync-synchronised — it fires at an arbitrary position
          //     in the display refresh cycle, creating a phase offset that produces
          //     micro-stutter even when average FPS is within budget.
          //   • The delay formula (frameInterval − renderMs % frameInterval) can schedule
          //     wakeups 2+ VSync slots late on 30fps projects with renders ≈ 35ms.
          //   • With the native surface path, frame delivery is already
          //     fire-and-forget; there is no GPU work inside the RAF callback to pace.
          //   • For the WebView readback path, adaptiveReadbackPolicy.canDispatchPlayback()
          //     already enforces cadence; a double-throttle via setTimeout is redundant.
          // requestAnimationFrame is compositor-VSync-aligned by design and coalesces
          // callbacks to the next available display frame automatically. The dirty check
          // inside renderLoop (mightNeedRender) skips work when the audio-clock has not
          // advanced to a new frame, so 30fps projects still produce at most 30 presents
          // per second regardless of how often RAF fires.
          scheduleNextFrame();
        }
      }
    };

    const unsubscribeTransformGeometry = transformController.onDragGeometry(
      (geometry, sessionId, revision) => {
        const active = transformController.getActiveTransform();
        if (!active) return;

        void nativeEditorOverlayManager.ensureGuidePixelRegistered();
        beginOrUpdateDragPreview(
          dragPreviewState,
          active.clipId,
          geometry,
          sessionId,
          revision,
        );
        dispatchDragGeometryFrame({
          isActive,
          renderInFlight,
          submitTransformOnlyDragFrame,
          markForceRender: () => {
            forceRenderNeeded = true;
          },
          scheduleNextFrame,
        });
      },
    );
    const unsubscribeTransformEnd = transformController.onDragEnd(
      (sessionId, finalGeometry) => {
        endDragPreview(
          dragPreviewState,
          sessionId,
          finalGeometry,
          renderStateRef.current.clips,
        );
        forceRenderNeeded = true;
        scheduleNextFrame();
      },
    );

    let lastSubscriberClockState: "playing" | "paused" | "stopped" =
      clock.state;
    const unsubscribeClock = clock.subscribe((newClockState) => {
      forceRenderNeeded = true;
      transportRevision += 1;
      // Only invalidate the prefetch cache and circuit-breakers
      // on actual transport events (play/pause/stop state changes).
      // The clock notifies at up to 10fps during steady playback; resetting the
      // prefetch neighborhood that often discards useful look-ahead frames and
      // makes frame-stepping feel sluggish. The render loop itself clears
      // visibleRequestGeneration/setVisibleGeneration whenever the frame key
      // changes, so time-tick notifications don't need to do it too.
      const wasStateChange = newClockState.state !== lastSubscriberClockState;
      lastSubscriberClockState = newClockState.state;
      if (wasStateChange) {
        visibleRequestGeneration += 1;
        nativePreviewScheduler.setVisibleGeneration();
        // A play/pause/stop transition is a new opportunity for native decode.
        // Clear the per-target circuit breaker without re-enabling retries every RAF.
        nativeBlockedKey = "";
        nativeFailureCount = 0;
        nativeRetryAt = 0;
        if (newClockState.state === "playing") {
          scheduleUpcomingNativeTextPrefetch();
        } else {
          playbackPushBridge?.stop();
        }
      }
      scheduleNextFrame();
    });

    let unlistenMaskEviction: (() => void) | undefined;
    let unlistenRasterEviction: (() => void) | undefined;
    if (isTauriRuntime()) {
      listenForNativeMaskEviction((assetIds) => {
        for (const assetId of assetIds) {
          purgeMaskFromRegistry(assetId);
          traceCutoutEvent(
            "bridge",
            `Purged evicted mask asset '${assetId}' from JS cache`,
          );
        }
        if (isActive && renderStateRef.current.clock.state !== "playing") {
          scheduleNextFrame();
        }
      })
        .then((unlisten) => {
          unlistenMaskEviction = unlisten;
        })
        .catch(() => undefined);

      listenForNativeRasterEviction((assetIds) => {
        nativeRasterBridge.evict(assetIds);
        if (isActive && renderStateRef.current.clock.state !== "playing") {
          scheduleNextFrame();
        }
      })
        .then((unlisten) => {
          unlistenRasterEviction = unlisten;
        })
        .catch(() => undefined);
    }

    const unsubscribeLifecycleWakeup =
      appLifecycleCoordinator.onForegroundWakeup(() => {
        if (!isActive) return;
        const isHealthyPlaying =
          renderStateRef.current.clock.state === "playing" &&
          !nativePlaybackRenderFailed &&
          nativeContinuousBlockedRevision === "";
        nativeContinuousFailureStreak = 0;
        nativeContinuousBlockedRevision = "";
        nativePlaybackRenderFailed = false;
        nativeBlockedKey = "";
        nativeFailureKey = "";
        nativeFailureCount = 0;
        nativeRetryAt = 0;
        // During healthy continuous playback, the native render session and
        // audio clock keep advancing without interruption. Bumping
        // visibleRequestGeneration here would trigger a recency cancellation
        // barrier that wipes lookahead and forces dirty GOP recovery.
        if (!isHealthyPlaying) {
          lastNativePlaybackRequestKey = "";
          nativePlaybackInFlight = null;
          visibleRequestGeneration += 1;
          nativePreviewScheduler.setVisibleGeneration(visibleRequestGeneration);
        }
        forceRenderNeeded = true;
        scheduleNextFrame();
      });

    const unsubscribeLifecycleSleep = appLifecycleCoordinator.onBackgroundSleep(
      () => {
        if (!isActive) return;
        lastNativePlaybackRequestKey = "";
      },
    );

    scheduleNextFrame();
    return () => {
      // tracePlayback("playback-loop-stop", {
      //   projectId: project.id,
      //   sessionId: capturedSession.sessionId,
      //   playbackState: clock.state,
      //   surfaceReady: nativeSurfaceReadyRef.current,
      //   surfacePresenting: nativeSurfaceShown,
      //   renderInFlight,
      // });
      isActive = false;
      void nativeEditorOverlayManager.cleanupLingeringAssets();
      unsubscribeLifecycleWakeup();
      unsubscribeLifecycleSleep();
      if (unlistenMaskEviction) unlistenMaskEviction();
      if (unlistenRasterEviction) unlistenRasterEviction();
      unsubscribeClock();
      unsubscribeSeekIntent?.();
      unsubscribeTransformGeometry();
      unsubscribeTransformEnd();
      nativePreviewScheduler.dispose();
      playbackPushBridge?.stop();
      if (pushBridgeReady)
        void closeNativePlaybackPushStream().catch(() => undefined);
      if (nativeTextPrefetchTimer !== null) {
        window.clearTimeout(nativeTextPrefetchTimer);
        nativeTextPrefetchTimer = null;
      }
      if (wakeNativeRenderLoopRef.current === scheduleNextFrame) {
        wakeNativeRenderLoopRef.current = null;
      }
      // Clear module-level registry if this instance still owns it.
      if (_globalPreviewWakeFn === scheduleNextFrame) {
        _globalPreviewWakeFn = null;
      }
      unregisterRepaintHandler();
      unregisterWakeHandler();
      if (rafId !== null) cancelAnimationFrame(rafId);
      frameScheduled = false;
      if (handoverSafetyTimer !== null) {
        window.clearTimeout(handoverSafetyTimer);
        handoverSafetyTimer = null;
      }
      pendingHandoverSurfaceHide = false;
      setActiveProgramPreviewPresenter(null);
      if (nativeSurfaceShown) {
        nativeSurfaceShown = false;
        void hideNativeSurfaceWhenIdle().catch(() => undefined);
      }
      standaloneVideoCache.forEach((video) => {
        try {
          video.pause();
          video.removeAttribute("src");
          video.load();
          video.remove();
        } catch {
          // ignore
        }
      });
      standaloneVideoCache.clear();
      standaloneImageCache.clear();
      abandonPausedNativeDemand("superseded", false);
      unlistenStartupMilestone?.();
      unlistenPlaybackStats?.();
      unlistenPlaybackProgress?.();
      unlistenPerfDriverTransport?.();
      unlistenPerfDriverProbe?.();
      unlistenDemandPresentation?.();
      unlistenDemandTerminal?.();
    };
    // Viewport values (scale, offsetX, offsetY, canvasWidth, canvasHeight) are
    // now read from renderStateRef inside the loop, so they are NOT listed as deps here.
    // Project?.id instead of full project object (updateProject always creates
    // a new reference, so `project` as a dep would restart the loop on every store write).
    // Audit 4.6 fix: nativeSurfaceReady removed from deps — it is now read from
    // nativeSurfaceReadyRef.current inside the loop, preventing the loop from restarting
    // (and emitting a blank frame) on every native surface probe and window resize.
  }, [canvasEl, project?.id, projectInitializing, activeSession?.sessionId]);

  // Wake the paused native renderer for timeline edits, text input, seeks,
  // and viewport changes. When actively playing, the RAF loop runs continuously;
  // do not trigger wake loops on every clock tick.
  useEffect(() => {
    if (clock.state !== "playing") {
      wakeNativeRenderLoopRef.current?.();
    }
  }, [
    clips,
    tracks,
    transitions,
    mediaAssets,
    epoch,
    dimensions.width,
    dimensions.height,
    displayWidth,
    displayHeight,
    previewQuality,
    nativeSurfaceError,
    project?.canvasBackground,
  ]);

  useEffect(() => {
    setActiveContext("program");
    if (typeof window !== "undefined") {
      (
        window as unknown as { __CLYPRA_PREVIEW_DEBUG__?: unknown }
      ).__CLYPRA_PREVIEW_DEBUG__ = {
        getPlaybackState: () => clock.getState(),
        getPreviewOutputMode: () =>
          previewTelemetryContextRef.current.surface === "native-surface"
            ? "native-surface"
            : "dom-readback",
      };
    }
  }, [setActiveContext, clock]);

  if (!project) return null;

  const duration = clock.duration > 0 ? clock.duration : (project.duration || 0);
  const frameRate = project.frameRate ?? 30;
  const step = 1 / Math.max(1, frameRate);

  return (
    <div
      data-preview-space="program"
      className="flex-1 bg-surface-workspace flex flex-col min-h-0 min-w-0 overflow-hidden border-l border-t border-border-default/60"
    >
      <div className="flex-1 min-h-0 min-w-0 flex items-center justify-center overflow-hidden bg-surface-workspace relative">
        {import.meta.env.DEV && nativeSurfaceError && (
          <div className="absolute top-3 left-3 z-40 px-2.5 py-1 rounded bg-danger/20 border border-danger/40 text-[11px] text-danger font-medium pointer-events-none">
            Preview surface unavailable: {nativeSurfaceError}
          </div>
        )}
        <div
          ref={previewContainerCallback}
          onPointerDownCapture={handlePreviewPointerDownCapture}
          className={cn(
            "w-full h-full flex items-center justify-center relative z-10 overflow-hidden",
            isPanning && "cursor-grabbing",
            spacePressed && !isPanning && "cursor-grab",
          )}
        >
          {dimensions.width > 0 && dimensions.height > 0 ? (
            <div
              ref={nativeSurfaceTargetCallback}
              data-testid="program-preview-viewport"
              className="relative flex shrink-0 items-center justify-center overflow-visible bg-black ring-1 ring-border-default/50 shadow-2xl"
              style={{
                width: displayWidth,
                height: displayHeight,
                transform:
                  viewport.panX !== 0 || viewport.panY !== 0
                    ? `translate3d(${Math.round(viewport.panX)}px, ${Math.round(viewport.panY)}px, 0)`
                    : undefined,
              }}
            >
              <>
                {previewBackgroundLayer && (
                  <div
                    data-testid="program-preview-background"
                    className={cn(
                      "absolute inset-0 z-0 pointer-events-none overflow-hidden",
                      previewBackgroundLayer.className,
                    )}
                    style={previewBackgroundLayer.style}
                  />
                )}
                <canvas
                  ref={canvasRef}
                  data-testid="program-preview-canvas"
                  style={{
                    position: "relative",
                    zIndex: 1,
                    width: displayWidth,
                    height: displayHeight,
                    imageRendering: "auto",
                    background: "transparent",
                  }}
                />
                <canvas
                  ref={smartOverlayCanvasRef}
                  data-testid="program-preview-smart-overlay-canvas"
                  width={displayWidth}
                  height={displayHeight}
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 2,
                    pointerEvents: "none",
                    width: displayWidth,
                    height: displayHeight,
                    background: "transparent",
                  }}
                />

                <NativeInteractionOverlay
                  canvasWidth={canvasWidth}
                  canvasHeight={canvasHeight}
                  scale={scale}
                  zoom={viewport.zoom}
                  displayWidth={displayWidth}
                  displayHeight={displayHeight}
                  currentTime={clock.time}
                  visible={clock.state !== "playing" && !isAnyModalOpen}
                  disabled={isPanning || spacePressed}
                />
                {drawingMode && (
                  <DrawingOverlay
                    displayWidth={displayWidth}
                    displayHeight={displayHeight}
                  />
                )}
                {compareWipeEnabled && (
                  <CompareWipeOverlay
                    displayWidth={displayWidth}
                    displayHeight={displayHeight}
                  />
                )}

                <SafeOverlay
                  visible={
                    showSafeOverlay &&
                    getActiveProgramPreviewPresenter() !== "native-surface"
                  }
                  displayWidth={displayWidth}
                  displayHeight={displayHeight}
                  displayOffset={{ x: offsetX, y: offsetY }}
                />
                {karaokeOverlayEnabled && <KaraokeCaptions />}
                {playbackStats && clock.state === "playing" && (
                  <div className="absolute top-3 left-3 z-30 pointer-events-none flex items-center gap-2 px-2.5 py-1 rounded-md bg-surface-floating/90 backdrop-blur-md border border-border-default text-[11px] font-mono text-text-primary shadow-lg select-none">
                    <span className="inline-block w-2 h-2 rounded-full bg-status-success animate-pulse" />
                    <span>{playbackStats.fps} fps</span>
                    <span className="text-text-muted">•</span>
                    <span>{playbackStats.avgTotalMs.toFixed(1)}ms</span>
                    <span className="text-text-muted">•</span>
                    <span className="text-status-success">
                      {playbackStats.hitRatePercent.toFixed(0)}% cached
                    </span>
                    {playbackStats.stackedStreams > 1 && (
                      <>
                        <span className="text-text-muted">•</span>
                        <span className="text-status-warning">
                          {playbackStats.stackedStreams} streams
                        </span>
                      </>
                    )}
                  </div>
                )}
              </>
            </div>
          ) : (
            <div className="text-text-muted">Loading preview...</div>
          )}
        </div>

        {/* {clips.length === 0 && (
          <div
            className="absolute inset-0 flex items-center justify-center z-20 pointer-events-none mx-auto"
            style={{ width: displayWidth, height: displayHeight }}
          >
            <div className="text-center space-y-3">
              <div className="text-sm font-medium text-text-muted">
                No clips in sequence
              </div>
              <div className="text-xs text-text-muted/80 space-y-1 font-mono">
                <div>
                  {canvasWidth}×{canvasHeight} • {frameRate}fps
                </div>
                <div className="text-text-muted/60">Rec.709</div>
              </div>
            </div>
          </div>
        )} */}
        <PreviewZoomMinimap
          displayWidth={displayWidth}
          displayHeight={displayHeight}
        />
      </div>

      <ConnectedProgramTransport
        duration={duration}
        frameRate={frameRate}
        disabled={clips.length === 0}
        programInPoint={programInPoint}
        programOutPoint={programOutPoint}
        programLoopEnabled={programLoopEnabled}
        onMarkIn={() => {
          const time = clampAndSnapProgramTime(clock.time, duration, frameRate);
          markProgramIn(time);
          activeSession?.programContext?.setInPoint(time);
        }}
        onMarkOut={() => {
          const time = clampAndSnapProgramTime(clock.time, duration, frameRate);
          markProgramOut(time);
          activeSession?.programContext?.setOutPoint(time);
        }}
        onClearMarks={() => {
          markProgramIn(null);
          markProgramOut(null);
          setProgramLoopEnabled(false);
          activeSession?.programContext?.clearMarks();
          activeSession?.programContext?.setLoopPlayback(false);
        }}
        onToggleLoop={() => {
          const next = !programLoopEnabled;
          setProgramLoopEnabled(next);
          activeSession?.programContext?.setLoopPlayback(next);
        }}
        onPlayPause={() => {
          if (clips.length === 0) return;
          // INVESTIGATION ONLY — remove before Phase 6
          traceAudioEvent("T0", "Play button click", {
            source: "ConnectedProgramTransport",
          });
          setActiveContext?.("program");
          // INVESTIGATION ONLY — remove before Phase 6
          if (clock.state !== "playing") {
            traceAudioEvent("T1", "transport.play() entry", {});
            setSpeedMenuOpen(false);
            setAspectMenuOpen(false);
            useUIStore.getState().dismissAllOverlaysForPlayback();
            transportPlay();
          } else {
            transportPause();
          }
        }}
        onSeek={(time) => {
          if (clips.length === 0) return;
          transportSeek(clampAndSnapProgramTime(time, duration, frameRate));
        }}
        onScrubStart={(time) => {
          if (clips.length === 0) return;
          transportBeginScrub(
            clampAndSnapProgramTime(time, duration, frameRate),
            "preview-transport",
          );
        }}
        onScrubUpdate={(time) => {
          if (clips.length === 0) return;
          transportUpdateScrub(
            clampAndSnapProgramTime(time, duration, frameRate),
          );
        }}
        onScrubEnd={(time) => {
          if (clips.length === 0) return;
          transportEndScrub(clampAndSnapProgramTime(time, duration, frameRate));
        }}
        formatTime={formatTime}
        onStepBack={(currentTime) => {
          if (clips.length === 0) return;
          const targetTime = Math.max(0, currentTime - step);
          transportSeek(
            clampAndSnapProgramTime(targetTime, duration, frameRate),
            { mode: "frameStep", quality: "full" },
          );
        }}
        onStepForward={(currentTime) => {
          if (clips.length === 0) return;
          const targetTime = Math.min(duration, currentTime + step);
          transportSeek(
            clampAndSnapProgramTime(targetTime, duration, frameRate),
            { mode: "frameStep", quality: "full" },
          );
        }}
        speedMenuRef={speedMenuRef}
        speedMenuOpen={speedMenuOpen}
        setSpeedMenuOpen={setSpeedMenuOpen}
        transportSetSpeed={transportSetSpeed}
        aspectMenuRef={aspectMenuRef}
        aspectMenuOpen={aspectMenuOpen}
        setAspectMenuOpen={setAspectMenuOpen}
        previewAspectPreset={previewAspectPreset}
        selectAspectPreset={selectAspectPreset}
        canvasWidth={canvasWidth}
        canvasHeight={canvasHeight}
        isMuted={isMuted}
        setIsMuted={setIsMuted}
        volume={volume}
        setVolume={setVolume}
      />
    </div>
  );
};

/** @deprecated Import NativeProgramPreview. Kept temporarily for downstream integrations. */
