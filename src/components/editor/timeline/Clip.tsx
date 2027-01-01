import React, { useState, useEffect, useRef } from "react";
import { Gauge, Sparkles, User } from "lucide-react";
import {
  StickersTabIcon,
  LayersIcon,
  EditIcon,
  TrackCaptionIcon,
  TrackFiltersIcon,
} from "@/components/ui/icons";
import { useUIStore } from "@/store/uiStore";
import { useTimelineStore } from "@/store/timelineStore";
import {
  getPlaybackClock,
  useTransportControls,
} from "@/hooks/usePlaybackClock";
import type { Clip as ClipType, MediaAsset } from "@/types";
import type { TrackVisualRole } from "@/lib/timeline/trackTypeConfig";
import { ClipFilmstrip } from "./ClipFilmstrip";
import { VolumeWaveform } from "./VolumeWaveform";
import { AudioEnvelopeEditor } from "./AudioEnvelopeEditor";
import { InlineKeyframeLane } from "./InlineKeyframeLane";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useHistoryStore } from "@/store/historyStore";
import { TimelineTrimCommand } from "@/core/history/commands/TimelineTrimCommand";
import { followRippleTrim } from "@/lib/timeline/followMainTrack";
import { resolvePrimaryVideoTrackId } from "@/lib/timeline/trackTypeConfig";
import { MoveClipCommand } from "@/core/history/commands/MoveClipCommand";
import { EditingActions } from "@/core/interactions/EditingActions";
import {
  getPreviewInteractionCoordinator,
  type PreviewInteractionToken,
} from "@/core/interactions";
import { clipHasAudio } from "@/core/media/mediaAudioDetection";
import { useI18n } from "@/i18n";
import { toast } from "@/lib/toast";
import { useClymatteStore } from "@/features/body-effects/bake/clymatteStore";
import { isBehindSubjectEffectivelyActive } from "@/core/render/subjectMatteLayering";
import { resolveMotionPhaseDurations } from "@/core/animation/motionPresets";

import { timeToPixel, pixelToTime } from "@/lib/timeline/timelineViewport";
import { SNAP_THRESHOLD_SECONDS } from "@/lib/snap/snapConstants";
import { formatDurationHMS } from "@/lib/utils/timeFormatting";

const isExternalOrDataUrl = (value: string) =>
  value.startsWith("data:") ||
  value.startsWith("http") ||
  value.startsWith("asset://");

const resolveMediaSrc = (path: string) => {
  if (!path) return "";
  return isExternalOrDataUrl(path) ? path : convertFileSrc(path);
};

/** Movement past this (px) starts a clip drag; below it, release is still a click (selection set on pointerDown). */
const DRAG_THRESHOLD_PX = 6;
const MAX_STILL_CLIP_DURATION_SEC = 60 * 60; // 1 hour guardrail for stills
const MIN_TRIM_DURATION_SEC = 1;

interface ClipProps {
  clip: ClipType;
  mediaAsset?: MediaAsset;
  pixelsPerSecond: number;
  trackHeightPx?: number;
  trackVisualRole?: TrackVisualRole;
  trackVisualOpacity?: number;
  selected?: boolean;
  active?: boolean;
  locked?: boolean;
  onDragStart?: (
    clipId: string,
    startX: number,
    startY: number,
    pointerOffsetFromLeft?: number,
  ) => void;
  onDragMove?: (
    clipId: string,
    deltaX: number,
    deltaY: number,
    clientX: number,
    clientY: number,
  ) => void;
  onDragEnd?: (clipId: string) => void;
  onContextMenu?: (e: React.MouseEvent, clipId: string) => void;
  isBeingShifted?: boolean;
  dragState?: {
    isDragging: boolean;
    offsetX: number;
    offsetY: number;
    isInvalidPosition?: boolean;
  };
}

function getClipDisplayText(clip: any): string {
  // 1. If explicit text is set on the clip
  if (
    clip.text &&
    typeof clip.text === "string" &&
    clip.text.trim().length > 0
  ) {
    return clip.text;
  }

  // 2. For text templates, check control values or snapshot nodes
  if (clip.kind === "text-template" || clip.templateSnapshot) {
    if (clip.templateControlValues) {
      for (const val of Object.values(clip.templateControlValues)) {
        if (typeof val === "string" && val.trim().length > 0) {
          return val;
        }
      }
    }
    const nodes = clip.templateSnapshot?.document?.nodes;
    if (Array.isArray(nodes)) {
      const textNode = nodes.find(
        (n: any) =>
          n.type === "text" &&
          typeof n.text === "string" &&
          n.text.trim().length > 0,
      );
      if (textNode?.text) return textNode.text;
    }
  }

  // 3. Clean up clip name or template label
  const rawLabel =
    clip.name || clip.templateSnapshot?.metadata?.label || "Text";
  return rawLabel
    .replace(/^text-template-/, "")
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (c: string) => c.toUpperCase());
}

