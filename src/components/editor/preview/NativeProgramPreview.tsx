import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  drawNativeFrameToCanvas,
  resetSmoothPlaybackTracking,
  onFramePresentedOrPainted,
  registerGlobalPreviewWakeFn,
  clearGlobalPreviewWakeFnIfMatch,
  wakeNativeProgramPreviewRenderLoop,
  getWebViewReadbackLimit,
  capWebViewRenderTarget,
  clampReadbackRequest,
  resolvePausedCanvasRenderTarget,
  shouldAcceptProgressiveScrubFrame,
} from "./programReadbackCanvas";
export { wakeNativeProgramPreviewRenderLoop };
import {
  PreviewPresenterAuthority,
  CanvasPresenter,
  NativeSurfacePresenter,
  canSubmitDirectNativeSurfacePresentation,
  getNativePresentationRequestToken,
  shouldSkipStaleNativePresentationRequest,
} from "./presenters";
import { ConnectedProgramTransport } from "./ConnectedProgramTransport";
import { NativeProgramPreviewStage } from "./NativeProgramPreviewStage";
import { useProgramAspectAndLayout } from "./useProgramAspectAndLayout";
import { useProgramStageInteractions } from "./useProgramStageInteractions";
import { useProgramBrowserFallback } from "./useProgramBrowserFallback";
import { useProgramTelemetryAndMetrics } from "./useProgramTelemetryAndMetrics";
import {
  ensureNativeRequestFonts,
  reRegisterNativeBridgeAssets,
} from "./programAssetHelpers";
import { createProgramBodyMaskPipeline } from "./programBodyMaskPipeline";
import {
  createProgramLookaheadPrefetch,
  LOOKAHEAD_PRIME_FRAMES,
} from "./programLookaheadPrefetch";
import { useTimelineCacheStore } from "@/core/playback/timelineCacheStatus";
import {
  usePlaybackStatus,
  usePlaybackControls,
  useTransportControls,
  getPlaybackClock,
} from "@/hooks/usePlaybackClock";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useCaptionKineticPreviewStore } from "@/store/captionKineticPreviewStore";
import { useUIStore } from "@/store/uiStore";
import { useSettingsStore } from "@/store/settingsStore";
import {
  ensureEditProxiesForAssets,
  setProxyConfig,
  subscribeProxyRegistry,
} from "@/core/media/proxyRegistry";
import {
  getActiveSessionOrNull,
  subscribeToSessionChanges,
  type ProjectSession,
} from "@/core/runtime/ProjectSession";
import { appLifecycleCoordinator } from "@/core/runtime/AppLifecycleCoordinator";
import {
  getPreviewInteractionCoordinator,
  getTransformController,
} from "@/core/interactions";
import { useViewportState } from "@/hooks/useViewportController";
import { useRecordingStore } from "@/store/recordingStore";
import { useNativeSurfaceController } from "./useNativeSurfaceController";
import {
  beginOrUpdateDragPreview,
  createDragPreviewSessionState,
  endDragPreview,
  resolveDragPreviewCaptionTracks,
  resolveDragPreviewRenderClips,
} from "./dragPreviewGeometry";
import {
  getActivePreviewRoute,
  setActivePreviewRoute,
} from "@/core/preview/programPreviewPresenterState";
import {
  choosePreviewRoute,
  getPreviewPlatformCapabilities,
} from "./previewRoutePolicy";
import {
  registerPreviewRepaintHandler,
  registerPreviewWakeHandler,
  forceRepaintNativeProgramPreview,
  requestPreviewRepaint,
  getPreviewInvalidationGeneration,
  isPreviewInvalidationCurrent,
} from "@/core/preview/previewRepaintCoordinator";
import type { PreviewInvalidation } from "@/core/preview/previewRepaintCoordinator";
import { buildPreviewRenderAudit } from "@/core/preview/previewRenderAudit";
export { forceRepaintNativeProgramPreview };
import {
  PreviewQualityManager,
  PreviewQualityTier,
} from "./PreviewQualityManager";
import {
  applyPreviewHardwarePolicy,
  PreviewPerformancePolicyController,
} from "./previewHardwarePolicy";
import { type Clip } from "@/types";
import type { EvaluatedScene } from "@/core/evaluation/types";
import { formatTime } from "@/lib/utils/timeFormatting";
import { isClipActiveAtTime } from "@/lib/timeline/timelineClip";
import { useAudioSyncEngine } from "@/hooks/useAudioSyncEngine";
import { toast } from "@/lib/toast";
import { useI18n } from "@/i18n";
import {
  isLinuxPlatform,
  isMacOSPlatform,
  isWindowsPlatform,
} from "@/lib/platform/windowPlatform";
import {
  type PreviewPlatform,
} from "./previewPresenterPolicy";

import { getFrameIndexAtTime, getFrameStartTime } from "@/lib/utils/frameTime";
import { clampAndSnapProgramTime } from "@/lib/timeline/programTimelineBridge";
import type { SeekIntent } from "@/core/playback/seekController";
import {
  cancelNativePreviewRequests,
  isTauriRuntime,
  presentNativeFrame,
  configureNativePlaybackRender,
  updateNativePlaybackRender,
  submitNativePlaybackDemand,
  abandonNativePlaybackDemand,
  renderNativeFrame,
  openNativePlaybackPushStream,
  submitNativePlaybackPushFrame,
  acknowledgeNativePlaybackPushFrame,
  closeNativePlaybackPushStream,
  listenForNativePlaybackProgress,
  listenForPerfDriverTransport,
  listenForPerfDriverExport,
  listenForPerfDriverProbe,
  emitNativeDiagnostic,
  getRuntimeFlagProfile,
  listenForNativeDiagnostics,
  listenForNativePlaybackStats,
  listenForNativePlaybackStartup,
  listenForNativePlaybackDemandPresented,
  listenForNativePlaybackDemandTerminal,
  listenForNativeMaskEviction,
  listenForNativeRasterEviction,
  recordColdStartSpan,
} from "@/lib/platform/tauri";
import { NativePlaybackWatchdog } from "@/core/playback/nativePlaybackWatchdog";
import { perfLogService } from "@/services/perfLogService";
import { dlog, dspan, nextFlowId } from "@/lib/devLog";
import {
  buildCompositionMetrics,
  type CompositionMetricSample,
} from "@/core/perf/compositionMetrics";
import { shouldUseNativeFrameRequest } from "./nativeVideoPreview";
import { resolveDrawableTextSources } from "@/core/render/textRenderSourcePolicy";

import type { SmartOverlayClip } from "@/types/smartOverlay";
import { paintCanvasLayersToCanvas } from "./nativeTextPreview";
import { useCaptionStore } from "@/store/captionStore";
import { useEffectsStore } from "@/features/text-effects/store/effectsStore";
import {
  canPresentPausedFrameOnNativeSurface,
  shouldRenderPausedCanvasDuringNativeHandover,
  shouldRetainNativeSurfaceForPausedCanvasHandover,
} from "./pausedNativeSurfaceEligibility";
import { NativeEditorOverlayManager } from "./nativeEditorOverlay";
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
  isJpg1FramePayload,
  isUnchangedFramePayload,
  isExpectedStaleNativePreviewError,
} from "./nativeVideoPreview";
import {
  NativePreviewFrameScheduler,
  type NativePreviewRequestSource,
} from "./nativePreviewScheduler";
import { PlaybackPushBridge } from "./playbackPushBridge";
import { AdaptiveReadbackPolicy } from "./adaptiveReadbackPolicy";
import { previewQualificationController } from "@/core/playback/previewPerformanceContract";
import {
  NativeSurfaceOutput,
  WebViewCanvasOutput,
} from "@/core/playback/previewOutputAdapters";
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

let hasRecordedTimelineEvaluate = false;
let hasRecordedFirstFrameRequest = false;
let hasRecordedFirstFrameReceived = false;

