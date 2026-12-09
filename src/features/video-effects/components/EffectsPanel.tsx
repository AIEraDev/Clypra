/**
 * Main Effects Panel Component
 * Video Effects (renderer-based) and Body Effects only
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { EffectPicker } from "./EffectPicker";
import { RendererEffectsBrowser } from "./RendererEffectsBrowser";
import { VideoEffectsApi } from "../api/videoEffectsApi";
import type { EffectPreset } from "../types";
import type { EffectRenderer as EffectRendererType } from "@clypra-studio/engine";
import type { TabType } from "@/components/editor/sidebar";

export const VIDEO_EFFECT_CATEGORIES = [
  { id: "light", labelKey: "effects.categories.light" },
  { id: "film", labelKey: "effects.categories.film" },
  { id: "optical", labelKey: "effects.categories.optical" },
  { id: "distortion", labelKey: "effects.categories.distortion" },
  { id: "stylize", labelKey: "effects.categories.stylize" },
] as const;

const BODY_EFFECT_CATEGORIES = [
  { id: "all", name: "All" },
  { id: "trending", name: "Trending" },
  { id: "motion", name: "Motion" },
  { id: "aura", name: "Aura" },
  { id: "wings", name: "Wings" },
  { id: "energy", name: "Energy" },
  { id: "fun", name: "Fun" },
];

type EffectTab = "video" | "body";

export interface EffectsPanelProps {
  onAddToTimeline?: (item: any, type: TabType) => void;
}

type EffectCategoryOption = {
  id: string;
  labelKey?: string;
  name?: string;
};

function parseManifestCategories(
  manifest: any,
  includeAll = false,
): EffectCategoryOption[] | null {
  const raw = manifest?.categories;
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const parsed: EffectCategoryOption[] = [];
  for (const item of raw) {
    if (typeof item === "string") {
      parsed.push({ id: item, name: item });
    } else if (item && typeof item.id === "string") {
      if (typeof item.count === "number" && item.count <= 0) continue;
      parsed.push({
        id: item.id,
        name: typeof item.name === "string" ? item.name : item.id,
      });
    }
  }

  if (parsed.length === 0) return null;

  if (includeAll && !parsed.some((c) => c.id.toLowerCase() === "all")) {
    parsed.unshift({ id: "all", name: "All" });
  }
  return parsed;
}

export function EffectsPanel({ onAddToTimeline }: EffectsPanelProps) {
  const { t, i18n } = useTranslation();
  const [activeTab, setActiveTab] = useState<EffectTab>("video");
  const [selectedCategory, setSelectedCategory] = useState<string>("light");
  const [videoCategories, setVideoCategories] = useState<
    EffectCategoryOption[]
  >(() => [...VIDEO_EFFECT_CATEGORIES]);
  const [bodyCategories, setBodyCategories] = useState<
    EffectCategoryOption[]
  >(() => [...BODY_EFFECT_CATEGORIES]);

  useEffect(() => {
    let cancelled = false;

    VideoEffectsApi.getVideoEffectsManifest()
      .then((manifest) => {
        if (cancelled) return;
        const cats = parseManifestCategories(manifest, false);
        if (cats) {
          setVideoCategories(cats);
          setSelectedCategory((prev) =>
            activeTab === "video" && !cats.some((c) => c.id === prev)
              ? cats[0].id
              : prev,
          );
        }
      })
      .catch(() => {
        // Keep fallback VIDEO_EFFECT_CATEGORIES
      });

    VideoEffectsApi.getBodyEffectsManifest()
      .then((manifest) => {
        if (cancelled) return;
        const cats = parseManifestCategories(manifest, true);
        if (cats) {
          setBodyCategories(cats);
          setSelectedCategory((prev) =>
            activeTab === "body" && !cats.some((c) => c.id === prev)
              ? cats[0].id
              : prev,
          );
        }
      })
      .catch(() => {
        // Keep fallback BODY_EFFECT_CATEGORIES
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleTabChange = (tab: EffectTab) => {
    setActiveTab(tab);
    // Set default category based on tab
    if (tab === "video") {
      setSelectedCategory(videoCategories[0]?.id ?? "light");
    } else if (tab === "body") {
      setSelectedCategory(
        bodyCategories.some((c) => c.id === "trending")
          ? "trending"
          : (bodyCategories[0]?.id ?? "all"),
      );
    }
  };

  const handleEffectSelect = (effect: EffectPreset) => {
    if (onAddToTimeline) {
      onAddToTimeline(effect, "body-effects");
    }
  };

  const handleRendererEffectSelect = (_effectId: EffectRendererType) => {
    // Effect selected
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-surface/5 select-none">
      {/* Top Header Control Navigation Row */}
      <div className="flex items-center gap-1.5 p-1 border-b border-border/50 shrink-0 bg-surface/10">
        {/* Video/Body Tabs */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => handleTabChange("video")}
            className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-all cursor-pointer ${activeTab === "video" ? "bg-accent text-white" : "text-text-muted hover:text-text-primary hover:bg-surface-hover"}`}
          >
            Video
          </button>
          <button
            onClick={() => handleTabChange("body")}
            className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-all cursor-pointer ${activeTab === "body" ? "bg-accent text-white" : "text-text-muted hover:text-text-primary hover:bg-surface-hover"}`}
          >
            Body
          </button>
        </div>

        <div className="w-[2px] h-full bg-accent" />

        {/* Category Pills - Scrollable */}
        <div
          className="flex gap-1 overflow-x-auto scrollbar-none"
          style={{ scrollbarWidth: "none" }}
        >
          {activeTab === "video" &&
            videoCategories.map((cat) => {
              const labelKey = cat.labelKey ?? `effects.categories.${cat.id}`;
              const label = i18n.exists(labelKey)
                ? t(labelKey)
                : (cat.name ?? cat.id);
              return (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`shrink-0 cursor-pointer rounded px-2 py-0.5 text-[11px] font-semibold transition-colors flex items-center hover:bg-accent/10 hover:text-accent ${selectedCategory === cat.id ? "bg-accent/10 text-accent" : "text-text-muted"}`}
                >
                  <span>{label}</span>
                </button>
              );
            })}
          {activeTab === "body" &&
            bodyCategories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`shrink-0 cursor-pointer rounded px-2 py-0.5 text-[11px] font-semibold transition-colors flex items-center hover:bg-accent/10 hover:text-accent ${selectedCategory === cat.id ? "bg-accent/10 text-accent" : "text-text-muted"}`}
              >
                <span>{cat.name ?? cat.id}</span>
              </button>
            ))}
        </div>
      </div>

      {/* Tab Content */}
      <div className="grow overflow-y-auto scrollbar-thin">
        {activeTab === "video" && (
          <RendererEffectsBrowser
            onEffectSelect={handleRendererEffectSelect}
            onAddToTimeline={onAddToTimeline}
            showApplyButton={true}
            selectedCategory={selectedCategory}
          />
        )}
        {activeTab === "body" && (
          <EffectPicker
            selectedCategory={selectedCategory}
            onSelect={handleEffectSelect}
          />
        )}
      </div>
    </div>
  );
}
