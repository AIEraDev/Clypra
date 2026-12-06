import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useHistoryStore } from "@/store/historyStore";
import { useUIStore } from "@/store/uiStore";
import { useTimelineStore } from "@/store/timelineStore";
import {
  getPreviewInteractionCoordinator,
  getTransformController,
  type PreviewInteractionToken,
} from "@/core/interactions";
import { TransformClipCommand } from "@/core/history/commands/TransformCommand";
import {
  calculateTransform,
  getCornerResizePrimaryAxis,
  getDefaultConstraints,
  type CornerResizePrimaryAxis,
} from "./calculator";
import { isClipActiveAtTime } from "@/lib/timeline/timelineClip";
import {
  assembleBaseWidthForCommit,
  assembleTextCommitTransform,
  calculateScaledTextTransform,
  calculateTextResizeFontSize,
  calculateTextResizeScale,
  getCompactCornerOutset,
  getHitTestCandidates,
  getUpdatedConformForClipBounds,
  resolveClipVisualBounds,
  shouldScaleTextFontForHandle,
} from "@/lib/transform/transformUtils";
import type { Clip, TextClip, TransformHandle } from "@/types";
import { useI18n } from "@/i18n";
import { tracePlayback } from "@/core/playback/playbackTrace";
import { applyNativeTransformSnapping } from "./nativeSnap";
import { resolveSnapGuidePositions } from "@/components/editor/preview/nativeEditorOverlay";

const MIN_TEXT_CLIP_WIDTH = 24;
const MIN_TEXT_CLIP_HEIGHT = 16;

