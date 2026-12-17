import React, { useMemo } from "react";
import { Film } from "lucide-react";
import { PlusIcon } from "@/components/ui/icons";
import type { RecentProjectEntry } from "@/core/platform/platform";
import type { Project } from "@/types";
import { ProjectGridCard } from "./ProjectGridCard";
import { ProjectListRow } from "./ProjectListRow";
import { useI18n } from "@/i18n/I18nProvider";

interface RecentProjectsWorkspaceProps {
  projects: RecentProjectEntry[];
  searchQuery: string;
  viewMode: "grid" | "list";
  sortBy: "recent" | "name";
  onOpenProject: (entry: RecentProjectEntry) => void;
  onRenameProject: (project: Project) => void;
  onDeleteProject: (project: Project) => void;
  onStartBlank: () => void;
}

export const RecentProjectsWorkspace: React.FC<
  RecentProjectsWorkspaceProps
> = ({
  projects,
  searchQuery,
  viewMode,
  sortBy,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onStartBlank,
}) => {
  const { t } = useI18n();

  const uniqueProjects = useMemo(() => {
    const seen = new Set<string>();
    return projects.filter((project) => {
      if (seen.has(project.id)) return false;
      seen.add(project.id);
      return true;
    });
  }, [projects]);

  const filteredProjects = useMemo(() => {
    let result = [...uniqueProjects];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter((p) => {
        const name = (p.name || p.id).toLowerCase();
        return name.includes(q);
      });
    }

    result.sort((a, b) => {
      if (sortBy === "name") {
        const nameA = (a.name || a.id).toLowerCase();
        const nameB = (b.name || b.id).toLowerCase();
        return nameA.localeCompare(nameB);
      }
      const dateA =
        a.kind === "ready" ? a.updatedAt || a.createdAt : a.modifiedAt || 0;
      const dateB =
        b.kind === "ready" ? b.updatedAt || b.createdAt : b.modifiedAt || 0;
      return dateB - dateA;
    });

    return result;
  }, [uniqueProjects, searchQuery, sortBy]);

  return (
    <section
      aria-labelledby="recent-heading"
      className="flex flex-col gap-3 flex-1 pb-6"
    >
      <div className="flex items-center gap-2">
        <h2
          id="recent-heading"
          className="text-lg font-semibold text-text-primary tracking-tight"
        >
          {t("project.recent")}
        </h2>
        {uniqueProjects.length > 0 && (
          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-surface-elevated text-text-muted tabular-nums border border-border-subtle">
            {filteredProjects.length !== uniqueProjects.length
              ? `${filteredProjects.length}/${uniqueProjects.length}`
              : uniqueProjects.length}
          </span>
        )}
      </div>

      {filteredProjects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-default p-12 flex flex-col items-center justify-center text-center gap-4 bg-surface-panel/50">
          <div className="w-14 h-14 rounded-2xl bg-surface-elevated border border-border-subtle flex items-center justify-center">
            <Film className="w-6 h-6 text-text-muted/60" aria-hidden="true" />
          </div>
          <div className="max-w-sm">
            <h4 className="text-sm font-semibold text-text-primary">
              {searchQuery
                ? t("launch.emptySearchTitle")
                : t("launch.emptyProjectsTitle")}
            </h4>
            <p className="text-xs text-text-muted mt-1 leading-relaxed">
              {searchQuery
                ? t("launch.emptySearchDesc", { query: searchQuery })
                : t("launch.emptyProjectsDesc")}
            </p>
          </div>
          {!searchQuery && (
            <button
              type="button"
              onClick={onStartBlank}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-white text-xs font-semibold hover:bg-accent/90 transition-colors cursor-pointer shadow-xs"
            >
              <PlusIcon className="w-3.5 h-3.5" aria-hidden="true" />
              {t("launch.createFirstProject")}
            </button>
          )}
        </div>
      ) : viewMode === "grid" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredProjects.map((entry) => (
            <ProjectGridCard
              key={entry.id}
              entry={entry}
              onOpen={onOpenProject}
              onRename={onRenameProject}
              onDelete={onDeleteProject}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredProjects.map((entry) => (
            <ProjectListRow
              key={entry.id}
              entry={entry}
              onOpen={onOpenProject}
              onRename={onRenameProject}
              onDelete={onDeleteProject}
            />
          ))}
        </div>
      )}
    </section>
  );
};
