import React from "react";
import {
  SearchIcon,
  SettingsIcon,
  ThemeDarkIcon,
  ThemeLightIcon,
  ViewGridIcon,
  ViewListIcon,
  CloseIcon,
} from "@/components/ui/icons";
import { useSettingsStore } from "@/store/settingsStore";
import { useI18n } from "@/i18n/I18nProvider";

interface LaunchHeaderProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  sortBy: "recent" | "name";
  onSortChange: (sort: "recent" | "name") => void;
  viewMode: "grid" | "list";
  onViewModeChange: (mode: "grid" | "list") => void;
  onOpenSettings: () => void;
}

export const LaunchHeader: React.FC<LaunchHeaderProps> = ({
  searchQuery,
  onSearchChange,
  sortBy,
  onSortChange,
  viewMode,
  onViewModeChange,
  onOpenSettings,
}) => {
  const { uiTheme, setTheme } = useSettingsStore();
  const { t } = useI18n();

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 shrink-0">
      {/* Search Bar */}
      <form
        role="search"
        onSubmit={(e) => e.preventDefault()}
        className="relative flex items-center w-full sm:w-80 h-9 rounded-md bg-surface-input border border-border-default px-3 focus-within:border-accent transition-colors"
      >
        <SearchIcon
          className="w-4 h-4 text-text-muted mr-2 shrink-0 pointer-events-none"
          aria-hidden="true"
        />
        <input
          id="project-search"
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={t("launch.searchPlaceholder")}
          aria-label={t("launch.searchPlaceholder")}
          className="w-full bg-transparent border-0 p-0 text-[13px] text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-0"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            className="ml-1.5 text-text-muted hover:text-text-primary transition-colors cursor-pointer w-5 h-5 flex items-center justify-center rounded-full hover:bg-surface-elevated shrink-0"
            title={t("launch.clearSearch")}
            aria-label={t("launch.clearSearch")}
          >
            <CloseIcon className="w-3 h-3" aria-hidden="true" />
          </button>
        )}
      </form>

      {/* Right Utility Controls */}
      <div className="flex items-center gap-2">
        {/* Sort Select */}
        <label className="sr-only" htmlFor="sort-projects">
          {t("launch.sortBy")}
        </label>
        <select
          id="sort-projects"
          value={sortBy}
          onChange={(e) => onSortChange(e.target.value as "recent" | "name")}
          title={t("launch.sortBy")}
          aria-label={t("launch.sortBy")}
          className="h-8 rounded-md bg-surface-panel border border-border-default px-2.5 text-xs font-medium text-text-primary focus:outline-none focus:border-accent cursor-pointer"
        >
          <option value="recent">{t("launch.sortRecent")}</option>
          <option value="name">{t("launch.sortName")}</option>
        </select>

        {/* Grid / List View Toggle */}
        <div className="inline-flex items-center rounded-md bg-surface-panel border border-border-default p-0.5">
          <button
            type="button"
            onClick={() => onViewModeChange("grid")}
            aria-label={t("launch.viewGrid")}
            title={t("launch.viewGrid")}
            className={`inline-flex items-center justify-center w-7 h-7 rounded-sm transition-colors cursor-pointer ${
              viewMode === "grid"
                ? "bg-surface-elevated text-text-primary"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            <ViewGridIcon className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onViewModeChange("list")}
            aria-label={t("launch.viewList")}
            title={t("launch.viewList")}
            className={`inline-flex items-center justify-center w-7 h-7 rounded-sm transition-colors cursor-pointer ${
              viewMode === "list"
                ? "bg-surface-elevated text-text-primary"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            <ViewListIcon className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Dark / Light Theme Segmented Pill */}
        <div className="inline-flex items-center rounded-md bg-surface-panel border border-border-default p-0.5">
          <button
            type="button"
            onClick={() => setTheme("dark")}
            className={`inline-flex items-center justify-center w-7 h-7 rounded-sm transition-colors cursor-pointer ${
              uiTheme === "dark"
                ? "bg-surface-elevated text-text-primary"
                : "text-text-muted hover:text-text-primary"
            }`}
            title="Dark Mode"
            aria-label="Dark Mode"
          >
            <ThemeDarkIcon className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setTheme("light")}
            className={`inline-flex items-center justify-center w-7 h-7 rounded-sm transition-colors cursor-pointer ${
              uiTheme === "light"
                ? "bg-surface-elevated text-text-primary"
                : "text-text-muted hover:text-text-primary"
            }`}
            title="Light Mode"
            aria-label="Light Mode"
          >
            <ThemeLightIcon className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Settings Button */}
        <button
          type="button"
          onClick={onOpenSettings}
          title={t("settings.modal.title") || "Settings"}
          aria-label={t("settings.modal.title") || "Settings"}
          className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-surface-panel border border-border-default text-text-muted hover:bg-surface-elevated hover:text-text-primary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <SettingsIcon className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
};
