import React, {
  useRef,
  useEffect,
  useState,
  useMemo,
  useCallback,
} from "react";
import { useProjectStore } from "@/store/projectStore";
import { useTimelineStore } from "@/store/timelineStore";
import {
  timeToPixel,
  pixelToTime,
  getTimelineCanvasDuration,
} from "@/lib/timeline/timelineViewport";
import { formatTimelineTimecode } from "@/lib/utils/timeFormatting";
import {
  formatTimelineRulerLabel,
  getTimelineRulerScale,
} from "@/lib/timeline/rulerScale";
import { timelineZoomTelemetry } from "@/lib/timeline/timelineZoomTelemetry";
import { TimelineCacheBar } from "./TimelineCacheBar";

import type { TimelineMarker } from "@/types";

interface TimelineRulerProps {
  pixelsPerSecond: number;
  scrollLeft: number;
  sequenceDuration?: number;
  startOffset?: number;
  /**
   * Visible viewport width in pixels (the scroll container's clientWidth, NOT the full
   * content/canvas width). When provided the ruler skips its internal ResizeObserver and
   * uses this value directly, preventing the ruler from trying to generate ticks for the
   * entire scrollable canvas at high zoom levels (CLY-BUG-RULER-CAP).
   */
  viewportWidthPx?: number;
}

/**
 *  timeline ruler with Timeline Marker support.
 *
 * Markers:
 *   - Press M to add at playhead
 *   - Double-click ruler to add at that position
 *   - Drag marker pin horizontally to reposition
 *   - Click pin to open popover (rename, recolor, delete)
 */

const MARKER_COLORS: { label: string; value: string; css: string }[] = [
  { label: "Purple", value: "purple", css: "#a855f7" },
  { label: "Blue", value: "blue", css: "#3b82f6" },
  { label: "Green", value: "green", css: "#22c55e" },
  { label: "Yellow", value: "yellow", css: "#eab308" },
  { label: "Red", value: "red", css: "#ef4444" },
];

function markerCss(color: string): string {
  return MARKER_COLORS.find((c) => c.value === color)?.css ?? "#a855f7";
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// ── Marker Pin ──────────────────────────────────────────────────────────

interface MarkerPinProps {
  marker: TimelineMarker;
  pixelsPerSecond: number;
  startOffset?: number;
  onSelect: (markerId: string) => void;
  onDragEnd: (markerId: string, newTime: number) => void;
  selected: boolean;
}

const MarkerPin: React.FC<MarkerPinProps> = ({
  marker,
  pixelsPerSecond,
  startOffset = 0,
  onSelect,
  onDragEnd,
  selected,
}) => {
  const color = markerCss(marker.color);
  const x = Math.round(marker.time * pixelsPerSecond) + startOffset;

  // Drag logic
  const dragging = useRef(false);
  const dragStartX = useRef(0);
  const dragStartTime = useRef(0);

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      dragging.current = true;
      dragStartX.current = e.clientX;
      dragStartTime.current = marker.time;

      const onMove = (ev: MouseEvent) => {
        if (!dragging.current) return;
        const dx = ev.clientX - dragStartX.current;
        const dt = pixelToTime(dx, pixelsPerSecond);
        const newTime = Math.max(0, dragStartTime.current + dt);
        const newX = `${Math.round(newTime * pixelsPerSecond)}px`;
        // Live visual update via CSS custom property and direct style assignment
        pin.current?.style.setProperty("--dx", newX);
        if (pin.current) {
          pin.current.style.left = newX;
        }
      };

      const onUp = (ev: MouseEvent) => {
        if (!dragging.current) return;
        dragging.current = false;
        pin.current?.style.removeProperty("--dx");
        const dx = ev.clientX - dragStartX.current;
        const dt = pixelToTime(dx, pixelsPerSecond);
        const newTime = Math.max(0, dragStartTime.current + dt);
        onDragEnd(marker.id, newTime);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [marker.id, marker.time, pixelsPerSecond, onDragEnd],
  );

  const pin = useRef<HTMLDivElement>(null);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      onSelect(marker.id);
    },
    [marker.id, onSelect],
  );

  return (
    <div
      ref={pin}
      onMouseDown={handleMouseDown}
      onClick={handleClick}
      title={marker.name}
      style={{
        position: "absolute",
        left: `var(--dx, ${x}px)`,
        top: 0,
        transform: "translateX(-50%)",
        cursor: "grab",
        zIndex: selected ? 20 : 10,
        userSelect: "none",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        pointerEvents: "auto",
      }}
    >
      {/* Diamond flag head */}
      <div
        style={{
          width: 10,
          height: 10,
          background: color,
          transform: "rotate(45deg)",
          borderRadius: 2,
          boxShadow: selected
            ? `0 0 0 2px white, 0 0 0 3px ${color}`
            : `0 1px 3px rgba(0,0,0,0.4)`,
          transition: "box-shadow 0.1s",
        }}
      />
      {/* Stem */}
      <div
        style={{
          width: 1.5,
          height: 14,
          background: color,
          opacity: 0.85,
        }}
      />
    </div>
  );
};

