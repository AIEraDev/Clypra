import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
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
} from "./calculator";
import type { CornerResizePrimaryAxis } from "@/core/interactions/transformTypes";
import { isClipActiveAtTime } from "@/lib/timeline/timelineClip";
import {
  assembleBaseWidthForCommit,
  assembleTextCommitTransform,
  calculateScaledTextTransform,
  calculateTextResizeFontSize,
  calculateTextResizeScale,
  getCompactCornerOutset,
  getTransformHandleDiameter,
  getHitTestCandidates,
  getUpdatedConformForClipBounds,
  resolveClipVisualBounds,
  shouldScaleTextFontForHandle,
} from "@/lib/transform/transformUtils";
import type { Clip, TextClip, TransformHandle } from "@/types";
import { useI18n } from "@/i18n";
import { applyNativeTransformSnapping } from "./nativeSnap";
import { resolveSnapGuidePositions } from "@/components/editor/preview/nativeEditorOverlay";
import {
  getActivePreviewRoute,
  subscribeToActivePreviewRoute,
  type ProgramPreviewPresenter,
} from "@/core/preview/programPreviewPresenterState";
import { forceRepaintNativeProgramPreview } from "@/core/preview/previewRepaintCoordinator";
import { dlog } from "@/lib/devLog";
import { getActiveSessionOrNull } from "@/core/runtime/ProjectSession";
import { getTextVisualSnapshot, subscribeToTextVisualSnapshot } from "@/core/render/textVisualSnapshotRegistry";

const MIN_TEXT_CLIP_WIDTH = 24;
const MIN_TEXT_CLIP_HEIGHT = 10;

