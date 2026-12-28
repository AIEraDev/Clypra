import React, { useEffect, useMemo, useState } from "react";
import { SlidersHorizontal, Scissors, Upload, Compass } from "lucide-react";
import {
  SearchIcon,
  CloseIcon,
  ShortcutsIcon,
  KeyCmdIcon,
  KeyCtrlIcon,
  KeyOptionIcon,
  KeyShiftIcon,
} from "@/components/ui/icons";
import {
  useShortcutStore,
  formatBinding,
  type KeyBinding,
} from "@/store/shortcutStore";
import { hideNativeSurfaceWhenIdle } from "@/core/runtime/nativeSurfaceLifecycle";
import { useI18n } from "@/i18n/I18nProvider";

export interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCustomize?: () => void;
}

type CategoryFilter = "all" | "navigation" | "editing" | "export";

interface ShortcutItem {
  id: string;
  label: string;
  category: "navigation" | "editing" | "export";
  keys: string[];
  searchTokens: string;
}

const NAVIGATION_IDS = [
  "play-pause",
  "pause",
  "shuttle-reverse",
  "shuttle-forward",
  "seek-back-frame",
  "seek-forward-frame",
  "select-clip-above",
  "select-clip-below",
  "zoom-in",
  "zoom-out",
  "add-marker",
];

const EDITING_IDS = [
  "split-at-playhead",
  "split-selected-at-playhead",
  "split-all-at-playhead",
  "delete-left-at-playhead",
  "delete-right-at-playhead",
  "undo",
  "redo",
  "duplicate-clips",
  "copy-clips",
  "paste-clips",
  "toggle-ripple-edit",
  "toggle-track-mute",
];

function bindingToParts(binding: KeyBinding): string[] {
  return formatBinding(binding).split(" ").filter(Boolean);
}

function KeyCapGroup({ keys }: { keys: string[] }) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      {keys.map((keyPart, idx) => {
        let content: React.ReactNode = keyPart;
        const cls = "w-3.5 h-3.5";
        if (keyPart === "⌘" || keyPart === "Cmd")
          content = <KeyCmdIcon className={cls} />;
        else if (keyPart === "Ctrl" || keyPart === "⌃")
          content = <KeyCtrlIcon className={cls} />;
        else if (keyPart === "⌥" || keyPart === "Alt" || keyPart === "Opt")
          content = <KeyOptionIcon className={cls} />;
        else if (keyPart === "⇧" || keyPart === "Shift")
          content = <KeyShiftIcon className={cls} />;
        return (
          <kbd
            key={`${keyPart}-${idx}`}
            className="inline-flex items-center justify-center min-w-[24px] h-6 px-1.5 rounded-md bg-surface-elevated border border-border-default text-[11px] font-medium text-text-primary tabular-nums leading-none"
          >
            {content}
          </kbd>
        );
      })}
    </div>
  );
}

