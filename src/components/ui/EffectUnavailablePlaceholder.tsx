import React from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";

interface EffectUnavailablePlaceholderProps {
  effectId: string;
  compact?: boolean;
  className?: string;
}

/**
 * Non-destructive placeholder shown when a saved project references an effect,
 * filter, or transition that is missing from the active catalog or renderer.
 */
export const EffectUnavailablePlaceholder: React.FC<
  EffectUnavailablePlaceholderProps
> = ({ effectId, compact = false, className = "" }) => {
  const { t } = useTranslation();

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-2 rounded border border-amber-400/40 bg-amber-500/10 text-amber-200 ${
        compact ? "px-2 py-1 text-[10px]" : "px-3 py-2 text-xs"
      } ${className}`}
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-medium leading-tight">
          {t("effects.unavailable.title")}
        </p>
        {!compact && (
          <p className="mt-0.5 text-[11px] leading-snug text-amber-100/80 break-all">
            {t("effects.unavailable.desc", { id: effectId })}
          </p>
        )}
      </div>
    </div>
  );
};
