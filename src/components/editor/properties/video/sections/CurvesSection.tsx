/**
 * CurvesSection.tsx
 *
 * Interactive monotone cubic Hermite spline color curves editor for
 * VideoAdjustTab. Uses pointer capture (setPointerCapture + pointermove +
 * pointerup + pointercancel) and touch-none so dragging feels 1:1 smooth
 * everywhere, even when the cursor leaves the SVG canvas bounds.
 */

import React, { useMemo, useRef, useState } from "react";
import type { Clip } from "@/types";
import { useI18n } from "@/i18n";

export type CurveChannel = "master" | "red" | "green" | "blue";

export interface CurvePoint {
  x: number;
  y: number;
}

export interface CurvesData {
  master: CurvePoint[];
  red: CurvePoint[];
  green: CurvePoint[];
  blue: CurvePoint[];
}

interface CurvesSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: any) => void;
}

const DEFAULT_LINEAR: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];

const DEFAULT_CURVES: CurvesData = {
  master: DEFAULT_LINEAR,
  red: DEFAULT_LINEAR,
  green: DEFAULT_LINEAR,
  blue: DEFAULT_LINEAR,
};

const CHANNEL_COLORS: Record<CurveChannel, string> = {
  master: "#f1f5f9",
  red: "#f87171",
  green: "#4ade80",
  blue: "#60a5fa",
};

const SVG_SIZE = 200;

/**
 * Mirrors Fritsch-Carlson monotone cubic Hermite spline evaluation in
 * `src-tauri/src/wgpu_compositor/curves.rs` so the UI curve matches the GPU.
 */
export function evaluateMonotoneSpline(
  points: readonly CurvePoint[],
  x: number,
): number {
  if (points.length === 0) return Math.max(0, Math.min(1, x));
  if (points.length === 1) return Math.max(0, Math.min(1, points[0].y));

  const sorted = [...points].sort((a, b) => a.x - b.x);
  const deduped: CurvePoint[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (Math.abs(sorted[i].x - deduped[deduped.length - 1].x) >= 1e-5) {
      deduped.push(sorted[i]);
    }
  }
  if (deduped.length === 1) return Math.max(0, Math.min(1, deduped[0].y));

  const n = deduped.length;
  if (x <= deduped[0].x) return Math.max(0, Math.min(1, deduped[0].y));
  if (x >= deduped[n - 1].x) return Math.max(0, Math.min(1, deduped[n - 1].y));

  const h: number[] = [];
  const deltas: number[] = [];
  for (let k = 0; k < n - 1; k++) {
    const dx = Math.max(1e-6, deduped[k + 1].x - deduped[k].x);
    h.push(dx);
    deltas.push((deduped[k + 1].y - deduped[k].y) / dx);
  }

  const m: number[] = new Array(n).fill(0);
  m[0] = deltas[0];
  for (let k = 1; k < n - 1; k++) {
    m[k] = deltas[k - 1] * deltas[k] <= 0 ? 0 : (deltas[k - 1] + deltas[k]) * 0.5;
  }
  m[n - 1] = deltas[n - 2];

  for (let k = 0; k < n - 1; k++) {
    if (Math.abs(deltas[k]) < 1e-7) {
      m[k] = 0;
      m[k + 1] = 0;
      continue;
    }
    const alpha = m[k] / deltas[k];
    const beta = m[k + 1] / deltas[k];
    const sumSq = alpha * alpha + beta * beta;
    if (sumSq > 9) {
      const tau = 3 / Math.sqrt(sumSq);
      m[k] = tau * alpha * deltas[k];
      m[k + 1] = tau * beta * deltas[k];
    }
  }

  let k = 0;
  while (k < n - 2 && deduped[k + 1].x < x) {
    k++;
  }
  const hk = h[k];
  const t = (x - deduped[k].x) / hk;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const y =
    h00 * deduped[k].y +
    h10 * hk * m[k] +
    h01 * deduped[k + 1].y +
    h11 * hk * m[k + 1];
  return Math.max(0, Math.min(1, y));
}

function buildSplinePath(points: readonly CurvePoint[]): string {
  const samples = 48;
  const parts: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const x = i / samples;
    const y = evaluateMonotoneSpline(points, x);
    const px = (x * SVG_SIZE).toFixed(2);
    const py = ((1 - y) * SVG_SIZE).toFixed(2);
    parts.push(`${i === 0 ? "M" : "L"}${px},${py}`);
  }
  return parts.join(" ");
}

function normalizeChannel(raw: unknown): CurvePoint[] {
  if (!Array.isArray(raw) || raw.length < 2) {
    return DEFAULT_LINEAR.map((p) => ({ ...p }));
  }
  const pts = raw
    .filter(
      (p): p is CurvePoint =>
        Boolean(p) &&
        typeof (p as CurvePoint).x === "number" &&
        typeof (p as CurvePoint).y === "number" &&
        Number.isFinite((p as CurvePoint).x) &&
        Number.isFinite((p as CurvePoint).y),
    )
    .map((p) => ({
      x: Math.max(0, Math.min(1, p.x)),
      y: Math.max(0, Math.min(1, p.y)),
    }))
    .sort((a, b) => a.x - b.x);
  return pts.length >= 2 ? pts : DEFAULT_LINEAR.map((p) => ({ ...p }));
}