function computeCornerHandleStyles(width: number, height: number) {
  const outset = getCompactCornerOutset(width, height);
  return {
    nw: {
      left: outset.x > 0 ? `${-outset.x}px` : "0%",
      top: outset.y > 0 ? `${-outset.y}px` : "0%",
    },
    ne: {
      left: outset.x > 0 ? `calc(100% + ${outset.x}px)` : "100%",
      top: outset.y > 0 ? `${-outset.y}px` : "0%",
    },
    sw: {
      left: outset.x > 0 ? `${-outset.x}px` : "0%",
      top: outset.y > 0 ? `calc(100% + ${outset.y}px)` : "100%",
    },
    se: {
      left: outset.x > 0 ? `calc(100% + ${outset.x}px)` : "100%",
      top: outset.y > 0 ? `calc(100% + ${outset.y}px)` : "100%",
    },
  } as const;
}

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
  const selectedClipIdRef = useRef<string | undefined>(selectedClipId);
  selectedClipIdRef.current = selectedClipId;
  const sessionRef = useRef<{
    pointerId: number;
    handle: TransformHandle;
    clip: Clip;
    startClip: Clip;
    startTransform: ResolvedClipGeometry;
    start: { x: number; y: number };
    cornerPrimaryAxis?: CornerResizePrimaryAxis;
    startedAt: number;
    interactionToken: PreviewInteractionToken;
  } | null>(null);
  const controller = getTransformController();
  const previewInteractionCoordinator = getPreviewInteractionCoordinator();
  const moveBoxRef = useRef<HTMLDivElement | null>(null);
  const verticalGuideRef = useRef<HTMLDivElement | null>(null);
  const horizontalGuideRef = useRef<HTMLDivElement | null>(null);
  const handleRefs = useRef<Partial<Record<"nw" | "ne" | "sw" | "se", HTMLButtonElement | null>>>({});

  const effectiveScaleX =
    displayWidth > 0 && canvasWidth > 0
      ? displayWidth / canvasWidth
      : Math.max(0.001, scale * zoom);
  const effectiveScaleY =
    displayHeight > 0 && canvasHeight > 0
      ? displayHeight / canvasHeight
      : Math.max(0.001, scale * zoom);
  const effectiveScale = Math.max(0.001, (effectiveScaleX + effectiveScaleY) / 2);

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

  const layoutSyncRef = useRef({
    geometry,
    effectiveScaleX,
    effectiveScaleY,
  });
  layoutSyncRef.current = {
    geometry,
    effectiveScaleX,
    effectiveScaleY,
  };

  useEffect(() => {
    const applyGeometryToDom = (
      geo: { x: number; y: number; width: number; height: number; rotation: number } | null,
      sx: number,
      sy: number,
    ) => {
      const box = moveBoxRef.current;
      if (!box || !geo) return;
      const left = geo.x * sx;
      const top = geo.y * sy;
      const width = geo.width * sx;
      const height = geo.height * sy;
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
      box.style.width = `${width}px`;
      box.style.height = `${height}px`;
      box.style.transform = `rotate(${geo.rotation}deg)`;
      const cornerStyles = computeCornerHandleStyles(width, height);
      for (const name of ["nw", "ne", "sw", "se"] as const) {
        const el = handleRefs.current[name];
        if (!el) continue;
        el.style.left = cornerStyles[name].left;
        el.style.top = cornerStyles[name].top;
      }
    };

    const applyGuidesToDom = (
      guides: ReturnType<typeof controller.getActiveGuides>,
      sx: number,
      sy: number,
    ) => {
      const { vertical, horizontal } = resolveSnapGuidePositions(
        guides,
        canvasWidth,
        canvasHeight,
      );
      const vEl = verticalGuideRef.current;
      if (vEl) {
        if (vertical.length > 0) {
          vEl.style.display = "block";
          vEl.style.left = `${vertical[0] * sx}px`;
        } else {
          vEl.style.display = "none";
        }
      }
      const hEl = horizontalGuideRef.current;
      if (hEl) {
        if (horizontal.length > 0) {
          hEl.style.display = "block";
          hEl.style.top = `${horizontal[0] * sy}px`;
        } else {
          hEl.style.display = "none";
        }
      }
    };

    const unsubGeo = controller.onDragGeometry((dragGeo) => {
      const active = controller.getActiveTransform();
      if (!active || active.clipId !== selectedClipIdRef.current) return;
      const { effectiveScaleX: sx, effectiveScaleY: sy } = layoutSyncRef.current;
      applyGeometryToDom(dragGeo, sx, sy);
      applyGuidesToDom(controller.getActiveGuides(), sx, sy);
    });

    const unsubEnd = controller.onDragEnd(() => {
      const { geometry: baseGeo, effectiveScaleX: sx, effectiveScaleY: sy } =
        layoutSyncRef.current;
      applyGeometryToDom(baseGeo, sx, sy);
      applyGuidesToDom(null, sx, sy);
    });

    return () => {
      unsubGeo();
      unsubEnd();
      if (sessionRef.current) {
        previewInteractionCoordinator.cancel(
          sessionRef.current.interactionToken,
          "pointer-cancel",
        );
        controller.endTransform();
        sessionRef.current = null;
      }
    };
  }, [canvasHeight, canvasWidth, controller, previewInteractionCoordinator]);

  const activeTransform = controller.getActiveTransform();
  const activeDragGeometry =
    activeTransform?.clipId === selectedClipId
      ? controller.getCurrentDragGeometry()
      : null;
  const liveGeometry =
    geometry && activeDragGeometry
      ? {
          ...geometry,
          x: activeDragGeometry.x,
          y: activeDragGeometry.y,
          width: activeDragGeometry.width,
          height: activeDragGeometry.height,
          rotation: activeDragGeometry.rotation,
        }
      : geometry;

  const toCanvasPoint = useCallback(
    (event: React.PointerEvent) => {
      const target =
        overlayRef.current?.getBoundingClientRect() ??
        (event.currentTarget as HTMLElement).getBoundingClientRect();
      return {
        x: (event.clientX - target.left) / effectiveScaleX,
        y: (event.clientY - target.top) / effectiveScaleY,
      };
    },
    [effectiveScaleX, effectiveScaleY],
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
      const interactionToken = previewInteractionCoordinator.begin("transform");
      sessionRef.current = {
        pointerId: event.pointerId,
        handle,
        clip: targetClip,
        startClip,
        startTransform: targetGeometry,
        start,
        startedAt: performance.now(),
        interactionToken,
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
    [controller, disabled, previewInteractionCoordinator, toCanvasPoint, visible],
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
      const currentPoint = toCanvasPoint(event);
      if (
        !session.cornerPrimaryAxis &&
        isNativeResizeHandle(session.handle) &&
        session.handle !== "rotate"
      ) {
        const dx = currentPoint.x - session.start.x;
        const dy = currentPoint.y - session.start.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) >= 2) {
          session.cornerPrimaryAxis = getCornerResizePrimaryAxis(
            session.startClip,
            session.start,
            currentPoint,
          );
        }
      }
      const next = calculateTransform(
        session.startClip,
        session.handle,
        session.start,
        currentPoint,
        getDefaultConstraints(
          canvasWidth,
          canvasHeight,
          session.clip.aspectRatioLocked ?? true,
          session.clip.kind === "text"
            ? {
                minWidth: MIN_TEXT_CLIP_WIDTH,
                minHeight: MIN_TEXT_CLIP_HEIGHT,
              }
            : undefined,
        ),
        undefined,
        undefined,
        session.cornerPrimaryAxis,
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
          session.cornerPrimaryAxis,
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
          session.cornerPrimaryAxis,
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
        scale: effectiveScale,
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
    [
      activeClips,
      canvasHeight,
      canvasWidth,
      controller,
      effectiveScale,
      toCanvasPoint,
    ],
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
      previewInteractionCoordinator.commit(session.interactionToken);
      sessionRef.current = null;
    },
    [canvasHeight, canvasWidth, controller, execute, previewInteractionCoordinator],
  );

  if (!visible) return null;
  const left = liveGeometry ? liveGeometry.x * effectiveScaleX : 0;
  const top = liveGeometry ? liveGeometry.y * effectiveScaleY : 0;
  const width = liveGeometry ? liveGeometry.width * effectiveScaleX : 0;
  const height = liveGeometry ? liveGeometry.height * effectiveScaleY : 0;
  const cornerStyles = computeCornerHandleStyles(width, height);
  const handles: Array<{
    name: "nw" | "ne" | "sw" | "se";
    x: string;
    y: string;
    cursorClass: string;
  }> = [
    { name: "nw", x: cornerStyles.nw.left, y: cornerStyles.nw.top, cursorClass: "cursor-nwse-resize" },
    { name: "ne", x: cornerStyles.ne.left, y: cornerStyles.ne.top, cursorClass: "cursor-nesw-resize" },
    { name: "sw", x: cornerStyles.sw.left, y: cornerStyles.sw.top, cursorClass: "cursor-nesw-resize" },
    { name: "se", x: cornerStyles.se.left, y: cornerStyles.se.top, cursorClass: "cursor-nwse-resize" },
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
      <div
        ref={verticalGuideRef}
        data-snap-guide="vertical"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 bottom-0 z-[10002] w-[1px] -translate-x-1/2 bg-white shadow-[0_0_4px_rgba(255,255,255,0.85)]"
        style={{ display: "none", left: "0px" }}
      />
      <div
        ref={horizontalGuideRef}
        data-snap-guide="horizontal"
        aria-hidden="true"
        className="pointer-events-none absolute left-0 right-0 z-[10002] h-[1px] -translate-y-1/2 bg-white shadow-[0_0_4px_rgba(255,255,255,0.85)]"
        style={{ display: "none", top: "0px" }}
      />
      {clip && liveGeometry && (
        <div
          ref={moveBoxRef}
          data-transform-handle="move"
          className="absolute pointer-events-auto cursor-move border border-white/90 shadow-[0_1px_4px_rgba(0,0,0,0.45)] overflow-visible"
          style={{
            left,
            top,
            width,
            height,
            transform: `rotate(${liveGeometry.rotation}deg)`,
          }}
        >
          {handles.map((handle) => (
            <button
              key={handle.name}
              ref={(el) => {
                handleRefs.current[handle.name] = el;
              }}
              type="button"
              aria-label={t("properties.transform.title")}
              data-transform-handle={handle.name}
              className={`absolute pointer-events-auto z-10 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-transparent ${handle.cursorClass}`}
              style={{ left: handle.x, top: handle.y }}
              onPointerDown={(event) =>
                begin(event, handle.name, clip, geometry ?? liveGeometry)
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
