import { Layout, Sparkles, Sliders, Zap } from "lucide-react";
import type { ComponentType } from "react";
import { MusicIcon, LayersIcon } from "@/components/ui/icons";
import { useI18n } from "@/i18n";
import type {
  TextPropertyTab,
  VideoPropertyTab,
  ImagePropertyTab,
  AudioPropertyTab,
} from "../types";
import { TEXT_TABS } from "../data";

interface PropertyPanelCollapsedProps {
  onToggleCollapse?: () => void;
  typeInfo: { color: string; label: string };
  TypeIcon: ComponentType<{ className?: string }>;
  clipName: string;
  isTextClip: boolean;
  isVisualClip: boolean;
  hasAudioTrack: boolean;
  supportsAnimation: boolean;
  isCaption?: boolean;
  activePropertyTab:
    | TextPropertyTab
    | VideoPropertyTab
    | ImagePropertyTab
    | AudioPropertyTab
    | null;
  setActivePropertyTab: (
    tab:
      | TextPropertyTab
      | VideoPropertyTab
      | ImagePropertyTab
      | AudioPropertyTab,
  ) => void;
}

const PropertyPanelCollapsed: React.FC<PropertyPanelCollapsedProps> = ({
  onToggleCollapse,
  typeInfo,
  TypeIcon,
  clipName,
  isTextClip,
  isVisualClip,
  hasAudioTrack,
  supportsAnimation,
  isCaption = false,
  activePropertyTab,
  setActivePropertyTab,
}) => {
  const { t } = useI18n();

  return (
    <div className="flex flex-col items-center gap-1.5 py-2 flex-1 overflow-y-auto scrollbar-none">
      {/* Main clip type button */}
      <button
        onClick={onToggleCollapse}
        className={`w-8 h-8 rounded-lg flex items-center justify-center bg-surface-elevated border border-border-default hover:border-accent-primary/60 transition-colors cursor-pointer ${typeInfo.color}`}
        title={`Expand ${t(typeInfo.label)} Properties (${clipName})`}
      >
        <TypeIcon className="w-4 h-4" />
      </button>

      {/* Context-aware section/tab shortcuts */}
      {isTextClip ? (
        <div className="flex flex-col items-center gap-1 my-1">
          {(isCaption ? TEXT_TABS.filter((tab) => tab.id === "text") : TEXT_TABS).map((tab) => {
            const TabIcon = tab.icon;
            const isActive = activePropertyTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  setActivePropertyTab(tab.id);
                  onToggleCollapse?.();
                }}
                title={t(tab.labelKey)}
                className={`w-7 h-7 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                  isActive
                    ? "text-accent-primary bg-accent-primary/15"
                    : "text-text-muted hover:text-accent-primary hover:bg-surface-hover"
                }`}
              >
                <TabIcon className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-1 my-1">
          {supportsAnimation && (
            <button
              onClick={onToggleCollapse}
              title="Transform & Fit"
              className="w-7 h-7 flex items-center justify-center rounded-md text-text-muted hover:text-accent-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              <Layout className="w-3.5 h-3.5" />
            </button>
          )}
          {supportsAnimation && (
            <button
              onClick={onToggleCollapse}
              title="Motion & Animation"
              className="w-7 h-7 flex items-center justify-center rounded-md text-text-muted hover:text-accent-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
            </button>
          )}
          {hasAudioTrack && (
            <button
              onClick={onToggleCollapse}
              title="Audio Settings"
              className="w-7 h-7 flex items-center justify-center rounded-md text-text-muted hover:text-accent-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              <MusicIcon className="w-3.5 h-3.5" />
            </button>
          )}
          {isVisualClip && (
            <button
              onClick={onToggleCollapse}
              title="Color & Adjustments"
              className="w-7 h-7 flex items-center justify-center rounded-md text-text-muted hover:text-accent-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
            </button>
          )}
          {isVisualClip && (
            <button
              onClick={onToggleCollapse}
              title="Effects & Filters"
              className="w-7 h-7 flex items-center justify-center rounded-md text-text-muted hover:text-accent-primary hover:bg-surface-hover transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      <span className="text-[9px] font-semibold text-text-muted/60 uppercase tracking-widest [writing-mode:vertical-lr] select-none mt-2">
        {t("properties.title")}
      </span>
    </div>
  );
};

export default PropertyPanelCollapsed;
