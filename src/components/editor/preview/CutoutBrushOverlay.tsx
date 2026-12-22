import React, { useRef, useState } from "react";
import {
  brushSizeToNormalizedRadius,
  useCutoutBrushStore,
  type CutoutBrushPoint,
} from "@/store/cutoutBrushStore";

interface CutoutBrushOverlayProps {
  displayWidth: number;
  displayHeight: number;
  isPlaying: boolean;
}

/**
 * Interactive paused-canvas brush/eraser overlay for CapCut-style Custom Removal.
 * Captures pointer strokes in normalized [0..1] viewport UV space and displays a
 * live circular brush cursor + translucent stroke preview until the user clicks Apply.
 */
export const CutoutBrushOverlay: React.FC<CutoutBrushOverlayProps> = ({
  displayWidth,
  displayHeight,
  isPlaying,
}) => {
  const activeClipId = useCutoutBrushStore((s) => s.activeClipId);
  const tool = useCutoutBrushStore((s) => s.tool);
  const brushSize = useCutoutBrushStore((s) => s.brushSize);
  const pendingStrokes = useCutoutBrushStore((s) => s.pendingStrokes);
  const addPendingStroke = useCutoutBrushStore((s) => s.addPendingStroke);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [activePoints, setActivePoints] = useState<CutoutBrushPoint[] | null>(
    null,
  );
  const activePointsRef = useRef<CutoutBrushPoint[] | null>(null);

  if (isPlaying || !activeClipId || !tool || displayWidth <= 0 || displayHeight <= 0) {
    return null;
  }

  const isErase = tool === "smart-eraser" || tool === "manual-eraser";
  const isSmart = tool === "smart-brush" || tool === "smart-eraser";
  const normRadius = brushSizeToNormalizedRadius(brushSize);
  const shortDim = Math.min(displayWidth, displayHeight);
  const cursorRadiusPx = Math.max(4, normRadius * shortDim);

  const toNormalizedPoint = (
    e: React.PointerEvent<HTMLDivElement>,
  ): CutoutBrushPoint | null => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events in tests
    }
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    activePointsRef.current = [pt];
    setActivePoints([pt]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
    if (!activePointsRef.current) return;
    e.stopPropagation();
    const pt = toNormalizedPoint(e);
    if (!pt) return;
    const next = [...activePointsRef.current, pt];
    activePointsRef.current = next;
    setActivePoints(next);
  };

  const commitActiveStroke = () => {
    const pts = activePointsRef.current;
    activePointsRef.current = null;
    setActivePoints(null);
    if (!pts || pts.length === 0) return;
    addPendingStroke({
      mode: isErase ? "erase" : "add",
      smart: isSmart,
      radius: normRadius,
      points: pts,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePointsRef.current) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    commitActiveStroke();
  };

  const allPreviewStrokes = activePoints
    ? [
        ...pendingStrokes,
        {
          mode: (isErase ? "erase" : "add") as "add" | "erase",
          smart: isSmart,
          radius: normRadius,
          points: activePoints,
        },
      ]
    : pendingStrokes;

  return (
    <div
      ref={containerRef}
      data-testid="cutout-brush-overlay"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onLostPointerCapture={commitActiveStroke}
      onPointerLeave={() => setCursorPos(null)}
      className="absolute inset-0 z-30 cursor-none select-none"
      style={{ touchAction: "none" }}
    >
      {/* Translucent preview of pending unapplied refinement strokes */}
      {allPreviewStrokes.length > 0 && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          viewBox={`0 0 ${displayWidth} ${displayHeight}`}
        >
          {allPreviewStrokes.map((stroke, idx) => {
            const strokePx = Math.max(3, stroke.radius * shortDim * 2);
            const color =
              stroke.mode === "add"
                ? "rgba(34, 211, 238, 0.45)"
                : "rgba(248, 113, 113, 0.45)";
            if (stroke.points.length === 1) {
              return (
                <circle
                  key={idx}
                  cx={stroke.points[0].x * displayWidth}
                  cy={stroke.points[0].y * displayHeight}
                  r={strokePx / 2}
                  fill={color}
                />
              );
            }
            const d = stroke.points
              .map(
                (pt, i) =>
                  `${i === 0 ? "M" : "L"} ${(pt.x * displayWidth).toFixed(1)} ${(pt.y * displayHeight).toFixed(1)}`,
              )
              .join(" ");
            return (
              <path
                key={idx}
                d={d}
                fill="none"
                stroke={color}
                strokeWidth={strokePx}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}
        </svg>
      )}

      {/* Live circular brush cursor */}
      {cursorPos && (
        <div
          className="pointer-events-none absolute rounded-full border-2 shadow-sm"
          style={{
            left: cursorPos.x - cursorRadiusPx,
            top: cursorPos.y - cursorRadiusPx,
            width: cursorRadiusPx * 2,
            height: cursorRadiusPx * 2,
            borderColor: isErase ? "#f87171" : "#22d3ee",
            backgroundColor: isErase
              ? "rgba(248, 113, 113, 0.14)"
              : "rgba(34, 211, 238, 0.14)",
          }}
        />
      )}
    </div>
  );
};
