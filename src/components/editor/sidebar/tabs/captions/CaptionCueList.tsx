import React, { useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { perfLogService } from "@/services/perfLogService";
import { Sparkles } from "lucide-react";
import { PlayIcon, TrashIcon } from "@/components/ui/icons";
import { ticksToSeconds } from "@/types/captions";
import { checkSafeZoneCompliance } from "@/lib/captions/safeZone";
import { formatSrtTimestamp } from "@/lib/captions/exportSidecar";
import type { CaptionCue } from "@/types/captions";
import type { CaptionCueCardProps, CaptionCueListProps } from "./types";

// ─── CaptionCueCard ───────────────────────────────────────────────────────────

/**
 * A single editable caption cue card. Internal to CaptionCueList — not
 * exported because it has no reuse outside this list.
 */
const CaptionCueCard: React.FC<CaptionCueCardProps> = ({
  cue,
  index,
  canvasWidth,
  canvasHeight,
  onTextChange,
  onDelete,
  onSeek,
}) => {
  const startSec = ticksToSeconds(cue.startTicks);

  // Safe-zone check for broadcast title-safety
  const estimatedWidth = Math.min(1536, cue.text.length * 18);
  const compliance = checkSafeZoneCompliance(
    {
      x: (canvasWidth - estimatedWidth) / 2,
      y: canvasHeight * 0.82,
      width: estimatedWidth,
      height: 60,
    },
    canvasWidth,
    canvasHeight,
  );

  return (
    <div
      className={`group flex flex-col gap-1.5 p-2 rounded-xl border transition-all ${
        !compliance.isTitleSafe
          ? "bg-status-warning/5 border-status-warning/30"
          : "bg-surface-raised/70 border-border-default hover:border-border-default"
      }`}
    >
      {/* Cue header row */}
      <div className="flex items-center gap-2 text-[10px] text-text-muted">
        <span className="w-4 h-4 flex items-center justify-center rounded bg-accent-primary/15 text-accent-primary font-bold text-[9px]">
          {index + 1}
        </span>

        {/* Seek to cue start */}
        <button
          onClick={() => onSeek(startSec)}
          className="flex items-center gap-1 font-mono hover:text-accent transition-colors cursor-pointer"
          title="Seek playhead to cue"
        >
          <PlayIcon className="w-2.5 h-2.5 fill-current" />
          {formatSrtTimestamp(cue.startTicks)}
        </button>
        <span className="text-text-muted/40">→</span>
        <span className="font-mono">{formatSrtTimestamp(cue.endTicks)}</span>

        <span className="flex-1" />

        {!compliance.isTitleSafe && (
          <span className="text-[8px] font-bold text-status-warning bg-status-warning/10 px-1 py-0.5 rounded border border-status-warning/20">
            Safe Zone
          </span>
        )}

        <button
          onClick={() => onDelete(cue.id)}
          className="opacity-0 group-hover:opacity-100 text-text-muted hover:text-destructive transition-opacity"
          title="Delete cue"
        >
          <TrashIcon className="w-3 h-3" />
        </button>
      </div>

      {/* Inline text editor */}
      <textarea
        value={cue.text}
        onChange={(e) => onTextChange(cue, e.target.value)}
        className="w-full min-h-10 p-1.5 bg-background/50 border border-border-default rounded-md text-xs text-text-primary resize-none outline-none transition-colors"
        placeholder="Subtitle text…"
      />
    </div>
  );
};

// ─── CaptionCueList ───────────────────────────────────────────────────────────

/**
 * Section E — Scrollable caption cue list with inline editing.
 *
 * Renders the cue count badge, an empty state, and the full list of
 * CaptionCueCard items.
 */
const ESTIMATED_CUE_HEIGHT = 116;
const CUE_OVERSCAN = 5;

export const CaptionCueList: React.FC<CaptionCueListProps> = ({
  cues,
  canvasWidth,
  canvasHeight,
  onCueTextChange,
  onCueDelete,
  onSeek,
}) => {
  const renderStartMs = performance.now();
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: cues.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => ESTIMATED_CUE_HEIGHT,
    overscan: CUE_OVERSCAN,
  });

  const virtualItems = virtualizer.getVirtualItems();

  useEffect(() => {
    const renderDurationMs = performance.now() - renderStartMs;
    if (cues.length > 0 && (renderDurationMs > 8 || cues.length >= 100)) {
      perfLogService.enqueue({
        kind: "frontend-rollup",
        sessionId: perfLogService.getSessionId() ?? "unknown",
        timestampEpochMs: Date.now(),
        payload: {
          event: "caption_cue_list_render",
          totalCues: cues.length,
          mountedCues: virtualItems.length,
          renderDurationMs: Number(renderDurationMs.toFixed(2)),
        },
      });
    }
  });

  return (
    <div className="flex-1 flex flex-col min-h-0 border-t border-border/50">
      {/* Section header */}
      <div className="flex items-center justify-between px-3 py-2 shrink-0">
        <h4 className="text-[10px] font-semibold uppercase tracking-widest text-text-muted/70">
          Caption Cues · edit, reorder and restyle
        </h4>
        <span className="text-[10px] font-semibold tabular-nums text-text-muted bg-surface-raised px-1.5 py-0.5 rounded-full border border-border-default">
          {cues.length} cues
        </span>
      </div>

      {/* Scrollable list */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto scrollbar-thin px-3 pb-3"
      >
        {cues.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 px-4 rounded-xl border border-dashed border-border/40 text-center">
            <Sparkles className="w-6 h-6 text-accent/60" />
            <p className="text-xs font-semibold text-text-primary">
              No captions on timeline
            </p>
            <p className="text-[10px] text-text-muted max-w-45">
              Click Auto-Generate or Import to create your subtitle track.
            </p>
          </div>
        ) : (
          <div
            style={{
              height: virtualizer.getTotalSize(),
              width: "100%",
              position: "relative",
            }}
          >
            {virtualItems.map((virtualRow) => {
              const cue = cues[virtualRow.index];
              if (!cue) return null;
              return (
                <div
                  key={cue.id}
                  data-index={virtualRow.index}
                  ref={virtualizer.measureElement}
                  className="pb-2"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  <CaptionCueCard
                    cue={cue}
                    index={virtualRow.index}
                    canvasWidth={canvasWidth}
                    canvasHeight={canvasHeight}
                    onTextChange={onCueTextChange}
                    onDelete={onCueDelete}
                    onSeek={onSeek}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
