import React, { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { MediaTab } from "./tabs/MediaTab";
import { AudioTab } from "./tabs/AudioTab";
import { TextTab } from "./tabs/TextTab";
import { StickersTab } from "./tabs/StickersTab";
import { ClipsTab } from "@/features/clips/components/ClipsTab";
import { FiltersTab } from "./tabs/FiltersTab";
import { TransitionsTab } from "./tabs/TransitionsTab";
import { CaptionsTab } from "./tabs/CaptionsTab";
import { SmartOverlaysTab } from "./tabs/SmartOverlaysTab";
import { type TabType, type MediaTabProps } from "./types";
import { EffectsPanel } from "@/features/video-effects/components/EffectsPanel";
import {
  AssetsTabIcon,
  AudioTabIcon,
  CaptionsTabIcon,
  ClipsTabIcon,
  EffectsTabIcon,
  FiltersTabIcon,
  StickersTabIcon,
  TextTabIcon,
  TransitionsTabIcon,
} from "@/components/ui/icons";
import { FeaturePlaceholder } from "@/components/ui/FeaturePlaceholder";
import { SIDEBAR_PLACEHOLDERS } from "./placeholders";
import { useI18n } from "@/i18n";

function getSidebarTabs() {
  return [
    {
      id: "media" as const,
      icon: AssetsTabIcon,
      labelKey: "sidebar.tabs.media",
    },
    {
      id: "audio" as const,
      icon: AudioTabIcon,
      labelKey: "sidebar.tabs.audio",
    },
    { id: "text" as const, icon: TextTabIcon, labelKey: "sidebar.tabs.text" },
    // Overlays tab hidden for now
    // { id: "smart-overlays" as const, icon: Sparkles, labelKey: "sidebar.tabs.overlays" },
    {
      id: "stickers" as const,
      icon: StickersTabIcon,
      labelKey: "sidebar.tabs.stickers",
    },
    // Clips tab: gated behind VITE_CLYPRA_CLIPS_TAB_ENABLED=1.
    // Do NOT enable in production until the content catalog has been cleared:
    // every item needs a signed release and a CC0-1.0 / Contributor license.
    // Set VITE_CLYPRA_CLIPS_TAB_ENABLED=1 in .env to test locally.
    ...(import.meta.env.VITE_CLYPRA_CLIPS_TAB_ENABLED === "1"
      ? [
          {
            id: "clips" as const,
            icon: ClipsTabIcon,
            labelKey: "sidebar.tabs.clips",
          },
        ]
      : []),
    {
      id: "effects" as const,
      icon: EffectsTabIcon,
      labelKey: "sidebar.tabs.effects",
    },
    {
      id: "filters" as const,
      icon: FiltersTabIcon,
      labelKey: "sidebar.tabs.filters",
    },
    {
      id: "transitions" as const,
      icon: TransitionsTabIcon,
      labelKey: "sidebar.tabs.transitions",
    },
    {
      id: "captions" as const,
      icon: CaptionsTabIcon,
      labelKey: "sidebar.tabs.captions",
    },
  ] as const;
}

export interface SidebarProps extends MediaTabProps {
  width?: number;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  className?: string;
}

const SidebarComponent: React.FC<SidebarProps> = ({
  onAddToTimeline,
  initialTab = "media",
  width,
  collapsed = false,
  onToggleCollapse,
  className = "",
}) => {
  const { t } = useI18n();
  const resolvedInitialTab =
    initialTab === "smart-overlays" ? "media" : initialTab;
  const [activeTab, setActiveTab] = useState<TabType>(resolvedInitialTab);

  React.useEffect(() => {
    setActiveTab(resolvedInitialTab);
  }, [resolvedInitialTab]);

  return (
    <div
      data-preserve-selection="true"
      className={`min-h-0 bg-surface-panel border border-border-default rounded-md flex flex-col overflow-hidden transition-[width] duration-150 ${
        collapsed || width !== undefined ? "shrink-0" : "flex-1 min-w-0"
      } ${className}`}
      style={{ width: collapsed ? 44 : width }}
    >
      {/* Tab Navigation / Header */}
      <div className="bg-surface-panel border-b border-border-default relative flex items-center">
        {collapsed ? (
          <div className="w-full flex items-center justify-center py-2">
            {onToggleCollapse && (
              <button
                onClick={onToggleCollapse}
                className="w-6 h-6 flex items-center justify-center rounded text-text-muted hover:text-accent-primary hover:bg-surface-hover transition-colors cursor-pointer"
                title={t("sidebar.expand")}
                aria-label={t("sidebar.expand")}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="relative flex-1 min-w-0 pr-6">
              <div
                className="flex overflow-x-auto scrollbar-none"
                style={{
                  overflowY: "hidden",
                  scrollbarWidth: "none",
                  msOverflowStyle: "none",
                }}
              >
                {getSidebarTabs().map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex items-center flex-col px-2 py-1 text-[0.625rem] font-medium transition-colors whitespace-nowrap cursor-pointer ${isActive ? "text-accent-primary bg-accent-primary/10" : "text-text-muted"}`}
                    >
                      <Icon size="1.8em" />
                      {t(tab.labelKey)}
                    </button>
                  );
                })}
              </div>
              {/* Fade hint for overflow tabs */}
              <div className="pointer-events-none absolute right-6 top-0 h-full w-6 bg-linear-to-l from-surface-panel to-transparent" />
            </div>

            {onToggleCollapse && (
              <button
                onClick={onToggleCollapse}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded text-text-muted hover:text-accent-primary hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
                title={t("sidebar.collapse")}
                aria-label={t("sidebar.collapse")}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}
      </div>

      {/* Tab Content or Collapsed Rail */}
      {collapsed ? (
        <div className="flex flex-col items-center gap-1.5 py-1.5 overflow-y-auto flex-1 scrollbar-none">
          {getSidebarTabs().map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  onToggleCollapse?.();
                }}
                title={t(tab.labelKey)}
                aria-label={t(tab.labelKey)}
                className={`w-8 h-8 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                  isActive
                    ? "text-accent-primary bg-accent-primary/15"
                    : "text-text-muted hover:text-accent-primary hover:bg-surface-hover"
                }`}
              >
                <Icon size="1.2em" />
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex-1 overflow-hidden flex flex-col min-h-0">
          {SIDEBAR_PLACEHOLDERS[activeTab] ? (
            <FeaturePlaceholder {...SIDEBAR_PLACEHOLDERS[activeTab]} />
          ) : (
            <>
              {activeTab === "media" && (
                <MediaTab onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "audio" && (
                <AudioTab onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "text" && (
                <TextTab onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "smart-overlays" && (
                <SmartOverlaysTab onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "stickers" && (
                <StickersTab onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "clips" && (
                <ClipsTab onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "effects" && (
                <EffectsPanel onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "filters" && (
                <FiltersTab onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "transitions" && (
                <TransitionsTab onAddToTimeline={onAddToTimeline} />
              )}
              {activeTab === "captions" && (
                <CaptionsTab onAddToTimeline={onAddToTimeline} />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

export const Sidebar = React.memo(SidebarComponent);
