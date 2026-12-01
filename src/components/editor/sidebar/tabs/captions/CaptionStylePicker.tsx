import React from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { resolveCaptionPreview } from "@/features/subtitles/captionStyles";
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
    </div>
  );
};
