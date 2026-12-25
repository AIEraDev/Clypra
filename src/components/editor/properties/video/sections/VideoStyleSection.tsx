/**
 * VideoStyleSection.tsx
 *
 * Root section for video-clip property editing when Video tab is active.
 *
 * Responsibilities:
 * - Sub-tab switcher (Basic / Remove BG / Mask / Retouch)
 * - Organize video editing features by category
 * - Match TextStyleSection's design pattern
 */

import React, { useState } from "react";
import type { Clip } from "@/types";
import { useI18n } from "@/i18n";
import { VideoBasicTab } from "../tabs/VideoBasicTab";
import { VideoRemoveBgTab } from "../tabs/VideoRemoveBgTab";
import { VideoCinematicZoomSection } from "./VideoCinematicZoomSection";
import { ClipMaskSection } from "../../shared/ClipMaskSection";
import { RetouchSection } from "../../shared/RetouchSection";

interface VideoStyleSectionProps {
  selectedClip: Clip;
  isVisualClip: boolean;
  canvasWidth: number;
  canvasHeight: number;
  handleUpdate: (key: string, value: any) => void;
  handleUpdateMultiple: (fields: Record<string, any>) => void;
  handleApplyFit: (fitMode: any) => void;
}

export const VideoStyleSection: React.FC<VideoStyleSectionProps> = ({
  selectedClip,
  isVisualClip,
  canvasWidth,
  canvasHeight,
  handleUpdate,
  handleUpdateMultiple,
  handleApplyFit,
}) => {
  const { t } = useI18n();
  const [videoSubTab, setVideoSubTab] = useState<
    "basic" | "motion" | "removebg" | "mask" | "retouch"
  >("basic");

  return (
    <div className="space-y-1.5 select-none text-text-primary relative p-2 pt-0">
      {/* Sticky header: sub-tab switcher */}
      <div className="bg-surface-panel pt-2 sticky top-0 z-10 space-y-1.5">
        <div className="bg-surface-elevated p-0.5 rounded-md flex gap-1 border border-border-default">
          {(["basic", "motion", "removebg", "mask", "retouch"] as const).map((tab) => {
            const isLocked = false;
            const labels = {
              basic: t("properties.subtabs.basic"),
              motion: t("properties.subtabs.motion"),
              removebg: t("properties.subtabs.removeBg"),
              mask: t("properties.subtabs.mask"),
              retouch: t("properties.subtabs.retouch"),
            };

            return (
              <button
                key={tab}
                type="button"
                onClick={() => !isLocked && setVideoSubTab(tab)}
                disabled={isLocked}
                title={isLocked ? t("common.comingSoon") : undefined}
                className={`flex-1 py-0.5 text-xs rounded-sm transition-all text-center flex items-center justify-center gap-1 ${
                  isLocked
                    ? "text-text-muted/50 cursor-not-allowed"
                    : videoSubTab === tab
                      ? "bg-accent-primary text-white shadow-sm font-semibold cursor-pointer"
                      : "text-text-secondary hover:text-text-primary hover:bg-surface-hover cursor-pointer"
                }`}
              >
                {labels[tab]}
                {isLocked && (
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="w-2.5 h-2.5 shrink-0"
                  >
                    <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Basic tab: Transform, Adjustments, ChromaKey, Effects */}
      {videoSubTab === "basic" && (
        <VideoBasicTab
          selectedClip={selectedClip}
          isVisualClip={isVisualClip}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          handleUpdate={handleUpdate}
          handleUpdateMultiple={handleUpdateMultiple}
          handleApplyFit={handleApplyFit}
        />
      )}

      {/* Motion tab: Release 8g Slow Zoom + 8i Punch-In Cuts */}
      {videoSubTab === "motion" && (
        <VideoCinematicZoomSection
          selectedClip={selectedClip}
          handleUpdate={handleUpdate}
        />
      )}

      {/* Remove BG tab: AI Auto Removal + Chroma Key */}
      {videoSubTab === "removebg" && (
        <VideoRemoveBgTab selectedClip={selectedClip} />
      )}

      {/* Mask tab */}
      {videoSubTab === "mask" && (
        <ClipMaskSection
          selectedClip={selectedClip}
          handleUpdate={handleUpdate}
        />
      )}

      {/* Retouch tab */}
      {videoSubTab === "retouch" && (
        <RetouchSection
          selectedClip={selectedClip}
          handleUpdate={handleUpdate}
        />
      )}
    </div>
  );
};