function readCurvesFromClip(clip: Clip): CurvesData {
  const raw = (clip.adjustments as Record<string, unknown> | undefined)?.curves as
    | Partial<Record<CurveChannel, unknown>>
    | undefined;
  if (!raw || typeof raw !== "object") {
    return {
      master: DEFAULT_LINEAR.map((p) => ({ ...p })),
      red: DEFAULT_LINEAR.map((p) => ({ ...p })),
      green: DEFAULT_LINEAR.map((p) => ({ ...p })),
      blue: DEFAULT_LINEAR.map((p) => ({ ...p })),
    };
  }
  return {
    master: normalizeChannel(raw.master),
    red: normalizeChannel(raw.red),
    green: normalizeChannel(raw.green),
    blue: normalizeChannel(raw.blue),
  };
}

function isLinearCurve(pts: readonly CurvePoint[]): boolean {
  return (
    pts.length === 2 &&
    Math.abs(pts[0].x) < 0.002 &&
    Math.abs(pts[0].y) < 0.002 &&
    Math.abs(pts[1].x - 1) < 0.002 &&
    Math.abs(pts[1].y - 1) < 0.002
  );
}

export const CurvesSection: React.FC<CurvesSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const [channel, setChannel] = useState<CurveChannel>("master");
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const draggingPointsRef = useRef<CurvePoint[] | null>(null);

  const curves = useMemo(() => readCurvesFromClip(selectedClip), [selectedClip]);
  const points = curves[channel];
  const pathD = useMemo(() => buildSplinePath(points), [points]);

  const commitCurves = (nextCurves: CurvesData) => {
    const prevAdj = (selectedClip.adjustments ?? {}) as Record<string, unknown>;
    const allLinear =
      isLinearCurve(nextCurves.master) &&
      isLinearCurve(nextCurves.red) &&
      isLinearCurve(nextCurves.green) &&
      isLinearCurve(nextCurves.blue);
    const nextAdj = { ...prevAdj };
    if (allLinear) {
      delete nextAdj.curves;
    } else {
      nextAdj.curves = nextCurves;
    }
    handleUpdate("adjustments", nextAdj);
  };

  const commitChannelPoints = (nextPoints: CurvePoint[]) => {
    commitCurves({
      ...curves,
      [channel]: nextPoints,
    });
  };

  const pointerToNormalized = (clientX: number, clientY: number): CurvePoint => {
    const svg = svgRef.current;
    if (!svg) return { x: 0.5, y: 0.5 };
    const rect = svg.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const updatePointAtIndex = (idx: number, pos: CurvePoint) => {
    const base = draggingPointsRef.current ?? points;
    const next = base.map((p) => ({ ...p }));
    if (idx < 0 || idx >= next.length) return;
    if (idx === 0) {
      next[0] = { x: 0, y: pos.y };
    } else if (idx === next.length - 1) {
      next[idx] = { x: 1, y: pos.y };
    } else {
      const minX = next[idx - 1].x + 0.02;
      const maxX = next[idx + 1].x - 0.02;
      next[idx] = {
        x: Math.max(minX, Math.min(maxX, pos.x)),
        y: pos.y,
      };
    }
    draggingPointsRef.current = next;
    commitChannelPoints(next);
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.stopPropagation();

    const pos = pointerToNormalized(e.clientX, e.clientY);

    // Hit-test existing control points first
    const hitRadius = 0.075;
    let foundIdx = -1;
    let bestDist = hitRadius;
    for (let i = 0; i < points.length; i++) {
      const dx = points[i].x - pos.x;
      const dy = points[i].y - pos.y;
      const d = Math.hypot(dx, dy);
      if (d < bestDist) {
        bestDist = d;
        foundIdx = i;
      }
    }

    let nextIdx = foundIdx;
    let nextPoints = points.map((p) => ({ ...p }));

    if (nextIdx === -1) {
      // Insert new point sorted by X (clamped away from exact endpoints)
      const clampedX = Math.max(0.02, Math.min(0.98, pos.x));
      const newPoint: CurvePoint = { x: clampedX, y: pos.y };
      nextPoints.push(newPoint);
      nextPoints.sort((a, b) => a.x - b.x);
      nextIdx = nextPoints.findIndex((p) => p === newPoint);
    }

    draggingPointsRef.current = nextPoints;
    activePointerIdRef.current = e.pointerId;
    setDragIndex(nextIdx);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    commitChannelPoints(nextPoints);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIndex === null || activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    const pos = pointerToNormalized(e.clientX, e.clientY);
    updatePointAtIndex(dragIndex, pos);
  };

  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    activePointerIdRef.current = null;
    draggingPointsRef.current = null;
    setDragIndex(null);
  };

  const handlePointDoubleClick = (
    e: React.MouseEvent<SVGCircleElement>,
    idx: number,
  ) => {
    e.stopPropagation();
    if (idx === 0 || idx === points.length - 1) return;
    const next = points.filter((_, i) => i !== idx);
    commitChannelPoints(next);
  };

  const channelLabel = (ch: CurveChannel): string => {
    switch (ch) {
      case "master":
        return t("properties.curves.master");
      case "red":
        return t("properties.curves.red");
      case "green":
        return t("properties.curves.green");
      case "blue":
        return t("properties.curves.blue");
    }
  };

  const hasAnyCurve =
    !isLinearCurve(curves.master) ||
    !isLinearCurve(curves.red) ||
    !isLinearCurve(curves.green) ||
    !isLinearCurve(curves.blue);

  return (
    <div className="p-2 space-y-2.5 select-none">
      {/* Channel tabs */}
      <div className="flex items-center gap-1">
        {(["master", "red", "green", "blue"] as const).map((ch) => {
          const active = channel === ch;
          return (
            <button
              key={ch}
              type="button"
              onClick={() => setChannel(ch)}
              className={`flex-1 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                active
                  ? "bg-surface-elevated border-accent-primary text-text-primary font-semibold"
                  : "bg-transparent border-border-default text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              }`}
            >
              <span className="inline-flex items-center gap-1">
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: CHANNEL_COLORS[ch] }}
                />
                {channelLabel(ch)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Interactive SVG spline graph */}
      <div className="relative rounded-lg border border-border-default bg-black/40 p-2">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${SVG_SIZE} ${SVG_SIZE}`}
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onLostPointerCapture={endDrag}
          className={`w-full aspect-square touch-none select-none ${
            dragIndex !== null ? "cursor-grabbing" : "cursor-crosshair"
          }`}
        >
          {/* 4x4 grid */}
          {[0.25, 0.5, 0.75].map((tVal) => (
            <React.Fragment key={tVal}>
              <line
                x1={tVal * SVG_SIZE}
                y1={0}
                x2={tVal * SVG_SIZE}
                y2={SVG_SIZE}
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="1"
              />
              <line
                x1={0}
                y1={tVal * SVG_SIZE}
                x2={SVG_SIZE}
                y2={tVal * SVG_SIZE}
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="1"
              />
            </React.Fragment>
          ))}

          {/* Diagonal identity reference line */}
          <line
            x1={0}
            y1={SVG_SIZE}
            x2={SVG_SIZE}
            y2={0}
            stroke="rgba(255,255,255,0.18)"
            strokeWidth="1"
            strokeDasharray="4 4"
          />

          {/* Spline curve */}
          <path
            d={pathD}
            fill="none"
            stroke={CHANNEL_COLORS[channel]}
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Control points */}
          {points.map((pt, idx) => (
            <circle
              key={`${channel}-${idx}`}
              cx={pt.x * SVG_SIZE}
              cy={(1 - pt.y) * SVG_SIZE}
              r={dragIndex === idx ? 6 : 4.5}
              fill={dragIndex === idx ? CHANNEL_COLORS[channel] : "#0f172a"}
              stroke={CHANNEL_COLORS[channel]}
              strokeWidth="2"
              onDoubleClick={(e) => handlePointDoubleClick(e, idx)}
              className={dragIndex === idx ? "cursor-grabbing" : "cursor-grab"}
            />
          ))}
        </svg>
      </div>

      {/* Presets & Reset */}
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              commitChannelPoints([
                { x: 0, y: 0 },
                { x: 0.25, y: 0.18 },
                { x: 0.75, y: 0.82 },
                { x: 1, y: 1 },
              ])
            }
            className="px-2 py-0.5 text-[10px] rounded border border-border-default bg-surface-elevated text-text-secondary hover:text-text-primary cursor-pointer"
          >
            {t("properties.curves.presetSCurve")}
          </button>
          <button
            type="button"
            onClick={() =>
              commitChannelPoints([
                { x: 0, y: 0.1 },
                { x: 0.5, y: 0.5 },
                { x: 1, y: 0.94 },
              ])
            }
            className="px-2 py-0.5 text-[10px] rounded border border-border-default bg-surface-elevated text-text-secondary hover:text-text-primary cursor-pointer"
          >
            {t("properties.curves.presetMatte")}
          </button>
        </div>

        <button
          type="button"
          onClick={() =>
            hasAnyCurve
              ? commitCurves(DEFAULT_CURVES)
              : commitChannelPoints(DEFAULT_LINEAR.map((p) => ({ ...p })))
          }
          className="px-2 py-0.5 text-[10px] text-text-muted hover:text-text-primary cursor-pointer"
        >
          {t("properties.curves.reset")}
        </button>
      </div>

      <p className="text-[10px] text-text-muted leading-snug">
        {t("properties.curves.hint")}
      </p>
    </div>
  );
};
