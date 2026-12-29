import React, { useState, useRef, useEffect, useCallback } from "react";
import { GripVertical } from "lucide-react";
import { TrashIcon } from "@/components/ui/icons";
import { ContextMenu } from "@/components/ui/ContextMenu";
import { useI18n } from "@/i18n";
import { EffectUnavailablePlaceholder } from "@/components/ui/EffectUnavailablePlaceholder";
import { isTransitionUnavailable } from "@/lib/catalog/catalogAvailability";
import { useHistoryStore } from "@/store/historyStore";
import { useUIStore } from "@/store/uiStore";
import {
  DeleteTransitionCommand,
  UpdateTransitionCommand,
} from "@/core/history/commands/TransitionCommands";
import type { TransitionTimelineItem } from "@/types";
import { timeToPixel, pixelToTime } from "@/lib/timeline/timelineViewport";

interface TransitionIndicatorProps {
  transition: TransitionTimelineItem;
  pixelsPerSecond: number;
  fromClip: { id: string; startTime: number; duration: number } | undefined;
  toClip: { id: string; startTime: number; duration: number } | undefined;
}

export type TransitionDragEdge = "left" | "right" | "center";

export const MIN_TRANSITION_DURATION = 0.1; // 100ms minimum
export const MAX_TRANSITION_DURATION = 5.0; // 5 seconds maximum

/**
 * Compute the centered transition duration and start time for a drag gesture.
 *
 * - Dragging the **left** edge leftward expands both sides symmetrically.
 * - Dragging the **right** edge rightward expands both sides symmetrically.
 * - Dragging the **center** handle rightward expands, leftward shrinks.
 */
export function computeTransitionResizePlacement(params: {
  edge: TransitionDragEdge;
  originalDuration: number;
  deltaTime: number;
  cutPoint: number;
  fromClipDuration: number;
  toClipDuration: number;
}): { duration: number; startTime: number } {
  const {
    edge,
    originalDuration,
    deltaTime,
    cutPoint,
    fromClipDuration,
    toClipDuration,
  } = params;

  const signedDelta =
    edge === "left"
      ? -deltaTime * 2
      : edge === "right"
        ? deltaTime * 2
        : deltaTime * 2;

  const maxDuration = Math.max(
    MIN_TRANSITION_DURATION,
    Math.min(fromClipDuration, toClipDuration, MAX_TRANSITION_DURATION),
  );
  const duration = Math.max(
    MIN_TRANSITION_DURATION,
    Math.min(originalDuration + signedDelta, maxDuration),
  );
  return {
    duration,
    startTime: cutPoint - duration / 2,
  };
}