// ── Marker Popover ─────────────────────────────────────────────────────

interface MarkerPopoverProps {
  marker: TimelineMarker;
  x: number; // ruler-relative left px
  onClose: () => void;
  onUpdate: (updates: Partial<TimelineMarker>) => void;
  onDelete: () => void;
}

const MarkerPopover: React.FC<MarkerPopoverProps> = ({
  marker,
  x,
  onClose,
  onUpdate,
  onDelete,
}) => {
  const [name, setName] = useState(marker.name);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Click-outside to close
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (
        popoverRef.current &&
        !popoverRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [onClose]);

  const commitName = () => {
    if (name.trim() && name.trim() !== marker.name) {
      onUpdate({ name: name.trim() });
    }
  };

  // Keep popover from overflowing the right edge — clamp to 220px card width
  const CARD_W = 220;
  const adjustedX = Math.max(
    0,
    Math.min(x - CARD_W / 2, (window.innerWidth || 1200) - CARD_W - 8),
  );

  return (
    <div
      ref={popoverRef}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: "absolute",
        top: 28,
        left: adjustedX,
        width: CARD_W,
        zIndex: 50,
        background: "var(--clypra-surface-panel)",
        border:
          "1px solid color-mix(in srgb, var(--clypra-text-primary) 12%, transparent)",
        borderRadius: 8,
        boxShadow: "var(--elev-shadow)",
        padding: "10px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        pointerEvents: "auto",
      }}
    >
      {/* Time label */}
      <div
        style={{
          fontSize: 10,
          color: "rgba(255,255,255,0.4)",
          fontVariantNumeric: "tabular-nums",
          letterSpacing: "0.04em",
        }}
      >
        {formatTime(marker.time)}
      </div>

      {/* Name input */}
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commitName();
            onClose();
          }
          if (e.key === "Escape") onClose();
          e.stopPropagation();
        }}
        placeholder="Marker name…"
        style={{
          background: "rgba(255,255,255,0.07)",
          border: "1px solid rgba(255,255,255,0.14)",
          borderRadius: 5,
          color: "#fff",
          fontSize: 12,
          padding: "4px 7px",
          outline: "none",
          width: "100%",
          boxSizing: "border-box",
        }}
      />

      {/* Color palette */}
      <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
        {MARKER_COLORS.map((c) => (
          <button
            key={c.value}
            onClick={() => onUpdate({ color: c.value })}
            title={c.label}
            style={{
              width: 16,
              height: 16,
              borderRadius: "50%",
              background: c.css,
              border:
                marker.color === c.value
                  ? "2px solid #fff"
                  : "2px solid transparent",
              cursor: "pointer",
              flexShrink: 0,
              transition: "transform 0.1s",
              transform: marker.color === c.value ? "scale(1.2)" : "scale(1)",
            }}
          />
        ))}
        <div style={{ flex: 1 }} />
        {/* Delete */}
        <button
          onClick={onDelete}
          title="Delete marker"
          style={{
            background: "rgba(239,68,68,0.15)",
            border: "1px solid rgba(239,68,68,0.35)",
            color: "#ef4444",
            borderRadius: 4,
            fontSize: 10,
            padding: "2px 7px",
            cursor: "pointer",
            fontWeight: 600,
          }}
        >
          Delete
        </button>
      </div>
    </div>
  );
};

// ── Main component ──────────────────────────────────────────────────────

