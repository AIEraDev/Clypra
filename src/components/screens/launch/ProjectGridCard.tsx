import React, { useState, useRef, useEffect } from "react";
import { Pencil, Trash2, AlertTriangle } from "lucide-react";
import { MoreIcon, RevealFolderIcon } from "@/components/ui/icons";
import type { RecentProjectEntry } from "@/core/platform/platform";
import type { Project } from "@/types";
import {
  getProjectThumbnail,
  formatEditorTimecode,
} from "@/lib/media/projectThumbnail";
import { useI18n } from "@/i18n/I18nProvider";

interface ProjectGridCardProps {
  entry: RecentProjectEntry;
  onOpen: (entry: RecentProjectEntry) => void;
  onRename: (project: Project) => void;
  onDelete: (project: Project) => void;
}

const getProjectInitials = (name: string): string => {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return "PR";
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
};

const formatDate = (dateStr?: string | number) => {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSecs = Math.floor(diffMs / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSecs < 60) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

export const ProjectGridCard: React.FC<ProjectGridCardProps> = ({
  entry,
  onOpen,
  onRename,
  onDelete,
}) => {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [menuOpen]);

  // Handle unreadable / damaged project
  if (entry.kind === "unreadable") {
    return (
      <div className="relative rounded-2xl border border-danger/30 bg-surface-panel overflow-hidden shadow-xs">
        <div className="h-44 bg-danger/5 flex flex-col items-center justify-center p-5 text-center">
          <AlertTriangle className="w-8 h-8 text-danger mb-2.5" />
          <p className="text-xs font-bold text-text-primary">
            {t("launch.projectNeedsRecovery")}
          </p>
          <p className="text-[11px] text-text-muted mt-1.5 line-clamp-2 px-2">
            {entry.error}
          </p>
          {entry.backupAvailable && (
            <button
              onClick={() => onOpen(entry)}
              className="mt-3 px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-semibold hover:bg-accent/90 transition-colors cursor-pointer"
            >
              {t("launch.openRecoveredCopy")}
            </button>
          )}
        </div>
        <div className="px-4 py-3 border-t border-border-subtle flex items-center justify-between">
          <span className="text-xs font-semibold text-text-primary truncate">
            {entry.name || entry.id}
          </span>
          <span className="text-[10px] text-text-muted">
            {formatDate(entry.modifiedAt)}
          </span>
        </div>
      </div>
    );
  }

  const project = entry;
  const thumbnail = getProjectThumbnail(project);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(project)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(project);
        }
      }}
      className="group relative text-left rounded-lg border border-border-default bg-surface-panel hover:bg-surface-elevated hover:border-border-strong transition-colors overflow-hidden cursor-pointer flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {/* Thumbnail Stage */}
      <div className="aspect-video bg-surface-app flex items-center justify-center relative overflow-hidden">
        {thumbnail ? (
          <img
            src={thumbnail}
            alt=""
            className="w-full h-full object-cover"
            draggable={false}
          />
        ) : (
          <div className="w-full h-full bg-surface-elevated/60 flex flex-col items-center justify-center p-4">
            <div className="w-11 h-11 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center text-accent font-semibold text-sm tracking-wider">
              {getProjectInitials(project.name)}
            </div>
            <span className="text-[11px] font-medium text-text-muted/70 mt-2">
              {t("launch.timelineReady")}
            </span>
          </div>
        )}

        {/* Bottom Timecode Badge */}
        {project.duration !== undefined && project.duration > 0 && (
          <span className="text-[11px] font-medium tabular-nums absolute bottom-2 right-2 px-1.5 py-0.5 rounded-sm bg-black/80 text-white z-10 pointer-events-none">
            {formatEditorTimecode(project.duration)}
          </span>
        )}
      </div>

      {/* Info & Context Menu Footer */}
      <div className="p-3 flex items-start justify-between gap-2 border-t border-border-subtle bg-surface-panel">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold text-text-primary truncate group-hover:text-accent transition-colors">
            {project.name}
          </h3>
          <p className="text-[12px] text-text-muted tabular-nums mt-0.5 truncate">
            {project.aspectRatio}
            {(project as any).frameRate
              ? ` · ${(project as any).frameRate}fps`
              : ""}
            {` · ${formatDate(project.updatedAt || project.createdAt)}`}
          </p>
        </div>

        {/* Context Menu Trigger */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen(!menuOpen);
            }}
            className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center justify-center w-7 h-7 rounded-sm text-text-muted hover:text-text-primary hover:bg-surface-hover transition-opacity cursor-pointer"
            title={t("launch.moreOptions")}
            aria-label={t("launch.moreOptions")}
          >
            <MoreIcon className="w-4 h-4" />
          </button>

          {/* Context Dropdown */}
          {menuOpen && (
            <div
              ref={menuRef}
              className="absolute bottom-full right-0 mb-1 z-30 min-w-36 rounded-xl border border-border-default bg-surface-floating py-1 shadow-xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onOpen(project);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-xs text-text-primary hover:bg-surface-elevated transition-colors cursor-pointer"
              >
                <RevealFolderIcon className="w-3.5 h-3.5" />
                {t("project.openProject")}
              </button>
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onRename(project);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-xs text-text-primary hover:bg-surface-elevated transition-colors cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                {t("launch.rename")}
              </button>
              <div className="h-px bg-border-subtle my-1" />
              <button
                onClick={() => {
                  setMenuOpen(false);
                  onDelete(project);
                }}
                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-xs text-danger hover:bg-surface-elevated transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t("launch.delete")}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
