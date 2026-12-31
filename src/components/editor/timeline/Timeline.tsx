import React, {
  useRef,
  useEffect,
  useCallback,
  useMemo,
  useState,
} from "react";
import { Film, ArrowLeft } from "lucide-react";
import { EditIcon } from "@/components/ui/icons";
import { useTimelineStore } from "@/store/timelineStore";
import { useHistoryStore } from "@/store/historyStore";
import { DeleteTransitionCommand } from "@/core/history/commands/TransitionCommands";
import { useProjectStore } from "@/store/projectStore";
import { useUIStore } from "@/store/uiStore";
import { useRecordingStore } from "@/store/recordingStore";
import { useI18n } from "@/i18n";
import { GapManager } from "@/lib/timeline/gapManager";
import {
  EditingActions,
  isDialogBlockingEditorShortcuts,
  getPreviewInteractionCoordinator,
} from "@/core/interactions";
import { usePreviewMode } from "@/hooks/usePreviewMode";
import {
  usePlaybackStatus,
  useTransportControls,
  getPlaybackClock,
} from "@/hooks/usePlaybackClock";
import {
  getTimelineViewportEnd,
  getTimelineCanvasDuration,
} from "@/lib/timeline/timelineClip";
import { hideNativeSurfaceWhenIdle } from "@/core/runtime/nativeSurfaceLifecycle";
import {
  forceRepaintNativeProgramPreview,
  wakeNativeProgramPreviewRenderLoop,
} from "@/core/preview/previewRepaintCoordinator";
import {
  useTimelineDrag,
  useTimelineTauriDrop,
  useTimelineZoom,
} from "@/hooks";
import { useRenderRuntime } from "@/hooks/useRenderRuntime";
import {
  TIMELINE_TRACK_LABEL_WIDTH_PX,
  TIMELINE_CLIP_START_OFFSET_PX,
  getTimelineLabelColumnWidth,
  getTimelineLaneWidth,
  getTimelineMaxScrollLeft,
  getTimelineLaneContentX,
  pixelToTime,
  timelinePixelToTime,
  timelineTimeToPixel,
  getTimelineLaneClientX,
} from "@/lib/timeline/timelineViewport";
import { getTrackVisualSpec } from "@/lib/timeline/trackTypeConfig";
import { clampAndSnapProgramTime } from "@/lib/timeline/programTimelineBridge";
import { findKeyframeSnap } from "@/lib/timeline/snapTargets";
import {
  collectPlayheadSnapTargets,
  evaluatePlayheadSnap,
} from "@/lib/timeline/playheadSnapEngine";
import { TIMELINE_ZOOM_MIN } from "@/lib/timeline/timelineZoom";
import {
  computeViewportWindow,
  filterClipsInWindow,
  shouldBypassWindowing,
} from "@/core/timeline/viewportWindow";

import { TimelineToolbar } from "./TimelineToolbar";
import { TimelineRuler } from "./TimelineRuler";
import { TrackLabel } from "./TrackLabel";
import { Track } from "./Track";
import { Playhead } from "./Playhead";
import { EmptyTimelineDropZone } from "./EmptyTimelineDropZone";
import { ClipContextMenu } from "./ClipContextMenu";
import { TimelineEmptySpaceContextMenu } from "./TimelineEmptySpaceContextMenu";
import { GapContextMenu } from "./GapContextMenu";
import { TrackContextMenu } from "./TrackContextMenu";
import { AudioStreamPicker } from "./AudioStreamPicker";
import { MediaJobIndicator } from "./MediaJobIndicator";
import { RenameClipDialog } from "./RenameClipDialog";
import { LiveVoiceoverWaveform } from "./LiveVoiceoverWaveform";
import { SelectCoverModal } from "../../ui/modals/SelectCoverModal";
import type { Gap } from "@/types/gap";

const TIMELINE_RULER_HEIGHT = 24;

