/**
 * TextFinishingSection.tsx
 *
 * Text-only finishing controls. Subject matte selection and baking live in
 * SubjectMatteSection so this section remains focused on text appearance.
 */

import React, { useCallback, useState } from "react";
import { RotateCcw } from "lucide-react";
import type { TextClip, TextFinishingConfig } from "@/types";
import { useI18n } from "@/i18n";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";

interface TextFinishingSectionProps {
  textClip: TextClip;
  handleUpdate: (key: string, value: any) => void;
}

export const TextFinishingSection: React.FC<TextFinishingSectionProps> = ({
  textClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const [isExpanded, setIsExpanded] = useState(true);
  const finishing = textClip.textFinishing;

  const updateFinishing = useCallback(
    (patch: Partial<TextFinishingConfig>) => {
      const next: TextFinishingConfig = { ...(finishing || {}), ...patch };
      if (!next.revealWipe && !next.animatedTracking && !next.underlineDrawOn?.enabled) {
        handleUpdate("textFinishing", undefined);
      } else {
        handleUpdate("textFinishing", next);
      }
    },
    [finishing, handleUpdate],
  );

  const hasAny = Boolean(
    finishing?.revealWipe || finishing?.animatedTracking || finishing?.underlineDrawOn?.enabled,
  );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setIsExpanded((value) => !value)}
          className="flex items-center gap-1.5 text-xs font-semibold text-text-primary hover:text-white transition-colors cursor-pointer"
        >
          <span>{t("properties.text.finishingTitle")}</span>
          {isExpanded ? <ChevronUpIcon className="w-3 h-3" /> : <ChevronDownIcon className="w-3 h-3" />}
        </button>
        {hasAny && (
          <button
            type="button"
            onClick={() => handleUpdate("textFinishing", undefined)}
            title={t("properties.text.resetFinishing")}
            aria-label={t("properties.text.resetFinishing")}
            className="p-1 text-text-muted hover:text-text-primary transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isExpanded && (
        <div className="space-y-2">
          <div className="space-y-1">
            <span className="text-[11px] text-text-secondary block">{t("properties.text.finishing.revealWipe")}</span>
            <div className="grid grid-cols-3 gap-1">
              {([
                { id: "left-to-right", label: t("properties.text.finishing.leftToRight") },
                { id: "right-to-left", label: t("properties.text.finishing.rightToLeft") },
                { id: "bottom-up", label: t("properties.text.finishing.bottomUp") },
              ] as const).map((direction) => {
                const active = finishing?.revealWipe?.direction === direction.id;
                return (
                  <button
                    key={direction.id}
                    type="button"
                    onClick={() => updateFinishing({ revealWipe: active ? undefined : { direction: direction.id, duration: 0.6 } })}
                    className={`px-1.5 py-1 text-[10px] rounded border transition-colors cursor-pointer ${active ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold" : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"}`}
                  >
                    {direction.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => updateFinishing({ animatedTracking: finishing?.animatedTracking ? undefined : { from: 10, to: 0, duration: 0.7 } })}
              className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${finishing?.animatedTracking ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold" : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"}`}
            >
              {t("properties.text.finishing.animateTracking")}
            </button>
            <button
              type="button"
              onClick={() => updateFinishing({ underlineDrawOn: finishing?.underlineDrawOn?.enabled ? undefined : { enabled: true, duration: 0.6 } })}
              className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${finishing?.underlineDrawOn?.enabled ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold" : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"}`}
            >
              {t("properties.text.finishing.drawUnderline")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
