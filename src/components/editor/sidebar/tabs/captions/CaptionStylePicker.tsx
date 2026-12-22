import React, { useState, useCallback } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { resolveCaptionPreview } from "@/features/subtitles/captionStyles";
import {
  KINETIC_CAPTION_PACK,
  applyReduceMotionToCaptionStyle,
  type KineticCaptionStyle,
} from "@/features/subtitles/kineticCaptions";
import { useTimelineStore } from "@/store/timelineStore";
import { useHistoryStore } from "@/store/historyStore";
import { UpdateClipCommand } from "@/core/history/commands/UpdateClipCommand";
import type { TextClip } from "@/types";
import type { CaptionStylePickerProps } from "./types";

/**
 * Section A — API catalog style picker and apply-scope toggle.
 *
 * Shows the grid of published caption styles loaded from the Clypra catalog.
 * There are intentionally no bundled fallbacks: an empty catalog is an honest
 * empty state.
 */
export const CaptionStylePicker: React.FC<CaptionStylePickerProps> = ({
  templates,
  catalogStatus,
  catalogError,
  selectedTemplateId,
  isApplyingTemplate,
  onApplyTemplate,
  onRefresh,
}) => {
  const isLoading = catalogStatus === "loading";
  const [reduceMotion, setReduceMotion] = useState(false);
  const [selectedKineticId, setSelectedKineticId] = useState<string | null>(null);

  const handleApplyKinetic = useCallback(
    (style: KineticCaptionStyle) => {
      const effective = applyReduceMotionToCaptionStyle(style, reduceMotion);
      setSelectedKineticId(style.id);
      const captionClips = useTimelineStore
        .getState()
        .clips.filter(
          (c): c is TextClip =>
            c.kind === "text" && (c as TextClip).textRole === "caption",
        );
      for (const clip of captionClips) {
        useHistoryStore.getState().execute(
          new UpdateClipCommand(
            clip.id,
            {
              fontFamily: clip.fontFamily,
              wordTiming: clip.wordTiming,
            } as Partial<TextClip>,
            {
              fontFamily: effective.fontFamily,
              wordTiming: { ...effective.wordTiming, enabled: true },
            } as Partial<TextClip>,
          ),
        );
      }
    },
    [reduceMotion],
  );

  return (
    <div className="space-y-1.5 p-2 rounded-md bg-surface-raised/40 border border-border-subtle">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-text-muted/70">
            Style
          </span>
          {catalogStatus === "stale" && (
            <span className="text-[9px] text-status-warning">
              Offline cache
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onRefresh(true)}
          disabled={isLoading}
          className="flex items-center gap-1 text-[10px] text-text-muted hover:text-accent disabled:opacity-50 cursor-pointer"
          title="Refresh styles from the published caption catalog"
        >
          <RefreshCw className={`w-3 h-3 ${isLoading ? "animate-spin" : ""}`} />{" "}
          Refresh
        </button>
      </div>

      {/* Loading */}
      {isLoading && (
        <div className="flex items-center gap-2 py-5 justify-center text-xs text-text-muted">
          <RefreshCw className="w-4 h-4 text-accent animate-spin" /> Loading
          published styles…
        </div>
      )}

      {/* Error */}
      {!isLoading && catalogError && (
        <div className="flex items-start gap-2 p-2 rounded-lg bg-status-warning/8 border border-status-warning/20 text-[11px] text-status-warning">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>
            {catalogStatus === "offline"
              ? "You are offline. Built-in caption styles remain available; published styles will appear after refresh."
              : `${catalogError}. Built-in styles remain available while you reconnect and refresh.`}
          </span>
        </div>
      )}

      {/* Empty */}
      {!isLoading && !catalogError && templates.length === 0 && (
        <div className="py-5 text-center rounded-lg border border-dashed border-border-default text-xs text-text-muted">
          No published caption styles are available yet.
        </div>
      )}

      {/* Template grid */}
      {!isLoading && templates.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {templates.map((template) => {
            const preview = resolveCaptionPreview(template);
            const selected = selectedTemplateId === template.id;
            return (
              <button
                key={template.id}
                type="button"
                onClick={() => onApplyTemplate(template)}
                disabled={isApplyingTemplate}
                className={`relative min-h-14.5 cursor-pointer rounded-md border p-1 px-2 text-left transition-all ${
                  selected
                    ? "border-accent-primary bg-accent-primary/10"
                    : "border-border-default hover:border-accent/50"
                }`}
              >
                <span
                  className="mb-1 inline-flex max-w-full items-center rounded px-1.5 py-0.5 text-[10px] font-bold"
                  style={{
                    color: preview.textColor,
                    backgroundColor: preview.bgColor || "transparent",
                    border: preview.strokeColor
                      ? `1px solid ${preview.strokeColor}`
                      : undefined,
                    fontWeight: preview.fontWeight || 700,
                  }}
                >
                  {template.previewText}
                </span>
                <span className="block truncate text-[10px] font-semibold text-text-primary">
                  {template.name}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Release 12k/12l: Kinetic Captions Pack + Reduce Motion */}
      <div className="pt-2 border-t border-border-subtle space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-text-muted/70">
            Kinetic Captions (12)
          </span>
          <label className="flex items-center gap-1 text-[10px] text-text-muted cursor-pointer">
            <input
              type="checkbox"
              checked={reduceMotion}
              onChange={(e) => setReduceMotion(e.target.checked)}
              className="w-3 h-3 accent-cyan-400 cursor-pointer"
            />
            <span>Reduce motion</span>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1">
          {KINETIC_CAPTION_PACK.map((style) => {
            const active = selectedKineticId === style.id;
            return (
              <button
                key={style.id}
                type="button"
                onClick={() => handleApplyKinetic(style)}
                title={`${style.inMotion} → ${style.activeWordMotion} → ${style.outMotion}`}
                className={`px-2 py-1 rounded border text-left transition-colors cursor-pointer ${
                  active
                    ? "border-cyan-400 bg-cyan-500/15 text-white"
                    : "border-border-default bg-surface-elevated/60 text-text-secondary hover:text-text-primary hover:border-cyan-400/50"
                }`}
              >
                <span className="block truncate text-[10px] font-semibold">
                  {style.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
