import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Command,
  Download,
  FolderOpen,
  Keyboard,
  Redo2,
  Search,
  Settings,
  Smartphone,
  SunMoon,
  Undo2,
} from "lucide-react";
import { useI18n } from "@/i18n";
import { useProjectStore } from "@/store/projectStore";
import { useSettingsStore } from "@/store/settingsStore";
import { useUIStore } from "@/store/uiStore";
import { useHistoryStore } from "@/store/historyStore";
import type { RecentProjectEntry } from "@/core/platform/platform";

interface CommandItem {
  id: string;
  group: "actions" | "projects";
  label: string;
  subtitle?: string;
  shortcut?: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
}

interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenProject?: (entry: RecentProjectEntry) => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  onOpenProject,
}) => {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const project = useProjectStore((s) => s.project);
  const recentProjects = useProjectStore((s) => s.recentProjects);
  const uiTheme = useSettingsStore((s) => s.uiTheme);
  const setUiTheme = useSettingsStore((s) => s.setUiTheme);
  const canUndo = useHistoryStore((s) => s.journal.canUndo());
  const canRedo = useHistoryStore((s) => s.journal.canRedo());

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  const items = useMemo<CommandItem[]>(() => {
    const isMac =
      typeof navigator !== "undefined" &&
      /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
    const mod = isMac ? "⌘" : "Ctrl+";
    const shiftMod = isMac ? "⇧⌘" : "Ctrl+Shift+";
    const ui = useUIStore.getState();
    const list: CommandItem[] = [];

    if (project) {
      list.push({
        id: "open-export",
        group: "actions",
        label: t("commandPalette.openExport"),
        shortcut: `${mod}E`,
        icon: Download,
        run: () => ui.toggleExportModal(),
      });
    }

    list.push(
      {
        id: "open-transfer",
        group: "actions",
        label: t("commandPalette.openTransfer"),
        icon: Smartphone,
        run: () => ui.setTransferModal(true),
      },
      {
        id: "open-settings",
        group: "actions",
        label: t("commandPalette.openSettings"),
        shortcut: `${mod},`,
        icon: Settings,
        run: () => ui.toggleSettingsModal(),
      },
      {
        id: "open-shortcuts",
        group: "actions",
        label: t("commandPalette.openShortcuts"),
        shortcut: `${mod}/`,
        icon: Keyboard,
        run: () => ui.setShortcutsModal(true),
      },
      {
        id: "toggle-theme",
        group: "actions",
        label: t("commandPalette.toggleTheme"),
        icon: SunMoon,
        run: () => setUiTheme(uiTheme === "dark" ? "light" : "dark"),
      },
    );

    if (canUndo) {
      list.push({
        id: "undo",
        group: "actions",
        label: t("commandPalette.undo"),
        shortcut: `${mod}Z`,
        icon: Undo2,
        run: () => useHistoryStore.getState().undo(),
      });
    }

    if (canRedo) {
      list.push({
        id: "redo",
        group: "actions",
        label: t("commandPalette.redo"),
        shortcut: `${shiftMod}Z`,
        icon: Redo2,
        run: () => useHistoryStore.getState().redo(),
      });
    }

    if (onOpenProject) {
      for (const entry of recentProjects.slice(0, 6)) {
        if (entry.kind === "unreadable") continue;
        list.push({
          id: `proj-${entry.id}`,
          group: "projects",
          label: entry.name,
          subtitle: entry.aspectRatio,
          icon: FolderOpen,
          run: () => onOpenProject(entry),
        });
      }
    }

    return list;
  }, [project, recentProjects, uiTheme, setUiTheme, canUndo, canRedo, onOpenProject, t]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.subtitle?.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const execute = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  return (
    <div
      className="fixed inset-0 z-120 flex items-start justify-center bg-black/55 backdrop-blur-xs pt-[14vh] px-4"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("commandPalette.title")}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setActiveIndex((prev) =>
              filtered.length === 0 ? 0 : (prev + 1) % filtered.length,
            );
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActiveIndex((prev) =>
              filtered.length === 0
                ? 0
                : (prev - 1 + filtered.length) % filtered.length,
            );
          } else if (e.key === "Enter") {
            e.preventDefault();
            execute(filtered[activeIndex]);
          }
        }}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-border-default bg-surface-floating shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-border-default px-3.5 py-3">
          <Search className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("commandPalette.placeholder")}
            className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
          />
          <kbd className="rounded border border-border-default bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] text-text-muted">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-10 text-xs text-text-muted">
              <Command className="h-4 w-4" aria-hidden="true" />
              <span>{t("commandPalette.empty")}</span>
            </div>
          ) : (
            <div role="listbox" className="space-y-0.5">
              {filtered.map((item, idx) => {
                const Icon = item.icon;
                const active = idx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => execute(item)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                      active
                        ? "bg-accent/15 text-text-primary"
                        : "text-text-secondary hover:bg-surface-hover"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-3.5 w-3.5 shrink-0 text-text-muted" />
                      <span className="truncate font-medium">{item.label}</span>
                      {item.subtitle && (
                        <span className="shrink-0 text-[10px] text-text-muted">
                          {item.subtitle}
                        </span>
                      )}
                    </span>
                    {item.shortcut && (
                      <kbd className="shrink-0 rounded border border-border-default bg-surface-raised px-1.5 py-0.5 font-mono text-[10px] text-text-muted">
                        {item.shortcut}
                      </kbd>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
