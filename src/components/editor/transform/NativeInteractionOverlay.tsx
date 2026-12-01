import React, { useCallback, useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useHistoryStore } from "@/store/historyStore";
import { useUIStore } from "@/store/uiStore";
import { useTimelineStore } from "@/store/timelineStore";
import { getTransformController } from "@/core/interactions";
import { TransformClipCommand } from "@/core/history/commands/TransformCommand";
import { calculateTransform, getDefaultConstraints } from "./calculator";
import { isClipActiveAtTime } from "@/lib/timeline/timelineClip";
import {
  assembleBaseWidthForCommit,
  assembleTextCommitTransform,
  calculateScaledTextTransform,
  calculateTextResizeFontSize,
  calculateTextResizeScale,
  getHitTestCandidates,
  getUpdatedConformForClipBounds,
  resolveClipVisualBounds,
  shouldScaleTextFontForHandle,
} from "@/lib/transform/transformUtils";
import type { Clip, TextClip, TransformHandle } from "@/types";
import { useI18n } from "@/i18n";
import { tracePlayback } from "@/core/playback/playbackTrace";
import { applyNativeTransformSnapping } from "./nativeSnap";

interface NativeInteractionOverlayProps {
  canvasWidth: number;
  canvasHeight: number;
  scale: number;
  zoom: number;
  displayWidth: number;
  displayHeight: number;
  currentTime: number;
  visible: boolean;
  disabled?: boolean;
}

interface ResolvedClipGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export const isNativeResizeHandle = (handle: TransformHandle): boolean =>
  handle !== "move";

const isTransformableClipKind = (kind: Clip["kind"]): boolean =>
  kind !== "audio" &&
  kind !== "filter" &&
  kind !== "video-effect" &&
  kind !== "body-effect";

const resolveClipGeometry = (
  clip: Clip,
  canvasWidth: number,
  canvasHeight: number,
  currentTime: number,
): ResolvedClipGeometry => {
  const visual = resolveClipVisualBounds(
    clip,
    canvasWidth,
    canvasHeight,
    "native-surface",
    currentTime,
  );
  return {
    x: visual.x ?? clip.x,
    y: visual.y ?? clip.y,
    width: Math.max(1, visual.width || clip.width),
    height: Math.max(1, visual.height || clip.height),
    rotation: clip.rotation ?? 0,
  };
};

/**
 * Transparent WebView hit layer for the native preview surface.
 *
 * The video and selection pixels remain fully native. This layer exists only
 * because the native child surface is intentionally click-through on all
 * supported desktop platforms; it performs canvas-space hit-testing for clip
 * selection and translates pointer intent into the shared TransformController,
 * committing one history command on pointer-up.
 */
export const NativeInteractionOverlay: React.FC<
  NativeInteractionOverlayProps