const ClipInner: React.FC<ClipProps> = ({
  clip,
  mediaAsset,
  pixelsPerSecond,
  trackHeightPx = 80,
  trackVisualRole,
  trackVisualOpacity = 1,
  selected,
  active = false,
  locked = false,
  onDragStart,
  onDragMove,
  onDragEnd,
  onContextMenu,
  isBeingShifted = false,
  dragState,
}) => {
  const { t } = useI18n();
  const clymatteBake = useClymatteStore((s) => s.bakingClips[clip.id]);
  const selectClip = useUIStore((s) => s.selectClip);
  const toggleClipSelection = useUIStore((s) => s.toggleClipSelection);
  const isKeyframeExpanded = useUIStore(
    (s) => s.expandedKeyframeClipIds?.includes(clip.id) ?? false,
  );
  const toggleKeyframeLane = useUIStore((s) => s.toggleKeyframeLane);
  // PERF-4 fix: granular selectors prevent all clips re-rendering on every scroll/clip change
  const updateClip = useTimelineStore((s) => s.updateClip);
  const rippleEditEnabled = useTimelineStore((s) => s.rippleEditEnabled);
  const rippleTrimClip = useTimelineStore((s) => s.rippleTrimClip);
  const snapEnabled = useTimelineStore((s) => s.snapEnabled);
  const setSnapGuides = useTimelineStore((s) => s.setSnapGuides);
  const clearSnapGuides = useTimelineStore((s) => s.clearSnapGuides);
  useTransportControls();
  const previewInteractionCoordinator = getPreviewInteractionCoordinator();
  const previewInteractionRef = useRef<PreviewInteractionToken | null>(null);

  const [isResizing, setIsResizing] = useState<"left" | "right" | null>(null);
  const resizeStartRef = useRef<{
    x: number;
    startTime: number;
    duration: number;
    trimIn: number;
    trimOut: number;
    isRipple: boolean;
    beforeClips: ClipType[];
    beforeGaps: import("@/types/gap").Gap[];
    /** Timestamp when trim gesture started, for telemetry. */
    trimStartedAtMs: number;
    /** Set once the gesture has rippled, so other tracks follow on release. */
    didRipple?: boolean;
  } | null>(null);
  const [isRippleResize, setIsRippleResize] = useState(false);
  const clipRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    hasMoved: boolean;
    hasDragStarted: boolean;
    pointerId: number;
    pointerOffsetFromLeft?: number;
  } | null>(null);
  const isPointerOnResizeHandle = (target: EventTarget | null) => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    return Boolean(el.closest("[data-clip-resize-handle='true']"));
  };

  // Calculate position (derived from right edge to align with END marker)
  const left = timeToPixel(clip.startTime, pixelsPerSecond);
  const right = timeToPixel(clip.startTime + clip.duration, pixelsPerSecond);
  const width = right - left;
  const hasAudio = clipHasAudio(clip, mediaAsset);
  const isVideo = clip.kind === "video" || mediaAsset?.type === "video";
  // Video/image clips have a dedicated 16px header bar above the filmstrip
  // (CapCut style) so metadata badges never cover the filmstrip tiles.
  const clipHeaderHeightPx = 16;
  const clipAudioRowHeightPx = isVideo ? 16 : hasAudio ? 16 : 0;
  const clipFilmstripHeightPx = Math.max(
    1,
    trackHeightPx - clipHeaderHeightPx - clipAudioRowHeightPx,
  );
  // Scale trim handle hit targets on narrow clips so the center remains draggable.
  const isMicroClip = width < 28;
  const trimHandleWidthPx = isMicroClip
    ? Math.max(4, Math.floor(width / 4))
    : 12;

  // Apply drag offset if dragging
  const isDragging = dragState?.isDragging || false;
  const isInvalidPosition = dragState?.isInvalidPosition || false;
  const displayLeft = isDragging ? left + (dragState?.offsetX || 0) : left;
  const trackToneClass =
    trackVisualRole === "a-roll"
      ? "border-accent/70"
      : trackVisualRole === "b-roll"
        ? "border-accent/30"
        : trackVisualRole === "audio"
          ? "border-border/70"
          : trackVisualRole
            ? "border-accent/25"
            : "";
  // Trim handles are a selection affordance, not a hover affordance. Keep
  // both handles on the exact same visibility rule so an unselected clip has
  // no visible or interactive trim edge.
  const showResizeHandles = selected && clip.kind !== "compound";
  const resizeHandleVisibility = showResizeHandles
    ? "opacity-100 pointer-events-auto"
    : "pointer-events-none opacity-0";

  // Handle right-click context menu
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const currentSelectedIds = useUIStore.getState().selectedClipIds;
    if (!currentSelectedIds.includes(clip.id)) {
      selectClip(clip.id);
    }
    onContextMenu?.(e, clip.id);
  };

  // Keyboard navigation & accessibility actions
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (locked) return;

    // Selection & multi-selection
    if (e.key === "Enter") {
      getPreviewInteractionCoordinator().requestPause();
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey || e.metaKey || e.ctrlKey) {
        toggleClipSelection(clip.id);
      } else {
        selectClip(clip.id);
      }
      return;
    }

    // Deselection
    if (e.key === "Escape") {
      if (selected) {
        e.preventDefault();
        e.stopPropagation();
        selectClip(null);
      }
      return;
    }

    // Keyboard-triggered context menu (ContextMenu key or Shift+F10)
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      const currentSelectedIds = useUIStore.getState().selectedClipIds;
      if (!currentSelectedIds.includes(clip.id)) {
        selectClip(clip.id);
      }
      const rect = clipRef.current?.getBoundingClientRect();
      const clientX = rect ? rect.left + rect.width / 2 : 0;
      const clientY = rect ? rect.top + rect.height / 2 : 0;
      onContextMenu?.(
        {
          clientX,
          clientY,
          preventDefault: () => {},
          stopPropagation: () => {},
        } as unknown as React.MouseEvent,
        clip.id,
      );
      return;
    }

    // Keyboard nudge with Alt/Option + Left/Right arrows
    if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      getPreviewInteractionCoordinator().requestPause();
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 1.0 : 1 / 30; // 1 sec with Shift, 1 frame (1/30s) without
      const delta = e.key === "ArrowRight" ? step : -step;
      const newStartTime = Math.max(0, clip.startTime + delta);
      useHistoryStore
        .getState()
        .execute(
          new MoveClipCommand(
            clip.id,
            clip.trackId,
            clip.trackId,
            clip.startTime,
            newStartTime,
          ),
        );
      toast.info(
        t("timeline.nudge.delta", {
          delta: `${delta >= 0 ? "+" : ""}${delta.toFixed(2)}s`,
        }),
      );
      return;
    }
  };

  // Handle pointer-based drag
  const handlePointerDown = (e: React.PointerEvent) => {
    // Ignore if locked, resizing, or not left button
    if (locked || isResizing || (e.button !== 0 && e.pointerType === "mouse"))
      return;

    // Check if clicking resize handle
    if (isPointerOnResizeHandle(e.target)) {
      return;
    }

    // Timeline interaction is an editing boundary. Pause before selection so
    // the preview can hand ownership to the DOM/canvas before the user starts
    // dragging or inspecting a clip.
    getPreviewInteractionCoordinator().requestPause();

    // Start drag
    e.stopPropagation();
    const rect = clipRef.current?.getBoundingClientRect();
    if (!rect) return;

    // Select on press so a real click always selects; drag only starts after DRAG_THRESHOLD_PX.
    const isMultiKey = e.shiftKey || e.metaKey || e.ctrlKey;
    const alreadySelected = useUIStore
      .getState()
      .selectedClipIds.includes(clip.id);
    if (isMultiKey) {
      toggleClipSelection(clip.id);
    } else if (!alreadySelected) {
      selectClip(clip.id);
    }

    // Calculate offset from clip's left edge to cursor for proper drag anchoring
    const pointerOffsetFromLeft = e.clientX - rect.left;

    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startTime: clip.startTime,
      hasMoved: false,
      hasDragStarted: false,
      pointerId: e.pointerId,
      pointerOffsetFromLeft, // Store where cursor is within the clip
    };

    // Capture pointer for smooth dragging
    clipRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (isPointerOnResizeHandle(e.target)) return;
    if (!dragStartRef.current || !onDragMove) {
      // Silently ignore pointer moves when not dragging (normal behavior)
      return;
    }

    const deltaX = e.clientX - dragStartRef.current.startX;
    const deltaY = e.clientY - dragStartRef.current.startY;

    // Mark as moved if threshold exceeded
    if (
      !dragStartRef.current.hasMoved &&
      (Math.abs(deltaX) > DRAG_THRESHOLD_PX ||
        Math.abs(deltaY) > DRAG_THRESHOLD_PX)
    ) {
      dragStartRef.current.hasMoved = true;
      if (!dragStartRef.current.hasDragStarted) {
        dragStartRef.current.hasDragStarted = true;

        // Pass original pointer-down values - NEVER recompute the anchor
        onDragStart?.(
          clip.id,
          dragStartRef.current.startX,
          dragStartRef.current.startY,
          dragStartRef.current.pointerOffsetFromLeft,
        );

        return;
      }
    }

    if (dragStartRef.current.hasMoved) {
      onDragMove(clip.id, deltaX, deltaY, e.clientX, e.clientY);
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!dragStartRef.current) return;

    if (dragStartRef.current.hasDragStarted) {
      onDragEnd?.(clip.id);
    }
    clipRef.current?.releasePointerCapture(dragStartRef.current.pointerId);
    dragStartRef.current = null;
  };

  const handlePointerCancel = () => {
    if (!dragStartRef.current) return;
    if (dragStartRef.current.hasDragStarted) {
      onDragEnd?.(clip.id);
    }
    clipRef.current?.releasePointerCapture(dragStartRef.current.pointerId);
    dragStartRef.current = null;
  };

  const resizePointerIdRef = useRef<number | null>(null);
  const activeResizeHandleRef = useRef<HTMLElement | null>(null);
  // PERF (0-B): RAF coalescing refs for resize pointer events.
  // Raw pointermove fires at 120–240Hz on high-polling devices. We coalesce
  // all events within a single display frame into one store write.
  const resizeRafRef = useRef<number | null>(null);
  const pendingResizeEventRef = useRef<PointerEvent | null>(null);

  const handleResizeStart = (e: React.PointerEvent, side: "left" | "right") => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0 && e.pointerType === "mouse") {
      return;
    }
    if (locked) {
      return;
    }

    previewInteractionRef.current =
      previewInteractionCoordinator.begin("clip-trim");

    // Let's check if ripple mode is active (Shift key OR global ripple mode enabled)
    const isRipple = e.shiftKey || rippleEditEnabled;
    resizePointerIdRef.current = e.pointerId;
    activeResizeHandleRef.current = e.currentTarget as HTMLElement;
    try {
      activeResizeHandleRef.current.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    setIsResizing(side);
    setIsRippleResize(isRipple);
    const timelineBeforeResize = useTimelineStore.getState();
    resizeStartRef.current = {
      x: e.clientX,
      startTime: clip.startTime,
      duration: clip.duration,
      trimIn: clip.trimIn,
      trimOut: clip.trimOut,
      isRipple,
      beforeClips: timelineBeforeResize.clips.map((candidate) => ({
        ...candidate,
      })),
      beforeGaps: timelineBeforeResize.gaps.map((gap) => ({
        ...gap,
        metadata: gap.metadata ? { ...gap.metadata } : gap.metadata,
      })),
      trimStartedAtMs: performance.now(),
    };

    // Let's prevent text selection during resize
    document.body.style.userSelect = "none";
  };

  useEffect(() => {
    const initialResizeStart = resizeStartRef.current;
    if (!isResizing) {
      return;
    }
    if (!initialResizeStart) {
      return;
    }

    // Capture clipId and trackId once at effect start to avoid stale closure bug.
    // Previously, `clip` was in the dependency array, causing the effect to rebuild
    // on every state update during resize. This reset resizeStartRef mid-drag, breaking
    // cumulative delta calculations. Now we capture stable IDs and never re-run the effect
    // during an active resize operation.
    const clipId = clip.id;
    const trackId = clip.trackId;

    const applyResizeMove = (e: PointerEvent) => {
      if (
        resizePointerIdRef.current !== null &&
        e.pointerId !== resizePointerIdRef.current
      ) {
        return;
      }
      const resizeStart = resizeStartRef.current;
      if (!resizeStart) {
        return;
      }
      const deltaX = e.clientX - resizeStart.x;
      const deltaTime = pixelToTime(deltaX, pixelsPerSecond);

      const isRippleActive = e.shiftKey || rippleEditEnabled;

      // read clips from store snapshot instead of stale closure
      const storeState = useTimelineStore.getState();
      const liveClips = storeState.clips;
      const trackClips = liveClips.filter(
        (c) => c.trackId === trackId && c.id !== clipId,
      );
      const allClips = liveClips.filter((c) => c.id !== clipId);

      const prevClipEnd = trackClips.reduce((maxEnd, c) => {
        const end = c.startTime + c.duration;
        if (end <= resizeStart.startTime + 1e-6) return Math.max(maxEnd, end);
        return maxEnd;
      }, 0);
      const nextClipStart = trackClips.reduce((minStart, c) => {
        if (c.startTime >= resizeStart.startTime + resizeStart.duration - 1e-6)
          return Math.min(minStart, c.startTime);
        return minStart;
      }, Number.POSITIVE_INFINITY);

      // Snap detection logic
      let snappedTime: number | null = null;
      let snapGuides: Array<{
        time: number;
        type: "clip-start" | "clip-end" | "playhead" | "marker";
      }> = [];

      if (snapEnabled) {
        // Calculate the edge time we're moving
        const currentEdgeTime =
          isResizing === "left"
            ? resizeStart.startTime + deltaTime
            : resizeStart.startTime + resizeStart.duration + deltaTime;

        // Build snap candidates
        const snapCandidates: Array<{
          time: number;
          type: "clip-start" | "clip-end" | "playhead" | "marker";
        }> = [];

        // Read playhead time imperatively (no subscription - only read when actually needed during resize)
        // This avoids re-rendering all clips on every playback frame
        const playbackClock = getPlaybackClock();
        const currentTime = playbackClock.time;

        // Add playhead position as snap candidate
        snapCandidates.push({ time: currentTime, type: "playhead" });

        // Add timeline markers (including beat markers) as snap candidates
        for (const marker of useTimelineStore.getState().markers) {
          snapCandidates.push({ time: marker.time, type: "marker" });
        }

        // Add all other clip edges (across all tracks for professional alignment)
        for (const c of allClips) {
          snapCandidates.push({ time: c.startTime, type: "clip-start" });
          snapCandidates.push({
            time: c.startTime + c.duration,
            type: "clip-end",
          });
        }

        // Find closest snap point
        let bestCandidate: (typeof snapCandidates)[0] | null = null;
        let bestDistance = SNAP_THRESHOLD_SECONDS;

        for (const candidate of snapCandidates) {
          const distance = Math.abs(candidate.time - currentEdgeTime);
          if (distance < bestDistance) {
            bestDistance = distance;
            bestCandidate = candidate;
          }
        }

        if (bestCandidate) {
          snappedTime = bestCandidate.time;
          snapGuides = [bestCandidate];
        }
      }

      // Update snap guides in store
      if (snapGuides.length > 0) {
        setSnapGuides(snapGuides);
      } else {
        clearSnapGuides();
      }

      if (isRippleActive) {
        // RIPPLE MODE: Shift downstream clips
        rippleTrimClip(clipId, isResizing, deltaTime);
        resizeStart.didRipple = true;

        // Update resizeStart to track cumulative changes
        resizeStartRef.current = {
          ...resizeStart,
          x: e.clientX,
        };
      } else {
        // STANDARD MODE: Normal trim (no ripple)

        // Apply snap adjustment if snapping is active
        let adjustedDeltaTime = deltaTime;
        if (snappedTime !== null) {
          if (isResizing === "left") {
            adjustedDeltaTime = snappedTime - resizeStart.startTime;
          } else {
            adjustedDeltaTime =
              snappedTime - (resizeStart.startTime + resizeStart.duration);
          }
        }

        if (isResizing === "left") {
          // Resize from left (trim in)
          const minDuration = MIN_TRIM_DURATION_SEC;
          const isStill = !mediaAsset || mediaAsset.type === "image";
          const maxMediaTime = isStill
            ? MAX_STILL_CLIP_DURATION_SEC
            : (mediaAsset?.duration ?? resizeStart.trimOut);
          const maxTrimIn = Math.min(maxMediaTime, resizeStart.trimOut - 0.001);

          // Calculate minimum start time (collision with previous clip or timeline start)
          const minStartTimeByPrevClip = prevClipEnd;
          const minStartTimeByTimeline = 0;
          const minStartTime = Math.max(
            minStartTimeByPrevClip,
            minStartTimeByTimeline,
          );

          // Calculate maximum start time (maintain minimum duration and media bounds)
          const maxStartTimeByDuration =
            resizeStart.startTime + resizeStart.duration - minDuration;
          const maxStartTimeByMedia =
            resizeStart.startTime + (maxTrimIn - resizeStart.trimIn);
          const maxStartTime = Math.min(
            maxStartTimeByDuration,
            maxStartTimeByMedia,
          );

          // Calculate desired start time with snap adjustment, then clamp to valid range
          const desiredStartTime = resizeStart.startTime + adjustedDeltaTime;
          const newStartTime = Math.max(
            minStartTime,
            Math.min(desiredStartTime, maxStartTime),
          );

          // Calculate new duration and trimIn based on the new start time
          const clipEndTime = resizeStart.startTime + resizeStart.duration;
          const newDuration = clipEndTime - newStartTime;
          const startTimeDelta = newStartTime - resizeStart.startTime;
          const newTrimIn = resizeStart.trimIn + startTimeDelta;

          // PERF (0-B / 8-C): Skip epoch increment during drag preview.
          // The committed TimelineTrimCommand on pointerup will trigger a full
          // epoch increment. This prevents 120–240 filmstrip invalidations/sec.
          updateClip(clipId, {
            startTime: newStartTime,
            duration: newDuration,
            trimIn: newTrimIn,
            _skipEpochIncrement: true,
          } as Parameters<typeof updateClip>[1]);
        } else {
          // Resize from right (trim out)
          const minDuration = MIN_TRIM_DURATION_SEC;
          const isStill = !mediaAsset || mediaAsset.type === "image";
          const maxMediaTime = isStill
            ? MAX_STILL_CLIP_DURATION_SEC
            : (mediaAsset?.duration ?? resizeStart.trimOut);
          const maxDurationByMedia = Math.max(
            minDuration,
            maxMediaTime - resizeStart.trimIn,
          );
          const maxDurationByNextClip = Number.isFinite(nextClipStart)
            ? Math.max(minDuration, nextClipStart - resizeStart.startTime)
            : Number.POSITIVE_INFINITY;
          const maxDuration = Math.min(
            maxDurationByMedia,
            maxDurationByNextClip,
          );

          const desiredDuration = resizeStart.duration + adjustedDeltaTime;
          const newDuration = Math.max(
            minDuration,
            Math.min(desiredDuration, maxDuration),
          );
          const unclampedTrimOut = resizeStart.trimIn + newDuration;
          const newTrimOut = isStill
            ? unclampedTrimOut
            : Math.min(unclampedTrimOut, maxMediaTime);

          // PERF (0-B / 8-C): Skip epoch increment during drag preview.
          updateClip(clipId, {
            duration: newDuration,
            trimOut: newTrimOut,
            _skipEpochIncrement: true,
          } as Parameters<typeof updateClip>[1]);
        }
      }
    };

    // PERF (0-B): RAF coalescing — save the latest event and schedule at most
    // one RAF per display frame. Many pointermove events collapse to one store write.
    const handlePointerMove = (e: PointerEvent) => {
      pendingResizeEventRef.current = e;
      if (resizeRafRef.current !== null) return; // RAF already queued
      resizeRafRef.current = requestAnimationFrame(() => {
        resizeRafRef.current = null;
        const pending = pendingResizeEventRef.current;
        pendingResizeEventRef.current = null;
        if (pending) applyResizeMove(pending);
      });
    };

    const finishResize = () => {
      // PERF (0-B): Drain any pending RAF before committing so the final
      // pointer position is always applied even if the RAF hasn't fired yet.
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
      const drainEvent = pendingResizeEventRef.current;
      pendingResizeEventRef.current = null;
      if (drainEvent) applyResizeMove(drainEvent);

      if (
        activeResizeHandleRef.current &&
        resizePointerIdRef.current !== null
      ) {
        try {
          activeResizeHandleRef.current.releasePointerCapture(
            resizePointerIdRef.current,
          );
        } catch {
          // Ignore when capture is already released.
        }
      }
      setIsResizing(null);
      setIsRippleResize(false);
      resizeStartRef.current = null;
      activeResizeHandleRef.current = null;
      resizePointerIdRef.current = null;
      document.body.style.userSelect = "";

      // Clear snap guides when resize ends
      clearSnapGuides();

      // Sync gaps before committing the completed gesture so the trim and its
      // gap changes are restored atomically by one history entry.
      const store = useTimelineStore.getState();
      store.detectAndSyncGaps(trackId);
      const afterResize = useTimelineStore.getState();
      // PERF (7 / 8-D): Compare only the trimmed clip by ID instead of
      // JSON.stringify-ing the entire clips array (was O(n) serialization of
      // both before and after arrays on every drag completion).
      const beforeClip = initialResizeStart.beforeClips.find(
        (c) => c.id === clipId,
      );
      const afterClip = afterResize.clips.find((c) => c.id === clipId);
      const clipsChanged =
        !beforeClip ||
        !afterClip ||
        beforeClip.startTime !== afterClip.startTime ||
        beforeClip.duration !== afterClip.duration ||
        beforeClip.trimIn !== afterClip.trimIn ||
        beforeClip.trimOut !== afterClip.trimOut;
      if (clipsChanged) {
        let { clips: finalClips, gaps: finalGaps } = afterResize;
        const mainTrackId = resolvePrimaryVideoTrackId(
          afterResize.tracks,
          afterResize.mainVideoTrackId,
        );
        if (
          initialResizeStart.didRipple &&
          trackId === mainTrackId &&
          beforeClip &&
          afterClip
        ) {
          ({ clips: finalClips, gaps: finalGaps } = followRippleTrim({
            tracks: afterResize.tracks,
            clips: finalClips,
            gaps: finalGaps,
            mainTrackId,
            before: beforeClip,
            after: afterClip,
            side: isResizing,
          }));
        }
        useHistoryStore
          .getState()
          .execute(
            new TimelineTrimCommand(
              initialResizeStart.beforeClips,
              finalClips,
              initialResizeStart.beforeGaps,
              finalGaps,
            ),
          );
        // Record trim telemetry — count affected clips as the number that
        // actually changed between before/after snapshots.
        const trimmedCount = initialResizeStart.beforeClips.filter((bc) => {
          const ac = afterResize.clips.find((c) => c.id === bc.id);
          return (
            ac &&
            (bc.startTime !== ac.startTime ||
              bc.duration !== ac.duration ||
              bc.trimIn !== ac.trimIn ||
              bc.trimOut !== ac.trimOut)
          );
        }).length;
        EditingActions.recordTimelineEdit({
          operation: "trim",
          clipId,
          trimClipCount: trimmedCount,
          success: true,
          durationMs:
            performance.now() -
            (initialResizeStart.trimStartedAtMs ?? performance.now()),
        });
      }
      if (previewInteractionRef.current) {
        previewInteractionCoordinator.commit(
          previewInteractionRef.current,
          false,
        );
        previewInteractionRef.current = null;
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (
        resizePointerIdRef.current !== null &&
        e.pointerId !== resizePointerIdRef.current
      )
        return;
      finishResize();
    };

    const handlePointerCancel = (e: PointerEvent) => {
      if (
        resizePointerIdRef.current !== null &&
        e.pointerId !== resizePointerIdRef.current
      )
        return;
      finishResize();
    };

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", handlePointerUp);
    document.addEventListener("pointercancel", handlePointerCancel);

    return () => {
      // Cancel any pending RAF so it doesn't fire after unmount/re-run
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
      pendingResizeEventRef.current = null;
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", handlePointerUp);
      document.removeEventListener("pointercancel", handlePointerCancel);
      if (previewInteractionRef.current) {
        previewInteractionCoordinator.cancel(previewInteractionRef.current);
        previewInteractionRef.current = null;
      }
    };
  }, [
    isResizing,
    pixelsPerSecond,
    mediaAsset,
    updateClip,
    rippleEditEnabled,
    rippleTrimClip,
    snapEnabled,
    setSnapGuides,
    clearSnapGuides,
    previewInteractionCoordinator,
    // useHistoryStore is intentionally omitted — it is the stable Zustand
    // hook reference itself (never changes), so including it was misleading (BUG 8-D).
    // useHistoryStore.getState() is called imperatively inside finishResize.
  ]);

  const formatDuration = formatDurationHMS;

  const trimDeltaSeconds =
    isResizing && resizeStartRef.current
      ? isResizing === "left"
        ? clip.startTime - resizeStartRef.current.startTime
        : clip.duration - resizeStartRef.current.duration
      : 0;

  const inferredKind =
    clip.kind ??
    ("text" in clip || clip.id.startsWith("text-clip-")
      ? "text"
      : clip.mediaId.startsWith("sticker-")
        ? "sticker"
        : clip.id.startsWith("filter-clip-")
          ? "filter"
          : mediaAsset?.type);

  const isSticker = inferredKind === "sticker";
  // Text templates are composition clips, but they belong to the same text
  // track presentation as normal text and text effects. They must never fall
  // through to the media branch, which expects a filmstrip asset.
  const isClipText =
    inferredKind === "text" || inferredKind === "text-template";
  const isClipAudio =
    inferredKind === "audio" ||
    clip.kind === "audio" ||
    mediaAsset?.type === "audio" ||
    Boolean((clip as any).audioPath);
  const isClipVideo = inferredKind === "video";
  const isClipImage = inferredKind === "image";
  const isClipFilter = inferredKind === "filter";
  const isClipVideoEffect = inferredKind === "video-effect";
  const isClipBodyEffect = inferredKind === "body-effect";
  const isClipAnimatedOverlay = inferredKind === "animated-overlay";
  const isClipDrawing = inferredKind === "drawing";
  const isClipAdjustment = inferredKind === "adjustment";
  const isCompound = inferredKind === "compound";

  const clipSpeed = (() => {
    const pm = clip.playbackMapping;
    if (!pm) return typeof clip.speed === "number" ? clip.speed : 1.0;
    if (pm.kind === "normal" || pm.kind === "reverse") return pm.speed;
    if (pm.kind === "freeze") return 0;
    if (pm.kind === "speed_ramp" && pm.keyframes.length > 0)
      return pm.keyframes[0].speed;
    return typeof clip.speed === "number" ? clip.speed : 1.0;
  })();
  const clipSpeedLabel = (() => {
    const pm = clip.playbackMapping;
    if (pm?.kind === "freeze") return "Frozen";
    if (pm?.kind === "reverse") return `${clipSpeed}× ↩`;
    return `${clipSpeed}×`;
  })();
  const hasCustomSpeed =
    clip.playbackMapping?.kind === "freeze" ||
    clip.playbackMapping?.kind === "reverse" ||
    (Number.isFinite(clipSpeed) && Math.abs(clipSpeed - 1.0) > 0.01);

  const audioFilterLabel =
    (clip as any).voiceFilter ||
    (clip as any).audioEffect ||
    (clip as any).audioFilter?.name ||
    (clip.audioFX?.noiseSuppression !== undefined &&
    clip.audioFX.noiseSuppression > 0
      ? "Denoise"
      : clip.audioFX?.eq
        ? "EQ"
        : clip.audioFX?.compressor
          ? "Compressor"
          : clip.audioFX?.ducking?.enabled
            ? "Ducking"
            : undefined);

  const hasManualVisualKeyframes = Boolean(
    clip.visualKeyframes &&
    Object.values(clip.visualKeyframes).some(
      (kfs) =>
        Array.isArray(kfs) &&
        kfs.some(
          (kf) =>
            typeof kf?.id !== "string" ||
            (!kf.id.startsWith("api-in-") &&
              !kf.id.startsWith("api-out-") &&
              !kf.id.startsWith("api-loop-")),
        ),
    ),
  );
  const hasKeyframes = Boolean(
    hasManualVisualKeyframes ||
    (clip.volumeKeyframes && clip.volumeKeyframes.length > 0),
  );

  // Check if text clip is a caption or title
  const textClip = isClipText ? (clip as any) : null;
  const textRole = textClip?.textRole as "caption" | "title" | undefined;
  const isCaption = textRole === "caption";
  const isTitle = textRole === "title";

  const getClipStyle = () => {
    if (isCompound) return "clip-kind-compound";
    if (
      isClipFilter ||
      isClipVideoEffect ||
      isClipBodyEffect ||
      isClipAnimatedOverlay ||
      isClipAdjustment
    )
      return "clip-kind-effect";
    if (isSticker) return "clip-kind-sticker";
    if (isClipDrawing) return "clip-kind-sticker";
    if (isClipText) {
      return isCaption
        ? "clip-kind-caption"
        : isTitle
          ? "clip-kind-title"
          : inferredKind === "text-template"
            ? "clip-kind-title"
            : "clip-kind-text";
    }
    if (isClipAudio) return "clip-kind-audio bg-timeline-clip-audio";
    if (isClipVideo) return "clip-kind-video bg-timeline-clip-video";
    if (isClipImage) return "clip-kind-image bg-timeline-clip-image";
    return "";
  };

  const clipAccessibleName = `${clip.name || inferredKind || "Clip"}, track ${clip.trackId || 0}, start ${clip.startTime.toFixed(2)} seconds, duration ${clip.duration.toFixed(2)} seconds${locked ? ", locked" : ""}${selected ? ", selected" : ""}${mediaAsset?.isMissing ? ", offline media" : ""}`;

  return (
    <div
      ref={clipRef}
      tabIndex={-1}
      role="button"
      aria-label={clipAccessibleName}
      aria-selected={selected ? "true" : "false"}
      aria-disabled={locked ? "true" : "false"}
      aria-haspopup="menu"
      data-timeline-interactive="true"
      data-testid={`clip-${clip.id}`}
      data-clip-id={clip.id}
      data-clip-kind={inferredKind ?? "unknown"}
      data-clip-selected={selected ? "true" : "false"}
      data-clip-disabled={locked || isInvalidPosition ? "true" : "false"}
      data-clip-active={active ? "true" : "false"}
      data-clip-start={clip.startTime}
      data-clip-duration={clip.duration}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onContextMenu={handleContextMenu}
      onKeyDown={handleKeyDown}
      className={`absolute h-full ${locked ? "cursor-not-allowed" : isDragging ? (isInvalidPosition ? "cursor-not-allowed" : "cursor-grabbing") : "cursor-default"} transition-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:outline-none`}
      style={{
        left: `${displayLeft}px`,
        width: `${width}px`,
        opacity: isInvalidPosition
          ? trackVisualOpacity * 0.5
          : trackVisualOpacity,
        pointerEvents: "auto",
        touchAction: "none",
        zIndex: isDragging ? 100 : selected ? 2 : 1,
        transformOrigin: isDragging ? "0 0" : undefined,
        transform: isDragging
          ? `translateY(${dragState?.offsetY ?? 0}px)`
          : "none",
      }}
    >
      {isResizing && (
        <div className="absolute left-1/2 top-1 z-40 -translate-x-1/2 rounded bg-surface-floating/95 px-2 py-0.5 text-[10px] font-semibold text-text-primary shadow-lg pointer-events-none whitespace-nowrap">
          {t("timeline.trim.delta", {
            delta: `${trimDeltaSeconds >= 0 ? "+" : ""}${trimDeltaSeconds.toFixed(2)}s`,
          })}
        </div>
      )}
      {/* Left trim handle — positioned outside the clip boundary so it straddles the left edge */}
      <div
        data-testid={`clip-${clip.id}-resize-left`}
        data-clip-resize-handle="true"
        className={`group/resize absolute top-0 z-30 h-full ${isMicroClip ? "" : "w-3"} cursor-col-resize transition-colors ${resizeHandleVisibility} ${isResizing === "left" ? (isRippleResize ? "bg-clypra-clip-effect/35" : "bg-clypra-clip-fg/35") : "bg-transparent"}`}
        style={{
          left: "-1px",
          ...(isMicroClip ? { width: `${trimHandleWidthPx}px` } : {}),
          touchAction: "none",
          cursor: "col-resize",
        }}
        onPointerDown={(e) => {
          e.stopPropagation(); // Prevent drag when clicking resize handle
          handleResizeStart(e, "left");
        }}
        title={
          rippleEditEnabled
            ? "Ripple trim (Shift to disable)"
            : "Normal trim (Shift for ripple)"
        }
      >
        <div
          className={`pointer-events-none absolute inset-y-0 left-0 h-full w-0.5 rounded-l bg-clypra-clip-fg/90 transition-all group-hover/resize:bg-clypra-clip-fg ${isResizing === "left" ? (isRippleResize ? "bg-clypra-clip-effect" : "bg-clypra-clip-fg") : ""}`}
        />
      </div>

      {/* Inner body — carries overflow-hidden, border, rounded corner, and all visual styling */}
      <div
        data-testid={`clip-${clip.id}-body`}
        className={`absolute inset-0 overflow-hidden rounded-[1px] border ${trackToneClass} ${selected ? "border-accent-soft border-accent-primary ring-2 ring-accent-primary/40" : "border-transparent"} ${getClipStyle()} ${mediaAsset?.isMissing ? "ring-1 ring-red-500/80" : ""}`}
        style={{
          border: isInvalidPosition
            ? "2px solid var(--clypra-clip-invalid)"
            : undefined,
          boxShadow: "none",
        }}
      >
        {/* Clip content */}
        {isCompound ? (
          <div className="relative flex h-full w-full items-center gap-2 px-2 select-none pointer-events-none">
            {clip.compoundPreview ? (
              <img
                src={resolveMediaSrc(clip.compoundPreview)}
                alt=""
                className="h-full w-16 shrink-0 object-cover opacity-80"
                draggable={false}
              />
            ) : (
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-clypra-clip-overlay">
                <LayersIcon className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0 truncate text-[11px] font-semibold">
              {clip.name || "Compound Clip"}
            </div>
            <div className="shrink-0 rounded bg-clypra-clip-overlay px-1.5 py-0.5 text-[10px]">
              {clip.compoundChildren?.length ?? 0}
            </div>
          </div>
        ) : isClipAdjustment ? (
          <div
            data-testid="adjustment-clip-content"
            className="relative flex h-full w-full items-center gap-1.5 px-2 select-none pointer-events-none"
          >
            <LayersIcon className="h-3.5 w-3.5 shrink-0 text-clypra-clip-fg" />
            <span className="min-w-0 truncate text-[11px] font-semibold text-clypra-clip-fg">
              {clip.name || "Adjustment"}
            </span>
            <span className="shrink-0 rounded-[3px] bg-clypra-clip-badge-bg px-1 py-px text-[8px] font-medium text-timeline-clip-duration">
              {formatDuration(clip.duration)}
            </span>
          </div>
        ) : isClipDrawing ? (
          <div
            data-testid="drawing-clip-content"
            className="relative flex h-full w-full items-center gap-1.5 px-2 select-none pointer-events-none"
          >
            <EditIcon className="h-3.5 w-3.5 shrink-0 text-clypra-clip-fg" />
            <span className="min-w-0 truncate text-[11px] font-semibold text-clypra-clip-fg">
              {clip.name || "Drawing"}
            </span>
            <span className="shrink-0 rounded-[3px] bg-clypra-clip-badge-bg px-1 py-px text-[8px] font-medium text-timeline-clip-duration">
              {formatDuration(clip.duration)}
            </span>
          </div>
        ) : isClipText ? (
          <div className="relative flex h-full w-full items-center px-1 gap-1">
            {/* Icon badge for text role differentiation */}
            {(isCaption || isTitle || inferredKind === "text-template") && (
              <div className="flex items-center justify-center text-[9px] font-semibold text-clypra-clip-fg backdrop-blur-sm">
                {isCaption ? (
                  <TrackCaptionIcon className="h-3 w-3" aria-hidden="true" />
                ) : (
                  "T"
                )}
              </div>
            )}
            <div className="relative z-20 text-[12px] text-clypra-clip-fg font-medium tracking-[0.01em] truncate max-w-full select-none pointer-events-none flex items-center gap-1.5">
              <span className="truncate">{textClip?.captionDetached
                ? `${t("captions.ownership.detached")} · ${getClipDisplayText(clip)}`
                : getClipDisplayText(clip)}</span>
              {isBehindSubjectEffectivelyActive({
                behindSubject: (clip as any).behindSubject,
                matteArtifact: (clip as any).subjectMatteArtifact,
              }) && (
                <span
                  data-testid="clip-behind-subject-badge"
                  title="Behind Subject (AI Cutout)"
                  className="flex items-center gap-0.5 rounded bg-purple-500/30 border border-purple-500/50 px-1 py-0.5 text-[8px] font-bold text-purple-200 backdrop-blur-sm shrink-0"
                >
                  <User className="w-2.5 h-2.5" />
                  <span>Behind</span>
                </span>
              )}
              {hasKeyframes && (
                <button
                  type="button"
                  data-testid={`clip-${clip.id}-keyframe-toggle`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleKeyframeLane(clip.id);
                  }}
                  className={`ml-auto pointer-events-auto flex items-center gap-0.5 px-1 py-px rounded text-[8px] font-semibold transition-colors cursor-pointer shrink-0 ${
                    isKeyframeExpanded
                      ? "bg-accent-primary text-white shadow-xs"
                      : "bg-surface-raised border border-border-default text-text-secondary hover:text-text-primary hover:bg-surface-hover"
                  }`}
                  title={
                    isKeyframeExpanded
                      ? "Collapse Keyframe Lanes"
                      : "Expand Keyframe Lanes"
                  }
                >
                  <span>◆</span>
                  <span>Anim</span>
                </button>
              )}
            </div>
            {hasKeyframes && (
              <div
                className={
                  isKeyframeExpanded
                    ? "absolute inset-x-0 bottom-0 z-30 pointer-events-auto"
                    : "absolute inset-x-0 bottom-0 h-[12px] pointer-events-none z-10 flex items-center"
                }
              >
                <InlineKeyframeLane
                  clip={clip}
                  clipWidthPx={width}
                  pixelsPerSecond={pixelsPerSecond}
                  isExpanded={isKeyframeExpanded}
                  onToggleExpand={() => toggleKeyframeLane(clip.id)}
                />
              </div>
            )}
          </div>
        ) : isClipFilter ? (
          <div className="relative flex h-full w-full items-center px-1 select-none pointer-events-none gap-1">
            <div className="flex items-center justify-center backdrop-blur-sm">
              <TrackFiltersIcon className="w-3.5 h-3.5 text-clypra-clip-fg" />
            </div>
            <span className="text-[10px] font-bold text-clypra-clip-fg/90 truncate">
              {clip.name || "Filter"}
            </span>
          </div>
        ) : isClipVideoEffect ? (
          <div className="relative flex h-full w-full items-center px-2 select-none pointer-events-none gap-2">
            <div className="w-5 h-5 rounded bg-clypra-clip-effect/80 border border-clypra-clip-fg/15 flex items-center justify-center backdrop-blur-sm">
              <Sparkles className="w-3.5 h-3.5 text-clypra-clip-fg" />
            </div>
            <span className="text-[10px] font-bold text-clypra-clip-fg/90 truncate">
              {clip.name || "Video Effect"}
            </span>
          </div>
        ) : isClipBodyEffect ? (
          <div className="relative flex h-full w-full items-center px-2 select-none pointer-events-none gap-2">
            <div className="w-5 h-5 rounded bg-clypra-clip-effect/80 border border-clypra-clip-fg/15 flex items-center justify-center backdrop-blur-sm">
              <Sparkles className="w-3.5 h-3.5 text-clypra-clip-fg" />
            </div>
            <span className="text-[10px] font-bold text-clypra-clip-fg/90 truncate">
              {clip.name || "Body Effect"}
            </span>
          </div>
        ) : isClipAnimatedOverlay ? (
          <div className="relative flex h-full w-full items-center px-2 select-none pointer-events-none gap-2">
            <div className="w-5 h-5 rounded bg-clypra-clip-effect/80 border border-clypra-clip-fg/15 flex items-center justify-center backdrop-blur-sm">
              <Sparkles className="w-3.5 h-3.5 text-clypra-clip-fg" />
            </div>
            <span className="text-[10px] font-bold text-clypra-clip-fg/90 truncate">
              {clip.name || "Overlay"}
            </span>
          </div>
        ) : isSticker ? (
          <div className="relative flex h-full w-full items-center px-2 select-none pointer-events-none gap-1.5">
            <StickersTabIcon className="w-3.5 h-3.5 text-clypra-clip-fg/90 shrink-0" />
            <span className="text-[10px] font-bold text-clypra-clip-fg/90 truncate">
              {mediaAsset?.name || "Sticker"}
            </span>
            {hasKeyframes && (
              <div
                className={
                  isKeyframeExpanded
                    ? "absolute inset-x-0 bottom-0 z-30 pointer-events-auto"
                    : "absolute inset-x-0 bottom-0 h-[12px] pointer-events-none z-10 flex items-center"
                }
              >
                <InlineKeyframeLane
                  clip={clip}
                  clipWidthPx={width}
                  pixelsPerSecond={pixelsPerSecond}
                  isExpanded={isKeyframeExpanded}
                  onToggleExpand={() => toggleKeyframeLane(clip.id)}
                />
              </div>
            )}
          </div>
        ) : isClipAudio ? (
          <div className="relative flex h-full w-full flex-col overflow-hidden select-none bg-timeline-clip-audio">
            {/* Dedicated top header bar (sits above waveform, never overlaps audio lane) */}
            <div
              data-testid="audio-clip-header-bar"
              className="pointer-events-none flex h-4 shrink-0 items-center gap-1 p-0.5 select-none bg-clypra-clip-badge-bg/60 border-b border-clypra-clip-metadata-border overflow-hidden"
            >
              <span
                data-testid="audio-clip-name-badge"
                className="truncate rounded-[3px] bg-clypra-clip-badge-bg px-1.5 py-px text-[9px] font-semibold tracking-wide text-timeline-clip-text"
              >
                {mediaAsset?.name || clip.name || "Audio"}
              </span>
              {hasCustomSpeed && (
                <span
                  data-testid="audio-clip-speed-badge"
                  className="shrink-0 flex items-center gap-1 rounded-[3px] bg-clypra-clip-badge-bg px-1 py-px text-[9px] font-semibold text-timeline-clip-text border border-clypra-clip-metadata-border"
                >
                  <Gauge className="w-2.5 h-2.5 text-accent-soft" />
                  <span>{clipSpeedLabel}</span>
                </span>
              )}
              {audioFilterLabel && (
                <span
                  data-testid="audio-clip-filter-badge"
                  className="shrink-0 flex items-center gap-1 rounded-[3px] bg-clypra-clip-badge-bg px-1 py-px text-[9px] font-semibold text-timeline-clip-text border border-clypra-clip-metadata-border"
                >
                  <span>Voice filters {audioFilterLabel}</span>
                </span>
              )}
              {mediaAsset?.isMissing && (
                <span
                  data-testid="clip-offline-badge"
                  className="shrink-0 rounded-[3px] bg-red-600/90 text-white px-1 py-px text-[8px] font-bold uppercase tracking-wider"
                  title="Source media file is missing or offline"
                >
                  Offline
                </span>
              )}
              <span className="shrink-0 rounded-[3px] bg-clypra-clip-badge-bg px-1 py-px text-[8px] font-medium text-timeline-clip-duration">
                {formatDuration(clip.duration)}
              </span>
              {hasKeyframes && (
                <button
                  type="button"
                  data-testid={`clip-${clip.id}-keyframe-toggle`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleKeyframeLane(clip.id);
                  }}
                  className={`ml-auto flex items-center gap-0.5 px-1 py-px rounded text-[8px] font-semibold transition-colors cursor-pointer pointer-events-auto ${
                    isKeyframeExpanded
                      ? "bg-accent-primary text-white shadow-xs"
                      : "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                  }`}
                  title={
                    isKeyframeExpanded
                      ? "Collapse Keyframe Lanes"
                      : "Expand Keyframe Lanes"
                  }
                >
                  <span>◆</span>
                  <span>Anim</span>
                </button>
              )}
            </div>

            {/* Full-clip bottom-anchored waveform */}
            <div
              data-testid="audio-clip-waveform"
              className="relative flex min-h-0 w-full flex-1 items-end overflow-hidden px-0.5"
            >
              <VolumeWaveform
                audioPath={(clip as any).audioPath || mediaAsset?.path || ""}
                clipWidthPx={width}
                clipLeftPx={left}
                duration={clip.duration}
                mediaDuration={mediaAsset?.duration}
                trimIn={clip.trimIn}
                trimOut={clip.trimOut}
                volume={clip.volume}
                volumeKeyframes={clip.volumeKeyframes}
                fadeIn={clip.fadeIn}
                fadeOut={clip.fadeOut}
                fadeInCurve={clip.fadeInCurve}
                fadeOutCurve={clip.fadeOutCurve}
                heightPx={Math.max(1, trackHeightPx - clipHeaderHeightPx)}
                alignment="center"
                className="rounded-xs"
              />
              <AudioEnvelopeEditor
                clip={clip}
                clipWidthPx={width}
                pixelsPerSecond={pixelsPerSecond}
              />
              {hasKeyframes && (
                <div
                  className={
                    isKeyframeExpanded
                      ? "absolute inset-x-0 bottom-0 z-20 pointer-events-auto"
                      : "absolute inset-0 pointer-events-none z-20 flex items-center"
                  }
                >
                  <InlineKeyframeLane
                    clip={clip}
                    clipWidthPx={width}
                    pixelsPerSecond={pixelsPerSecond}
                    isExpanded={isKeyframeExpanded}
                    onToggleExpand={() => toggleKeyframeLane(clip.id)}
                  />
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden">
            {/* Dedicated top header bar (sits above filmstrip, never overlaps tiles) */}
            <div
              data-testid="clip-header-bar"
              className="pointer-events-none flex h-4 shrink-0 items-center gap-1 p-0.5 select-none bg-clypra-clip-badge-bg/60 border-b border-clypra-clip-metadata-border overflow-hidden"
            >
              {clymatteBake && (
                <span
                  data-testid="clip-auto-cutout-progress"
                  className="shrink-0 flex items-center gap-1 rounded-xs bg-cyan-600/85 px-1 py-px text-[7px] font-semibold text-white tabular-nums"
                >
                  {t("properties.removeBg.applyingClipBadge", {
                    percent: (clymatteBake.progress * 100).toFixed(1),
                  })}
                </span>
              )}
              {hasCustomSpeed && (
                <span
                  data-testid="clip-speed-badge"
                  className="shrink-0 flex items-center gap-0.5 rounded-xs bg-clypra-clip-badge-bg p-px px-0.5 text-[7px] font-semibold text-timeline-clip-text"
                >
                  <Gauge className="w-2 h-2 text-accent-soft" />
                  <span>{clipSpeedLabel}</span>
                </span>
              )}

              <span className="min-w-0 truncate rounded-xs bg-clypra-clip-badge-bg p-px px-0.5 text-[7px] font-semibold tracking-[0.01em] text-timeline-clip-text">
                {mediaAsset?.name || "Clip"}
              </span>
              {mediaAsset?.isMissing && (
                <span
                  data-testid="clip-offline-badge"
                  className="shrink-0 bg-red-600/90 text-white px-1 py-px rounded text-[7px] font-bold uppercase tracking-wider"
                  title="Source media file is missing or offline"
                >
                  Offline
                </span>
              )}
              <span className="shrink-0 rounded-xs bg-clypra-clip-badge-bg p-px px-0.5 text-[7px] font-medium text-timeline-clip-duration">
                {formatDuration(clip.duration)}
              </span>
              {hasKeyframes && (
                <button
                  type="button"
                  data-testid={`clip-${clip.id}-keyframe-toggle`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleKeyframeLane(clip.id);
                  }}
                  className={`ml-auto pointer-events-auto flex items-center gap-0.5 px-1 py-px rounded text-[8px] font-semibold transition-colors cursor-pointer ${
                    isKeyframeExpanded
                      ? "bg-accent-primary text-white shadow-xs"
                      : "bg-surface-raised border border-border-default text-text-secondary hover:text-text-primary hover:bg-surface-hover"
                  }`}
                  title={
                    isKeyframeExpanded
                      ? "Collapse Keyframe Lanes"
                      : "Expand Keyframe Lanes"
                  }
                >
                  <span>◆</span>
                  <span>Anim</span>
                </button>
              )}
            </div>
            {clip.kind !== "audio" &&
            mediaAsset &&
            (mediaAsset.type === "video" || mediaAsset.type === "image") ? (
              <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden">
                <div className="relative min-h-0 flex-1 overflow-hidden bg-clypra-clip-overlay-soft">
                  <ClipFilmstrip
                    className="h-full w-full"
                    clip={clip}
                    mediaAsset={mediaAsset}
                    clipWidthPx={width}
                    pixelsPerSecond={pixelsPerSecond}
                    stripHeightPx={clipFilmstripHeightPx}
                  />
                  {!isKeyframeExpanded && hasKeyframes && (
                    <div className="absolute inset-0 pointer-events-none z-20 flex items-center">
                      <InlineKeyframeLane
                        clip={clip}
                        clipWidthPx={width}
                        pixelsPerSecond={pixelsPerSecond}
                        isExpanded={false}
                      />
                    </div>
                  )}
                </div>
                {isKeyframeExpanded && (
                  <InlineKeyframeLane
                    clip={clip}
                    clipWidthPx={width}
                    pixelsPerSecond={pixelsPerSecond}
                    isExpanded={true}
                    onToggleExpand={() => toggleKeyframeLane(clip.id)}
                  />
                )}
                {mediaAsset.type === "video" && (
                  <div
                    data-testid="clip-audio-waveform"
                    className="relative h-4 shrink-0 border-t border-clypra-clip-waveform-border bg-clypra-clip-waveform-bg px-0.5"
                  >
                    {mediaAsset.path &&
                    (hasAudio || mediaAsset.streams === undefined) &&
                    !clip.detachedFromClipId &&
                    clip.audio?.linkState !== "detached" ? (
                      <>
                        <VolumeWaveform
                          audioPath={(clip as any).audioPath || mediaAsset.path}
                          clipWidthPx={width}
                          clipLeftPx={left}
                          duration={clip.duration}
                          mediaDuration={mediaAsset.duration}
                          trimIn={clip.trimIn}
                          trimOut={clip.trimOut}
                          volume={clip.volume}
                          volumeKeyframes={clip.volumeKeyframes}
                          fadeIn={clip.fadeIn}
                          fadeOut={clip.fadeOut}
                          fadeInCurve={clip.fadeInCurve}
                          fadeOutCurve={clip.fadeOutCurve}
                          heightPx={16}
                          alignment="center"
                          maxHeightFraction={0.86}
                          className="rounded-xs"
                        />
                        {hasAudio && (
                          <AudioEnvelopeEditor
                            clip={clip}
                            clipWidthPx={width}
                            pixelsPerSecond={pixelsPerSecond}
                          />
                        )}
                      </>
                    ) : (
                      /* When a clip doesn't have audio, its space is still shown without wave */
                      <div
                        data-testid="clip-audio-empty"
                        className="h-full w-full opacity-35 flex items-center justify-center select-none pointer-events-none"
                        title="No audio"
                        aria-label="No audio"
                      >
                        <div className="w-full h-px border-b border-dashed border-clypra-clip-fg/25" />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : mediaAsset?.type === "audio" || (clip as any).audioPath ? (
              <div className="relative flex min-h-0 w-full flex-1 items-center overflow-hidden px-0.5">
                <VolumeWaveform
                  audioPath={(clip as any).audioPath || mediaAsset?.path || ""}
                  clipWidthPx={width}
                  clipLeftPx={left}
                  duration={clip.duration}
                  mediaDuration={mediaAsset?.duration}
                  trimIn={clip.trimIn}
                  trimOut={clip.trimOut}
                  volume={clip.volume}
                  volumeKeyframes={clip.volumeKeyframes}
                  fadeIn={clip.fadeIn}
                  fadeOut={clip.fadeOut}
                  fadeInCurve={clip.fadeInCurve}
                  fadeOutCurve={clip.fadeOutCurve}
                  heightPx={Math.max(16, trackHeightPx - 16)}
                  alignment="center"
                  className="rounded-xs"
                />
                <AudioEnvelopeEditor
                  clip={clip}
                  clipWidthPx={width}
                  pixelsPerSecond={pixelsPerSecond}
                />
                <div
                  className={
                    isKeyframeExpanded
                      ? "absolute inset-x-0 bottom-0 z-20 pointer-events-auto"
                      : "absolute inset-0 pointer-events-none z-20 flex items-center"
                  }
                >
                  <InlineKeyframeLane
                    clip={clip}
                    clipWidthPx={width}
                    pixelsPerSecond={pixelsPerSecond}
                    isExpanded={isKeyframeExpanded}
                    onToggleExpand={() => toggleKeyframeLane(clip.id)}
                  />
                </div>
              </div>
            ) : mediaAsset?.posterFrame ? (
              <div className="relative min-h-0 w-full flex-1 overflow-hidden">
                <img
                  src={mediaAsset.posterFrame}
                  alt=""
                  className="min-h-0 w-full h-full object-cover"
                  draggable={false}
                />
                {hasKeyframes && (
                  <div
                    className={
                      isKeyframeExpanded
                        ? "absolute inset-x-0 bottom-0 z-20 pointer-events-auto"
                        : "absolute inset-0 pointer-events-none z-20 flex items-center"
                    }
                  >
                    <InlineKeyframeLane
                      clip={clip}
                      clipWidthPx={width}
                      pixelsPerSecond={pixelsPerSecond}
                      isExpanded={isKeyframeExpanded}
                      onToggleExpand={() => toggleKeyframeLane(clip.id)}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="relative min-h-0 w-full flex-1 bg-timeline-filmstrip-empty">
                {hasKeyframes && (
                  <div
                    className={
                      isKeyframeExpanded
                        ? "absolute inset-x-0 bottom-0 z-20 pointer-events-auto"
                        : "absolute inset-0 pointer-events-none z-20 flex items-center"
                    }
                  >
                    <InlineKeyframeLane
                      clip={clip}
                      clipWidthPx={width}
                      pixelsPerSecond={pixelsPerSecond}
                      isExpanded={isKeyframeExpanded}
                      onToggleExpand={() => toggleKeyframeLane(clip.id)}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {/* ── Media animation duration indicator ──────────────────────────
             A thin arrow bar at the bottom of the clip shows which animation
             presets are applied and how long they run. When only one phase is
             active, it can span up to the full clip width. When both In and
             Out are active, they scale proportionally if needed so they never
             overlap. ── */}
        {(() => {
          const {
            hasIn: hasInArrow,
            hasOut: hasOutArrow,
            inDuration,
            outDuration,
          } = resolveMotionPhaseDurations(clip.motion, clip.duration);
          if (!hasInArrow && !hasOutArrow) return null;

          const usableWidth = Math.max(8, width - 4);
          const inArrowWidth = hasInArrow
            ? Math.min(Math.max(8, inDuration * pixelsPerSecond), usableWidth)
            : 0;
          const outArrowWidth = hasOutArrow
            ? Math.min(Math.max(8, outDuration * pixelsPerSecond), usableWidth)
            : 0;

          return (
            <div className="pointer-events-none absolute bottom-0 inset-x-0 h-[5px] z-10">
              {/* In animation — left-anchored, right-pointing arrow */}
              {hasInArrow && (
                <div
                  className="absolute bottom-0 left-0 flex items-center"
                  style={{ width: `${inArrowWidth}px` }}
                >
                  <div className="flex-1 h-[2px] bg-accent-primary/80 rounded-l-full" />
                  <svg
                    width="5"
                    height="5"
                    viewBox="0 0 5 5"
                    className="shrink-0 text-accent-primary/80 fill-current"
                  >
                    <polygon points="0,0 5,2.5 0,5" />
                  </svg>
                </div>
              )}
              {/* Out animation — right-anchored, left-pointing arrow */}
              {hasOutArrow && (
                <div
                  className="absolute bottom-0 right-0 flex items-center"
                  style={{ width: `${outArrowWidth}px` }}
                >
                  <svg
                    width="5"
                    height="5"
                    viewBox="0 0 5 5"
                    className="shrink-0 text-amber-400/70 fill-current"
                  >
                    <polygon points="5,0 0,2.5 5,5" />
                  </svg>
                  <div className="flex-1 h-[2px] bg-amber-400/70 rounded-r-full" />
                </div>
              )}
            </div>
          );
        })()}
      </div>
      {/* end inner body */}

      {/* Right trim handle — positioned outside the clip boundary so it straddles the right edge */}
      <div
        data-testid={`clip-${clip.id}-resize-right`}
        data-clip-resize-handle="true"
        className={`group/resize absolute top-0 z-30 h-full ${isMicroClip ? "" : "w-3"} cursor-col-resize transition-colors ${resizeHandleVisibility} ${isResizing === "right" ? (isRippleResize ? "bg-clypra-clip-effect/35" : "bg-clypra-clip-fg/35") : "bg-transparent"}`}
        style={{
          right: "-1px",
          ...(isMicroClip ? { width: `${trimHandleWidthPx}px` } : {}),
          touchAction: "none",
          cursor: "col-resize",
        }}
        onPointerDown={(e) => {
          e.stopPropagation(); // Prevent drag when clicking resize handle
          handleResizeStart(e, "right");
        }}
        // removed duplicate onMouseDown (PointerEvents sufficient for Chromium/Tauri)
        title={
          rippleEditEnabled
            ? "Ripple trim (Shift to disable)"
            : "Normal trim (Shift for ripple)"
        }
      >
        <div
          className={`pointer-events-none absolute inset-y-0 right-0 h-full w-0.5 rounded-r bg-clypra-clip-fg/90 transition-all group-hover/resize:bg-clypra-clip-fg ${isResizing === "right" ? (isRippleResize ? "bg-clypra-clip-effect" : "bg-clypra-clip-fg") : ""}`}
        />
      </div>
    </div>
  );
};

// Custom comparison function to prevent unnecessary re-renders
// Only re-render if actual clip data or relevant props change
const arePropsEqual = (prevProps: ClipProps, nextProps: ClipProps) => {
  // Check if critical clip properties changed
  if (
    prevProps.clip.id !== nextProps.clip.id ||
    prevProps.clip.startTime !== nextProps.clip.startTime ||
    prevProps.clip.duration !== nextProps.clip.duration ||
    prevProps.clip.trimIn !== nextProps.clip.trimIn ||
    prevProps.clip.trimOut !== nextProps.clip.trimOut ||
    prevProps.clip.trackId !== nextProps.clip.trackId ||
    prevProps.clip.kind !== nextProps.clip.kind ||
    prevProps.clip.name !== nextProps.clip.name ||
    ((prevProps.clip.kind === "text" ||
      prevProps.clip.kind === "text-template") &&
      (nextProps.clip.kind === "text" ||
        nextProps.clip.kind === "text-template") &&
      ((prevProps.clip as any).text !== (nextProps.clip as any).text ||
        prevProps.clip.templateRevisionId !==
          nextProps.clip.templateRevisionId ||
        prevProps.clip.templateContentHash !==
          nextProps.clip.templateContentHash ||
        prevProps.clip.templateSnapshot !== nextProps.clip.templateSnapshot))
  ) {
    return false;
  }

  // Check audio envelope properties
  if (
    prevProps.clip.volume !== nextProps.clip.volume ||
    prevProps.clip.fadeIn !== nextProps.clip.fadeIn ||
    prevProps.clip.fadeOut !== nextProps.clip.fadeOut ||
    prevProps.clip.volumeKeyframes !== nextProps.clip.volumeKeyframes
  ) {
    return false;
  }

  // Check visual keyframes and motion presets
  if (
    prevProps.clip.visualKeyframes !== nextProps.clip.visualKeyframes ||
    prevProps.clip.motion !== nextProps.clip.motion
  ) {
    return false;
  }

  // Check other props
  if (
    prevProps.pixelsPerSecond !== nextProps.pixelsPerSecond ||
    prevProps.trackHeightPx !== nextProps.trackHeightPx ||
    prevProps.selected !== nextProps.selected ||
    prevProps.active !== nextProps.active ||
    prevProps.locked !== nextProps.locked ||
    prevProps.isBeingShifted !== nextProps.isBeingShifted
  ) {
    return false;
  }

  // Check mediaAsset reference (it's ok if both are undefined)
  if (prevProps.mediaAsset?.id !== nextProps.mediaAsset?.id) {
    return false;
  }

  // Check dragState (deep comparison of relevant fields)
  const prevDrag = prevProps.dragState;
  const nextDrag = nextProps.dragState;
  if (
    prevDrag?.isDragging !== nextDrag?.isDragging ||
    prevDrag?.offsetX !== nextDrag?.offsetX ||
    prevDrag?.offsetY !== nextDrag?.offsetY ||
    prevDrag?.isInvalidPosition !== nextDrag?.isInvalidPosition
  ) {
    return false;
  }

  // Props are equal - skip re-render
  return true;
};

export const Clip = React.memo(ClipInner, arePropsEqual);