export const Timeline: React.FC = () => {
  const { t } = useI18n();
  const projectThumbnail = useProjectStore((s) => s.project?.thumbnail);
  const [showSelectCoverModal, setShowSelectCoverModal] = useState(false);
  const tracks = useTimelineStore((s) => s.tracks);
  const mainVideoTrackId = useTimelineStore((s) => s.mainVideoTrackId);
  const clips = useTimelineStore((s) => s.clips);
  const pixelsPerSecond = useTimelineStore((s) => s.pixelsPerSecond);
  const projectLoadRevision = useTimelineStore((s) => s.projectLoadRevision);
  const viewportWidth = useTimelineStore((s) => s.viewportWidth);
  const scrollLeft = useTimelineStore((s) => s.scrollLeft);
  const setScrollLeft = useTimelineStore((s) => s.setScrollLeft);
  const setViewportWidth = useTimelineStore((s) => s.setViewportWidth);
  const snapGuides = useTimelineStore((s) => s.snapGuides);
  const hasClips = clips.length > 0;

  const [containerHeight, setContainerHeight] = useState(0);

  const previewMode = useUIStore((s) => s.previewMode);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const clearSelection = useUIStore((s) => s.clearSelection);
  const registerOverlay = useUIStore((s) => s.registerOverlay);
  const unregisterOverlay = useUIStore((s) => s.unregisterOverlay);
  const { exitSourceMode } = usePreviewMode();
  const { isPlaying, duration } = usePlaybackStatus();
  const { seek: transportSeek } = useTransportControls();
  const containerRef = useRef<HTMLDivElement>(null);
  const marqueeStartRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    additive: boolean;
    moved: boolean;
    baseSelection: string[];
  } | null>(null);
  const suppressTimelineClickRef = useRef(false);
  const [marqueeRect, setMarqueeRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const initialFitRevisionRef = useRef<number | null>(null);
  const wasPlayingRef = useRef(false);
  const runtime = useRenderRuntime();
  const isProgramPreviewActive = previewMode === "program";
  const hasTimelineContent = hasClips || tracks.length > 0;
  const showInactivePreviewOverlay =
    !isProgramPreviewActive && hasTimelineContent;

  const [clipContextMenu, setClipContextMenu] = useState<{
    clickedClipId: string | null;
    clickedTrackId?: string | null;
    position: { x: number; y: number };
  } | null>(null);

  const [trackLabelContextMenu, setTrackLabelContextMenu] = useState<{
    trackId: string;
    position: { x: number; y: number };
  } | null>(null);

  const [emptySpaceContextMenu, setEmptySpaceContextMenu] = useState<{
    clickedTrackId: string | null;
    clickedTime: number;
    position: { x: number; y: number };
  } | null>(null);

  const [gapContextMenu, setGapContextMenu] = useState<{
    gap: Gap;
    locked: boolean;
    position: { x: number; y: number };
  } | null>(null);

  const [renameClipId, setRenameClipId] = useState<string | null>(null);

  const anyTimelineContextMenuOpen = Boolean(
    clipContextMenu ||
    trackLabelContextMenu ||
    emptySpaceContextMenu ||
    gapContextMenu ||
    renameClipId,
  );

  const overlayDismissNonce = useUIStore((s) => s.overlayDismissNonce);
  const voiceoverActive = useRecordingStore((s) => s.voiceoverActive);
  const voiceoverTargetTrackId = useRecordingStore(
    (s) => s.voiceoverTargetTrackId,
  );
  const voiceoverStartTimelineTime = useRecordingStore(
    (s) => s.voiceoverStartTimelineTime,
  );
  const voiceoverElapsedSec = useRecordingStore((s) => s.voiceoverElapsedSec);
  useEffect(() => {
    if (overlayDismissNonce > 0) {
      setClipContextMenu(null);
      setTrackLabelContextMenu(null);
      setEmptySpaceContextMenu(null);
      setGapContextMenu(null);
      setRenameClipId(null);
    }
  }, [overlayDismissNonce]);

  useEffect(() => {
    if (anyTimelineContextMenuOpen) {
      registerOverlay("timeline-context-menu");
      void hideNativeSurfaceWhenIdle().catch(() => undefined);
    } else {
      unregisterOverlay("timeline-context-menu");
      forceRepaintNativeProgramPreview();
      // Wake the RAF loop so the native surface re-engages. No-op during
      // active playback when the loop is already self-scheduling.
      wakeNativeProgramPreviewRenderLoop();
    }
    return () => {
      unregisterOverlay("timeline-context-menu");
    };
  }, [anyTimelineContextMenuOpen, registerOverlay, unregisterOverlay]);

  const handleClipContextMenu = useCallback(
    (e: React.MouseEvent, clipId: string, trackId: string) => {
      setEmptySpaceContextMenu(null);
      setGapContextMenu(null);
      setTrackLabelContextMenu(null);
      setClipContextMenu({
        clickedClipId: clipId,
        clickedTrackId: trackId,
        position: { x: e.clientX, y: e.clientY },
      });
    },
    [],
  );

  const handleTrackLabelContextMenu = useCallback(
    (e: React.MouseEvent, trackId: string) => {
      setClipContextMenu(null);
      setEmptySpaceContextMenu(null);
      setGapContextMenu(null);
      setTrackLabelContextMenu({
        trackId,
        position: { x: e.clientX, y: e.clientY },
      });
    },
    [],
  );

  const handleTrackContextMenu = useCallback(
    (e: React.MouseEvent, trackId: string, time: number) => {
      setClipContextMenu(null);
      setGapContextMenu(null);
      setTrackLabelContextMenu(null);
      setEmptySpaceContextMenu({
        clickedTrackId: trackId,
        clickedTime: time,
        position: { x: e.clientX, y: e.clientY },
      });
    },
    [],
  );

  const handleGapContextMenu = useCallback(
    (params: {
      gap: Gap;
      locked: boolean;
      position: { x: number; y: number };
    }) => {
      setClipContextMenu(null);
      setEmptySpaceContextMenu(null);
      setTrackLabelContextMenu(null);
      setGapContextMenu(params);
    },
    [],
  );

  const handleTimelineContextMenu = useCallback(
    (e: React.MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-timeline-interactive="true"]'))
        return;
      if (target && target.closest("[data-clip-id]")) return;
      if (target && target.closest("[data-gap-id]")) return;
      e.preventDefault();
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const clickedTime = timelinePixelToTime(
        getTimelineLaneClientX(e.clientX, rect.left, hasClips) + scrollLeft,
        pixelsPerSecond,
      );
      setClipContextMenu(null);
      setGapContextMenu(null);
      setEmptySpaceContextMenu({
        clickedTrackId: null,
        clickedTime: Math.max(0, clickedTime),
        position: { x: e.clientX, y: e.clientY },
      });
    },
    [hasClips, scrollLeft, pixelsPerSecond],
  );

  // Consume extracted hooks
  useTimelineZoom(containerRef, hasTimelineContent, hasClips ? duration : 0);
  const { isDraggingOver, isDraggingMedia } =
    useTimelineTauriDrop(containerRef);
  const {
    dragState,
    handleClipDragStart,
    handleClipDragMove,
    handleClipDragEnd,
  } = useTimelineDrag(containerRef);

  // Measure container width and observe resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setViewportWidth(getTimelineLaneWidth(el.clientWidth || 1200, hasClips));
      setContainerHeight(el.clientHeight);
    };
    measure();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, [hasClips, setViewportWidth]);

  // A project carries edit data, not a saved viewport preference. Reset the
  // newly hydrated timeline to the canonical minimum zoom once after its DOM
  // width is available. Manual zooming is unaffected because this only reacts
  // to the hydration revision.
  useEffect(() => {
    if (projectLoadRevision === 0) return;
    if (initialFitRevisionRef.current === projectLoadRevision) return;

    const frame = requestAnimationFrame(() => {
      const timeline = useTimelineStore.getState();
      timeline.setZoom(TIMELINE_ZOOM_MIN);
      if (containerRef.current) containerRef.current.scrollLeft = 0;
      timeline.setScrollLeft(0);
      initialFitRevisionRef.current = projectLoadRevision;
    });
    return () => cancelAnimationFrame(frame);
  }, [projectLoadRevision, viewportWidth]);

  // Attach scroll/pointer listeners to the timeline scroll container
  useEffect(() => {
    const container = containerRef.current;
    if (!runtime || !container) return;
    return runtime.attach(container);
  }, [runtime]);

  // Keep a clip selected from the program monitor visible in the timeline.
  // This is intentionally DOM-local so selection remains ephemeral UI state
  // and does not introduce a second timeline viewport model.
  const revealSelectedClip = useCallback(
    (clipId: string) => {
      const container = containerRef.current;
      if (!container) return;

      const clipElement = Array.from(
        container.querySelectorAll<HTMLElement>("[data-clip-id]"),
      ).find((element) => element.dataset.clipId === clipId);
      if (!clipElement) return;

      const containerRect = container.getBoundingClientRect();
      const clipRect = clipElement.getBoundingClientRect();
      const labelWidth = getTimelineLabelColumnWidth(hasClips);
      const headerHeight = hasClips ? 24 : 0;
      const leftEdge = containerRect.left + labelWidth;
      const rightEdge = containerRect.right;
      const topEdge = containerRect.top + headerHeight;
      const bottomEdge = containerRect.bottom;

      let nextScrollLeft = container.scrollLeft;
      let nextScrollTop = container.scrollTop;

      // Do not jump horizontally if any part of the clip is already visible in the viewport
      const isHorizontallyVisible =
        clipRect.right > leftEdge && clipRect.left < rightEdge;

      if (!isHorizontallyVisible) {
        if (clipRect.right <= leftEdge) {
          nextScrollLeft -= leftEdge - clipRect.left;
        } else if (clipRect.left >= rightEdge) {
          nextScrollLeft += clipRect.right - rightEdge;
        }
      }

      if (clipRect.top < topEdge) {
        nextScrollTop -= topEdge - clipRect.top;
      } else if (clipRect.bottom > bottomEdge) {
        nextScrollTop += clipRect.bottom - bottomEdge;
      }

      const maxScrollLeft = Math.max(
        0,
        container.scrollWidth - container.clientWidth,
      );
      const maxScrollTop = Math.max(
        0,
        container.scrollHeight - container.clientHeight,
      );
      nextScrollLeft = Math.max(0, Math.min(nextScrollLeft, maxScrollLeft));
      nextScrollTop = Math.max(0, Math.min(nextScrollTop, maxScrollTop));

      if (Math.abs(container.scrollLeft - nextScrollLeft) > 0.5) {
        container.scrollLeft = nextScrollLeft;
        setScrollLeft(nextScrollLeft);
      }
      if (Math.abs(container.scrollTop - nextScrollTop) > 0.5) {
        container.scrollTop = nextScrollTop;
      }
    },
    [hasClips, setScrollLeft],
  );

  useEffect(() => {
    const clipId = selectedClipIds[0];
    if (!clipId) return;

    const frame = window.requestAnimationFrame(() =>
      revealSelectedClip(clipId),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [clips, selectedClipIds, revealSelectedClip]);

  // Notify runtime when zoom scale changes
  useEffect(() => {
    if (!runtime) return;
    runtime.notifyZoom(pixelsPerSecond / 100);
  }, [runtime, pixelsPerSecond]);

  // ── Clamp playhead to sequence bounds ──────────────────────────────────────
  useEffect(() => {
    const clock = getPlaybackClock();
    if (duration > 0 && clock.time > duration) {
      transportSeek(duration);
    }
  }, [duration, transportSeek]);

  // RAF-based auto-scroll with throttled state updates
  const autoScrollRafRef = useRef<number | null>(null);
  const lastScrollStateUpdateRef = useRef(0);
  // keep pixelsPerSecond in a ref so the RAF tick reads live zoom
  // without restarting the loop. Previously pixelsPerSecond was in the effect deps,
  // which cancelled the RAF on every zoom step and created a ~16ms auto-scroll gap.
  const pixelsPerSecondRef = useRef(pixelsPerSecond);
  pixelsPerSecondRef.current = pixelsPerSecond;
  const SCROLL_STATE_THROTTLE = 100; // Update React state only every 100ms during playback

  // PreviewTransport seeks through the shared clock while the timeline is
  // mounted elsewhere in the editor. Follow those paused scrubs here so a
  // preview scrub never leaves the playhead outside the visible timeline.
  const keepProgramTimeVisible = useCallback(
    (time: number) => {
      const container = containerRef.current;
      if (!container || !hasClips || duration <= 0) return;

      const pps = pixelsPerSecondRef.current;
      const labelColumnWidth = getTimelineLabelColumnWidth(hasClips);
      const effectiveViewportWidth = Math.max(
        0,
        container.clientWidth - labelColumnWidth,
      );
      if (effectiveViewportWidth <= 0) return;

      const playheadX = timelineTimeToPixel(time, pps);
      const leftEdge = container.scrollLeft;
      const rightEdge = leftEdge + effectiveViewportWidth;
      const maxScrollLeft = getTimelineMaxScrollLeft(
        container.clientWidth,
        getTimelineCanvasDuration(duration),
        pps,
        hasClips,
      );

      let nextScrollLeft = container.scrollLeft;
      if (playheadX < leftEdge) {
        nextScrollLeft = playheadX - effectiveViewportWidth * 0.15;
      } else if (playheadX > rightEdge) {
        nextScrollLeft = playheadX - effectiveViewportWidth * 0.85;
      } else {
        return;
      }

      nextScrollLeft = Math.max(0, Math.min(nextScrollLeft, maxScrollLeft));
      if (Math.abs(container.scrollLeft - nextScrollLeft) <= 0.5) return;

      container.scrollLeft = nextScrollLeft;
      setScrollLeft(nextScrollLeft);
    },
    [duration, hasClips, setScrollLeft],
  );

  useEffect(() => {
    if (previewMode !== "program" || isPlaying) return;

    const clock = getPlaybackClock();
    return clock.subscribe((state) => {
      if (clock.getState().state === "playing") return;
      keepProgramTimeVisible(state.time);
    });
  }, [isPlaying, keepProgramTimeVisible, previewMode]);

  // Auto-scroll during playback: viewport tracking
  // read clock inside RAF tick — effect only re-runs on isPlaying/pps/duration change
  useEffect(() => {
    const container = containerRef.current;

    // Cleanup previous RAF loop
    if (autoScrollRafRef.current !== null) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }

    if (!container || !isPlaying) {
      wasPlayingRef.current = isPlaying;
      return;
    }

    const labelColumnWidth = getTimelineLabelColumnWidth(hasClips);
    const effectiveViewportWidth = container.clientWidth - labelColumnWidth;

    // On play-start transition, if playhead is outside viewport, snap to it
    const justStartedPlaying = !wasPlayingRef.current && isPlaying;
    wasPlayingRef.current = isPlaying;

    if (justStartedPlaying) {
      // read from ref so snap uses current zoom at play-start
      const pps = pixelsPerSecondRef.current;
      const playheadX = timelineTimeToPixel(getPlaybackClock().time, pps);
      const leftEdge = container.scrollLeft;
      const rightEdge = leftEdge + effectiveViewportWidth;
      const canvasDuration = getTimelineCanvasDuration(duration);
      const maxScrollLeft = getTimelineMaxScrollLeft(
        container.clientWidth,
        canvasDuration,
        pps,
        hasClips,
      );

      if (playheadX < leftEdge || playheadX > rightEdge) {
        // Place playhead at 15% from left edge ("look-ahead" position)
        const centered = Math.max(0, playheadX - effectiveViewportWidth * 0.15);
        const newScrollLeft = Math.min(centered, maxScrollLeft);
        container.scrollLeft = newScrollLeft;
        setScrollLeft(newScrollLeft);
      }
    }

    // ✅ RAF loop for smooth auto-scroll (no state updates every frame)
    const autoScroll = () => {
      if (!isPlaying || !container) return;

      const now = performance.now();
      // SMOOTH-2: Read live clock inside tick instead of closing over stale currentTime
      // Read pixelsPerSecondRef.current so zoom changes are picked up
      // immediately without restarting the RAF loop (which caused a ~16ms scroll gap).
      const pps = pixelsPerSecondRef.current;
      const liveTime = getPlaybackClock().time;
      const playheadX = timelineTimeToPixel(liveTime, pps);
      const canvasDuration = getTimelineCanvasDuration(duration);
      const maxScrollLeft = getTimelineMaxScrollLeft(
        container.clientWidth,
        canvasDuration,
        pps,
        hasClips,
      );
      let newScrollLeft = container.scrollLeft;

      const isAtAbsoluteEnd = liveTime >= duration - 0.01;

      if (isAtAbsoluteEnd) {
        newScrollLeft = maxScrollLeft;
      } else {
        const bufferPx = effectiveViewportWidth * 0.1;
        const rightEdge = newScrollLeft + effectiveViewportWidth;

        if (playheadX >= rightEdge - bufferPx) {
          newScrollLeft = playheadX;
        }

        const currentRightEdge = newScrollLeft + effectiveViewportWidth;
        if (playheadX > currentRightEdge) {
          newScrollLeft = Math.min(playheadX, maxScrollLeft);
        }
      }

      newScrollLeft = Math.max(0, Math.min(newScrollLeft, maxScrollLeft));

      const epsilon = 2; // px
      if (maxScrollLeft - newScrollLeft < epsilon) {
        newScrollLeft = maxScrollLeft;
      }

      // Always update DOM directly (smooth visual scroll)
      if (Math.abs(container.scrollLeft - newScrollLeft) > 0.5) {
        container.scrollLeft = newScrollLeft;

        // Throttled React state update (reduce re-renders)
        if (now - lastScrollStateUpdateRef.current >= SCROLL_STATE_THROTTLE) {
          setScrollLeft(newScrollLeft);
          lastScrollStateUpdateRef.current = now;
        }
      }

      autoScrollRafRef.current = requestAnimationFrame(autoScroll);
    };

    autoScrollRafRef.current = requestAnimationFrame(autoScroll);

    return () => {
      if (autoScrollRafRef.current !== null) {
        cancelAnimationFrame(autoScrollRafRef.current);
        autoScrollRafRef.current = null;
      }
    };
    // Audit 6.2 fix: pixelsPerSecond removed — read imperatively from pixelsPerSecondRef
    // inside the tick so zoom changes don't restart the loop and cause a scroll gap.
  }, [isPlaying, duration, setScrollLeft, hasClips]);

  // Handle keyboard shortcuts for timeline operations
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      // Ignore if typing in input/textarea
      if (
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable
      ) {
        return;
      }

      if (isDialogBlockingEditorShortcuts()) {
        return;
      }

      const uiState = useUIStore.getState();
      const store = useTimelineStore.getState();
      // Delete/Backspace: Remove selected transition, gaps, or clips
      if (e.key === "Delete" || e.key === "Backspace") {
        const { selectedClipIds, selectedGapId, selectedTransitionId } = uiState;

        // Delete selected transition (undoable)
        if (selectedTransitionId) {
          e.preventDefault();
          getPreviewInteractionCoordinator().requestPause();
          const tr = store.transitions.find((t) => t.id === selectedTransitionId);
          if (tr) {
            useHistoryStore
              .getState()
              .execute(new DeleteTransitionCommand(tr.id, tr));
          }
          uiState.clearSelection();
          return;
        }

        // Delete selected gap
        if (selectedGapId) {
          e.preventDefault();
          // Only editing shortcuts pause playback. Transport keys (Space,
          // arrows, and J/K/L) are handled by the transport shortcut layer.
          getPreviewInteractionCoordinator().requestPause();
          const gap = store.gaps.find((g) => g.id === selectedGapId);
          if (gap && !gap.protected) {
            GapManager.removeGap(selectedGapId);
            uiState.clearSelection();
          }
          return;
        }

        // Delete selected clips
        if (selectedClipIds.length === 0) return;
        e.preventDefault();
        getPreviewInteractionCoordinator().requestPause();

        EditingActions.deleteSelection(selectedClipIds, e.altKey);
        return;
      }

      // I key: Insert gap at playhead
      if (e.key === "i" || e.key === "I") {
        e.preventDefault();

        const { selectedTrackId } = uiState;
        const trackId = selectedTrackId || tracks[0]?.id;

        if (!trackId) return;

        getPreviewInteractionCoordinator().requestPause();
        // Insert 2-second gap at playhead position
        const gapDuration = 2.0;
        GapManager.insertGap(trackId, getPlaybackClock().time, gapDuration);
        return;
      }

      // Comma (,): Remove gap at playhead (ripple delete)
      if (e.key === ",") {
        e.preventDefault();

        const { selectedTrackId, selectedGapId } = uiState;

        // If gap is selected, remove it
        if (selectedGapId) {
          const gap = store.gaps.find((g) => g.id === selectedGapId);
          if (gap && !gap.protected) {
            GapManager.removeGap(selectedGapId);
            uiState.clearSelection();
          }
          return;
        }

        // Otherwise, find gap at playhead on selected track
        const trackId = selectedTrackId || tracks[0]?.id;
        if (!trackId) return;

        const gapAtPlayhead = GapManager.getGapAtPosition(
          trackId,
          getPlaybackClock().time,
        );

        if (gapAtPlayhead && !gapAtPlayhead.protected) {
          getPreviewInteractionCoordinator().requestPause();
          GapManager.removeGap(gapAtPlayhead.id);
        }
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [tracks]);

  const handleTimelinePointerDownCapture = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 && event.pointerType === "mouse") return;
      if (dragState?.draggingClipId) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-timeline-interactive="true"]')) return;

      const container = containerRef.current;
      const containerRect = container?.getBoundingClientRect();
      const trackLane = target.closest("[data-track-id]");
      const startedInTrackContent = Boolean(
        containerRect &&
          trackLane &&
          !target.closest("[data-track-label]") &&
          event.clientX >= containerRect.left + TIMELINE_TRACK_LABEL_WIDTH_PX &&
          event.clientY >= containerRect.top + TIMELINE_RULER_HEIGHT,
      );

      if (startedInTrackContent && container) {
        getPreviewInteractionCoordinator().requestPause();
        const additive = event.shiftKey || event.metaKey || event.ctrlKey;
        marqueeStartRef.current = {
          pointerId: event.pointerId,
          clientX: event.clientX,
          clientY: event.clientY,
          additive,
          moved: false,
          baseSelection: additive
            ? [...useUIStore.getState().selectedClipIds]
            : [],
        };
        container.setPointerCapture(event.pointerId);
        return;
      }

      getPreviewInteractionCoordinator().requestPause();
      useUIStore.getState().clearSelection();
    },
    [dragState],
  );

  const handleTimelinePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const start = marqueeStartRef.current;
      const container = containerRef.current;
      if (!start || !container || start.pointerId !== event.pointerId) return;
      const deltaX = event.clientX - start.clientX;
      const deltaY = event.clientY - start.clientY;
      if (!start.moved && Math.hypot(deltaX, deltaY) < 4) return;
      start.moved = true;
      event.preventDefault();
      const containerRect = container.getBoundingClientRect();
      const selectionBounds = {
        left: Math.min(start.clientX, event.clientX),
        right: Math.max(start.clientX, event.clientX),
        top: Math.min(start.clientY, event.clientY),
        bottom: Math.max(start.clientY, event.clientY),
      };
      setMarqueeRect({
        left: Math.min(start.clientX, event.clientX) - containerRect.left + container.scrollLeft,
        top: Math.min(start.clientY, event.clientY) - containerRect.top + container.scrollTop,
        width: Math.abs(deltaX),
        height: Math.abs(deltaY),
      });

      const intersectingClipIds = Array.from(
        container.querySelectorAll<HTMLElement>("[data-clip-id]"),
      )
        .filter((clipElement) => {
          if (clipElement.dataset.clipDisabled === "true") return false;
          const rect = clipElement.getBoundingClientRect();
          return (
            rect.right >= selectionBounds.left &&
            rect.left <= selectionBounds.right &&
            rect.bottom >= selectionBounds.top &&
            rect.top <= selectionBounds.bottom
          );
        })
        .map((clipElement) => clipElement.dataset.clipId)
        .filter((clipId): clipId is string => Boolean(clipId));
      const nextSelection = [
        ...new Set([...start.baseSelection, ...intersectingClipIds]),
      ];
      const currentSelection = useUIStore.getState().selectedClipIds;
      if (
        currentSelection.length !== nextSelection.length ||
        currentSelection.some((clipId) => !nextSelection.includes(clipId))
      ) {
        useUIStore.setState({
          selectedClipIds: nextSelection,
          selectedGapId: null,
          selectedTransitionId: null,
        });
      }
    },
    [],
  );

  const finishTimelineMarquee = useCallback(
    (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
      const start = marqueeStartRef.current;
      const container = containerRef.current;
      if (!start || !container || start.pointerId !== event.pointerId) return;
      marqueeStartRef.current = null;
      setMarqueeRect(null);
      if (container.hasPointerCapture(event.pointerId)) {
        container.releasePointerCapture(event.pointerId);
      }
      if (cancelled || !start.moved) return;

      event.preventDefault();
      suppressTimelineClickRef.current = true;
      requestAnimationFrame(() => {
        suppressTimelineClickRef.current = false;
      });
      const selectionBounds = {
        left: Math.min(start.clientX, event.clientX),
        right: Math.max(start.clientX, event.clientX),
        top: Math.min(start.clientY, event.clientY),
        bottom: Math.max(start.clientY, event.clientY),
      };
      const intersectingClipIds = Array.from(
        container.querySelectorAll<HTMLElement>("[data-clip-id]"),
      )
        .filter((clipElement) => {
          if (clipElement.dataset.clipDisabled === "true") return false;
          const rect = clipElement.getBoundingClientRect();
          return (
            rect.right >= selectionBounds.left &&
            rect.left <= selectionBounds.right &&
            rect.bottom >= selectionBounds.top &&
            rect.top <= selectionBounds.bottom
          );
        })
        .map((clipElement) => clipElement.dataset.clipId)
        .filter((clipId): clipId is string => Boolean(clipId));
      useUIStore.setState({
        selectedClipIds: [...new Set([...start.baseSelection, ...intersectingClipIds])],
        selectedGapId: null,
        selectedTransitionId: null,
      });
    },
    [],
  );

  // A source preview can leave the shared playback clock with a duration,
  // but that is not timeline content. Keep the empty timeline on its own
  // canonical ruler range so the ruler/zoom never inherit source duration.
  const contentEnd = hasClips ? duration : 0;
  const canvasDuration = getTimelineCanvasDuration(contentEnd);
  const contentWidth =
    Math.round(canvasDuration * pixelsPerSecond) +
    TIMELINE_CLIP_START_OFFSET_PX;

  const tracksContentHeight = useMemo(() => {
    if (!tracks.length) return 0;
    const tracksTotal = tracks.reduce((sum, track) => {
      const visualSpec = getTrackVisualSpec(track, tracks, mainVideoTrackId);
      return (
        sum +
        (track.height === visualSpec.height ? track.height : visualSpec.height)
      );
    }, 0);
    const gapsTotal = Math.max(0, tracks.length - 1) * 4;
    return tracksTotal + gapsTotal;
  }, [tracks, mainVideoTrackId]);

  const totalContentHeight = TIMELINE_RULER_HEIGHT + tracksContentHeight;
  const timelineContentHeight = Math.max(totalContentHeight, containerHeight);

  const seekFromPointer = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (suppressTimelineClickRef.current) {
        event.preventDefault();
        return;
      }
      const target = event.target as HTMLElement;
      if (target.closest('[data-timeline-interactive="true"]')) return;
      // Don't seek when clicking on track labels (sticky left column)
      if (target.closest("[data-track-label]")) return;

      getPreviewInteractionCoordinator().requestPause();

      clearSelection();
      setClipContextMenu(null);
      setEmptySpaceContextMenu(null);
      setGapContextMenu(null);

      if (previewMode === "source") {
        exitSourceMode(); // Auto-switches transport context
      }

      const container = containerRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const x = getTimelineLaneContentX(
        event.clientX,
        rect.left,
        container.scrollLeft,
        hasClips,
      );
      const time = Math.max(
        0,
        Math.min(pixelToTime(x, pixelsPerSecond), duration),
      );

      const frameRate = getPlaybackClock().frameRate;
      const timelineState = useTimelineStore.getState();
      const snapTargets = collectPlayheadSnapTargets({
        clips: timelineState.clips,
        tracks: timelineState.tracks,
        markers: timelineState.markers,
        transitions: timelineState.transitions,
        gaps: timelineState.gaps,
        captionTracks: timelineState.captionTracks,
        duration,
      });

      const snapResult = evaluatePlayheadSnap({
        candidateTime: time,
        pointerPx: x,
        currentSnappedTarget: null,
        anchorPointerPx: null,
        snapTargets,
        pixelsPerSecond,
        snapEnabled: timelineState.snapEnabled,
        bypassModifier: event.metaKey || event.ctrlKey,
      });

      const targetTime =
        snapResult.snapped && snapResult.activeTarget
          ? Math.max(0, Math.min(snapResult.time, duration))
          : clampAndSnapProgramTime(time, duration, frameRate);

      transportSeek(targetTime, {
        source: "timeline-click-seek",
        mode: "seek",
      });
    },
    [
      duration,
      pixelsPerSecond,
      transportSeek,
      previewMode,
      exitSourceMode,
      clearSelection,
      hasClips,
    ],
  );

  // Simple scroll handler — no cross-container sync needed
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    setScrollLeft(e.currentTarget.scrollLeft);
  };

  // Pre-group clips by trackId: O(N) single-pass bucket, avoiding O(M * N) filter on every render
  const clipsByTrack = useMemo(() => {
    const map = new Map<string, typeof clips>();
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      let list = map.get(c.trackId);
      if (!list) {
        list = [];
        map.set(c.trackId, list);
      }
      list.push(c);
    }
    return map;
  }, [clips]);

  // Viewport windowing: compute the visible buffered time span
  const viewportWindow = useMemo(() => {
    return computeViewportWindow(
      scrollLeft,
      viewportWidth,
      pixelsPerSecond,
      TIMELINE_CLIP_START_OFFSET_PX,
    );
  }, [scrollLeft, viewportWidth, pixelsPerSecond]);

  const activeDraggedClipIds = useMemo(() => {
    if (!dragState) return [];
    if (dragState.draggedClipIds && dragState.draggedClipIds.length > 0) {
      return dragState.draggedClipIds;
    }
    return dragState.draggingClipId ? [dragState.draggingClipId] : [];
  }, [dragState?.draggedClipIds, dragState?.draggingClipId]);

  return (
    <div
      data-preview-mode={previewMode}
      className="h-full min-h-0 flex flex-col select-none relative"
      style={{ backgroundColor: "var(--color-timeline-bg)" }}
    >
      <TimelineToolbar />

      {showInactivePreviewOverlay && (
        <>
          <div
            data-testid="timeline-program-inactive-overlay"
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-10 bottom-0 z-[170] bg-surface-workspace/60 backdrop-blur-[0.5px]"
          />
          <div className="absolute top-12 left-1/2 -translate-x-1/2 z-[180] pointer-events-none">
            <button
              onClick={exitSourceMode}
              className="pointer-events-auto flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-floating border border-accent-primary/40 text-accent-primary text-xs font-semibold shadow-xl hover:bg-accent-primary/15 transition-all cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Exit Source Mode
            </button>
          </div>
        </>
      )}

      {hasClips && (
        <div
          className="absolute top-[40px] left-0 right-0 bottom-0 bg-(--color-timeline-ruler-bg)"
          style={{
            zIndex: 49,
            width: `${TIMELINE_TRACK_LABEL_WIDTH_PX}px`,
            minWidth: `${TIMELINE_TRACK_LABEL_WIDTH_PX}px`,
          }}
        ></div>
      )}

      <div className="flex-1 min-h-0 overflow-hidden">
        {/* ── Single scroll container with CSS Grid ─────────────────────── */}
        <div
          ref={containerRef}
          onScroll={handleScroll}
          onPointerDownCapture={handleTimelinePointerDownCapture}
          onPointerMove={handleTimelinePointerMove}
          onPointerUp={(event) => finishTimelineMarquee(event, false)}
          onPointerCancel={(event) => finishTimelineMarquee(event, true)}
          onClick={seekFromPointer}
          onContextMenu={handleTimelineContextMenu}
          id="timeline-tracks-container"
          data-testid="timeline-tracks-container"
          className={`h-full overflow-auto scrollbar-thin relative transition-colors ${isDraggingOver ? "bg-editor-drop/10 ring-2 ring-editor-drop/50 ring-inset" : ""}`}
          style={{
            display: "grid",
            gridTemplateColumns: hasClips
              ? `${TIMELINE_TRACK_LABEL_WIDTH_PX}px 1fr`
              : "1fr",
            gridTemplateRows: hasTimelineContent
              ? hasClips
                ? "auto 1fr"
                : `${TIMELINE_RULER_HEIGHT}px minmax(0, 1fr)`
              : "minmax(0, 1fr)",
            alignContent: hasClips ? "start" : "stretch",
            // Keep a visible thumb for off-screen timeline content.
            scrollbarGutter: "stable",
            rowGap: 0,
          }}
        >
          {marqueeRect && (
            <div
              data-testid="timeline-selection-marquee"
              aria-hidden="true"
              className="pointer-events-none absolute z-[200] border border-accent-primary bg-accent-primary/15"
              style={{
                left: marqueeRect.left,
                top: marqueeRect.top,
                width: marqueeRect.width,
                height: marqueeRect.height,
              }}
            />
          )}
          {/* ── Row 1: Header + Ruler (both sticky top) ──────────────── */}
          {hasClips && (
            <div
              className="panel-head flex items-center px-3 shrink-0"
              style={{
                position: "sticky",
                top: 0,
                left: 0,
                zIndex: 49,
                height: `${TIMELINE_RULER_HEIGHT}px`,
                width: `${TIMELINE_TRACK_LABEL_WIDTH_PX}px`,
                minWidth: `${TIMELINE_TRACK_LABEL_WIDTH_PX}px`,
                background: "var(--color-timeline-track-bg)",
                borderBottom: "1px solid var(--color-timeline-track-border)",
                borderRight: "1px solid var(--color-timeline-track-border)",
              }}
            >
              <span className="text-[11px] font-semibold tracking-wide text-timeline-track-label uppercase">
                Track
              </span>
            </div>
          )}

          {hasTimelineContent && (
            <div
              data-timeline-ruler-header="true"
              className="bg-timeline-bg overflow-hidden"
              style={{
                position: "sticky",
                top: 0,
                zIndex: 42,
                height: `${TIMELINE_RULER_HEIGHT}px`,
                width: `${contentWidth}px`,
                borderBottom: "1px solid var(--color-timeline-track-border)",
                borderLeft: "1px solid var(--clypra-border-default)",
              }}
            >
              <TimelineRuler
                pixelsPerSecond={pixelsPerSecond}
                scrollLeft={scrollLeft}
                sequenceDuration={contentEnd}
                startOffset={TIMELINE_CLIP_START_OFFSET_PX}
                viewportWidthPx={viewportWidth}
              />
            </div>
          )}

          {/* ── Row 2+: Track labels (sticky left) + Track clips ─────── */}
          {!hasClips ? (
            <div className="relative flex-1 flex flex-col min-h-0 overflow-hidden">
              <div className="relative flex h-full items-center px-8 py-8 md:px-16">
                <div
                  className={`flex h-32 w-full items-center gap-5 rounded-xl border border-dashed px-10 transition-colors ${isDraggingMedia ? "border-editor-drop/70 bg-editor-drop/10" : "border-border/70 bg-surface-raised/20"}`}
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center text-text-muted">
                    <Film className="h-7 w-7" strokeWidth={1.5} />
                  </div>
                  <span className="text-lg font-medium tracking-tight text-text-primary/90">
                    Drag material here and start to create
                  </span>
                </div>
              </div>
              <EmptyTimelineDropZone />
            </div>
          ) : (
            <>
              {/* Sub-grid wrapper: centers tracks vertically in remaining space */}
              <div
                style={{
                  gridColumn: "1 / -1",
                  display: "grid",
                  gridTemplateColumns: `${TIMELINE_TRACK_LABEL_WIDTH_PX}px 1fr`,
                  alignContent: "center",
                  rowGap: 4,
                }}
              >
                {dragState?.willCreateNewTrack &&
                  dragState?.newTrackPosition === "above" && (
                    <div
                      className="pointer-events-none z-50"
                      style={{
                        gridColumn: "1 / -1",
                        height: "2px",
                        background: "var(--color-timeline-drop-indicator)",
                        boxShadow:
                          "0 0 8px var(--color-timeline-drop-indicator)",
                      }}
                    />
                  )}

                {tracks.map((track) => {
                  const visualSpec = getTrackVisualSpec(
                    track,
                    tracks,
                    mainVideoTrackId,
                  );
                  const visualTrack =
                    track.height === visualSpec.height
                      ? track
                      : { ...track, height: visualSpec.height };

                  // Retrieve clips for this track (O(1) lookup via pre-grouped map)
                  const allTrackClips = clipsByTrack.get(track.id) ?? [];

                  // Viewport windowing: always filter to the visible window, then
                  // force-include only the specific dragged/selected clips on this track
                  // so off-screen clips stay culled even when one clip is selected.
                  const windowedClips = filterClipsInWindow(
                    allTrackClips,
                    viewportWindow.windowStart,
                    viewportWindow.windowEnd,
                  );
                  let trackClips = windowedClips;
                  if (
                    activeDraggedClipIds.length > 0 ||
                    selectedClipIds.length > 0
                  ) {
                    const windowedIds = new Set(windowedClips.map((c) => c.id));
                    const pinnedIds = new Set([
                      ...activeDraggedClipIds,
                      ...selectedClipIds,
                    ]);
                    const extraPinned = allTrackClips.filter(
                      (c) => pinnedIds.has(c.id) && !windowedIds.has(c.id),
                    );
                    if (extraPinned.length > 0) {
                      trackClips = [...windowedClips, ...extraPinned];
                    }
                  }

                  // Memoize dragState prop to prevent inline object creation
                  // Inline object literals break React.memo even when values are unchanged
                  const trackDragState = dragState
                    ? {
                        draggingClipId: dragState.draggingClipId,
                        draggedClipIds: dragState.draggedClipIds,
                        offsetX: dragState.offsetX,
                        offsetY: dragState.offsetY,
                        isInvalidPosition: dragState.isInvalidPosition,
                        targetTrackId: dragState.targetTrackId,
                        placementPreview: dragState.placementPreview,
                        draggedBlockDuration: dragState.draggedBlockDuration,
                        originalPlacements: dragState.originalPlacements,
                      }
                    : undefined;

                  return (
                    <React.Fragment key={track.id}>
                      {/* LEFT: Track label — sticky left, scrolls vertically with clips */}
                      <TrackLabel
                        track={visualTrack}
                        visualSpec={visualSpec}
                        onContextMenu={handleTrackLabelContextMenu}
                      />

                      {/* RIGHT: Track clips — scrolls both directions */}
                      <div
                        className="relative mb-0"
                        style={{
                          width: `${contentWidth}px`,
                          height: `${visualTrack.height}px`,
                          paddingLeft: `${TIMELINE_CLIP_START_OFFSET_PX}px`,
                          background: "var(--clypra-surface-workspace)",
                          borderLeft: "1px solid var(--clypra-border-default)",
                        }}
                      >
                        <Track
                          track={visualTrack}
                          visualSpec={visualSpec}
                          pixelsPerSecond={pixelsPerSecond}
                          clips={trackClips}
                          onClipDragStart={handleClipDragStart}
                          onClipDragMove={handleClipDragMove}
                          onClipDragEnd={handleClipDragEnd}
                          onClipContextMenu={handleClipContextMenu}
                          onTrackContextMenu={handleTrackContextMenu}
                          onGapContextMenu={handleGapContextMenu}
                          dragState={trackDragState}
                        />
                        {visualSpec.role === "a-roll" && (
                          <button
                            type="button"
                            data-testid="a-roll-cover-button"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setShowSelectCoverModal(true);
                            }}
                            aria-label={t("timeline.cover.ariaLabel")}
                            title={t("timeline.cover.ariaLabel")}
                            className="group/cover absolute left-2 top-1/2 -translate-y-1/2 w-[52px] h-11 rounded-md border border-dashed border-border-default bg-surface-elevated/80 hover:border-accent-primary hover:bg-surface-hover flex flex-col items-center justify-center gap-0.5 overflow-hidden transition-colors cursor-pointer z-20"
                          >
                            {projectThumbnail?.startsWith("data:image/") ? (
                              <>
                                <img
                                  src={projectThumbnail}
                                  alt={t("timeline.cover.button")}
                                  className="w-full h-full object-cover"
                                />
                                <span className="absolute inset-x-0 bottom-0 bg-black/65 text-[9px] font-medium text-white leading-tight py-0.5 text-center">
                                  {t("timeline.cover.button")}
                                </span>
                              </>
                            ) : (
                              <>
                                <EditIcon className="w-3.5 h-3.5 text-text-secondary group-hover/cover:text-text-primary" />
                                <span className="text-[10px] font-medium text-text-secondary group-hover/cover:text-text-primary leading-none">
                                  {t("timeline.cover.button")}
                                </span>
                              </>
                            )}
                          </button>
                        )}
                        {voiceoverActive &&
                          voiceoverTargetTrackId === track.id && (
                            <div
                              data-testid="voiceover-live-recording-clip"
                              className="pointer-events-none absolute top-1 bottom-1 border border-red-400/80 bg-red-500/30 flex items-center px-2 overflow-hidden z-30"
                              style={{
                                left: `${timelineTimeToPixel(voiceoverStartTimelineTime, pixelsPerSecond)}px`,
                                width: `${Math.max(8, Math.round(voiceoverElapsedSec * pixelsPerSecond))}px`,
                              }}
                            >
                              <LiveVoiceoverWaveform />
                            </div>
                          )}
                      </div>

                      {/* Between-track indicator */}
                      {dragState?.willCreateNewTrack &&
                        dragState?.newTrackPosition === "between" &&
                        dragState?.betweenTrackIds?.aboveId === track.id && (
                          <div
                            className="relative pointer-events-none z-50 flex items-center justify-center"
                            style={{
                              gridColumn: "1 / -1",
                              height: "4px",
                              marginTop: "-2px",
                              marginBottom: "-2px",
                            }}
                          >
                            <div
                              className="absolute inset-0"
                              style={{
                                background: `linear-gradient(90deg, transparent, var(--color-timeline-drop-indicator) 10%, var(--color-timeline-drop-indicator) 90%, transparent)`,
                                boxShadow:
                                  "0 0 12px var(--color-timeline-drop-indicator)",
                              }}
                            />
                            <div
                              className="relative text-xs font-medium px-3 py-1 rounded-full text-white"
                              style={{
                                background:
                                  "var(--color-timeline-drop-indicator)",
                                boxShadow: "0 2px 8px rgba(0, 0, 0, 0.3)",
                              }}
                            >
                              Create New Track
                            </div>
                          </div>
                        )}
                    </React.Fragment>
                  );
                })}

                {dragState?.willCreateNewTrack &&
                  dragState?.newTrackPosition === "below" && (
                    <div
                      className="pointer-events-none z-50"
                      style={{
                        gridColumn: "1 / -1",
                        height: "2px",
                        background: "var(--color-timeline-drop-indicator)",
                        boxShadow:
                          "0 0 8px var(--color-timeline-drop-indicator)",
                      }}
                    />
                  )}
              </div>

              {/* Playhead spans the full content width and height (clips area only) */}
              <div
                data-playhead-layer="true"
                className="pointer-events-none absolute"
                style={{
                  top: 0,
                  left: hasClips ? `${TIMELINE_TRACK_LABEL_WIDTH_PX}px` : "0px",
                  width: `${contentWidth}px`,
                  height: `${timelineContentHeight}px`,
                }}
              >
                <Playhead
                  pixelsPerSecond={pixelsPerSecond}
                  duration={duration}
                  containerRef={containerRef}
                  rulerHeight={TIMELINE_RULER_HEIGHT}
                />
              </div>

              {/* Snap Guides - Vertical alignment indicators */}

              {snapGuides.map((guide, index) => {
                const guideLeft =
                  timelineTimeToPixel(guide.time, pixelsPerSecond) +
                  getTimelineLabelColumnWidth(hasClips);
                const guideColor =
                  guide.type === "keyframe"
                    ? "var(--color-accent)"
                    : guide.type === "marker"
                      ? "var(--color-marker-snap, #d946ef)"
                      : guide.type === "transition"
                        ? "var(--color-transition-snap, #f59e0b)"
                        : guide.type === "sequence-boundary"
                          ? "var(--color-boundary-snap, #ef4444)"
                          : guide.type === "cut"
                            ? "var(--color-snap-guide-clip, #00f0ff)"
                            : guide.type === "playhead"
                              ? "var(--color-timeline-drop-indicator)"
                              : "var(--color-snap-guide-clip)";

                return (
                  <div
                    key={`snap-guide-${index}-${guide.time}`}
                    className="absolute top-0 pointer-events-none z-60"
                    style={{
                      left: `${guideLeft}px`,
                      width: "2px",
                      minHeight: "100%",
                      height: `${timelineContentHeight}px`,
                      background: guideColor,
                      boxShadow: `0 0 8px ${guideColor}`,
                    }}
                  />
                );
              })}
            </>
          )}
        </div>
      </div>

      {/* Context Menus */}
      {clipContextMenu && (
        <ClipContextMenu
          clickedClipId={clipContextMenu.clickedClipId}
          clickedTrackId={clipContextMenu.clickedTrackId}
          position={clipContextMenu.position}
          onClose={() => setClipContextMenu(null)}
          onRename={(clipId) => setRenameClipId(clipId)}
        />
      )}

      {trackLabelContextMenu && (
        <TrackContextMenu
          trackId={trackLabelContextMenu.trackId}
          position={trackLabelContextMenu.position}
          onClose={() => setTrackLabelContextMenu(null)}
        />
      )}

      {emptySpaceContextMenu && (
        <TimelineEmptySpaceContextMenu
          clickedTrackId={emptySpaceContextMenu.clickedTrackId}
          clickedTime={emptySpaceContextMenu.clickedTime}
          position={emptySpaceContextMenu.position}
          onClose={() => setEmptySpaceContextMenu(null)}
        />
      )}
      {gapContextMenu && (
        <GapContextMenu
          gap={gapContextMenu.gap}
          locked={gapContextMenu.locked}
          position={gapContextMenu.position}
          onClose={() => setGapContextMenu(null)}
        />
      )}
      <RenameClipDialog
        clipId={renameClipId}
        onClose={() => setRenameClipId(null)}
      />
      <AudioStreamPicker />
      <MediaJobIndicator />
      {showSelectCoverModal && (
        <SelectCoverModal
          isOpen={showSelectCoverModal}
          onClose={() => setShowSelectCoverModal(false)}
        />
      )}
    </div>
  );
};
