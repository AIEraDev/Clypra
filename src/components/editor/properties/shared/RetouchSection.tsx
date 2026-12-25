/**
 * RetouchSection.tsx
 *
 * Shared skin-retouch inspector for VideoStyleSection and ImageStyleSection.
 * Writes `clip.adjustments.retouch` ({ smooth, brighten, warmth }), which is
 * evaluated directly inside the native WGSL multi-track blend shader using the
 * YCbCr skin-tone chrominance mask (zero extra texture pass).
 */

import React from "react";
import type { Clip } from "@/types";
import { useI18n } from "@/i18n";
import { SliderTrack } from "../primitives/SliderTrack";

export interface RetouchParams {
  smooth: number;   // 0..1
  brighten: number; // 0..1
  warmth: number;   // -1..1
}

interface RetouchSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: any) => void;
}

const DEFAULT_RETOUCH: RetouchParams = {
  smooth: 0,
  brighten: 0,
  warmth: 0,
};

function readRetouch(clip: Clip): RetouchParams {
  const raw = (clip.adjustments as Record<string, unknown> | undefined)
    ?.retouch as Partial<RetouchParams> | undefined;
  if (!raw || typeof raw !== "object") return { ...DEFAULT_RETOUCH };
  return {
    smooth: typeof raw.smooth === "number" ? Math.max(0, Math.min(1, raw.smooth)) : 0,
    brighten: typeof raw.brighten === "number" ? Math.max(0, Math.min(1, raw.brighten)) : 0,
    warmth: typeof raw.warmth === "number" ? Math.max(-1, Math.min(1, raw.warmth)) : 0,
  };
}

export const RetouchSection: React.FC<RetouchSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const retouch = readRetouch(selectedClip);
  const isActive =
    retouch.smooth !== 0 || retouch.brighten !== 0 || retouch.warmth !== 0;

  const commit = (next: RetouchParams) => {
    const prevAdj = (selectedClip.adjustments ?? {}) as Record<string, unknown>;
    const nextAdj = { ...prevAdj };
    if (next.smooth === 0 && next.brighten === 0 && next.warmth === 0) {
      delete nextAdj.retouch;
    } else {
      nextAdj.retouch = next;
    }
    handleUpdate("adjustments", nextAdj);
  };

  return (
    <div className="p-2 space-y-3 select-none">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-text-secondary">
          {t("properties.retouch.title")}
        </span>
        {isActive && (
          <button
            type="button"
            onClick={() => commit(DEFAULT_RETOUCH)}
            className="text-[11px] text-text-muted hover:text-text-primary cursor-pointer"
          >
            {t("properties.retouch.reset")}
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-text-secondary">
            {t("properties.retouch.smooth")}
          </span>
          <span className="text-text-muted tabular-nums">
            {Math.round(retouch.smooth * 100)}%
          </span>
        </div>
        <SliderTrack
          value={Math.round(retouch.smooth * 100)}
          min={0}
          max={100}
          step={1}
          ariaLabel={t("properties.retouch.smooth")}
          onChange={(v) => commit({ ...retouch, smooth: v / 100 })}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-text-secondary">
            {t("properties.retouch.brighten")}
          </span>
          <span className="text-text-muted tabular-nums">
            {Math.round(retouch.brighten * 100)}%
          </span>
        </div>
        <SliderTrack
          value={Math.round(retouch.brighten * 100)}
          min={0}
          max={100}
          step={1}
          ariaLabel={t("properties.retouch.brighten")}
          onChange={(v) => commit({ ...retouch, brighten: v / 100 })}
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-text-secondary">
            {t("properties.retouch.warmth")}
          </span>
          <span className="text-text-muted tabular-nums">
            {Math.round(retouch.warmth * 100)}
          </span>
        </div>
        <SliderTrack
          value={Math.round(retouch.warmth * 100)}
          min={-100}
          max={100}
          step={1}
          ariaLabel={t("properties.retouch.warmth")}
          onChange={(v) => commit({ ...retouch, warmth: v / 100 })}
        />
      </div>

      <p className="text-[10px] text-text-muted leading-snug">
        {t("properties.retouch.hint")}
      </p>
    </div>
  );
};