function computeCornerHandleStyles(width: number, height: number) {
  const outset = getCompactCornerOutset(width, height);
  return {
    nw: {
      left: outset.x > 0 ? `${-outset.x}px` : "0%",
      top: outset.y > 0 ? `${-outset.y}px` : "0%",
      dotLeft: outset.x > 0 ? `calc(50% + ${outset.x}px)` : "50%",
      dotTop: outset.y > 0 ? `calc(50% + ${outset.y}px)` : "50%",
    },
    ne: {
      left: outset.x > 0 ? `calc(100% + ${outset.x}px)` : "100%",
      top: outset.y > 0 ? `${-outset.y}px` : "0%",
      dotLeft: outset.x > 0 ? `calc(50% - ${outset.x}px)` : "50%",
      dotTop: outset.y > 0 ? `calc(50% + ${outset.y}px)` : "50%",
    },
    sw: {
      left: outset.x > 0 ? `${-outset.x}px` : "0%",
      top: outset.y > 0 ? `calc(100% + ${outset.y}px)` : "100%",
      dotLeft: outset.x > 0 ? `calc(50% + ${outset.x}px)` : "50%",
      dotTop: outset.y > 0 ? `calc(50% - ${outset.y}px)` : "50%",
    },
    se: {
      left: outset.x > 0 ? `calc(100% + ${outset.x}px)` : "100%",
      top: outset.y > 0 ? `calc(100% + ${outset.y}px)` : "100%",
      dotLeft: outset.x > 0 ? `calc(50% - ${outset.x}px)` : "50%",
      dotTop: outset.y > 0 ? `calc(50% - ${outset.y}px)` : "50%",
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

const safeSetPointerCapture = (
  el: HTMLElement | null,
  pointerId: number,
): void => {
  if (!el?.setPointerCapture) return;
  try {
    if (!el.hasPointerCapture?.(pointerId)) {
      el.setPointerCapture(pointerId);
    }
  } catch {
    // WKWebView/Safari may reject duplicate or non-pointerdown capture calls.
  }
};

const safeReleasePointerCapture = (
  el: HTMLElement | null,
  pointerId: number,
): void => {
  if (!el?.releasePointerCapture) return;
  try {
    if (!el.hasPointerCapture || el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore if pointer capture was already released by the browser.
  }
};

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
  presenter: ProgramPreviewPresenter | null,
): ResolvedClipGeometry => {
  const visual = resolveClipVisualBounds(
    clip,
    canvasWidth,
    canvasHeight,
    presenter,
    currentTime,
  );
  return {
    x: visual.x ?? clip.x,
    y: visual.y ?? clip.y,
    width: Math.max(1, visual.width || clip.width),
    height: Math.max(1, visual.height || clip.height),
    // The kinetic snapshot is an axis-aligned union of already rotated beats.
    rotation: visual.source === "kinetic-caption" ? 0 : (clip.rotation ?? 0),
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
  const activePreviewRoute = useSyncExternalStore(
    subscribeToActivePreviewRoute,
    getActivePreviewRoute,
    getActivePreviewRoute,
  );
  const activePresenter: ProgramPreviewPresenter | null =
    activePreviewRoute?.presenter ?? null;
  const selectedClipId = useUIStore((state) => state.selectedClipIds[0]);
  const selectClip = useUIStore((state) => state.selectClip);
  const clearSelection = useUIStore((state) => state.clearSelection);
  const tracks = useTimelineStore((state) => state.tracks);
  const clip = useTimelineStore((state) =>
    state.clips.find((candidate) => candidate.id === selectedClipId),
  );
  const kineticProxyId = clip?.kind === "text" && (clip as TextClip).captionGroupId ? clip.id : undefined;
  const subscribeToKineticBounds = useCallback((listener: () => void) => {
    if (!kineticProxyId) return () => {};
    if (activePresenter === "native-surface") {
      return getActiveSessionOrNull()?.nativeRasterBridge?.subscribeToTextVisualSnapshot(kineticProxyId, listener) ?? (() => {});
    }
    return subscribeToTextVisualSnapshot(kineticProxyId, listener);
  }, [activePresenter, kineticProxyId]);
  const readKineticBounds = useCallback(() => {
    if (!kineticProxyId) return undefined;
    return activePresenter === "native-surface"
      ? getActiveSessionOrNull()?.nativeRasterBridge?.getTextVisualSnapshot(kineticProxyId)
      : getTextVisualSnapshot(kineticProxyId);
  }, [activePresenter, kineticProxyId]);
  const kineticBounds = useSyncExternalStore(subscribeToKineticBounds, readKineticBounds, readKineticBounds);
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
  const pendingPressRef = useRef<{
    pointerId: number;
    handle: TransformHandle;
    clip: Clip;
    geometry: ResolvedClipGeometry;
    start: { x: number; y: number };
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
    return resolveClipGeometry(
      clip,
      canvasWidth,
      canvasHeight,
      currentTime,
      activePresenter,
    );
  }, [activePresenter, canvasHeight, canvasWidth, clip, currentTime, tracks, kineticBounds]);

  const layoutSyncRef = useRef({
    geometry,
    effectiveScaleX,
    effectiveScaleY,
    currentTime,
    activePresenter,
  });
  layoutSyncRef.current = {
    geometry,
    effectiveScaleX,
    effectiveScaleY,
    currentTime,
    activePresenter,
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
      const nextHandleDiameter = getTransformHandleDiameter(width, height);
      for (const name of ["nw", "ne", "sw", "se"] as const) {
        const el = handleRefs.current[name];
        if (!el) continue;
        el.style.left = cornerStyles[name].left;
        el.style.top = cornerStyles[name].top;
        const dot = el.firstElementChild as HTMLElement | null;
        if (dot) {
          dot.style.left = cornerStyles[name].dotLeft;
          dot.style.top = cornerStyles[name].dotTop;
          dot.style.width = `${nextHandleDiameter}px`;
          dot.style.height = `${nextHandleDiameter}px`;
        }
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
      // historyStore.execute() runs before TransformController.endTransform(),
      // but React may not have committed the new clip object yet. Re-read the
      // committed clip here instead of restoring the pre-drag geometry from
      // the render snapshot. Otherwise mouse-up briefly shows the old text
      // size and playback is the first later event that corrects it.
      const committedClip = selectedClipIdRef.current
        ? useTimelineStore
            .getState()
            .clips.find((candidate) => candidate.id === selectedClipIdRef.current)
        : undefined;
      const committedGeometry = committedClip
        ? resolveClipGeometry(
            committedClip,
            canvasWidth,
            canvasHeight,
            layoutSyncRef.current.currentTime,
            layoutSyncRef.current.activePresenter,
          )
        : null;
      applyGeometryToDom(committedGeometry ?? baseGeo, sx, sy);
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
      startOverride?: { x: number; y: number },
    ) => {
      if (!visible || disabled) return;
      // Per W3C Pointer Events spec, `event.button` is 0 on primary pointerdown
      // and -1 on pointermove (where held state is reported via `event.buttons`).
      if (event.pointerType === "mouse") {
        if (event.type === "pointerdown" && event.button !== 0) return;
        if (event.type === "pointermove" && (event.buttons & 1) === 0) return;
      }
      event.preventDefault();
      event.stopPropagation();
      const start = startOverride ?? toCanvasPoint(event);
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
      safeSetPointerCapture(overlayRef.current, event.pointerId);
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

  const queueBegin = useCallback(
    (
      event: React.PointerEvent,
      handle: TransformHandle,
      targetClip: Clip,
      targetGeometry: ResolvedClipGeometry,
    ) => {
      if (!visible || disabled) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      pendingPressRef.current = {
        pointerId: event.pointerId,
        handle,
        clip: targetClip,
        geometry: targetGeometry,
        start: toCanvasPoint(event),
      };
      safeSetPointerCapture(overlayRef.current, event.pointerId);
    },
    [disabled, toCanvasPoint, visible],
  );

  const handleSurfacePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!visible || disabled) return;
      // Per W3C Pointer Events spec, `event.button` is 0 on primary pointerdown
      // and -1 on pointermove (where held state is reported via `event.buttons`).
      if (event.pointerType === "mouse") {
        if (event.type === "pointerdown" && event.button !== 0) return;
        if (event.type === "pointermove" && (event.buttons & 1) === 0) return;
      }
      const point = toCanvasPoint(event);
      const candidates = getHitTestCandidates(
        activeClips,
        tracks,
        currentTime,
        point.x,
        point.y,
        canvasWidth,
        canvasHeight,
        activePresenter,
      );

      const target = event.target as HTMLElement | null;
      const clickedSelectedMoveBox = Boolean(
        clip && geometry && target?.closest('[data-transform-handle="move"]'),
      );

      if (candidates.length === 0) {
        if (clickedSelectedMoveBox && clip && geometry) {
          queueBegin(event, "move", clip, geometry);
          return;
        }
        clearSelection();
        return;
      }

      // If the user clicked directly inside the already-selected clip's move
      // box, only switch selection when a *higher-priority* foreground clip
      // (e.g. text on top of a selected background video) is under the cursor.
      // Never let a background video clip steal a drag from an already-selected
      // text/overlay clip whose visual selection box is slightly wider than its
      // tight glyph hit bounds.
      let hitClip = candidates[0];
      if (clickedSelectedMoveBox && clip && geometry && hitClip.id !== clip.id) {
        const selectedIsOverlay = clip.kind !== "video";
        const candidateIsVideo = hitClip.kind === "video";
        if (selectedIsOverlay && candidateIsVideo) {
          hitClip = clip;
        }
      }
      event.preventDefault();
      event.stopPropagation();
      if (hitClip.id !== selectedClipId) {
        selectClip(hitClip.id);
      }
      const hitGeometry =
        hitClip.id === clip?.id && geometry
          ? geometry
          : resolveClipGeometry(
              hitClip,
              canvasWidth,
              canvasHeight,
              currentTime,
              activePresenter,
            );
      pendingPressRef.current = {
        pointerId: event.pointerId,
        handle: "move",
        clip: hitClip,
        geometry: hitGeometry,
        start: point,
      };
      safeSetPointerCapture(overlayRef.current, event.pointerId);
    },
    [
      activeClips,
      activePresenter,
      canvasHeight,
      canvasWidth,
      clearSelection,
      clip,
      currentTime,
      disabled,
      geometry,
      queueBegin,
      selectClip,
      selectedClipId,
      toCanvasPoint,
      tracks,
      visible,
    ],
  );

  const move = useCallback(
    (event: React.PointerEvent) => {
      let session = sessionRef.current;
      if (!session) {
        const pending = pendingPressRef.current;
        if (pending && pending.pointerId === event.pointerId) {
          const currentPoint = toCanvasPoint(event);
          const distance = Math.max(
            Math.abs(currentPoint.x - pending.start.x),
            Math.abs(currentPoint.y - pending.start.y),
          );
          if (distance >= 2) {
            pendingPressRef.current = null;
            begin(
              event,
              pending.handle,
              pending.clip,
              pending.geometry,
              pending.start,
            );
            session = sessionRef.current;
          }
        }
      }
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
        !(session.clip as TextClip).captionGroupId &&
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
      const visibleSnapClips = activeClips.filter((candidate) => {
        if (!isTransformableClipKind(candidate.kind)) return false;
        const track = tracks.find((t) => t.id === candidate.trackId);
        return !track || track.visible !== false;
      });
      const snapped = applyNativeTransformSnapping({
        geometry: nextGeometry,
        clip: session.clip,
        activeClips: visibleSnapClips,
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
      begin,
      canvasHeight,
      canvasWidth,
      controller,
      effectiveScale,
      toCanvasPoint,
      tracks,
    ],
  );

  const end = useCallback(
    (event: React.PointerEvent) => {
      const session = sessionRef.current;
      if (!session || session.pointerId !== event.pointerId) {
        if (pendingPressRef.current?.pointerId === event.pointerId) {
          pendingPressRef.current = null;
          safeReleasePointerCapture(overlayRef.current, event.pointerId);
        }
        return;
      }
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
          !(session.clip as TextClip).captionGroupId &&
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
        } else if (!(session.clip.kind === "text" && (session.clip as TextClip).captionGroupId)) {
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
        if (
          session.clip.kind === "text" &&
          !(session.clip as TextClip).captionGroupId &&
          shouldScaleTextFontForHandle(session.handle)
        ) {
          const committedClip = useTimelineStore
            .getState()
            .clips.find((candidate) => candidate.id === session.clip.id);
          const committedText = committedClip?.kind === "text"
            ? (committedClip as TextClip)
            : undefined;
          dlog.info("preview", "preview.text_resize_mouseup_revalidation", {
            clipId: session.clip.id,
            handle: session.handle,
            before: {
              fontSize: (session.clip as TextClip).fontSize,
              width: session.startTransform.width,
              height: session.startTransform.height,
              baseWidth: (session.clip as TextClip).baseWidth ?? null,
              baseHeight: (session.clip as TextClip).baseHeight ?? null,
            },
            drag: {
              fontSize: finalGeometry.fontSize ?? null,
              width: finalGeometry.width,
              height: finalGeometry.height,
            },
            afterMouseUp: committedText
              ? {
                  fontSize: committedText.fontSize,
                  width: committedText.width,
                  height: committedText.height,
                  baseWidth: committedText.baseWidth ?? null,
                  baseHeight: committedText.baseHeight ?? null,
                }
              : null,
            timelineEpoch: useTimelineStore.getState().epoch,
          });
        }
      }
      controller.endTransform();
      safeReleasePointerCapture(overlayRef.current, event.pointerId);
      // A transform is an editing boundary: remain paused and immediately
      // wake the authoritative canvas/native handoff after the command has
      // updated the timeline. Without this, a paused preview can retain the
      // pre-mouseup frame until the next play/pause transport boundary.
      previewInteractionCoordinator.commit(session.interactionToken, false);
      forceRepaintNativeProgramPreview();
      sessionRef.current = null;
    },
    [canvasHeight, canvasWidth, controller, execute, previewInteractionCoordinator],
  );

  if (!visible) return null;
  const activeGuides = controller.getActiveGuides();
  const resolvedGuides = resolveSnapGuidePositions(
    activeGuides,
    canvasWidth,
    canvasHeight,
  );
  const verticalGuideLeft =
    resolvedGuides.vertical.length > 0
      ? `${resolvedGuides.vertical[0] * effectiveScaleX}px`
      : "0px";
  const horizontalGuideTop =
    resolvedGuides.horizontal.length > 0
      ? `${resolvedGuides.horizontal[0] * effectiveScaleY}px`
      : "0px";
  const left = liveGeometry ? liveGeometry.x * effectiveScaleX : 0;
  const top = liveGeometry ? liveGeometry.y * effectiveScaleY : 0;
  const width = liveGeometry ? liveGeometry.width * effectiveScaleX : 0;
  const height = liveGeometry ? liveGeometry.height * effectiveScaleY : 0;
  const handleDiameter = getTransformHandleDiameter(width, height);
  const cornerStyles = computeCornerHandleStyles(width, height);
  const handles: Array<{
    name: "nw" | "ne" | "sw" | "se";
    x: string;
    y: string;
    dotLeft: string;
    dotTop: string;
    cursorClass: string;
  }> = [
    { name: "nw", x: cornerStyles.nw.left, y: cornerStyles.nw.top, dotLeft: cornerStyles.nw.dotLeft, dotTop: cornerStyles.nw.dotTop, cursorClass: "cursor-nwse-resize" },
    { name: "ne", x: cornerStyles.ne.left, y: cornerStyles.ne.top, dotLeft: cornerStyles.ne.dotLeft, dotTop: cornerStyles.ne.dotTop, cursorClass: "cursor-nesw-resize" },
    { name: "sw", x: cornerStyles.sw.left, y: cornerStyles.sw.top, dotLeft: cornerStyles.sw.dotLeft, dotTop: cornerStyles.sw.dotTop, cursorClass: "cursor-nesw-resize" },
    { name: "se", x: cornerStyles.se.left, y: cornerStyles.se.top, dotLeft: cornerStyles.se.dotLeft, dotTop: cornerStyles.se.dotTop, cursorClass: "cursor-nwse-resize" },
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
      style={{ width: displayWidth, height: displayHeight, touchAction: "none" }}
      onPointerDown={handleSurfacePointerDown}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      <div
        ref={verticalGuideRef}
        data-snap-guide="vertical"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 bottom-0 z-[10002] w-[1px] -translate-x-1/2 bg-white shadow-[0_0_4px_rgba(255,255,255,0.85)]"
        style={{
          display: resolvedGuides.vertical.length > 0 ? "block" : "none",
          left: verticalGuideLeft,
        }}
      />
      <div
        ref={horizontalGuideRef}
        data-snap-guide="horizontal"
        aria-hidden="true"
        className="pointer-events-none absolute left-0 right-0 z-[10002] h-[1px] -translate-y-1/2 bg-white shadow-[0_0_4px_rgba(255,255,255,0.85)]"
        style={{
          display: resolvedGuides.horizontal.length > 0 ? "block" : "none",
          top: horizontalGuideTop,
        }}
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
                queueBegin(event, handle.name, clip, geometry ?? liveGeometry)
              }
            >
              <span
                aria-hidden="true"
                data-transform-handle-dot={handle.name}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/25 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.35)]"
                style={{
                  left: handle.dotLeft,
                  top: handle.dotTop,
                  width: handleDiameter,
                  height: handleDiameter,
                }}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