export const TimelineRuler: React.FC<TimelineRulerProps> = ({
  pixelsPerSecond,
  scrollLeft,
  sequenceDuration,
  startOffset = 0,
  viewportWidthPx,
}) => {
  // PERF (8-G / Rank 3): TimelineRuler only needs frameRate, which changes rarely
  // (only on project settings change). Using useProjectStore avoids subscribing to
  // the clock's 10fps throttled updates, which caused the ruler to re-render on
  // every playback tick even though its content doesn't change with time.
  const frameRate = useProjectStore((s) => s.project?.frameRate ?? 30);
  const containerRef = useRef<HTMLDivElement>(null);
  // Internal measurement is only used when the parent does not supply viewportWidthPx.
  // When the parent supplies it (Timeline does via the store) the ResizeObserver is
  // skipped, avoiding the bug where el.clientWidth equals the full content width
  // (canvasDuration * pps + startOffset) rather than the visible scroll-container
  // width, which caused the ruler to generate O(canvasDuration * fps) ticks instead
  // of O(viewport / pps) ticks, hitting the 2500-step safety cap at high zoom
  // (CLY-BUG-RULER-CAP).
  const [internalViewportWidth, setInternalViewportWidth] = useState(1200);
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);

  const { markers, addMarker, removeMarker, updateMarker } = useTimelineStore();

  useEffect(() => {
    // Skip the ResizeObserver entirely when the parent controls viewport width.
    if (viewportWidthPx !== undefined) return;
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setInternalViewportWidth(el.clientWidth || 1200);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewportWidthPx]);

  const rulerScale = useMemo(
    () => getTimelineRulerScale(pixelsPerSecond, frameRate),
    [pixelsPerSecond, frameRate],
  );

  const formatLabel = useCallback(
    (seconds: number): string =>
      formatTimelineRulerLabel(
        seconds,
        frameRate,
        rulerScale.labelMode,
        formatTimelineTimecode,
      ),
    [frameRate, rulerScale.labelMode],
  );

  // ── Memoized tick generation ─────────────────────────────────────────────
  const ticks = useMemo(() => {
    const validPPS =
      typeof pixelsPerSecond === "number" &&
      !isNaN(pixelsPerSecond) &&
      pixelsPerSecond > 0
        ? pixelsPerSecond
        : 50;
    const validScrollLeft =
      typeof scrollLeft === "number" && !isNaN(scrollLeft) ? scrollLeft : 0;
    // Ticks begin at startOffset pixels from the ruler's left edge, so we
    // subtract startOffset from scrollLeft to get the time-domain origin.
    const contentScrollLeft = Math.max(0, validScrollLeft - startOffset);
    // Use the parent-supplied visible viewport width when available (preferred).
    // Fall back to the internal ResizeObserver measurement only when the prop is
    // absent. This prevents the fallback from accidentally measuring the full
    // content canvas width, which would cause O(timeline_duration * fps) tick
    // generation and hit the 2500-step safety cap at high zoom (CLY-BUG-RULER-CAP).
    const resolvedViewportWidth = viewportWidthPx ?? internalViewportWidth;
    const validViewportWidth =
      typeof resolvedViewportWidth === "number" &&
      !isNaN(resolvedViewportWidth) &&
      resolvedViewportWidth > 0
        ? resolvedViewportWidth
        : 1200;

    const isTelemetryActive = timelineZoomTelemetry.isEnabled();
    const t0 = isTelemetryActive ? performance.now() : 0;
    const {
      majorIntervalSeconds: majorInterval,
      minorIntervalSeconds: minorInterval,
      labelMode,
    } = getTimelineRulerScale(validPPS, frameRate);

    const padPx = 60;
    const canvasDuration = getTimelineCanvasDuration(sequenceDuration ?? 0);
    const startTime = Math.max(0, (contentScrollLeft - padPx) / validPPS);
    const rawEndTime =
      (contentScrollLeft + validViewportWidth + padPx) / validPPS;
    const endTime = Math.min(canvasDuration, rawEndTime);

    const result: { time: number; isMajor: boolean; x: number }[] = [];
    const divisions = Math.max(1, Math.round(majorInterval / minorInterval));
    const startStep = Math.max(0, Math.floor(startTime / minorInterval));
    const endStep = Math.ceil(endTime / minorInterval);
    const hitCap = endStep > startStep + 2500;

    if (
      minorInterval > 0 &&
      !isNaN(minorInterval) &&
      isFinite(startTime) &&
      isFinite(endTime)
    ) {
      const maxSteps = Math.min(endStep, startStep + 2500);
      const isFrameMode = labelMode === "frames";
      const minorFrames = isFrameMode
        ? Math.max(1, Math.round(minorInterval * frameRate))
        : 0;

      for (let step = startStep; step <= maxSteps; step++) {
        const time = isFrameMode
          ? (step * minorFrames) / frameRate
          : step * minorInterval;
        const x = isFrameMode
          ? Math.round((step * minorFrames * validPPS) / frameRate) +
            startOffset
          : timeToPixel(time, validPPS) + startOffset;
        const isMajor = step % divisions === 0;
        result.push({ time, isMajor, x });
      }
    }

    if (isTelemetryActive) {
      const renderMs = performance.now() - t0;
      timelineZoomTelemetry.recordRulerRender(
        result.length,
        renderMs,
        hitCap,
        labelMode,
        majorInterval,
      );
    }

    return result;
  }, [
    pixelsPerSecond,
    scrollLeft,
    viewportWidthPx,
    internalViewportWidth,
    sequenceDuration,
    startOffset,
    frameRate,
  ]);

  // ── Double-click ruler to add marker ────────────────────────────────────
  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const clickX = e.clientX - rect.left - startOffset;
      const time = Math.max(0, pixelToTime(clickX, pixelsPerSecond));
      addMarker(time);
    },
    [pixelsPerSecond, addMarker, startOffset],
  );

  // ── Close popover when clicking background ────────────────────────────────
  const handleBackgroundClick = useCallback(() => {
    setSelectedMarkerId(null);
  }, []);

  const selectedMarker = markers.find((m) => m.id === selectedMarkerId);

  return (
    <div
      ref={containerRef}
      data-timeline-ruler="true"
      className="relative select-none overflow-visible"
      style={{
        height: 24,
        background: "var(--color-timeline-ruler-bg)",
        zIndex: 5,
      }}
      onDoubleClick={handleDoubleClick}
      onClick={handleBackgroundClick}
    >
      {/* ── Cache / heavy-section status strip ── */}
      <TimelineCacheBar
        pixelsPerSecond={pixelsPerSecond}
        scrollLeft={scrollLeft}
        startOffset={startOffset}
        viewportWidthPx={viewportWidthPx ?? internalViewportWidth}
      />

      {/* ── Tick marks ── */}
      {ticks.map(({ time, isMajor, x }) => {
        return (
          <div
            key={time}
            style={{
              position: "absolute",
              left: x,
              top: 0,
              pointerEvents: "none",
            }}
          >
            <div
              style={{
                width: 1,
                height: isMajor ? 6 : 4,
                backgroundColor: isMajor
                  ? "var(--color-timeline-ruler-tick-major)"
                  : "var(--color-timeline-ruler-tick-minor)",
              }}
            />
            {isMajor && (
              <span
                style={{
                  position: "absolute",
                  //  ruler labels sit beside the major tick so
                  // the timecode never hides beneath a playhead/tick stem.
                  top: 1,
                  left: 6,
                  transform: "none",
                  fontSize: 9,
                  lineHeight: 1,
                  color: "var(--color-timeline-ruler-text)",
                  whiteSpace: "nowrap",
                  pointerEvents: "none",
                  userSelect: "none",
                  fontFamily: "system-ui, -apple-system, sans-serif",
                  fontVariantNumeric: "tabular-nums",
                  letterSpacing: "0.02em",
                }}
              >
                {formatLabel(time)}
              </span>
            )}
          </div>
        );
      })}

      {/* ── Marker pins ── */}
      {markers.map((marker) => (
        <MarkerPin
          key={marker.id}
          marker={marker}
          pixelsPerSecond={pixelsPerSecond}
          startOffset={startOffset}
          selected={selectedMarkerId === marker.id}
          onSelect={(id) =>
            setSelectedMarkerId((prev) => (prev === id ? null : id))
          }
          onDragEnd={(id, newTime) => updateMarker(id, { time: newTime })}
        />
      ))}

      {/* ── Marker popover ── */}
      {selectedMarker && (
        <MarkerPopover
          key={selectedMarker.id}
          marker={selectedMarker}
          x={timeToPixel(selectedMarker.time, pixelsPerSecond) + startOffset}
          onClose={() => setSelectedMarkerId(null)}
          onUpdate={(updates) => updateMarker(selectedMarker.id, updates)}
          onDelete={() => {
            removeMarker(selectedMarker.id);
            setSelectedMarkerId(null);
          }}
        />
      )}
    </div>
  );
};
