import React, { useState, useEffect, useRef, useCallback } from "react";
import { useUIStore } from "@/store/uiStore";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { useHistoryStore } from "@/store/historyStore";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";
import { resolvePrimaryVideoTrackId } from "@/lib/timeline/trackTypeConfig";
import { AddClipCommand } from "@/core/history/commands/DeleteClipCommand";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import {
  eraseStrokesAtPoint,
  fitDrawingStrokesToBounds,
  mapFramePointToClipLocal,
  normalizePointerPoint,
  renderDrawingStrokesToCanvas,
} from "@/core/drawing/drawingGeometry";
import {
  DEFAULT_DRAWING_COLOR,
  DEFAULT_DRAWING_DURATION_SECONDS,
  DEFAULT_DRAWING_SIZE_RATIO,
  DEFAULT_ERASER_SIZE_RATIO,
  type DrawingPoint,
  type DrawingStroke,
  type DrawingToolMode,
} from "@/types/drawing";
import type { Clip, DrawingClip } from "@/types";
import { DrawingToolbar } from "./DrawingToolbar";

function generateDrawingId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface DrawingOverlayProps {
  displayWidth: number;
  displayHeight: number;
}

function findActiveDrawingClip(
  clips: readonly Clip[],
  selectedClipIds: readonly string[],
  time: number,
): DrawingClip | undefined {
  const isAtTime = (clip: Clip): clip is DrawingClip =>
    clip.kind === "drawing" &&
    !clip.shapeSpec &&
    time >= clip.startTime - 1e-4 &&
    time <= clip.startTime + clip.duration + 1e-4;

  const selected = clips.find(
    (c): c is DrawingClip => selectedClipIds.includes(c.id) && isAtTime(c),
  );
  if (selected) return selected;

  return clips.find(isAtTime);
}