export const NativeProgramPreview: React.FC = () => {
  const { t } = useI18n();
  const drawingMode = useUIStore((s) => s.drawingMode);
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
  const captionTracks = useTimelineStore((s) => s.captionTracks);
  const transitions = useTimelineStore((s) => s.transitions);
  const timelineEpoch = useTimelineStore((s) => s.epoch);
  const captionPreview = useCaptionKineticPreviewStore();
  const activeCaptionPreview = captionPreview.baseTracks === captionTracks ? captionPreview : null;
  const epoch = activeCaptionPreview?.tracks ? -(activeCaptionPreview.revision + 1) : timelineEpoch;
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
  const showShortcutsModal = useUIStore((s) => s.showShortcutsModal);
  const activeCurveEditor = useUIStore((s) => s.activeCurveEditor);
  const activeOverlayIds = useUIStore((s) => s.activeOverlayIds);
  const showSafeOverlay = useUIStore((s) => s.showSafeOverlay);

  const isAnyModalOpen = Boolean(
    showSettingsModal ||
    showExportModal ||
    showNewProjectModal ||
    showTransferModal ||
    showAccountModal ||
    showShortcutsModal ||
    activeCurveEditor !== null ||
    activeOverlayIds.length > 0,
  );

  const viewport = useViewportState();

  const previewQuality = useSettingsStore((s) => s.previewQuality);
  const setPreviewQuality = useSettingsStore((s) => s.setPreviewQuality);
  const proxyEditingEnabled = useSettingsStore((s) => s.proxyEditingEnabled);
  const proxyResolution = useSettingsStore((s) => s.proxyResolution);
  const proxyPolicy = useSettingsStore((s) => s.proxyPolicy);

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
    // Runtime flag profile is no longer needed for playbackTrace.
  }, []);

  useEffect(() => {
    // Perf-phase diagnostics are no longer forwarded to nativePerfCollector.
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

  const [aspectMenuOpen, setAspectMenuOpen] = useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = useState(false);
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
  const nativeOnlyBlockersKeyRef = useRef("");

  const anyPreviewMenuOpen = aspectMenuOpen || speedMenuOpen || qualityMenuOpen;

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
        if (
          drawNativeFrameToCanvas(canvasEl, nativeDisplayedFrameRef.current)
        ) {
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
  const previewSurfaceModeRef = useRef<"native-surface" | "dom-canvas">(
    "dom-canvas",
  );
  const previewContextIdRef = useRef(0);
  const lastPreviewContextFingerprintRef = useRef("");
  const nativeGpuAdapterNameRef = useRef<string | null>(null);
  const nativeGpuDeviceTypeRef = useRef<string | null>(null);
  const previewPerformancePolicyRef = useRef(
    new PreviewPerformancePolicyController(),
  );
  const prevDurationRef = useRef<number>(0);
  const prevFrameRateRef = useRef<number>(0);
  const isMutedRef = useRef(isMuted);
  const volumeRef = useRef(volume);
  isMutedRef.current = isMuted;
  volumeRef.current = volume;

  const renderStateRef = useRef({
    captionTracks,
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
  const timelineMutationKeyRef = useRef<string | null>(null);
  const { playbackStats } = useProgramTelemetryAndMetrics({
    previewPerformancePolicyRef,
    nativeGpuAdapterNameRef,
    nativeGpuDeviceTypeRef,
  });

  useEffect(() => {
    wakeNativeRenderLoopRef.current?.();
  }, [compareWipeEnabled, compareWipePosition]);
  renderStateRef.current.captionTracks = activeCaptionPreview?.tracks ?? captionTracks;
  renderStateRef.current.clips = activeCaptionPreview?.clips ?? clips;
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
    clipVersion: computeClipVersion(activeCaptionPreview?.clips ?? clips, transitions) +
      (activeCaptionPreview?.tracks ? `:caption-preview:${activeCaptionPreview.revision}` : ""),
    assetsVersion: computeAssetsVersion(mediaAssets),
    effectsStoreVersion: computeEffectsStoreVersion(
      useEffectsStore.getState().definitions,
    ),
  };

  const {
    canvasWidth,
    canvasHeight,
    scale,
    offsetX,
    offsetY,
    displayWidth,
    displayHeight,
    isPanning,
    spacePressed,
    nativeSurfaceViewportReady,
    previewBackgroundLayer,
    previewAspectPreset,
    selectAspectPreset,
  } = useProgramAspectAndLayout({
    project,
    hasActiveBodyCutout: clips.some((clip) =>
      clip.effects?.some(
        (effect) =>
          effect.intensity > 0.001 &&
          (effect.renderer === "body_cutout" || effect.effectId === "body_cutout" ||
            effect.renderer === "subject_cutout" || effect.effectId === "subject_cutout"),
      ),
    ),
    updateProject,
    dimensions,
    viewport,
    previewContainerRef,
    setAspectMenuOpen,
  });

  useProgramBrowserFallback({
    canvasEl,
    projectId: project?.id,
    projectInitializing,
    epoch,
    clock,
    renderStateRef,
  });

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

  // All React-observable scene changes enter the same monotonic invalidation
  // authority used by async raster completion and external preview actions.
  // This effect is event-driven; it does not run in the steady playback RAF.
  useEffect(() => {
    requestPreviewRepaint("scene-state-change", "scene", clock.time);
  }, [
    clips,
    tracks,
    transitions,
    mediaAssets,
    project,
    epoch,
    displayWidth,
    displayHeight,
    viewport.zoom,
    clock,
  ]);

  const { handlePreviewPointerDownCapture } = useProgramStageInteractions({
    isPanning,
    spacePressed,
    clearSelection,
  });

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
    const nativeSurfacePresenter = new NativeSurfacePresenter();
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
    let lastLoggedEmptyNativeVideoSignature = "";
    let lastDomHandoffKey = "";
    let domHandoffStartedAt = 0;
    let lastLoggedDomCanvasPaintKey = "";
    const canvasPresenter = new CanvasPresenter();
    let pendingPreviewInvalidation: PreviewInvalidation | null = null;
    let lastCompositionRollupAt = 0;
    const compositionSamples: CompositionMetricSample[] = [];
    let nativeReadinessQueueKey = "";
    const adaptiveReadbackPolicy = new AdaptiveReadbackPolicy(
      getWebViewReadbackLimit(),
    );

    const detectPreviewPlatform = (): PreviewPlatform =>
      isWindowsPlatform()
        ? "windows"
        : isMacOSPlatform()
          ? "macos"
          : isLinuxPlatform()
            ? "linux"
            : "unknown";

    const presenterAuthority = new PreviewPresenterAuthority();
    let startupCanvasFramePainted = false;
    const setNativeSurfaceShown = (
      shown: boolean,
      reason: string,
      fields: Record<string, unknown> = {},
    ): void => {
      const caps = getPreviewPlatformCapabilities(detectPreviewPlatform());
      if (shown) {
        presenterAuthority.commitNativeSurfaceVisible(reason, {
          isPlaying: clock.state === "playing",
          allowPausedNativeSurface: caps.nativePausedSurface,
          fields,
        });
      } else {
        presenterAuthority.commitCanvasInteractive(reason, fields);
      }
    };
    const nativePlaybackWatchdog = new NativePlaybackWatchdog();
    let unlistenStartupMilestone: (() => void) | null = null;
    let unlistenPlaybackStats: (() => void) | null = null;
    let unlistenPlaybackProgress: (() => void) | null = null;
    let unlistenPerfDriverTransport: (() => void) | null = null;
    let unlistenPerfDriverExport: (() => void) | null = null;
    let unlistenPerfDriverProbe: (() => void) | null = null;
    let unlistenDemandPresentation: (() => void) | null = null;
    let unlistenDemandTerminal: (() => void) | null = null;
    let lastNativePlaybackRequestKey = "";
    let staleNativePresentationRequestToken = "";
    if (isTauriRuntime()) {
      void listenForNativePlaybackStartup(({ stage }) => {
        if (stage === "first-native-frame-presented") {
          setNativeSurfaceShown(true, stage, {
            timelineTime: renderStateRef.current.clock.time,
            timelineEpoch: renderStateRef.current.epoch,
          });
        }
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenStartupMilestone = fn;
      });

      void listenForNativePlaybackStats((stats) => {
        if (stats.framesRendered > 0) {
          setNativeSurfaceShown(true, "playback-stats-first-frame", {
            framesRendered: stats.framesRendered,
            timelineTime: renderStateRef.current.clock.time,
            timelineEpoch: renderStateRef.current.epoch,
          });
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
        nativePlaybackWatchdog.recordPresentation(
          frameIndex,
          performance.now(),
        );
        setNativeSurfaceShown(true, "native-playback-progress-first-frame", {
          frameIndex,
          timelineTime: clock.time,
          timelineEpoch: renderStateRef.current.epoch,
        });
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenPlaybackProgress = fn;
      });
      void listenForPerfDriverTransport(({ action, timeSeconds }) => {
        const wasPlaying = clock.state === "playing";
        const activeTransportAuthority =
          getActiveSessionOrNull()?.transportAuthority ?? null;
        if (action === "play") {
          activeTransportAuthority?.setActiveContext("program");
          activeTransportAuthority?.play();
        } else if (action === "pause") {
          activeTransportAuthority?.pause();
        } else if (action === "seek") {
          const targetTime =
            typeof timeSeconds === "number" && Number.isFinite(timeSeconds)
              ? Math.max(0, timeSeconds)
              : 0;
          if (activeTransportAuthority) {
            activeTransportAuthority.setActiveContext("program");
            activeTransportAuthority.seek(targetTime);
          } else {
            clock.seek(targetTime, { keepPlaying: false });
          }
        }
        if (clock.state === "playing") {
          import("@tauri-apps/api/core")
            .then(({ invoke }) => {
              void invoke("notify_perf_driver_transport_state", {
                state: clock.state,
              });
            })
            .catch(() => {});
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
          transportDurationSeconds:
            activeTransportAuthority?.getDuration() ?? null,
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
      void listenForPerfDriverExport((req) => {
        void (async () => {
          const { invoke } = await import("@tauri-apps/api/core");
          try {
            const [{ exportVideo }, { ExportBlockedError }] = await Promise.all([
              import("@/lib/export/videoExport"),
              import("@/lib/export/exportPreflight"),
            ]);
            const pState = useProjectStore.getState();
            const tState = useTimelineStore.getState();
            const proj = pState.project;
            if (!proj) {
              await invoke("notify_perf_driver_export_result", {
                requestId: req.requestId,
                result: { ok: false, blocked: false, error: "No active project loaded" },
              });
              return;
            }
            const endTime = Math.max(
              0.1,
              ...tState.clips.map((c) => c.startTime + c.duration),
            );
            try {
              const out = await exportVideo({
                captionTracks: tState.captionTracks,
                clips: tState.clips,
                tracks: tState.tracks,
                transitions: tState.transitions,
                assets: pState.mediaAssets,
                project: proj,
                epoch: tState.epoch,
                startTime: 0,
                endTime,
                outputPath: req.outputPath,
                width: req.width ?? proj.canvasWidth ?? 1280,
                height: req.height ?? proj.canvasHeight ?? 720,
                frameRate: req.frameRate ?? proj.frameRate ?? 25,
                directGpuPipe: true,
              });
              await invoke("notify_perf_driver_export_result", {
                requestId: req.requestId,
                result: {
                  ok: true,
                  blocked: false,
                  outputPath: req.outputPath,
                  totalFrames: out.totalFrames,
                  totalTimeMs: out.totalTimeMs,
                  cancelled: Boolean(out.cancelled),
                  ...(out.unavailableEffects ? { unavailableEffects: out.unavailableEffects } : {}),
                },
              });
            } catch (err) {
              const isBlocked = err instanceof ExportBlockedError;
              await invoke("notify_perf_driver_export_result", {
                requestId: req.requestId,
                result: {
                  ok: false,
                  blocked: isBlocked,
                  error: err instanceof Error ? err.message : String(err),
                  missingSubjectMattes: isBlocked ? err.missingSubjectMattes : undefined,
                },
              });
            }
          } catch (outerErr) {
            await invoke("notify_perf_driver_export_result", {
              requestId: req.requestId,
              result: {
                ok: false,
                blocked: false,
                error: outerErr instanceof Error ? outerErr.message : String(outerErr),
              },
            });
          }
        })();
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenPerfDriverExport = fn;
      });
    }
    const nativeEditorOverlayManager = new NativeEditorOverlayManager();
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
      auditContext: {
        scene: EvaluatedScene;
        nativeRequest: NativeFrameRequest;
        targetTime: number;
      };
      acknowledgementTimeoutId: number;
    } | null = null;

    const auditPausedNativeDemand = (
      pending: NonNullable<typeof pendingPausedNativeDemand>,
      options: {
        presented: boolean;
        presentedTimestamp: number | null;
        skippedReason: string | null;
      },
    ) => {
      const audit = buildPreviewRenderAudit({
        requestId: pending.requestId,
        generation: pending.generation,
        targetTime: pending.auditContext.targetTime,
        surface: "native",
        scene: pending.auditContext.scene,
        nativeRequest: pending.auditContext.nativeRequest,
        nativeTextCache: nativeRasterBridge.getLastTextRasterDiagnostics(),
        ...options,
      });
      dlog.info("preview", "preview.render_audit", { ...audit });
      if (audit.mismatchLayerIds.length > 0) {
        dlog.warn("preview", "preview.render_audit_mismatch", { ...audit });
      }
    };

    const abandonPausedNativeDemand = (
      reason: "superseded" | "ack-timeout" | "submit-failed",
      useDirectFallback: boolean,
      notifyNative = true,
    ) => {
      const pending = pendingPausedNativeDemand;
      if (!pending) return;

      window.clearTimeout(pending.acknowledgementTimeoutId);
      auditPausedNativeDemand(pending, {
        presented: false,
        presentedTimestamp: null,
        skippedReason: reason,
      });
      pendingPausedNativeDemand = null;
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
      }
      if (useDirectFallback) {
        // The next RAF takes the proven direct invoke path. This is a recovery
        // path only; normal paused seeks remain latest-only persistent demands.
        nativeSurfacePresenter.markFailed(1_000, false);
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
      if (presentation.presented) {
        const settlesCurrentSeek =
          pending.generation === visibleRequestGeneration;
        setNativeSurfaceShown(true, "paused-native-demand-presented", {
          frameIndex: pending.frameIndex,
          timelineTime: clock.time,
          timelineEpoch: renderStateRef.current.epoch,
        });
        onFramePresentedOrPainted(
          false,
          project.frameRate ?? 30,
          pending.frameIndex,
          "native-surface",
        );
        if (settlesCurrentSeek && clock.isSeeking) {
          clock.completeSeek();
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
      }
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
        auditPausedNativeDemand(pending, {
          presented: Boolean(presentation.presented),
          presentedTimestamp: presentation.presented ? performance.now() : null,
          skippedReason: presentation.presented
            ? null
            : presentation.dropReason ?? "native-not-presented",
        });
        settlePausedNativeDemand();
      }).then((fn) => {
        if (!isActive) fn();
        else unlistenDemandPresentation = fn;
      });
      void listenForNativePlaybackDemandTerminal((terminal) => {
        const pending = pendingPausedNativeDemand;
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

    const {
      purgeMaskFromRegistry,
      rasterizeNativeBodyMasks,
      dispose: disposeBodyMaskPipeline,
    } = createProgramBodyMaskPipeline({
      isActive: () => isActive,
      isPlaying: () => renderStateRef.current.clock.state === "playing",
      scheduleNextFrame: () => scheduleNextFrame(),
    });

    const reRegisterTextAssetsForRequest = (request: NativeFrameRequest) =>
      reRegisterNativeBridgeAssets(request, nativeRasterBridge);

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
            {
              presenter: "dom-canvas",
              frame: request.frameTime.frameIndex,
              generation: request.generation ?? null,
              mode: request.mode ?? null,
              width: request.outputWidth,
              height: request.outputHeight,
            },
            flowId,
          );
          const readbackSpan = dspan(
            "preview",
            "preview.canvas.native-readback",
            {
              presenter: "dom-canvas",
              frame: request.frameTime.frameIndex,
              generation: request.generation ?? null,
              mode: request.mode ?? null,
              width: request.outputWidth,
              height: request.outputHeight,
            },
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
            readbackSpan.end({ outcome: "completed" });
            frameSpan.end();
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

        if (isJpg1FramePayload(rgba)) {
          if (typeof createImageBitmap !== "function") {
            throw new Error(
              "Native preview returned JPG1 payload but createImageBitmap is unavailable",
            );
          }
          const jpegBytes = new Uint8Array(rgba, 12);
          const bitmap = await createImageBitmap(
            new Blob([jpegBytes], { type: "image/jpeg" }),
          );
          return {
            rgba,
            bitmap,
            width: request.outputWidth,
            height: request.outputHeight,
          };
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
            playbackPushBridge.receive(packet);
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
      const presentFlow = nextFlowId();
      const presentSpan = dspan(
        "preview",
        "preview.native-surface.present",
        {
          presenter: "native-surface",
          frameIndex: request.frameTime.frameIndex,
          frameTicks: request.frameTime.ticks,
          frameTimescale: request.frameTime.timescale,
          generation: request.generation ?? null,
          mode: request.mode ?? null,
          isPlaying,
          width: request.outputWidth,
          height: request.outputHeight,
        },
        presentFlow,
      );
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
          "native-surface",
        );
        presentSpan.end({
          outcome: result?.dropped ? "dropped" : "presented",
          durationMs: Math.round((performance.now() - startedAt) * 1000) / 1000,
        });
        return result;
      } catch (error) {
        if (!(await reRegisterTextAssetsForRequest(request))) {
          presentSpan.end({ outcome: "error", errorName: error instanceof Error ? error.name : "unknown" });
          throw error;
        }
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
          "native-surface",
        );
        presentSpan.end({
          outcome: result?.dropped ? "dropped-after-retry" : "presented-after-retry",
          durationMs: Math.round((performance.now() - startedAt) * 1000) / 1000,
        });
        return result;
      } finally {
        // Timing recorded by nativePerfCollector / dlog.
      }
    };

    const nativePlaybackSnapshotKeyFor = buildNativePlaybackRenderGraphKey;

    const ensureNativePlaybackRenderSnapshot = (
      request: NativeFrameRequest,
    ): void => {
      nativeSurfacePresenter.ensureRenderGraph(request, {
        isActive: () => isActive,
        onSettled: () => {
          forceRenderNeeded = true;
          // Task 2: Prime lookahead after snapshot settles while paused so
          // frames are decoded before the user presses play. Skip when an
          // explicit paused demand is active OR before the first canvas frame
          // has painted (cold frame 0 must never contend with 6 speculative
          // lookahead decodes on the same decoder/GPU).
          if (
            isActive &&
            renderStateRef.current.clock.state !== "playing" &&
            !pendingPausedNativeDemand &&
            lastPaintedFrameRef.current !== null
          ) {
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
        },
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
    const {
      primeNativeLookahead,
      scheduleUpcomingNativeTextPrefetch,
      clearScheduledPrefetch,
    } = createProgramLookaheadPrefetch({
      isActive: () => isActive,
      getRenderState: () => renderStateRef.current,
      getNativeRenderTarget,
      nativeRasterBridge,
      prefetchState: nativePrefetchStateRef.current,
      getNativePlaybackRenderSnapshotKey: () => nativeSurfacePresenter.snapshotKey,
      getVisibleRequestGeneration: () => visibleRequestGeneration,
    });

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
    registerGlobalPreviewWakeFn(scheduleNextFrame);
    // Register with previewRepaintCoordinator so external callers (TopBar, modals, overlays)
    // can force a canvas repaint after hiding the native surface.
    const unregisterRepaintHandler = registerPreviewRepaintHandler((invalidation) => {
      pendingPreviewInvalidation = invalidation ?? pendingPreviewInvalidation;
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
        getActivePreviewRoute()?.presenter !== "native-surface" ||
        !getPreviewPlatformCapabilities(detectPreviewPlatform())
          .nativePausedSurface ||
        dragPreviewState.forceFullRender ||
        dragPreviewState.pendingCommit ||
        !dragPreviewState.clipId ||
        !dragPreviewState.geometry ||
        !dragPreviewState.startGeometry ||
        !lastNativeFrameRequest ||
        !nativeSurfacePresenter.canAcceptDragDemand() ||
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
      renderInFlight = true;

      try {
        const state = renderStateRef.current;
        const invalidationGenerationAtStart =
          getPreviewInvalidationGeneration();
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
          startupCanvasFramePainted = false;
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
        const isDraggingTransform = Boolean(dragPreviewState.clipId);
        const isInteracting = (!isPlaying && clock.isSeeking) || isScrubbing;
        const baseRenderTarget = getNativeRenderTarget(
          state,
          isInteracting && !isSettling,
        );
        const webViewTargetRequired =
          qualificationState.path === "webview" || !nativeSurfaceCanOwnPlayback;
        // Settled paused frames on the DOM canvas render at crisp 1:1 physical
        // pixel resolution. Active scrubbing and active move/resize drags use
        // a fast interactive readback cap (~11x fewer RGBA bytes over IPC) so
        // Windows WebView2 & macOS sustain silky 60fps, then snap to exact 1:1
        // physical pixels on pointer-up / settle.
        // During Native -> Canvas pause handover (the single frame bridging
        // native playback to paused DOM editing), use a compact 1280p JPG1
        // frame ("half" quality, ~40 KB vs 8-14 MB raw RGBA) so Windows
        // WebView2 paints in ~15-25 ms instead of tripping the handover safety
        // timeout, then immediately upgrades to 1:1 lossless RGBA on the next tick.
        const isPauseHandoverFrame =
          !isPlaying &&
          !isScrubbing &&
          !isDraggingTransform &&
          (presenterAuthority.isCanvasHandoverPending ||
            presenterAuthority.isNativeSurfaceShown);
        const isHighResPausedCanvasFrame =
          !isPlaying &&
          !isScrubbing &&
          !isDraggingTransform &&
          !isPauseHandoverFrame;
        const renderTarget = isHighResPausedCanvasFrame
          ? resolvePausedCanvasRenderTarget({
              canvasWidth: state.canvasWidth || 1920,
              canvasHeight: state.canvasHeight || 1080,
              displayWidth: state.displayWidth || state.canvasWidth || 1920,
              displayHeight: state.displayHeight || state.canvasHeight || 1080,
              devicePixelRatio:
                typeof window !== "undefined" ? window.devicePixelRatio : 1,
            })
          : webViewTargetRequired
            ? capWebViewRenderTarget(
                baseRenderTarget,
                adaptiveReadbackPolicy.maxDimension,
              )
            : baseRenderTarget;

        // Dual-lane preview:
        // Lane 1: Low-resolution proxy scrub lane (capped <= 480px, proxy/quarter quality)
        // Lane 2: Full-resolution settled lane (full quality, full dimensions)
        const isReverseShuttle = isPlaying && clock.speed < 0;
        let effectiveRenderTarget = renderTarget;
        const isCoarseSeek = Boolean(
          isReverseShuttle ||
            (isScrubbing && latestSeekIntent?.allowKeyframeApprox && !isSettling),
        );
        if (isScrubbing || isCoarseSeek) {
          const maxScrubDim = 540;
          const scrubScale = Math.min(
            1,
            maxScrubDim / Math.max(renderTarget.width, renderTarget.height),
          );
          effectiveRenderTarget = {
            width: Math.max(1, Math.round(renderTarget.width * scrubScale)),
            height: Math.max(1, Math.round(renderTarget.height * scrubScale)),
            quality: (isReverseShuttle || latestSeekIntent?.quality === "proxy"
              ? "proxy"
              : "quarter") as NativeFrameRequest["quality"],
          };
        } else if (isDraggingTransform && !isPlaying) {
          const maxDragDim = 720;
          const dragScale = Math.min(
            1,
            maxDragDim / Math.max(renderTarget.width, renderTarget.height),
          );
          effectiveRenderTarget = {
            width: Math.max(1, Math.round(renderTarget.width * dragScale)),
            height: Math.max(1, Math.round(renderTarget.height * dragScale)),
            quality: "half" as NativeFrameRequest["quality"],
          };
        } else if (isPauseHandoverFrame) {
          const maxHandoverDim = 1280;
          const handoverScale = Math.min(
            1,
            maxHandoverDim / Math.max(renderTarget.width, renderTarget.height),
          );
          effectiveRenderTarget = {
            width: Math.max(1, Math.round(renderTarget.width * handoverScale)),
            height: Math.max(1, Math.round(renderTarget.height * handoverScale)),
            quality: "half" as NativeFrameRequest["quality"],
          };
        } else if (isSettling || isHighResPausedCanvasFrame) {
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
                isScrubbing ||
                isCoarseSeek ||
                isDraggingTransform ||
                isPauseHandoverFrame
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
                ? isReverseShuttle
                  ? {
                      mode: "scrub" as const,
                      quality: effectiveRenderTarget.quality,
                      isScrubbing: true,
                      allowKeyframeApprox: Math.abs(clock.speed) > 1.5,
                    }
                  : {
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
        const displayedPausedFrame = nativeDisplayedFrameRef.current;
        const desiredPausedTarget =
          zoomChanged && !isPlaying && displayedPausedFrame !== null
            ? resolvePausedCanvasRenderTarget({
                canvasWidth: state.canvasWidth,
                canvasHeight: state.canvasHeight,
                displayWidth: state.displayWidth,
                displayHeight: state.displayHeight,
                devicePixelRatio:
                  typeof window !== "undefined"
                    ? window.devicePixelRatio || 1
                    : 1,
              })
            : null;
        // Reuse the existing paused bitmap when zooming out or while the
        // already-rendered buffer covers the desired physical viewport size.
        // When zooming IN beyond the displayed buffer (e.g., after a zoomed-out
        // render or at deep zoom), allow a re-render so video and text stay crisp.
        const canReusePausedZoomFrame =
          desiredPausedTarget !== null &&
          displayedPausedFrame !== null &&
          displayedPausedFrame.width >= desiredPausedTarget.width &&
          displayedPausedFrame.height >= desiredPausedTarget.height;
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
          resolveDragPreviewCaptionTracks(
            dragPreviewState, state.clips, state.captionTracks,
            state.project?.canvasWidth ?? 1920, state.project?.canvasHeight ?? 1080,
          ),
          state.epoch,
          state.transitions,
          renderSceneVersions,
        );
        const textLayers = resolveDrawableTextSources(scene, "native-preview").map(
          (route) => route.layer,
        );
        const videoLayers = scene.visualLayers.filter(
          (layer) => layer.layerType === "media" && layer.clipKind === "video",
        );
        const imageLayers = scene.visualLayers.filter(
          (layer) => layer.layerType === "media" && layer.clipKind !== "video",
        );
        compositionSamples.push({
          visualLayers: scene.visualLayers.length,
          videoLayers: videoLayers.length,
          textLayers: textLayers.length,
          imageLayers: imageLayers.length,
          audioClips: scene.audioLayers.length,
        });
        if (compositionSamples.length > 120) compositionSamples.shift();
        const now = performance.now();
        if (now - lastCompositionRollupAt >= 250) {
          lastCompositionRollupAt = now;
          const activeTextEvents = textLayers.map((layer) => ({
            layerId: layer.layerId,
            operation: layer.animationOperation ?? "render",
            animationType: layer.animationType ?? null,
            staggered: Boolean(layer.motion?.inPreset || layer.motion?.outPreset),
            blurPx: layer.blur ?? 0,
            backdrop: layer.backdrop
              ? { dim: layer.backdrop.dim ?? 0, blur: layer.backdrop.blur ?? 0 }
              : null,
            caption: layer.textRole === "caption" || Boolean(layer.captionCue),
          }));
          perfLogService.enqueue({
            kind: "composition-rollup",
            sessionId: "preview",
            timestampEpochMs: Date.now(),
            payload: {
              frameIndex,
              frameTime: frameStartTime,
              phase: isPlaying ? "steady_playback" : "interactive_preview",
              compositionMetrics: buildCompositionMetrics(
                compositionSamples,
                activeTextEvents,
              ),
            },
          });
        }
        const nativeBridgeRasters = await nativeRasterBridge.rasterize(scene, {
          frameKey: frameIndex,
          phase: isPlaying ? "visible-playback" : "interactive-preview",
          // Cold text or sticker assets must not block the native playback clock.
          // The bridge returns the previous bitmap/native fallback and
          // publishes the prepared asset for a later frame.
          nonBlockingText:
            isPlaying ||
            isDraggingTransform ||
            Boolean(requestIntent?.isScrubbing) ||
            requestIntent?.mode === "scrub",
          nonBlockingStickers:
            isPlaying ||
            isDraggingTransform ||
            Boolean(requestIntent?.isScrubbing) ||
            requestIntent?.mode === "scrub",
          // Still images with animations (visualKeyframes) go black during
          // playback because registerNativeImageAsset is async. Use the cached
          // snapshot with updated animated transforms while registration settles.
          nonBlockingImages:
            isPlaying ||
            isDraggingTransform ||
            Boolean(requestIntent?.isScrubbing) ||
            requestIntent?.mode === "scrub",
          // Playback and scrubbing must never stall waiting for cold baked
          // subject mattes; reuse the last valid matte or render text in front.
          nonBlockingSubjectMattes:
            isPlaying ||
            isDraggingTransform ||
            Boolean(requestIntent?.isScrubbing) ||
            requestIntent?.mode === "scrub",
        });
        // Playback is a latest-frame stream. If the clock advanced while the
        // WebView was rasterizing an integration layer, abandon this work
        // before doing more raster/IPC work or presenting an obsolete frame.
        // Paused seeks remain strict and are checked by targetStillCurrent()
        // after their awaited native response below.
        const playbackTargetStillCurrent = () => {
          if (!isPreviewInvalidationCurrent(invalidationGenerationAtStart)) {
            return false;
          }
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
        const nativeBodyMasks = await rasterizeNativeBodyMasks(
          scene,
          capturedSession.getPreviewVideoElements(),
          // Baked .clymatte frames are already owned by nativeRasterBridge.rasterize().
          { skipBakedMattes: true },
        );
        const nativeActiveSmartClips = renderClips.filter(
          (clip): clip is SmartOverlayClip =>
            clip.kind === "smart-overlay" &&
            clip.startTime < frameStartTime + 1 / frameRate - 1e-4 &&
            frameStartTime < clip.startTime + clip.duration,
        );
        const nativeSmartOverlays =
          await nativeRasterBridge.rasterizeSmartOverlays(
            nativeActiveSmartClips,
            frameStartTime,
            effectiveRenderTarget.width,
            effectiveRenderTarget.height,
            { frameKey: frameIndex },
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
        const previewPlatform: PreviewPlatform = detectPreviewPlatform();
        const previewPlatformCapabilities = getPreviewPlatformCapabilities(
          previewPlatform,
        );
        const qualification = previewQualificationController.getState();
        const qualificationForcesWebView =
          qualification.status === "running" && qualification.path === "webview";
        // Native overlay pixels may only be generated when the native route is
        // currently capable of owning presentation. Otherwise the DOM route
        // would receive a frame containing native overlay pixels and then draw
        // its own interaction overlay on top.
        const nativeOverlayRouteCandidateAvailable =
          previewPlatformCapabilities.nativeOverlayHitTesting &&
          nativeSurfaceReadyRef.current &&
          nativeSurfaceGeometrySettledRef.current &&
          !EMBEDDED_PREVIEW_ONLY &&
          !qualificationForcesWebView;
        // A platform route that owns interaction in the DOM must not retain a
        // previously uploaded native selection raster. Otherwise a clip change
        // can leave a stale box painted without the current DOM handles.
        if (
          !nativeOverlayRouteCandidateAvailable &&
          nativeEditorOverlayManager.hasActiveOverlay()
        ) {
          await nativeEditorOverlayManager.cleanupLingeringAssets();
        }
        const activeGuides = transformController.getActiveGuides();
        const overlayNeeded =
          !isPlaying &&
          (selectedClips.length > 0 ||
            pausedOverlayStateRef.current.safeOverlayVisible ||
            activeGuides !== null);
        if (overlayNeeded && nativeOverlayRouteCandidateAvailable) {
          if (
          getPreviewPlatformCapabilities(detectPreviewPlatform())
            .nativeOverlayHitTesting
        ) {
          void nativeEditorOverlayManager.ensureGuidePixelRegistered();
        }
        }
        const projectCanvasWidth = state.canvasWidth || 1920;
        const projectCanvasHeight = state.canvasHeight || 1080;
        const previewScale =
          state.displayWidth && state.canvasWidth
            ? state.displayWidth / state.canvasWidth
            : state.scale || 1;
        const nativeEditorOverlay =
          overlayNeeded && nativeOverlayRouteCandidateAvailable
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
        // WebView2 does not reliably receive pointer input through the
        // retained native child HWND on Windows. Keep selected-clip editing on
        // the canvas presenter there; native playback and clean paused frames
        // remain on the native surface.
        const nativeOverlayInputSupported =
          previewPlatformCapabilities.nativeOverlayHitTesting;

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
        const {
          compareWipeEnabled: wipeActive,
          compareWipePosition: wipeRatio,
        } = useUIStore.getState();
        const wipedNativeRequest =
          rawNativeRequest && wipeActive
            ? { ...rawNativeRequest, compareWipeX: wipeRatio }
            : rawNativeRequest;
        const nativeRequest = shouldUseNativeFrameRequest(
          scene,
          wipedNativeRequest,
          nativeRasterLayers,
        )
          ? wipedNativeRequest
          : null;
        if (
          wipedNativeRequest &&
          nativeRequest === null &&
          scene.visualLayers.some(
            (layer) => layer.layerType === "media" && layer.mediaType === "video",
          )
        ) {
          const signature = `${state.epoch}:${frameIndex}:${scene.visualLayers.length}`;
          if (signature !== lastLoggedEmptyNativeVideoSignature) {
            lastLoggedEmptyNativeVideoSignature = signature;
            dlog.info("preview", "preview.native_request_empty_video_graph", {
              frameIndex,
              visualLayerCount: scene.visualLayers.length,
              sceneVideoLayerCount: scene.visualLayers.filter(
                (layer) => layer.layerType === "media" && layer.mediaType === "video",
              ).length,
              nativeVideoLayerCount: wipedNativeRequest.project.videoLayers.length,
              fallback: "webview-canvas",
            });
          }
        }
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
        const sceneTextLayers = resolveDrawableTextSources(scene, "native-preview")
          .filter((route) => route.source !== "kinetic-beat")
          .map((route) => route.layer);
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
        let targetGeneration = visibleRequestGeneration;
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
        // Keep native startup from turning into continuous dual rendering. The
        // bounded startupCanvasWarmupPath below may paint one real current
        // frame into the WebView canvas, then holds it until native presents;
        // explicit GPU errors and qualification runs remain eligible for the
        // compatibility renderer.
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
          presenterAuthority.isNativeSurfaceShown &&
          lastNativePlaybackRequestKey === nativePlaybackRequestKey &&
          nativeSurfaceUsable;
        // The native GPU child-surface (Metal/D3D12 NSView) sits above WebView
        // DOM. Playback can always use it; macOS may retain it for an eligible
        // paused frame, while Windows deliberately hands paused presentation to
        // the WebView canvas so DOM hit-testing remains authoritative.
        const pausedNativeSurfaceEligible =
          nativePausedPath &&
          canPresentPausedFrameOnNativeSurface({
            surfaceUsable: nativeSurfaceUsable,
            qualificationForcesWebView,
            nativeOverlaySupported,
            nativeOverlayInputSupported,
            ...pausedOverlayStateRef.current,
            hasSelectedClip: currentSelectedClipIds.length > 0,
            isAnyModalOpen: pausedOverlayStateRef.current.isAnyModalOpen,
          });
        const previewRoute = choosePreviewRoute({
          platform: previewPlatform,
          capabilities: previewPlatformCapabilities,
          isPlaying,
          nativeSurfaceUsable: nativeSurfaceUsable,
          nativeRequestAvailable: Boolean(nativeRequest),
          pausedNativeSurfaceEligible,
          overlayNeeded,
        });
        // The nativeSurfaceNeedsHide block below (lines ~4021-4049) already
        // gates native-surface hide on isAnyModalOpen. Do NOT add an extra
        // !isAnyModalOpen guard here: it would prevent the path from becoming
        // true again after the overlay closes, deadlocking native re-engagement.
        const nativeDirectSurfacePath =
          previewRoute.presenter === "native-surface";
        // DOM/canvas owns every paused editing frame on desktop. Cancel and
        // hide the native presenter at the ownership boundary, even when the
        // local JS flag says it is already hidden: an older Rust presentation
        // may have completed after the previous handoff and made the child
        // surface visible again.
        if (
          !isPlaying &&
          previewRoute.interactionOwner === "dom" &&
          previewRoute.presenter === "dom-canvas"
        ) {
          // Only trigger a DOM ownership handoff when entering a new project
          // session, transitioning from playback -> pause, or when the native
          // surface is still marked shown. Do NOT spam cancel+hide on every
          // paused scrub/seek tick when DOM already owns presentation.
          const domHandoffKey = `${state.project?.id ?? "unknown-project"}`;
          if (
            domHandoffKey !== lastDomHandoffKey ||
            justStoppedPlaying ||
            (presenterAuthority.isNativeSurfaceShown &&
              !presenterAuthority.isCanvasHandoverPending)
          ) {
            lastDomHandoffKey = domHandoffKey;
            domHandoffStartedAt = performance.now();
            const hadLocalNativeSurface = presenterAuthority.isNativeSurfaceShown;
            visibleRequestGeneration += 1;
            // Keep targetGeneration synchronized with the bumped generation so
            // THIS tick's paused readback is never self-cancelled as stale.
            targetGeneration = visibleRequestGeneration;
            nativePreviewScheduler.setVisibleGeneration(visibleRequestGeneration);
            abandonPausedNativeDemand("superseded", false);
            void cancelNativePreviewRequests(visibleRequestGeneration).catch(
              () => undefined,
            );
            lastNativePlaybackRequestKey = "";

            // Retain the native surface across the ~3-6ms paused readback so
            // Play -> Pause never flashes a stale/black canvas frame. Hide
            // immediately if no native surface was shown or no readback can run.
            const canSeamlessHandover =
              hadLocalNativeSurface &&
              Boolean(nativeRequest) &&
              Boolean(canvasEl) &&
              nativeSurfaceUsable &&
              !pausedOverlayStateRef.current.isAnyModalOpen;
            if (canSeamlessHandover) {
              presenterAuthority.beginCanvasHandover(
                "dom-editing-handover",
                350,
                () => {
                  if (!isActive) return;
                  presenterAuthority.commitCanvasInteractive(
                    "handover-safety-timeout",
                    {
                      timelineTime: renderStateRef.current.clock.time,
                      timelineEpoch: renderStateRef.current.epoch,
                    },
                  );
                  lastNativePlaybackRequestKey = "";
                  void hideNativeSurfaceWhenIdle().catch(() => undefined);
                },
                {
                  timelineTime: state.clock.time,
                  timelineEpoch: state.epoch,
                  handoffGeneration: visibleRequestGeneration,
                },
              );
            } else {
              setNativeSurfaceShown(false, "dom-editing-ownership", {
                timelineTime: state.clock.time,
                timelineEpoch: state.epoch,
                handoffGeneration: visibleRequestGeneration,
              });
              const hideStartedAt = performance.now();
              void hideNativeSurfaceWhenIdle()
                .then(() => {
                  dlog.info("preview", "preview.dom_surface_hide_complete", {
                    timelineEpoch: state.epoch,
                    frameIndex,
                    hideMs: Number((performance.now() - hideStartedAt).toFixed(3)),
                  });
                })
                .catch((error) => {
                  dlog.warn("preview", "preview.dom_surface_hide_failed", {
                    timelineEpoch: state.epoch,
                    frameIndex,
                    hideMs: Number((performance.now() - hideStartedAt).toFixed(3)),
                    error: error instanceof Error ? error.message : String(error),
                  });
                });
            }
            dlog.info("preview", "preview.dom_editing_ownership", {
              timelineEpoch: state.epoch,
              frameIndex,
              hadLocalNativeSurface,
              canSeamlessHandover,
              handoffGeneration: visibleRequestGeneration,
            });
          }
        }
        const startupCanvasWarmupPath =
          isPlaying &&
          nativePlaybackPath &&
          !presenterAuthority.isNativeSurfaceShown &&
          !nativeSurfaceErrorNow &&
          Boolean(nativeRequest) &&
          !qualificationForcesWebView;
        setActivePreviewRoute(previewRoute);
        // Ensure any remaining visible native surface is hidden whenever the
        // active paused route owns interaction in the DOM and is NOT in the
        // middle of a bounded seamless canvas handover.
        if (
          !isPlaying &&
          previewRoute.interactionOwner === "dom" &&
          previewRoute.presenter === "dom-canvas" &&
          presenterAuthority.isNativeSurfaceShown &&
          !presenterAuthority.isCanvasHandoverPending
        ) {
          setNativeSurfaceShown(false, "dom-interaction-required", {
            timelineTime: clock.time,
            timelineEpoch: renderStateRef.current.epoch,
          });
          lastNativePlaybackRequestKey = "";
          void hideNativeSurfaceWhenIdle().catch(() => undefined);
        }
        if (
          nativeDirectSurfacePath &&
          presenterAuthority.isCanvasHandoverPending
        ) {
          presenterAuthority.cancelCanvasHandover("native-direct-surface-resumed", {
            timelineTime: clock.time,
            timelineEpoch: renderStateRef.current.epoch,
          });
        }
        const outputAdapter = previewRoute.sceneSource === "native-surface"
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
          previewRoute.sceneSource === "native-readback" &&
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
        previewSurfaceModeRef.current = nativeDirectSurfacePath
          ? "native-surface"
          : "dom-canvas";
        const visualLayers = scene.visualLayers;
        const streamKeys = visualLayers
          .flatMap((layer) =>
            layer.layerType === "media" && layer.mediaType === "video"
              ? [layer.clipId]
              : [],
          )
          .filter(Boolean)
          .sort();
        const fallbackReasonForLog = nativeReadbackFallbackPath
          ? presenterFallbackReason
          : undefined;
        const previewContextFingerprint = JSON.stringify({
          presenterMode: nativeDirectSurfacePath ? "native-surface" : "bridge",
          fallbackReason: fallbackReasonForLog,
          surface: previewSurfaceModeRef.current,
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
              dpr: typeof window !== "undefined" ? window.devicePixelRatio : 1,
            },
            pipeline: nativeDirectSurfacePath
              ? [
                  "hardware_decode",
                  "native_import",
                  "wgpu_compositor",
                  "native_presenter",
                ]
              : ["cpu_download", "ipc_bridge", "dom_canvas"],
            fpsTarget: frameRate,
            streamKeys,
            presenterMode: nativeDirectSurfacePath
              ? "native-surface"
              : "bridge",
            fallbackReason: fallbackReasonForLog,
          });
        }
        // A paused frame may stay on the child surface only for the clean
        // program monitor. Any DOM overlay takes the canvas bridge so it
        // remains visible above the native child surface.
        if (!isPlaying) {
          nativeSurfacePresenter.clearFailure();
        }
        const canonicalBaseTarget = getNativeRenderTarget(state, false);
        const canonicalRenderTarget = webViewTargetRequired
          ? capWebViewRenderTarget(
              canonicalBaseTarget,
              adaptiveReadbackPolicy.maxDimension,
            )
          : canonicalBaseTarget;
        const canonicalSnapshotFor = (
          request: NativeFrameRequest,
        ): NativeFrameRequest =>
          request.outputWidth === canonicalRenderTarget.width &&
          request.outputHeight === canonicalRenderTarget.height &&
          request.quality === canonicalRenderTarget.quality
            ? request
            : {
                ...request,
                outputWidth: canonicalRenderTarget.width,
                outputHeight: canonicalRenderTarget.height,
                quality: canonicalRenderTarget.quality,
              };

        // Establish the persistent native graph on the first paused native
        // frame, including text/image-only projects. Transform drags can then
        // use compact compositor demands without rebuilding the scene.
        if (
          !isPlaying &&
          nativeSurfaceUsable &&
          !qualificationForcesWebView &&
          !nativeSurfacePresenter.isConfigured &&
          !nativeSurfacePresenter.isConfiguring &&
          nativeRequest !== null
        ) {
          void emitNativeDiagnostic({
            marker: "eager-render-snapshot-called",
            videoLayers: nativeRequest.project.videoLayers.length,
          });
          ensureNativePlaybackRenderSnapshot(canonicalSnapshotFor(nativeRequest));
        } else if (
          !isPlaying &&
          !nativeSurfacePresenter.isConfigured &&
          !nativeSurfacePresenter.isConfiguring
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
          presenterAuthority.isNativeSurfaceShown &&
          (!nativeDirectSurfacePath ||
            !nativeSurfaceUsable ||
            (!nativeRequest && !nativeSurfaceOwnsCurrentFrame) ||
            pausedOverlayStateRef.current.isAnyModalOpen);
        if (nativeSurfaceNeedsHide) {
          const retainForPausedCanvasHandover =
            shouldRetainNativeSurfaceForPausedCanvasHandover({
              isPaused: !isPlaying,
              surfaceShown: presenterAuthority.isNativeSurfaceShown,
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
            setNativeSurfaceShown(false, "surface-unusable-or-modal", {
              timelineTime: clock.time,
              timelineEpoch: renderStateRef.current.epoch,
            });
            lastNativePlaybackRequestKey = "";
            void hideNativeSurfaceWhenIdle().catch(() => undefined);
          } else if (
            retainForPausedCanvasHandover &&
            !presenterAuthority.isCanvasHandoverPending
          ) {
            // Handover from native playback to paused canvas readback:
            // Retain the native surface until the first paused readback frame
            // is painted onto canvasEl to eliminate stale-frame flash.
            presenterAuthority.beginCanvasHandover(
              "paused-canvas-handover",
              350,
              () => {
                if (!isActive) return;
                presenterAuthority.commitCanvasInteractive(
                  "handover-safety-timeout",
                  {
                    timelineTime: renderStateRef.current.clock.time,
                    timelineEpoch: renderStateRef.current.epoch,
                  },
                );
                lastNativePlaybackRequestKey = "";
                void hideNativeSurfaceWhenIdle().catch(() => undefined);
              },
              {
                timelineTime: clock.time,
                timelineEpoch: renderStateRef.current.epoch,
              },
            );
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
          if (!isPreviewInvalidationCurrent(invalidationGenerationAtStart)) {
            return false;
          }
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
            const nativePresentationRequestToken =
              getNativePresentationRequestToken(requestKey, targetGeneration);
            if (
              requestKey !== lastNativePlaybackRequestKey &&
              !shouldSkipStaleNativePresentationRequest(
                requestKey,
                targetGeneration,
                staleNativePresentationRequestToken,
              )
            ) {
              const requestSource: NativePreviewRequestSource = {
                requestKey,
                frameIndex: requestToPresent.frameTime.frameIndex,
                request: requestToPresent,
                generation: targetGeneration,
              };

              const canonicalSnapshotRequest = canonicalSnapshotFor(requestToPresent);
              const isReversePlayback = isPlaying && clock.speed < 0;
              if (
                (!isPlaying || isReversePlayback) &&
                nativeSurfaceUsable &&
                !qualificationForcesWebView
              ) {
                ensureNativePlaybackRenderSnapshot(canonicalSnapshotRequest);
              }

              nativeSurfacePresenter.clearFailureIfCooldownElapsed();

              const persistentNativePlaybackEligible =
                isPlaying &&
                !isReversePlayback &&
                nativeSurfaceUsable &&
                !qualificationForcesWebView &&
                !nativeSurfacePresenter.hasFailed;
              const pausedSnapshotKey =
                nativePlaybackSnapshotKeyFor(canonicalSnapshotRequest);
              const persistentNativePausedEligible =
                (!isPlaying || isReversePlayback) &&
                pausedNativeSurfaceEligible &&
                nativeSurfacePresenter.isReadyForKey(pausedSnapshotKey);
              if (persistentNativePlaybackEligible) {
                // Playback, like project snapshot replacement, is a distinct
                // native lifecycle. A later paused scrub must never reuse an
                // epoch from the prior interaction.
                if (pendingPausedNativeDemand) {
                  abandonPausedNativeDemand("superseded", false);
                }
                nativeScrubDemandLifecycle = null;
                nativeScrubDemandPacing = null;
                nativeScrubDemandSnapshotKey = "";
                ensureNativePlaybackRenderSnapshot(canonicalSnapshotRequest);
                const snapshotKey =
                  nativePlaybackSnapshotKeyFor(canonicalSnapshotRequest);
                if (
                  nativeSurfacePresenter.isReadyForPlayback(
                    snapshotKey,
                    isPlaying,
                  )
                ) {
                  // Rust owns the active decode/present operation and keeps
                  // one latest pending demand. This command contains only
                  // dynamic layer values; it never sends paths or the full
                  // project snapshot and it does not wait for presentation.
                  const playbackDemandRequest = {
                    ...requestToPresent,
                    generation: targetGeneration,
                    allowKeyframeApprox:
                      clock.speed >= 2.0
                        ? true
                        : requestToPresent.allowKeyframeApprox,
                  };
                  // Task 3: Prime the lookahead buffer on the first RAF after play
                  // starts so decoded frames are ready before frame deadlines arrive.
                  if (
                    justStartedPlaying &&
                    nativeSurfacePresenter.isConfigured
                  ) {
                    const lookaheadStep = Math.max(1, Math.round(clock.speed));
                    primeNativeLookahead(
                      frameIndex + lookaheadStep,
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
                      !nativeSurfacePresenter.isConfiguring
                    ) {
                      nativeSurfacePresenter.markFailed(1000, true);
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
                    state.clock.completeSeek();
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
                const reverseOrScrub = isScrubbing || isReversePlayback;
                const scrubDirection = reverseOrScrub
                  ? resolveNativeScrubDirection(
                      previousScrubFrameIndex,
                      requestToPresent.frameTime.frameIndex,
                    )
                  : "stationary";
                const scrubLifecycle = resolveNativeScrubDemandLifecycle(
                  nativeScrubDemandLifecycle,
                  targetGeneration,
                  requestToPresent.frameTime.frameIndex,
                  reverseOrScrub,
                );
                nativeScrubDemandLifecycle = scrubLifecycle.next;
                const scrubDemandPacing = decideNativeScrubDemandDispatch(
                  nativeScrubDemandPacing,
                  requestToPresent.frameTime.frameIndex,
                  reverseOrScrub,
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
                  auditContext: {
                    scene,
                    nativeRequest: requestToPresent,
                    targetTime: frameStartTime,
                  },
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
                nativePlaybackInFlight = submitNativePlaybackDemand(
                  createNativePlaybackFrameDemand(pausedDemandRequest, {
                    cancellationEpoch: scrubLifecycle.cancellationEpoch,
                    isScrubbing,
                    scrubDirection,
                  }),
                )
                  .then(() => {
                    if (pendingPausedNativeDemand?.requestKey === requestKey) {
                      pendingPausedNativeDemand.commandAcknowledged = true;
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
                !nativeSurfacePresenter.hasFailed &&
                nativeSurfacePresenter.isConfiguring
              ) {
                // Snapshot configuration is the only normal prerequisite for
                // a paused P0 demand. Keep the existing pixels visible and
                // wait one RAF rather than paying a synchronous direct invoke.
                forceRenderNeeded = true;
                renderInFlight = false;
                scheduleNextFrame();
                return;
              } else if (
                canSubmitDirectNativeSurfacePresentation({
                  nativeSurfaceUsable,
                  qualificationForcesWebView,
                  renderGraphConfiguring: nativeSurfacePresenter.isConfiguring,
                })
              ) {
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
                nativePlaybackInFlight = presentNativeSurfaceFrame(
                  directOperationRequest,
                  isPlaying,
                )
                  .then((presentation) => {
                    staleNativePresentationRequestToken = "";
                    if (pendingPreviewInvalidation !== null || !isPlaying) {
                      const invalidation = pendingPreviewInvalidation ?? {
                        generation: visibleRequestGeneration,
                        reason: "render-state-change",
                        scope: "scene" as const,
                        targetTime: frameStartTime,
                      };
                      const audit = buildPreviewRenderAudit({
                        requestId: requestToPresent.requestId,
                        generation: invalidation.generation,
                        targetTime: frameStartTime,
                        surface: "native",
                        scene,
                        nativeRequest: requestToPresent,
                        nativeTextCache:
                          nativeRasterBridge.getLastTextRasterDiagnostics(),
                        presented: Boolean(presentation.presented),
                        presentedTimestamp: presentation.presented
                          ? performance.now()
                          : null,
                        skippedReason: presentation.presented
                          ? null
                          : presentation.dropReason ?? "native-not-presented",
                      });
                      dlog.info("preview", "preview.render_audit", {
                        ...audit,
                      });
                      if (audit.mismatchLayerIds.length > 0) {
                        dlog.warn("preview", "preview.render_audit_mismatch", {
                          ...audit,
                        });
                      }
                      pendingPreviewInvalidation = null;
                    }
                    const timings = presentation.timings;
                    if (timings && timings.totalUs >= 16_667) {
                    }
                    if (tracePresentation) {
                    }
                    if (!presentation.presented) {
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
                          !nativeSurfacePresenter.isConfiguring &&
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
                      if (isPlaying) {
                        nativePlaybackWatchdog.recordPresentation(
                          requestToPresent.frameTime.frameIndex,
                          performance.now(),
                        );
                      }
                      if (latestSeekIntent?.scrubSpanId) {
                        if (latestSeekIntent.isSettling) {
                          latestSeekIntent.isSettling = false;
                        }
                      }
                      if (activeTimelineEditStartedAt !== null) {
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
                        previewPlatformCapabilities.nativePausedSurface &&
                        canPresentPausedFrameOnNativeSurface({
                          surfaceUsable: nativeSurfaceUsable,
                          qualificationForcesWebView:
                            previewQualificationController.getState().status ===
                              "running" &&
                            previewQualificationController.getState().path ===
                              "webview",
                          nativeOverlaySupported,
                          nativeOverlayInputSupported,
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
                        setNativeSurfaceShown(true, "native-frame-presented", {
                          frameIndex: requestToPresent.frameTime.frameIndex,
                          timelineTime: state.clock.time,
                          timelineEpoch: state.epoch,
                        });
                        dlog.debug("preview", "replay.video-presented", {
                          frameIndex: requestToPresent.frameTime.frameIndex,
                          timelineTime: state.clock.time,
                          timelineEpoch: state.epoch,
                          isPlaying,
                        });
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
                      // latest-frame behavior, not a renderer fault. Treat
                      // this request as terminal for its generation; clearing
                      // the key and forcing another RAF here creates an
                      // endless retry loop for the same stale request.
                      staleNativePresentationRequestToken =
                        nativePresentationRequestToken;
                      forceRenderNeeded =
                        visibleRequestGeneration !== targetGeneration;
                      return;
                    }
                    console.error("[native-preview] surface-present-failed", {
                      frameIndex: requestToPresent.frameTime.frameIndex,
                      requestKey,
                      textLayers: nativeTextDebugSummary(requestToPresent),
                      error:
                        error instanceof Error ? error.message : String(error),
                    });
                    nativeContinuousFailureStreak += 1;
                    lastNativePlaybackRequestKey = "";
                    if (nativeContinuousFailureStreak >= 3) {
                      nativeContinuousBlockedRevision = nativeRevision;
                    }
                    nativeRetryAt = performance.now() + 250;
                    if (isActive && presenterAuthority.isNativeSurfaceShown) {
                      setNativeSurfaceShown(false, "native-presentation-failed", {
                        timelineTime: clock.time,
                        timelineEpoch: renderStateRef.current.epoch,
                      });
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
                        // owns presentation.
                      }
                    })
                    .catch(() => {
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
            state.clock.completeSeek();
          }
        }

        // Native Tauri preview uses the retained surface for playback and a
        // clean paused program monitor. Readback remains mandatory whenever
        // an editor overlay needs DOM layering or the surface is unavailable.
        if (
          needsRender &&
          (!presenterAuthority.isNativeSurfaceShown ||
            shouldRenderPausedCanvasDuringNativeHandover(
              presenterAuthority.isCanvasHandoverPending,
            )) &&
          (!startupCanvasWarmupPath || !startupCanvasFramePainted) &&
          !nativeOnlySceneBlocked &&
          (!nativeDirectSurfacePath || startupCanvasWarmupPath) &&
          (!deferWebViewFallbackForNativeStartup || startupCanvasWarmupPath)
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
              (!isPlaying || startupCanvasWarmupPath) &&
              (!nativeDirectSurfacePath || startupCanvasWarmupPath) &&
              (!startupCanvasWarmupPath || !startupCanvasFramePainted) &&
              performance.now() >= nativeRetryAt &&
              nativeBlockedKey !== nativeRequestKey;

            if (
              canUseNativePreview &&
              requestForRender &&
              (!nativeDirectSurfacePath || startupCanvasWarmupPath)
            ) {
              // Single-compositor invariant: always send the complete scene
              // (video + text + stickers + drawings + cutouts + strokes) to
              // Rust's MultiTrackCompositor so paused/seek/scrub canvas blits
              // are 100% pixel-identical to native GPU playback and export.
              const readbackSource = canvasPresenter.prepareReadbackSource(
                requestForRender,
                nativeRequestKey,
                frameIndex,
                targetGeneration,
              );
              const { readbackRequestKey, visibleSource } = readbackSource;

              // Active paused scrubbing and active move/resize drags use a
              // non-blocking, latest-only progressive path so heavy multi-clip
              // frames or high-rate Windows mouse events never freeze the
              // canvas or stall the RAF loop while dragging.
              const useProgressivePausedScrub =
                (isScrubbing || isDraggingTransform) &&
                !isSettling &&
                !isPlaying &&
                !startupCanvasWarmupPath;

              if (useProgressivePausedScrub) {
                const dispatched = canvasPresenter.dispatchProgressiveScrub(
                  {
                    source: readbackSource,
                    canvasEl,
                    scheduler: nativePreviewScheduler,
                    capturedProjectId: state.project?.id,
                    capturedEpoch: state.epoch,
                    capturedGeneration: targetGeneration,
                    capturedFrameIndex: frameIndex,
                    capturedDragRevision: dragPreviewState.revision,
                    capturedTimeToRender: timeToRender,
                    getCurrentState: () => {
                      const current = renderStateRef.current;
                      const currentFps = current.project?.frameRate ?? frameRate;
                      return {
                        isActive,
                        projectId: current.project?.id,
                        epoch: current.epoch,
                        isPlaying: current.clock.state === "playing",
                        currentFrameIndex: getFrameIndexAtTime(
                          current.clock.time,
                          currentFps,
                        ),
                        visibleRequestGeneration,
                        dragRevision: dragPreviewState.revision,
                        frameRate: currentFps,
                      };
                    },
                    onFrameAccepted: (loadedFrame, key) => {
                      nativeDisplayedFrameRef.current = loadedFrame;
                      nativeDisplayedFrameRequestKeyRef.current = key;
                      nativeRetryAt = 0;
                      if (
                        presenterAuthority.isCanvasHandoverPending ||
                        (presenterAuthority.isNativeSurfaceShown &&
                          !nativeDirectSurfacePath)
                      ) {
                        const current = renderStateRef.current;
                        setNativeSurfaceShown(false, "canvas-handover-complete", {
                          timelineTime: current.clock.time,
                          timelineEpoch: current.epoch,
                        });
                        lastNativePlaybackRequestKey = "";
                        void hideNativeSurfaceWhenIdle().catch(() => undefined);
                      }
                    },
                    onFramePainted: (loadedFrame) => {
                      lastPaintedFrameRef.current = loadedFrame;
                      pendingPreviewInvalidation = null;
                    },
                    onNeedsFollowUpRender: () => {
                      forceRenderNeeded = true;
                    },
                    onError: (isStale) => {
                      nativeRetryAt = isStale ? 0 : performance.now() + 80;
                    },
                    onFinally: () => {
                      if (isActive) {
                        forceRenderNeeded = true;
                        wakeNativeRenderLoopRef.current?.();
                      }
                    },
                  },
                  () => lastPaintedFrameRef.current,
                );
                if (!dispatched) {
                  forceRenderNeeded = true;
                }
                return;
              }

              // Instant cold-start poster paint: before the very first native
              // GPU frame arrives on a fresh project open, paint the already-
              // cached Media Library thumbnail onto canvasEl so the user sees
              // their frame in <20ms while VideoToolbox cold-initializes.
              if (
                lastPaintedFrameRef.current === null &&
                !isPlaying &&
                canvasEl
              ) {
                canvasPresenter.paintColdStartPoster(
                  canvasEl,
                  scene,
                  useProjectStore.getState().project?.mediaAssets,
                  {
                    projectId: state.project?.id,
                    fallbackWidth: canvasWidth,
                    fallbackHeight: canvasHeight,
                    canStillPaint: () =>
                      isActive &&
                      lastPaintedFrameRef.current === null &&
                      renderStateRef.current.clock.state !== "playing",
                  },
                );
              }

              try {
                // Capture policy at dispatch time and create the span before
                // requestVisible() so cache hits are recorded, not just misses.
                const pausedReadbackPolicy = {
                  readbackMaxDimension: adaptiveReadbackPolicy.maxDimension,
                  readbackTier: adaptiveReadbackPolicy.currentTier,
                  readbackCadenceFps: adaptiveReadbackPolicy.targetCadenceFps,
                };
                const loadedFrame =
                  await nativePreviewScheduler.requestVisible(visibleSource);
                // A seek or play action may have happened while native decode
                // was awaiting FFmpeg/GPU readback. Never commit that stale
                // response to the current program canvas.
                if (!targetStillCurrent()) {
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
              const canvasOwnsPresentation =
                !presenterAuthority.isNativeSurfaceShown;
              const paintResult = canvasPresenter.paintNativeFrame(
                canvasEl,
                nativeFrame,
                {
                  lastPaintedFrame: lastPaintedFrameRef.current,
                  forceCommit:
                    canvasOwnsPresentation &&
                    (!isPlaying || pendingPreviewInvalidation !== null),
                  targetGeneration,
                  isPlaying,
                  frameRate: state.project?.frameRate ?? 30,
                  timeToRender,
                },
              );
              canvasPaintMs = paintResult.paintMs;
              if (paintResult.painted) {
                if (startupCanvasWarmupPath) {
                  startupCanvasFramePainted = true;
                }
                lastPaintedFrameRef.current = nativeFrame;
                if (targetStillCurrent()) {
                  pendingPreviewInvalidation = null;
                }
              }
              // Handover complete: The DOM canvas has the current paused frame.
              // Ensure the native child surface is hidden whenever DOM canvas owns presentation.
              if (
                presenterAuthority.isCanvasHandoverPending ||
                (presenterAuthority.isNativeSurfaceShown &&
                  !nativeDirectSurfacePath)
              ) {
                setNativeSurfaceShown(false, "canvas-handover-complete", {
                  timelineTime: clock.time,
                  timelineEpoch: renderStateRef.current.epoch,
                });
                lastNativePlaybackRequestKey = "";
                void hideNativeSurfaceWhenIdle().catch(() => undefined);
                // If this handover painted a fast JPG1 transition frame, immediately
                // schedule the 1:1 lossless Full-quality upgrade now that the native
                // surface is hidden and DOM editing owns the canvas.
                if (isPauseHandoverFrame) {
                  forceRenderNeeded = true;
                  wakeNativeRenderLoopRef.current?.();
                }
              }
            }
            // Browser/local development has no retained native surface. Paint
            // evaluated text layers through the same package-backed raster
            // bridge so Program Preview is functional before Tauri starts.
            // When nativeFrame is null and native child surface is not shown in Tauri,
            // also fall back to canvas drawing so stickers and text are never left unpainted.
            const needsCanvasFallback =
              !isTauriRuntime() ||
              (!nativeFrame && !presenterAuthority.isNativeSurfaceShown);
            if (!isPlaying && canvasEl && scene.visualLayers.length > 0) {
              canvasPresenter.recordRouteDecision({
                frameIndex,
                targetTime: frameStartTime,
                nativeFrameAvailable: Boolean(nativeFrame),
                nativeSurfaceShown: presenterAuthority.isNativeSurfaceShown,
                presenterState: presenterAuthority.state,
                needsCanvasFallback,
                visualLayerIds: scene.visualLayers.map((layer) => layer.layerId),
                textLayerIds: sceneTextLayers.map((layer) => layer.layerId),
              });
            }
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
              const canvasPaintDiagnostics = await paintCanvasLayersToCanvas(
                canvasEl,
                scene,
                isPlaying ? "visible-playback" : "interactive-preview",
                { shouldPaint: targetStillCurrent },
              );
              if (!isPlaying) {
                dlog.info("preview", "preview.canvas_paint_result", {
                  frameIndex,
                  targetTime: frameStartTime,
                  submittedLayerIds: canvasPaintDiagnostics.submittedLayerIds,
                  cacheByLayerId: canvasPaintDiagnostics.cacheByLayerId,
                  shouldPaintCurrent: targetStillCurrent(),
                });
              }
              if (pendingPreviewInvalidation !== null || !isPlaying) {
                const invalidation = pendingPreviewInvalidation ?? {
                  generation: visibleRequestGeneration,
                  reason: "render-state-change",
                  scope: "scene" as const,
                  targetTime: frameStartTime,
                };
                const audit = buildPreviewRenderAudit({
                  requestId: nativeRequestKey,
                  generation: invalidation.generation,
                  targetTime: frameStartTime,
                  surface: "canvas",
                  scene,
                  nativeRequest,
                  canvas: canvasPaintDiagnostics,
                  nativeTextCache:
                    nativeRasterBridge.getLastTextRasterDiagnostics(),
                  presented: true,
                  presentedTimestamp: performance.now(),
                  skippedReason: null,
                });
                dlog.info("preview", "preview.render_audit", { ...audit });
                if (audit.mismatchLayerIds.length > 0) {
                  dlog.warn("preview", "preview.render_audit_mismatch", {
                    ...audit,
                  });
                }
                pendingPreviewInvalidation = null;
              }
              canvasPaintMs = performance.now() - browserPaintStarted;
              if (!isPlaying) {
                const domCanvasPaintKey = `${state.project?.id ?? "unknown-project"}:${state.epoch}`;
                if (lastLoggedDomCanvasPaintKey !== domCanvasPaintKey) {
                  lastLoggedDomCanvasPaintKey = domCanvasPaintKey;
                  dlog.info("preview", "preview.dom_canvas_editable_ready", {
                    timelineEpoch: state.epoch,
                    frameIndex,
                    textLayerCount: sceneTextLayers.length,
                    visualLayerCount: scene.visualLayers.length,
                    canvasPaintMs: Number(canvasPaintMs.toFixed(3)),
                    handoffMs:
                      domHandoffStartedAt > 0
                        ? Number((performance.now() - domHandoffStartedAt).toFixed(3))
                        : null,
                  });
                }
              }
            }
            if (nativeFrame && canvasEl) {
              const paintedRequestKey =
                nativeDisplayedFrameRequestKeyRef.current || nativeRequestKey;
              pushTimingsByRequestKey.delete(paintedRequestKey);
              if (latestSeekIntent?.scrubSpanId && latestSeekIntent.isSettling) {
                latestSeekIntent.isSettling = false;
              }
              if (activeTimelineEditStartedAt !== null) {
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
              state.clock.completeSeek();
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

        if (
          getPreviewPlatformCapabilities(detectPreviewPlatform())
            .nativeOverlayHitTesting
        ) {
          void nativeEditorOverlayManager.ensureGuidePixelRegistered();
        }
        beginOrUpdateDragPreview(
          dragPreviewState,
          active.clipId,
          geometry,
          sessionId,
          revision,
        );
        visibleRequestGeneration += 1;
        nativePreviewScheduler.setVisibleGeneration(visibleRequestGeneration);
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
        requestPreviewRepaint(
          "transport-state-change",
          "frame",
          newClockState.time,
        );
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
      } else if (clock.isSeeking) {
        requestPreviewRepaint("seek", "frame", newClockState.time);
      }
      scheduleNextFrame();
    });

    let unlistenMaskEviction: (() => void) | undefined;
    let unlistenRasterEviction: (() => void) | undefined;
    if (isTauriRuntime()) {
      listenForNativeMaskEviction((assetIds) => {
        for (const assetId of assetIds) {
          purgeMaskFromRegistry(assetId);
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
          !nativeSurfacePresenter.hasFailed &&
          nativeContinuousBlockedRevision === "";
        nativeContinuousFailureStreak = 0;
        nativeContinuousBlockedRevision = "";
        nativeSurfacePresenter.clearFailure();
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
      clearScheduledPrefetch();
      if (wakeNativeRenderLoopRef.current === scheduleNextFrame) {
        wakeNativeRenderLoopRef.current = null;
      }
      // Clear module-level registry if this instance still owns it.
      clearGlobalPreviewWakeFnIfMatch(scheduleNextFrame);
      unregisterRepaintHandler();
      unregisterWakeHandler();
      if (rafId !== null) cancelAnimationFrame(rafId);
      frameScheduled = false;
      setActivePreviewRoute(null);
      const wasNativeShownOnDispose = presenterAuthority.isNativeSurfaceShown;
      presenterAuthority.dispose("preview-disposed", {
        timelineTime: clock.time,
        timelineEpoch: renderStateRef.current.epoch,
      });
      canvasPresenter.reset();
      nativeSurfacePresenter.reset();
      if (wasNativeShownOnDispose) {
        void hideNativeSurfaceWhenIdle().catch(() => undefined);
      }
      disposeBodyMaskPipeline();
      abandonPausedNativeDemand("superseded", false);
      unlistenStartupMilestone?.();
      unlistenPlaybackStats?.();
      unlistenPlaybackProgress?.();
      unlistenPerfDriverTransport?.();
      unlistenPerfDriverExport?.();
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
    const timelineKey = `${project?.id ?? "unknown-project"}:${epoch}`;
    const previousTimelineKey = timelineMutationKeyRef.current;
    timelineMutationKeyRef.current = timelineKey;
    if (previousTimelineKey === null || previousTimelineKey === timelineKey) {
      return;
    }

    // Wake the paused DOM canvas immediately on timeline mutations without
    // force-pausing active playback or wiping clip selection (background
    // hydration and live inspector adjustments also bump epoch).
    if (clock.state !== "playing") {
      forceRepaintNativeProgramPreview();
    }
  }, [clock, epoch, project?.id]);

  useEffect(() => {
    setProxyConfig({
      enabled: proxyEditingEnabled,
      resolution: proxyResolution,
      policy: proxyPolicy,
    });
    if (proxyEditingEnabled && mediaAssets.length > 0) {
      ensureEditProxiesForAssets(mediaAssets, proxyResolution, proxyPolicy);
    }
    wakeNativeRenderLoopRef.current?.();
  }, [proxyEditingEnabled, proxyResolution, proxyPolicy, mediaAssets]);

  useEffect(() => {
    return subscribeProxyRegistry(() => {
      wakeNativeRenderLoopRef.current?.();
    });
  }, []);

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
    proxyEditingEnabled,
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
          previewSurfaceModeRef.current === "native-surface"
            ? "native-surface"
            : "dom-readback",
      };
    }
  }, [setActiveContext, clock]);

  if (!project) return null;

  const duration = clock.duration > 0 ? clock.duration : project.duration || 0;
  const frameRate = project.frameRate ?? 30;
  const step = 1 / Math.max(1, frameRate);

  return (
    <div
      data-preview-space="program"
      className="flex-1 bg-surface-workspace flex flex-col min-h-0 min-w-0 overflow-hidden border-l border-t border-border-default/60"
    >
      <NativeProgramPreviewStage
        nativeSurfaceError={nativeSurfaceError}
        previewContainerCallback={previewContainerCallback}
        handlePreviewPointerDownCapture={handlePreviewPointerDownCapture}
        isPanning={isPanning}
        spacePressed={spacePressed}
        dimensions={dimensions}
        nativeSurfaceTargetCallback={nativeSurfaceTargetCallback}
        displayWidth={displayWidth}
        displayHeight={displayHeight}
        panX={viewport.panX}
        panY={viewport.panY}
        previewBackgroundLayer={previewBackgroundLayer}
        canvasRef={canvasRef}
        smartOverlayCanvasRef={smartOverlayCanvasRef}
        canvasWidth={canvasWidth}
        canvasHeight={canvasHeight}
        scale={scale}
        zoom={viewport.zoom}
        currentTime={clock.time}
        isPlaying={clock.state === "playing"}
        isAnyModalOpen={isAnyModalOpen}
        drawingMode={drawingMode}
        compareWipeEnabled={compareWipeEnabled}
        showSafeOverlay={showSafeOverlay}
        offsetX={offsetX}
        offsetY={offsetY}
        karaokeOverlayEnabled={karaokeOverlayEnabled}
        playbackStats={playbackStats}
      />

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
          setActiveContext?.("program");
          if (clock.state !== "playing") {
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
