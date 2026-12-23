/**
 * TextFinishingSection.tsx
 *
 * Release 8k: Text finishing controls inside the Text > Cinematic sub-tab
 * (Reveal Wipe, Animated Letter Spacing, and Draw-On Underline).
 */

import React, { useState, useCallback } from "react";
import { RotateCcw } from "lucide-react";
import type { TextClip, TextFinishingConfig } from "@/types";
import {
  isTextBehindSubjectEnabled,
  setTextBehindSubjectEnabled,
} from "@/core/render/subjectMatteLayering";
import { planSoundHitsForTimeline } from "@/lib/audio/soundHits";
import { useTimelineStore } from "@/store/timelineStore";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

interface TextFinishingSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
}

export const TextFinishingSection: React.FC<TextFinishingSectionProps> = ({
  textClip,
  handleUpdate,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const [soundHitSummary, setSoundHitSummary] = useState<string | null>(null);
  const finishing = textClip.textFinishing;
  const behindSubject = Boolean((textClip as any).behindSubject);

  const handleToggleBehindSubject = useCallback(() => {
    const next = !behindSubject;
    if (next && !isTextBehindSubjectEnabled()) {
      setTextBehindSubjectEnabled(true);
    }
    handleUpdate("behindSubject", next);
  }, [behindSubject, handleUpdate]);

  const handlePlanSoundHits = useCallback(() => {
    const clips = useTimelineStore.getState().clips;
    const planned = planSoundHitsForTimeline(clips, { kind: "whoosh" });
    const ducked = planned.filter((p) => p.duckedUnderSpeech).length;
    setSoundHitSummary(
      planned.length > 0
        ? `Planned ${planned.length} whoosh hit${planned.length === 1 ? "" : "s"} (${ducked} ducked under speech).`
        : "Add text or video cuts to plan sound hits.",
    );
  }, []);

  const updateFinishing = useCallback(
    (patch: Partial<TextFinishingConfig>) => {
      const next: TextFinishingConfig = { ...(finishing || {}), ...patch };
      if (
        !next.revealWipe &&
        !next.animatedTracking &&
        !next.underlineDrawOn?.enabled
      ) {
        handleUpdate("textFinishing", undefined);
      } else {
        handleUpdate("textFinishing", next);
      }
    },
    [finishing, handleUpdate],
  );

  const hasAny = Boolean(
    finishing?.revealWipe ||
      finishing?.animatedTracking ||
      finishing?.underlineDrawOn?.enabled,
  );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setIsExpanded((v) => !v)}
          className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
        >
          <span>Text Finishing</span>
          <span className="text-[10px] text-text-muted">
            {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
          </span>
        </button>

        {hasAny && (
          <button
            type="button"
            onClick={() => handleUpdate("textFinishing", undefined)}
            title="Reset Text Finishing"
            className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isExpanded && (
        <div className="space-y-2">
          {/* Reveal Wipe */}
          <div className="space-y-1">
            <span className="text-[11px] text-text-secondary block">
              Reveal Wipe
            </span>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: "left-to-right", label: "Left → Right" },
                  { id: "right-to-left", label: "Right → Left" },
                  { id: "bottom-up", label: "Bottom → Up" },
                ] as const
              ).map((dir) => {
                const active = finishing?.revealWipe?.direction === dir.id;
                return (
                  <button
                    key={dir.id}
                    type="button"
                    onClick={() =>
                      updateFinishing({
                        revealWipe: active
                          ? undefined
                          : { direction: dir.id, duration: 0.6 },
                      })
                    }
                    className={`px-1.5 py-1 text-[10px] rounded border transition-colors cursor-pointer ${
                      active
                        ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                        : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    {dir.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Animated Tracking & Draw-On Underline */}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() =>
                updateFinishing({
                  animatedTracking: finishing?.animatedTracking
                    ? undefined
                    : { from: 10, to: 0, duration: 0.7 },
                })
              }
              className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                finishing?.animatedTracking
                  ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                  : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
              }`}
            >
              Animate Tracking
            </button>
            <button
              type="button"
              onClick={() =>
                updateFinishing({
                  underlineDrawOn: finishing?.underlineDrawOn?.enabled
                    ? undefined
                    : { enabled: true, duration: 0.6 },
                })
              }
              className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                finishing?.underlineDrawOn?.enabled
                  ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold"
                  : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
              }`}
            >
              Draw Underline
            </button>
          </div>

          {/* 8e: Text Behind Subject (feature-flagged, falls back to in-front) */}
          <label className="flex items-center justify-between text-[11px] text-text-secondary pt-1 cursor-pointer">
            <span>Behind Subject (.clymatte)</span>
            <input
              type="checkbox"
              checked={behindSubject}
              onChange={handleToggleBehindSubject}
              className="w-3.5 h-3.5 accent-cyan-400 cursor-pointer"
            />
          </label>

          {/* 8h: Auto Sound Hits */}
          <div className="space-y-1 pt-1">
            <button
              type="button"
              onClick={handlePlanSoundHits}
              className="w-full px-2 py-1 text-[11px] font-medium rounded border bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary hover:border-cyan-400/60 transition-colors cursor-pointer"
            >
              Auto Sound Hits (Whoosh)
            </button>
            {soundHitSummary && (
              <p className="text-[10px] text-text-muted">{soundHitSummary}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
