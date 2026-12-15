import React, { useRef, useCallback, useEffect } from "react";
import { GripVertical } from "lucide-react";
import { useUIStore } from "@/store/uiStore";
import { useI18n } from "@/i18n/I18nProvider";

interface CompareWipeOverlayProps {
  displayWidth: number;
  displayHeight: number;
}

/**
 * Preview-only Before/After Compare Wipe Overlay (Release 7).
 *
 * Renders a draggable vertical split-screen divider over the Program Monitor
 * without mutating timeline/project state or affecting export.
 */
export const CompareWipeOverlay: React.FC<CompareWipeOverlayProps> = ({
  displayWidth,
  displayHeight,
}) => {
  const { t } = useI18n();
  const compareWipePosition = useUIStore((s) => s.compareWipePosition);
  const setCompareWipePosition = useUIStore((s) => s.setCompareWipePosition);
  const registerOverlay = useUIStore((s) => s.registerOverlay);
  const unregisterOverlay = useUIStore((s) => s.unregisterOverlay);
  const containerRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    registerOverlay("compare-wipe");
    return () => {
      unregisterOverlay("compare-wipe");
    };
  }, [registerOverlay, unregisterOverlay]);

  const updatePositionFromClientX = useCallback(
    (clientX: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const ratio = (clientX - rect.left) / rect.width;
      setCompareWipePosition(ratio);
    },
    [setCompareWipePosition],
  );

  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      e.preventDefault();
      updatePositionFromClientX(e.clientX);
    };

    const handleWindowPointerUp = () => {
      draggingRef.current = false;
    };

    window.addEventListener("pointermove", handleWindowPointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handleWindowPointerUp);
    window.addEventListener("pointercancel", handleWindowPointerUp);
    return () => {
      window.removeEventListener("pointermove", handleWindowPointerMove);
      window.removeEventListener("pointerup", handleWindowPointerUp);
      window.removeEventListener("pointercancel", handleWindowPointerUp);
    };
  }, [updatePositionFromClientX]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Window listeners remain active as fallback
    }
    updatePositionFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    updatePositionFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    e.stopPropagation();
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture was already released
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setCompareWipePosition(compareWipePosition - step);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setCompareWipePosition(compareWipePosition + step);
    }
  };

  const leftPct = `${(compareWipePosition * 100).toFixed(2)}%`;

  return (
    <div
      ref={containerRef}
      data-testid="compare-wipe-overlay"
      className="absolute inset-0 z-40 pointer-events-none select-none"
      style={{ width: displayWidth, height: displayHeight }}
    >
      {/* Before / After corner labels */}
      <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/65 backdrop-blur-xs border border-white/15 text-[10px] font-semibold uppercase tracking-wider text-white/90">
        {t("preview.compareWipe.before")}
      </div>
      <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-black/65 backdrop-blur-xs border border-white/15 text-[10px] font-semibold uppercase tracking-wider text-white/90">
        {t("preview.compareWipe.after")}
      </div>

      {/* Draggable vertical wipe handle */}
      <div
        role="slider"
        tabIndex={0}
        data-testid="compare-wipe-handle"
        data-transform-overlay="true"
        aria-label={t("preview.compareWipe.sliderLabel")}
        aria-valuemin={5}
        aria-valuemax={95}
        aria-valuenow={Math.round(compareWipePosition * 100)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
        style={{ left: leftPct, touchAction: "none" }}
        className="absolute top-0 bottom-0 -translate-x-1/2 w-6 flex items-center justify-center pointer-events-auto cursor-ew-resize group focus:outline-none"
      >
        <div className="w-0.5 h-full bg-white/85 shadow-[0_0_6px_rgba(0,0,0,0.85)] group-focus-visible:bg-accent" />
        <div className="absolute w-6 h-8 rounded-full bg-surface-floating/95 border border-white/30 shadow-lg flex items-center justify-center text-white group-hover:scale-105 group-focus-visible:ring-2 group-focus-visible:ring-accent transition-transform">
          <GripVertical className="w-3.5 h-3.5" />
        </div>
      </div>
    </div>
  );
};