export const DrawingOverlay: React.FC<DrawingOverlayProps> = ({
  displayWidth,
  displayHeight,
}) => {
  const setDrawingMode = useUIStore((s) => s.setDrawingMode);
  const registerOverlay = useUIStore((s) => s.registerOverlay);
  const unregisterOverlay = useUIStore((s) => s.unregisterOverlay);
  const selectedClipIds = useUIStore((s) => s.selectedClipIds);
  const selectClip = useUIStore((s) => s.selectClip);
  const clips = useTimelineStore((s) => s.clips);
  const project = useProjectStore((s) => s.project);

  const [tool, setTool] = useState<DrawingToolMode>("pencil");
  const [color, setColor] = useState<string>(DEFAULT_DRAWING_COLOR);
  const [sizeRatio, setSizeRatio] = useState<number>(DEFAULT_DRAWING_SIZE_RATIO);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeStrokeRef = useRef<DrawingStroke | null>(null);
  const workingEraserRef = useRef<{
    clipId: string;
    initialStrokes: DrawingStroke[];
    currentStrokes: DrawingStroke[];
    changed: boolean;
  } | null>(null);

  // Suppress native Metal surface while drawing so pointer events land cleanly on the canvas
  useEffect(() => {
    registerOverlay("drawing-mode");
    const clock = getPlaybackClock();
    if (clock.state === "playing") {
      clock.pause();
    }
    return () => {
      unregisterOverlay("drawing-mode");
    };
  }, [registerOverlay, unregisterOverlay]);

  // ESC exits drawing mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setDrawingMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setDrawingMode]);

  const repaintLiveStroke = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (activeStrokeRef.current) {
      renderDrawingStrokesToCanvas(
        ctx,
        [activeStrokeRef.current],
        canvas.width,
        canvas.height,
        1,
      );
    }
  }, []);

  const commitNewStroke = useCallback(
    (stroke: DrawingStroke) => {
      const state = useTimelineStore.getState();
      const time = Math.max(0, getPlaybackClock().time);
      const canvasW = project?.canvasWidth || 1920;
      const canvasH = project?.canvasHeight || 1080;
      const existing = findActiveDrawingClip(
        state.clips,
        useUIStore.getState().selectedClipIds,
        time,
      );

      if (existing && Math.abs(existing.rotation ?? 0) < 0.01) {
        const prevStrokes = existing.drawingStrokes ?? [];
        const prevBounds = {
          x: existing.x ?? 0,
          y: existing.y ?? 0,
          width: Math.max(1, existing.width || canvasW),
          height: Math.max(1, existing.height || canvasH),
        };
        const fitted = fitDrawingStrokesToBounds(
          prevStrokes,
          prevBounds,
          [stroke],
          canvasW,
          canvasH,
        );
        useHistoryStore.getState().execute(
          new UpdateClipCommand(
            existing.id,
            {
              x: prevBounds.x,
              y: prevBounds.y,
              width: prevBounds.width,
              height: prevBounds.height,
              drawingStrokes: prevStrokes,
            },
            {
              x: fitted.bounds.x,
              y: fitted.bounds.y,
              width: fitted.bounds.width,
              height: fitted.bounds.height,
              drawingStrokes: fitted.strokes,
            },
          ),
        );
        selectClip(existing.id);
        return;
      }

      const fitted = fitDrawingStrokesToBounds([], null, [stroke], canvasW, canvasH);
      const primaryVideoId = resolvePrimaryVideoTrackId(
        state.tracks,
        state.mainVideoTrackId,
      );
      const mainVideoIndex = primaryVideoId
        ? state.tracks.findIndex((t) => t.id === primaryVideoId)
        : -1;
      const maxOverlayIndex =
        mainVideoIndex >= 0 ? mainVideoIndex : state.tracks.length;
      const overlayTrack = state.tracks.find(
        (t, idx) =>
          idx < maxOverlayIndex &&
          !t.locked &&
          (t.type === "sticker" ||
            (t.type === "video" && t.id !== primaryVideoId)),
      );

      const newClipId = `drawing-${generateDrawingId()}`;
      const trackId = overlayTrack?.id ?? state.insertTrackAt("sticker", 0);
      const newClip: DrawingClip = {
        id: newClipId,
        name: "Drawing",
        kind: "drawing",
        role: "overlay",
        trackId,
        mediaId: "",
        startTime: time,
        duration: DEFAULT_DRAWING_DURATION_SECONDS,
        trimIn: 0,
        trimOut: DEFAULT_DRAWING_DURATION_SECONDS,
        x: fitted.bounds.x,
        y: fitted.bounds.y,
        width: fitted.bounds.width,
        height: fitted.bounds.height,
        opacity: 1,
        rotation: 0,
        drawingStrokes: fitted.strokes,
      };

      useHistoryStore.getState().execute(new AddClipCommand(newClip));
      selectClip(newClipId);
    },
    [project?.canvasHeight, project?.canvasWidth, selectClip],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      e.preventDefault();
      e.stopPropagation();
      canvas.setPointerCapture(e.pointerId);

      const pt: DrawingPoint = normalizePointerPoint(
        e.clientX,
        e.clientY,
        canvas.getBoundingClientRect(),
      );

      if (tool === "eraser") {
        const time = Math.max(0, getPlaybackClock().time);
        const targetClip = findActiveDrawingClip(
          clips,
          selectedClipIds,
          time,
        );
        if (!targetClip) return;
        const canvasW = project?.canvasWidth || 1920;
        const canvasH = project?.canvasHeight || 1080;
        const clipW = Math.max(1, targetClip.width || canvasW);
        const clipH = Math.max(1, targetClip.height || canvasH);
        const mapped = mapFramePointToClipLocal(pt, canvasW, canvasH, {
          x: targetClip.x ?? 0,
          y: targetClip.y ?? 0,
          width: clipW,
          height: clipH,
          rotation: targetClip.rotation ?? 0,
        });
        const initialStrokes = targetClip.drawingStrokes ?? [];
        const eraserSize =
          Math.max(DEFAULT_ERASER_SIZE_RATIO, sizeRatio * 2) * mapped.sizeScale;
        const next = eraseStrokesAtPoint(
          initialStrokes,
          mapped.point,
          eraserSize,
          clipW / clipH,
        );
        const changed = next.length !== initialStrokes.length;
        workingEraserRef.current = {
          clipId: targetClip.id,
          initialStrokes,
          currentStrokes: next,
          changed,
        };
        if (changed) {
          useTimelineStore.getState().updateClip(targetClip.id, {
            drawingStrokes: next,
          });
        }
        return;
      }

      activeStrokeRef.current = {
        id: `stroke-${generateDrawingId()}`,
        color,
        sizeRatio,
        points: [pt],
      };
      repaintLiveStroke();
    },
    [clips, color, repaintLiveStroke, selectedClipIds, sizeRatio, tool],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const pt = normalizePointerPoint(
        e.clientX,
        e.clientY,
        canvas.getBoundingClientRect(),
      );

      if (tool === "eraser" && workingEraserRef.current) {
        const targetClip = useTimelineStore
          .getState()
          .clips.find((c) => c.id === workingEraserRef.current?.clipId);
        const canvasW = project?.canvasWidth || 1920;
        const canvasH = project?.canvasHeight || 1080;
        const clipW = targetClip ? Math.max(1, targetClip.width || canvasW) : canvasW;
        const clipH = targetClip ? Math.max(1, targetClip.height || canvasH) : canvasH;
        const mapped = targetClip
          ? mapFramePointToClipLocal(pt, canvasW, canvasH, {
              x: targetClip.x ?? 0,
              y: targetClip.y ?? 0,
              width: clipW,
              height: clipH,
              rotation: targetClip.rotation ?? 0,
            })
          : { point: pt, sizeScale: 1 };
        const eraserSize =
          Math.max(DEFAULT_ERASER_SIZE_RATIO, sizeRatio * 2) * mapped.sizeScale;
        const next = eraseStrokesAtPoint(
          workingEraserRef.current.currentStrokes,
          mapped.point,
          eraserSize,
          clipW / clipH,
        );
        if (next.length !== workingEraserRef.current.currentStrokes.length) {
          workingEraserRef.current.currentStrokes = next;
          workingEraserRef.current.changed = true;
          useTimelineStore
            .getState()
            .updateClip(workingEraserRef.current.clipId, {
              drawingStrokes: next,
            });
        }
        return;
      }

      if (!activeStrokeRef.current) return;
      const pts = activeStrokeRef.current.points;
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.0015) {
        pts.push(pt);
        repaintLiveStroke();
      }
    },
    [repaintLiveStroke, sizeRatio, tool],
  );

  const finishPointer = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (canvas?.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }

      if (tool === "eraser" && workingEraserRef.current) {
        const { clipId, initialStrokes, currentStrokes, changed } =
          workingEraserRef.current;
        workingEraserRef.current = null;
        if (changed) {
          useHistoryStore.getState().execute(
            new UpdateClipCommand(
              clipId,
              { drawingStrokes: initialStrokes },
              { drawingStrokes: currentStrokes },
            ),
          );
        }
        return;
      }

      if (activeStrokeRef.current) {
        const finished = activeStrokeRef.current;
        activeStrokeRef.current = null;
        repaintLiveStroke();
        commitNewStroke(finished);
      }
    },
    [commitNewStroke, repaintLiveStroke, tool],
  );

  return (
    <>
      <DrawingToolbar
        tool={tool}
        onToolChange={setTool}
        color={color}
        onColorChange={setColor}
        sizeRatio={sizeRatio}
        onSizeRatioChange={setSizeRatio}
        onDone={() => setDrawingMode(false)}
      />
      <canvas
        ref={canvasRef}
        data-testid="program-preview-drawing-canvas"
        width={Math.max(1, Math.round(displayWidth))}
        height={Math.max(1, Math.round(displayHeight))}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        style={{
          position: "absolute",
          inset: 0,
          width: displayWidth,
          height: displayHeight,
          zIndex: 30,
          cursor: tool === "eraser" ? "cell" : "crosshair",
          touchAction: "none",
        }}
      />
    </>
  );
};