> = ({
  canvasWidth,
  canvasHeight,
  scale,
  zoom,
  displayWidth,
  displayHeight,
  currentTime,
  visible,
  disabled = false,
}) => {
  const { t } = useI18n();
  const selectedClipId = useUIStore((state) => state.selectedClipIds[0]);
  const selectClip = useUIStore((state) => state.selectClip);
  const clearSelection = useUIStore((state) => state.clearSelection);
  const tracks = useTimelineStore((state) => state.tracks);
  const clip = useTimelineStore((state) =>
    state.clips.find((candidate) => candidate.id === selectedClipId),
  );
  const activeClips = useTimelineStore(
    useShallow((state) =>
      state.clips.filter((candidate) =>
        isClipActiveAtTime(candidate, currentTime),
      ),
    ),
  );
  const execute = useHistoryStore((state) => state.execute);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<{
    pointerId: number;
    handle: TransformHandle;
    clip: Clip;
    startClip: Clip;
    startTransform: ResolvedClipGeometry;
    start: { x: number; y: number };
    startedAt: number;
  } | null>(null);
  const controller = getTransformController();

  const geometry = useMemo(() => {
    if (
      !clip ||
      !isTransformableClipKind(clip.kind) ||
      !isClipActiveAtTime(clip, currentTime)
    ) {
      return null;
    }
    const track = tracks.find((candidate) => candidate.id === clip.trackId);
    if (track && (track.visible === false || track.locked === true)) {
      return null;
    }
    return resolveClipGeometry(clip, canvasWidth, canvasHeight, currentTime);
  }, [canvasHeight, canvasWidth, clip, currentTime, tracks]);

  const toCanvasPoint = useCallback(
    (event: React.PointerEvent) => {
      const target =
        overlayRef.current?.getBoundingClientRect() ??
        (event.currentTarget as HTMLElement).getBoundingClientRect();
      return {
        x: (event.clientX - target.left) / Math.max(0.001, scale * zoom),
        y: (event.clientY - target.top) / Math.max(0.001, scale * zoom),
      };
    },
    [scale, zoom],
  );

  const begin = useCallback(
    (
      event: React.PointerEvent,
      handle: TransformHandle,
      targetClip: Clip,
      targetGeometry: ResolvedClipGeometry,
    ) => {
      if (!visible || disabled) return;
      if (event.button !== 0 && event.pointerType === "mouse") return;
      event.preventDefault();
      event.stopPropagation();
      const start = toCanvasPoint(event);
      const startClip: Clip = {
        ...targetClip,
        ...targetGeometry,
      };
      sessionRef.current = {
        pointerId: event.pointerId,
        handle,
        clip: targetClip,
        startClip,
        startTransform: targetGeometry,
        start,
        startedAt: performance.now(),
      };
      tracePlayback("native-transform-pointer-down", { handle });
      if (isNativeResizeHandle(handle)) {
        tracePlayback("native-transform-resize-start", { handle });
      }
      overlayRef.current?.setPointerCapture?.(event.pointerId);
      controller.startTransform({
        clipId: targetClip.id,
        handle,
        startTransform: targetGeometry,
        startMousePos: start,
        aspectRatioLocked: targetClip.aspectRatioLocked ?? true,
        sourceAspectRatio:
          targetClip.sourceAspectRatio ||
          targetGeometry.width / Math.max(1, targetGeometry.height),
      });
    },
    [controller, disabled, toCanvasPoint, visible],
  );

  const handleSurfacePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!visible || disabled) return;
      if (event.button !== 0 && event.pointerType === "mouse") return;
      const point = toCanvasPoint(event);
      const candidates = getHitTestCandidates(
        activeClips,
        tracks,
        currentTime,
        point.x,
        point.y,
        canvasWidth,
        canvasHeight,
      );

      if (candidates.length === 0) {
        const target = event.target as HTMLElement | null;
        if (
          clip &&
          geometry &&
          target?.closest('[data-transform-handle="move"]')
        ) {
          begin(event, "move", clip, geometry);
          return;
        }
        clearSelection();
        return;
      }

      const hitClip = candidates[0];
      if (hitClip.id !== selectedClipId) {
        selectClip(hitClip.id);
      }
      const hitGeometry = resolveClipGeometry(
        hitClip,
        canvasWidth,
        canvasHeight,
        currentTime,
      );
      begin(event, "move", hitClip, hitGeometry);
    },
    [
      activeClips,
      begin,
      canvasHeight,
      canvasWidth,
      clearSelection,
      clip,
      currentTime,
      disabled,
      geometry,
      selectClip,
      selectedClipId,
      toCanvasPoint,
      tracks,
      visible,
    ],
  );

  const move = useCallback(
    (event: React.PointerEvent) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      event.preventDefault();
      const next = calculateTransform(
        session.startClip,
        session.handle,
        session.start,
        toCanvasPoint(event),
        getDefaultConstraints(
          canvasWidth,
          canvasHeight,
          session.clip.aspectRatioLocked ?? true,
        ),
      );
      let resolvedNext: Partial<Clip> = next;
      let nextFontSize: number | undefined;
      if (
        session.clip.kind === "text" &&
        shouldScaleTextFontForHandle(session.handle)
      ) {
        const textScale = calculateTextResizeScale(
          session.handle,
          session.startTransform,
          next,
        );
        resolvedNext = calculateScaledTextTransform(
          session.handle,
          session.startTransform,
          next,
          textScale,
        );
        nextFontSize = calculateTextResizeFontSize(
          (session.clip as TextClip).fontSize || 48,
          session.handle,
          session.startTransform,
          next,
        );
      }
      const nextGeometry = {
        x: resolvedNext.x ?? session.startTransform.x,
        y: resolvedNext.y ?? session.startTransform.y,
        width: resolvedNext.width ?? session.startTransform.width,
        height: resolvedNext.height ?? session.startTransform.height,
        rotation: resolvedNext.rotation ?? session.startTransform.rotation,
        ...(nextFontSize !== undefined ? { fontSize: nextFontSize } : {}),
      };
      const snapped = applyNativeTransformSnapping({
        geometry: nextGeometry,
        clip: session.clip,
        activeClips,
        canvasWidth,
        canvasHeight,
        scale,
        handle: session.handle,
      });
      controller.setActiveGuides(snapped.guides);
      controller.updateDragGeometry(
        {
          ...snapped.geometry,
          ...(nextFontSize !== undefined ? { fontSize: nextFontSize } : {}),
        },
        snapped.guides ?? undefined,
      );
    },
    [activeClips, canvasHeight, canvasWidth, controller, scale, toCanvasPoint],
  );

  const end = useCallback(
    (event: React.PointerEvent) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      event.preventDefault();
      const finalGeometry = controller.getCurrentDragGeometry();
      if (finalGeometry) {
        const oldTransform: Record<string, any> = {
          x: session.startTransform.x,
          y: session.startTransform.y,
          width: session.startTransform.width,
          height: session.startTransform.height,
          rotation: session.startTransform.rotation,
        };
        const newTransform: Record<string, any> = {
          x: finalGeometry.x,
          y: finalGeometry.y,
          width: finalGeometry.width,
          height: finalGeometry.height,
          rotation: finalGeometry.rotation,
        };
        if (
          session.clip.kind === "text" &&
          shouldScaleTextFontForHandle(session.handle)
        ) {
          const textClip = session.clip as TextClip;
          oldTransform.fontSize = textClip.fontSize;
          newTransform.fontSize = finalGeometry.fontSize ?? textClip.fontSize;
          assembleTextCommitTransform(
            textClip,
            canvasWidth,
            finalGeometry,
            oldTransform,
            newTransform,
          );
        } else {
          assembleBaseWidthForCommit(
            oldTransform,
            newTransform,
            session.clip.baseWidth,
            session.clip.baseHeight,
            session.startTransform.width,
            session.startTransform.height,
          );
          if (session.clip.conform) {
            const updatedConform = getUpdatedConformForClipBounds(
              session.clip,
              finalGeometry.x,
              finalGeometry.y,
              finalGeometry.width,
              finalGeometry.height,
              canvasWidth,
              canvasHeight,
            );
            if (updatedConform) {
              newTransform.conform = updatedConform;
            }
          }
        }
        execute(
          new TransformClipCommand(session.clip.id, oldTransform, newTransform),
        );
      }
      tracePlayback("native-transform-commit", {
        handle: session.handle,
        durationMs: Math.round(performance.now() - session.startedAt),
        changed: Boolean(finalGeometry),
      });
      if (isNativeResizeHandle(session.handle)) {
        tracePlayback("native-transform-resize-commit", {
          handle: session.handle,
          changed: Boolean(finalGeometry),
        });
      }
      controller.endTransform();
      sessionRef.current = null;
    },
    [canvasHeight, canvasWidth, controller, execute],
  );

  if (!visible) return null;
  const factor = scale * zoom;
  const left = geometry ? geometry.x * factor : 0;
  const top = geometry ? geometry.y * factor : 0;
  const width = geometry ? geometry.width * factor : 0;
  const height = geometry ? geometry.height * factor : 0;
  const handles: Array<{
    name: TransformHandle;
    x: string;
    y: string;
    cursorClass: string;
  }> = [
    { name: "nw", x: "0%", y: "0%", cursorClass: "cursor-nwse-resize" },
    { name: "ne", x: "100%", y: "0%", cursorClass: "cursor-nesw-resize" },
    { name: "sw", x: "0%", y: "100%", cursorClass: "cursor-nesw-resize" },
    { name: "se", x: "100%", y: "100%", cursorClass: "cursor-nwse-resize" },
  ];

  return (
    <div
      ref={overlayRef}
      data-transform-overlay="native-interaction"
      className={
        disabled
          ? "absolute inset-0 z-[10001] pointer-events-none overflow-visible"
          : "absolute inset-0 z-[10001] pointer-events-auto overflow-visible"
      }
      style={{ width: displayWidth, height: displayHeight }}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      {clip && geometry && (
        <div
          data-transform-handle="move"
          className="absolute pointer-events-auto cursor-move border border-white/90 shadow-[0_1px_4px_rgba(0,0,0,0.45)] overflow-visible"
          style={{
            left,
            top,
            width,
            height,
            transform: `rotate(${geometry.rotation}deg)`,
          }}
        >
          {handles.map((handle) => (
            <button
              key={handle.name}
              type="button"
              aria-label={t("properties.transform.title")}
              data-transform-handle={handle.name}
              className={`absolute pointer-events-auto z-10 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent ${handle.cursorClass}`}
              style={{ left: handle.x, top: handle.y }}
              onPointerDown={(event) =>
                begin(event, handle.name, clip, geometry)
              }
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/25 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.35)]"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