export const TransitionIndicator: React.FC<TransitionIndicatorProps> = ({
  transition,
  pixelsPerSecond,
  fromClip,
  toClip,
}) => {
  const { t } = useI18n();
  const selectedTransitionId = useUIStore((s) => s.selectedTransitionId);
  const selectTransition = useUIStore((s) => s.selectTransition);

  const [isDragging, setIsDragging] = useState(false);
  const [contextMenuPos, setContextMenuPos] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [previewPlacement, setPreviewPlacement] = useState<{
    duration: number;
    startTime: number;
  } | null>(null);

  const indicatorRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    edge: TransitionDragEdge;
    startX: number;
    originalDuration: number;
    originalTransition: TransitionTimelineItem;
    latestPlacement: { duration: number; startTime: number };
    rafId: number | null;
    pendingClientX: number;
  } | null>(null);

  const latestPropsRef = useRef({
    pixelsPerSecond,
    fromClip,
    toClip,
    transition,
  });
  latestPropsRef.current = { pixelsPerSecond, fromClip, toClip, transition };

  const isSelected = selectedTransitionId === transition.id;

  const commitDuration = useCallback(
    (
      originalTransition: TransitionTimelineItem,
      nextPlacement: { duration: number; startTime: number },
    ) => {
      const durationChanged =
        Math.abs(nextPlacement.duration - originalTransition.placement.duration) >
        0.001;
      if (!durationChanged) return;

      const updated: TransitionTimelineItem = {
        ...originalTransition,
        placement: {
          ...originalTransition.placement,
          duration: nextPlacement.duration,
          startTime: nextPlacement.startTime,
        },
      };
      useHistoryStore
        .getState()
        .execute(
          new UpdateTransitionCommand(
            originalTransition,
            updated,
            "Resize Transition",
          ),
        );
    },
    [],
  );

  const startDrag = useCallback(
    (edge: TransitionDragEdge) => (e: React.PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      if (!fromClip || !toClip) return;
      e.stopPropagation();
      e.preventDefault();

      selectTransition(transition.id);

      const initialPlacement = {
        duration: transition.placement.duration,
        startTime: transition.placement.startTime,
      };
      dragStateRef.current = {
        pointerId: e.pointerId,
        edge,
        startX: e.clientX,
        originalDuration: transition.placement.duration,
        originalTransition: transition,
        latestPlacement: initialPlacement,
        rafId: null,
        pendingClientX: e.clientX,
      };
      setPreviewPlacement(initialPlacement);
      setIsDragging(true);
      try {
        indicatorRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unavailable on synthetic events.
      }
    },
    [fromClip, toClip, selectTransition, transition],
  );

  useEffect(() => {
    if (!isDragging) return;

    const flushDragFrame = () => {
      const drag = dragStateRef.current;
      if (!drag) return;
      drag.rafId = null;

      const {
        pixelsPerSecond: pps,
        fromClip: fc,
        toClip: tc,
      } = latestPropsRef.current;
      if (!fc || !tc) return;

      const cutPoint = fc.startTime + fc.duration;
      const deltaX = drag.pendingClientX - drag.startX;
      const deltaTime = pixelToTime(deltaX, pps);
      const next = computeTransitionResizePlacement({
        edge: drag.edge,
        originalDuration: drag.originalDuration,
        deltaTime,
        cutPoint,
        fromClipDuration: fc.duration,
        toClipDuration: tc.duration,
      });
      drag.latestPlacement = next;
      setPreviewPlacement(next);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.pendingClientX = e.clientX;
      if (drag.rafId === null) {
        drag.rafId = window.requestAnimationFrame(flushDragFrame);
      }
    };

    const finishDrag = (commit: boolean) => (e: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      if (drag.rafId !== null) {
        window.cancelAnimationFrame(drag.rafId);
        drag.rafId = null;
      }
      if (commit) {
        flushDragFrame();
        commitDuration(drag.originalTransition, drag.latestPlacement);
      }
      try {
        if (indicatorRef.current?.hasPointerCapture(e.pointerId)) {
          indicatorRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore release errors if element unmounted.
      }
      dragStateRef.current = null;
      setPreviewPlacement(null);
      setIsDragging(false);
    };

    const onUp = finishDrag(true);
    const onCancel = finishDrag(false);

    document.addEventListener("pointermove", handlePointerMove);
    document.addEventListener("pointerup", onUp);
    document.addEventListener("pointercancel", onCancel);

    return () => {
      const drag = dragStateRef.current;
      if (drag && drag.rafId !== null) {
        window.cancelAnimationFrame(drag.rafId);
        drag.rafId = null;
      }
      document.removeEventListener("pointermove", handlePointerMove);
      document.removeEventListener("pointerup", onUp);
      document.removeEventListener("pointercancel", onCancel);
    };
  }, [isDragging, commitDuration]);

  const handleRemoveTransition = useCallback(() => {
    setContextMenuPos(null);
    useHistoryStore
      .getState()
      .execute(new DeleteTransitionCommand(transition.id, transition));
    useUIStore.getState().clearSelection();
  }, [transition]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      selectTransition(transition.id);
      setContextMenuPos({ x: e.clientX, y: e.clientY });
    },
    [selectTransition, transition.id],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      e.stopPropagation();
      handleRemoveTransition();
      return;
    }
    if (!fromClip || !toClip) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();

    const step = e.shiftKey ? 0.25 : 0.05;
    const deltaTime = e.key === "ArrowRight" ? step / 2 : -step / 2;
    const cutPoint = fromClip.startTime + fromClip.duration;
    const next = computeTransitionResizePlacement({
      edge: "center",
      originalDuration: transition.placement.duration,
      deltaTime,
      cutPoint,
      fromClipDuration: fromClip.duration,
      toClipDuration: toClip.duration,
    });
    commitDuration(transition, next);
  };

  if (!fromClip || !toClip) return null;

  const activeDuration =
    previewPlacement?.duration ?? transition.placement.duration;
  const activeStartTime =
    previewPlacement?.startTime ?? transition.placement.startTime;

  const left = timeToPixel(activeStartTime, pixelsPerSecond);
  const right = timeToPixel(activeStartTime + activeDuration, pixelsPerSecond);
  const width = Math.max(2, right - left);
  const maxDuration = Math.max(
    MIN_TRANSITION_DURATION,
    Math.min(fromClip.duration, toClip.duration, MAX_TRANSITION_DURATION),
  );
  const unavailable = isTransitionUnavailable(transition);

  return (
    <div
      ref={indicatorRef}
      role="slider"
      tabIndex={0}
      aria-label={`${transition.type} transition duration`}
      aria-valuemin={MIN_TRANSITION_DURATION}
      aria-valuemax={Number(maxDuration.toFixed(2))}
      aria-valuenow={Number(activeDuration.toFixed(2))}
      data-timeline-interactive="true"
      data-transition-dragging={isDragging ? "true" : "false"}
      onPointerDown={startDrag("center")}
      onContextMenu={handleContextMenu}
      onKeyDown={handleKeyDown}
      className={`group/tr absolute top-0 bottom-0 pointer-events-auto cursor-ew-resize select-none touch-none z-40 focus:outline-none ${isSelected || isDragging ? "ring-1 ring-white/90" : ""}`}
      style={{
        left: `${left}px`,
        width: `${width}px`,
        willChange: isDragging ? "left, width" : undefined,
      }}
      title={`${transition.type} transition (${activeDuration.toFixed(2)}s)`}
    >
      {unavailable && (
        <div className="absolute -top-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none whitespace-nowrap">
          <EffectUnavailablePlaceholder
            effectId={
              (transition as { transitionId?: string }).transitionId ||
              transition.type ||
              transition.id
            }
            compact
          />
        </div>
      )}

      {/* Diagonal overlay */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "linear-gradient(135deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.24) 25%, rgba(255,255,255,0.14) 50%, rgba(255,255,255,0.24) 75%, rgba(255,255,255,0.14) 100%)",
          backgroundSize: "20px 20px",
          opacity: isDragging ? 0.92 : isSelected ? 0.72 : 0.48,
        }}
      />

      {/* Left edge trim handle (generous invisible hit zone) */}
      <div
        data-transition-edge="left"
        onPointerDown={startDrag("left")}
        className="absolute -left-2 top-0 bottom-0 w-4 cursor-ew-resize z-50 flex items-center justify-center"
      >
        <div
          className={`h-full w-[3px] rounded-full ${isDragging || isSelected ? "bg-white shadow-[0_0_6px_rgba(255,255,255,0.55)]" : "bg-white/65 group-hover/tr:bg-white"}`}
        />
      </div>

      {/* Right edge trim handle (generous invisible hit zone) */}
      <div
        data-transition-edge="right"
        onPointerDown={startDrag("right")}
        className="absolute -right-2 top-0 bottom-0 w-4 cursor-ew-resize z-50 flex items-center justify-center"
      >
        <div
          className={`h-full w-[3px] rounded-full ${isDragging || isSelected ? "bg-white shadow-[0_0_6px_rgba(255,255,255,0.55)]" : "bg-white/65 group-hover/tr:bg-white"}`}
        />
      </div>

      {/* Center pill handle */}
      <div
        className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none ${isDragging || isSelected ? "opacity-100 scale-105" : "opacity-80 group-hover/tr:opacity-100"}`}
      >
        <div className="flex items-center justify-center w-6 h-6 rounded-full bg-surface-floating/95 border border-border-default/80 shadow-lg backdrop-blur-sm">
          <GripVertical className="w-3 h-3 text-text-primary" />
        </div>
      </div>

      {/* Duration badge */}
      {(isSelected || isDragging) && (
        <div className="absolute -bottom-6 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded bg-surface-floating/95 border border-border-default text-text-primary text-[10px] shadow-lg backdrop-blur-md font-medium tabular-nums whitespace-nowrap pointer-events-none z-50">
          {activeDuration.toFixed(2)}s
        </div>
      )}

      {contextMenuPos && (
        <ContextMenu
          position={contextMenuPos}
          onClose={() => setContextMenuPos(null)}
          groups={[
            {
              items: [
                {
                  id: "remove-transition",
                  label: t("properties.transition.remove"),
                  icon: TrashIcon,
                  danger: true,
                  shortcut: "⌫",
                  onClick: handleRemoveTransition,
                },
              ],
            },
          ]}
        />
      )}
    </div>
  );
};