export const KeyboardShortcutsModal: React.FC<KeyboardShortcutsModalProps> = ({
  isOpen,
  onClose,
  onCustomize,
}) => {
  const { t } = useI18n();
  const shortcuts = useShortcutStore((s) => s.shortcuts);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<CategoryFilter>("all");

  useEffect(() => {
    if (!isOpen) return;
    void hideNativeSurfaceWhenIdle().catch(() => undefined);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onClose]);

  const allItems = useMemo<ShortcutItem[]>(() => {
    const mapAction = (
      id: string,
      category: "navigation" | "editing",
    ): ShortcutItem | null => {
      const action = shortcuts[id];
      if (!action) return null;
      const parts = bindingToParts(action.binding);
      return {
        id: action.id,
        label: action.label,
        category,
        keys: parts,
        searchTokens:
          `${action.label} ${parts.join(" ")} ${action.id}`.toLowerCase(),
      };
    };

    const navItems = NAVIGATION_IDS.map((id) =>
      mapAction(id, "navigation"),
    ).filter((item): item is ShortcutItem => item !== null);
    const editItems = EDITING_IDS.map((id) => mapAction(id, "editing")).filter(
      (item): item is ShortcutItem => item !== null,
    );

    const modKey =
      typeof navigator !== "undefined" &&
      navigator.platform.toUpperCase().includes("MAC")
        ? "⌘"
        : "Ctrl";

    const exportItems: ShortcutItem[] = [
      {
        id: "export-quick",
        label: t("shortcutsModal.exportQuick"),
        category: "export",
        keys: [modKey, "E"],
        searchTokens:
          `${t("shortcutsModal.exportQuick")} ${modKey} e export`.toLowerCase(),
      },
      {
        id: "export-range",
        label: t("shortcutsModal.exportRange"),
        category: "export",
        keys: bindingToParts(
          shortcuts["mark-source-in"]?.binding ?? { key: "i" },
        ).concat(
          bindingToParts(shortcuts["mark-source-out"]?.binding ?? { key: "o" }),
        ),
        searchTokens:
          `${t("shortcutsModal.exportRange")} i o mark in out range`.toLowerCase(),
      },
    ];

    return [...navItems, ...editItems, ...exportItems];
  }, [shortcuts, t]);

  const filteredByCategory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matches = (item: ShortcutItem) =>
      (activeFilter === "all" || activeFilter === item.category) &&
      (q === "" || item.searchTokens.includes(q));

    return {
      navigation: allItems.filter(
        (i) => i.category === "navigation" && matches(i),
      ),
      editing: allItems.filter((i) => i.category === "editing" && matches(i)),
      export: allItems.filter((i) => i.category === "export" && matches(i)),
    };
  }, [allItems, searchQuery, activeFilter]);

  if (!isOpen) return null;

  const hasAnyVisible =
    filteredByCategory.navigation.length > 0 ||
    filteredByCategory.editing.length > 0 ||
    filteredByCategory.export.length > 0;

  const filterTabs: { id: CategoryFilter; label: string }[] = [
    { id: "all", label: t("shortcutsModal.filterAll") },
    { id: "navigation", label: t("shortcutsModal.filterNavigation") },
    { id: "editing", label: t("shortcutsModal.filterEditing") },
    { id: "export", label: t("shortcutsModal.filterExport") },
  ];

  return (
    <div className="fixed inset-0 z-10000 flex items-center justify-center p-4 sm:p-6">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/65 backdrop-blur-[2px] animate-in fade-in duration-150"
        onClick={onClose}
      />

      {/* Frosted Glass Shortcut Overlay Modal */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
        className="relative z-10 w-full max-w-4xl max-h-[85vh] rounded-xl bg-surface-floating/95 backdrop-blur-md border border-border-default shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 fade-in duration-150"
      >
        {/* Header + Search + Category Tabs */}
        <header className="p-5 sm:p-6 pb-4 border-b border-border-default flex flex-col gap-4 shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-md bg-surface-elevated border border-border-default flex items-center justify-center text-accent shrink-0">
                <ShortcutsIcon className="w-4 h-4" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h1
                  id="shortcuts-modal-title"
                  className="text-lg font-semibold text-text-primary tracking-tight truncate"
                >
                  {t("shortcutsModal.title")}
                </h1>
                <p className="text-[13px] text-text-muted truncate">
                  {t("shortcutsModal.subtitle")}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <kbd className="inline-flex items-center justify-center h-6 px-2 rounded-md bg-surface-elevated border border-border-default text-[11px] font-medium text-text-muted tabular-nums">
                ⌘ /
              </kbd>
              <button
                type="button"
                onClick={onClose}
                aria-label={t("shortcutsModal.closeAria")}
                className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-surface-panel border border-border-default text-text-muted hover:bg-surface-elevated hover:text-text-primary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <CloseIcon className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Search & Category Filter Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
                id="shortcut-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label={t("shortcutsModal.searchAria")}
                placeholder={t("shortcutsModal.searchPlaceholder")}
                autoFocus
                className="w-full bg-transparent border-0 p-0 text-[13px] text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-0"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label={t("launch.clearSearch")}
                  className="ml-1.5 text-text-muted hover:text-text-primary cursor-pointer"
                >
                  <CloseIcon className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </form>

            <div
              className="flex flex-wrap items-center gap-1"
              role="tablist"
              aria-label={t("shortcutsModal.title")}
            >
              {filterTabs.map((tab) => {
                const isActive = activeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveFilter(tab.id)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      isActive
                        ? "bg-accent text-white"
                        : "bg-surface-panel text-text-muted hover:text-text-primary hover:bg-surface-elevated"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>
        </header>

        {/* Scrollable Shortcut Categories Grid */}
        <div className="p-5 sm:p-6 overflow-y-auto scrollbar-thin grid grid-cols-1 md:grid-cols-2 gap-6 flex-1">
          {!hasAnyVisible ? (
            <div className="md:col-span-2 py-12 text-center text-sm text-text-muted">
              {t("shortcutsModal.emptySearch", { query: searchQuery })}
            </div>
          ) : (
            <>
              {filteredByCategory.navigation.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-center gap-2 pb-1.5 border-b border-border-default">
                    <Compass
                      className="w-4 h-4 text-accent"
                      aria-hidden="true"
                    />
                    <h2 className="text-[13px] font-semibold text-text-primary">
                      {t("shortcutsModal.categoryNavigation")}
                    </h2>
                  </div>
                  <ul className="flex flex-col gap-2">
                    {filteredByCategory.navigation.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-3 py-1"
                      >
                        <span className="text-[13px] text-text-secondary">
                          {item.label}
                        </span>
                        <KeyCapGroup keys={item.keys} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {filteredByCategory.editing.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-center gap-2 pb-1.5 border-b border-border-default">
                    <Scissors
                      className="w-4 h-4 text-accent"
                      aria-hidden="true"
                    />
                    <h2 className="text-[13px] font-semibold text-text-primary">
                      {t("shortcutsModal.categoryEditing")}
                    </h2>
                  </div>
                  <ul className="flex flex-col gap-2">
                    {filteredByCategory.editing.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-3 py-1"
                      >
                        <span className="text-[13px] text-text-secondary">
                          {item.label}
                        </span>
                        <KeyCapGroup keys={item.keys} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {filteredByCategory.export.length > 0 && (
                <section className="md:col-span-2 flex flex-col gap-3 pt-1">
                  <div className="flex items-center gap-2 pb-1.5 border-b border-border-default">
                    <Upload
                      className="w-4 h-4 text-accent"
                      aria-hidden="true"
                    />
                    <h2 className="text-[13px] font-semibold text-text-primary">
                      {t("shortcutsModal.categoryExport")}
                    </h2>
                  </div>
                  <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
                    {filteredByCategory.export.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-3 py-1"
                      >
                        <span className="text-[13px] text-text-secondary">
                          {item.label}
                        </span>
                        <KeyCapGroup keys={item.keys} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <footer className="px-5 sm:px-6 py-3 bg-surface-panel/70 border-t border-border-default flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <kbd className="inline-flex items-center justify-center h-5 px-1.5 rounded-sm bg-surface-elevated border border-border-default text-[11px] font-medium text-text-muted">
              Esc
            </kbd>
            <span className="text-xs text-text-muted">
              {t("shortcutsModal.toDismiss")}
            </span>
          </div>

          {onCustomize && (
            <button
              type="button"
              onClick={onCustomize}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t("shortcutsModal.customize")}</span>
            </button>
          )}
        </footer>
      </div>
    </div>
  );
};
