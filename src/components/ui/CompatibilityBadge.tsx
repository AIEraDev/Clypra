import React from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpCircle } from "lucide-react";
import type { CompatibilityResult } from "@/lib/app/versionCompatibility";
import { autoUpdateManager } from "@/services/updaterService";

interface CompatibilityBadgeProps {
  result: CompatibilityResult;
  compact?: boolean;
  className?: string;
}

/**
 * Compact, accessible badge rendered when a catalog item or feature requires a
 * newer version of Clypra. Offers a keyboard-focusable update trigger wired
 * to the existing auto-updater when an update action applies.
 */
export const CompatibilityBadge: React.FC<CompatibilityBadgeProps> = ({
  result,
  compact = false,
  className = "",
}) => {
  const { t } = useTranslation();

  if (result.compatible || result.fallback === "hide") {
    return null;
  }

  const label =
    result.reason === "renderer-too-new"
      ? t("compatibility.rendererUnsupported", {
          version: result.requiredVersion,
          current: result.currentVersion,
        })
      : t("compatibility.requiresVersion", {
          version: result.requiredVersion,
        });

  if (result.action === "update") {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void autoUpdateManager.check({ force: true, autoDownload: true });
        }}
        aria-label={`${t("compatibility.updateAction")}: ${label}`}
        title={label}
        className={`inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 border border-amber-400/40 hover:bg-amber-500/30 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-amber-400 transition-colors cursor-pointer ${className}`}
      >
        <ArrowUpCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
        <span>
          {compact
            ? t("compatibility.updateRequired")
            : t("compatibility.requiresVersion", {
                version: result.requiredVersion,
              })}
        </span>
      </button>
    );
  }

  return (
    <span
      role="status"
      title={label}
      className={`inline-flex items-center gap-1 rounded bg-surface-raised/80 px-1.5 py-0.5 text-[10px] font-medium text-text-secondary border border-border-default/60 ${className}`}
    >
      {compact
        ? t("compatibility.updateRequired")
        : t("compatibility.requiresVersion", {
            version: result.requiredVersion,
          })}
    </span>
  );
};
