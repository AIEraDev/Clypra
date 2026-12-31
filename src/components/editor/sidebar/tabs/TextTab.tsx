import React, { useState } from "react";
import { SearchIcon, CloseIcon } from "@/components/ui/icons";

import { Button } from "@/components/ui/Button";
import {
  TemplateDefinition,
  TemplateCustomization,
} from "@/features/text-templates/types";
import type { TabProps } from "../types";
import { getActiveSessionOrNull } from "@/core/runtime/ProjectSession";
import { useUIStore } from "@/store/uiStore";
import { TextEffectsApi } from "@/features/text-effects/api/textEffectsApi";
import { useTemplateStore } from "@/features/text-templates/templateStore";
import { useEffectsStore } from "@/features/text-effects/store/effectsStore";
import { TextEffectGrid } from "@/features/text-effects/components/TextEffectGrid";
import { EffectPreview as NewEffectPreview } from "@/features/text-effects/components/EffectPreview";
import { TemplateGrid } from "@/features/text-templates/components/TemplateGrid";
import { useFavoritesStore } from "@/store/favoritesStore";
import { useTranslation } from "@/i18n";
import { SubTabPills } from "@/components/editor/sidebar/SubTabPills";
import { AiCreationPanel } from "@/features/ai-creation/AiCreationPanel";
import { isKineticV1DevEnabled } from "@/features/text-templates/kineticV1DevFlag";

export const TextTab: React.FC<TabProps> = ({ onAddToTimeline }) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<"effects" | "templates" | "ai" | "yours">(
    "effects",
  );
  const [effectsSearch, setEffectsSearch] = useState<string>("");

  // Consume global favorites and downloads store
  const {
    favorites,
    downloadedEffects,
    downloadedTemplates,
    downloadingIds,
    toggleFavorite,
    startDownload,
    completeDownload,
    cancelDownload,
  } = useFavoritesStore();

  // Dynamic API states
  const { selectTemplate } = useTemplateStore();
  const { selectedEffect, clearSelected } = useEffectsStore();

  const handlePreview = async (item: any, type: "effect" | "template") => {
    const itemId = item.id;
    const isDownloaded =
      type === "template"
        ? downloadedTemplates.includes(itemId)
        : downloadedEffects.includes(itemId);

    if (downloadingIds.includes(itemId)) return;

    // Set the latest targeted preview ID immediately to track user intent and resolve race conditions
    useUIStore.getState().setPreviewMedia(itemId);

    if (!isDownloaded) {
      startDownload(itemId);
    }

    try {
      if (type === "template") {
        await selectTemplate(item);
        completeDownload(itemId, "template");

        // Only project to the preview player if this item is still the active preview target
        if (useUIStore.getState().previewMediaId === itemId) {
          // TemplateGrid owns category summaries and does not necessarily
          // populate templateStore.templates. selectTemplate resolves the
          // full payload into selectedTemplate, so use that authoritative
          // result instead of falling back to the summary object.
          const templateState = useTemplateStore.getState();
          const updatedTemplate =
            templateState.selectedTemplate?.id === itemId
              ? templateState.selectedTemplate
              : templateState.templates.find((t) => t.id === itemId) || item;
          useUIStore.getState().previewTextPreset(
            {
              ...updatedTemplate,
              presetType: "template",
              injectedData:
                updatedTemplate.templateData || updatedTemplate.lottieData,
            },
            type,
          );

          const session = getActiveSessionOrNull();
          session?.transportAuthority?.setActiveContext("source");
        }
      } else {
        const fullEffect = await TextEffectsApi.getFullEffect(
          item.category,
          itemId,
        );
        completeDownload(itemId, "effect");

        // Only project to the preview player if this item is still the active preview target
        if (useUIStore.getState().previewMediaId === itemId) {
          useUIStore.getState().previewTextPreset(fullEffect, type);

          const session = getActiveSessionOrNull();
          session?.transportAuthority?.setActiveContext("source");
        }
      }
    } catch (err) {
      console.error(`[Clypra:TextTab] Failed to load ${type} preview:`, err);
      cancelDownload(itemId);

      // Only project fallback if this item is still the active preview target
      if (useUIStore.getState().previewMediaId === itemId) {
        useUIStore.getState().previewTextPreset(item, type);
        const session = getActiveSessionOrNull();
        session?.transportAuthority?.setActiveContext("source");
      }
    }
  };

  // Sync category when tab changes to avoid blank grids
  const handleToggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    toggleFavorite(id);
  };

  const handleDownloadAndApply = async (
    item: any,
    type: "effect" | "template",
    e: React.MouseEvent,
  ) => {
    e.stopPropagation();
    const itemId = item.id;
    if (downloadingIds.includes(itemId)) return;

    const isDownloaded =
      type === "template"
        ? downloadedTemplates.includes(itemId)
        : downloadedEffects.includes(itemId);

    if (!isDownloaded) {
      startDownload(itemId);

      // Lazy load the full definition
      if (type === "effect") {
        try {
          const fullEffect = await TextEffectsApi.getFullEffect(
            item.category,
            item.id,
            item.revisionId ? { revisionId: item.revisionId } : {},
          );
          completeDownload(itemId, type);
          onAddToTimeline?.(
            {
              id: fullEffect.id,
              name: fullEffect.name,
              text: fullEffect.text || "CLYPRA",
              presetType: "effect",
              styleId: fullEffect.id,
              styleRevisionId:
                fullEffect.revisionId ??
                (fullEffect as any).revision?.revisionId,
              styleContentHash:
                fullEffect.contentHash ??
                (fullEffect as any).revision?.contentHash,
              styleSnapshot: (fullEffect as any).scene,
              effectDefinition: fullEffect,
            },
            "text",
          );
        } catch (err) {
          console.error(
            "[Clypra:TextTab] Failed to load effect on first apply:",
            err,
          );
          cancelDownload(itemId);
        }
      } else {
        try {
          await selectTemplate(item);
          completeDownload(itemId, type);
          onAddToTimeline?.(
            {
              name: item.name || item.label,
              presetType: "template",
              templateId: item.id,
              templateRevisionId:
                (item as any).revisionId ?? (item as any).revision?.revisionId,
              templateContentHash:
                (item as any).contentHash ??
                (item as any).revision?.contentHash,
              templateDefinition: item,
            },
            "text",
          );
        } catch (err) {
          console.error(
            "[Clypra:TextTab] Failed to load template on first apply:",
            err,
          );
          cancelDownload(itemId);
        }
      }
    } else {
      // Already downloaded — use cache, no network round-trip
      if (type === "effect") {
        const cachedEffect = useEffectsStore.getState().definitions[itemId];
        const targetEffect: any = cachedEffect || item;
        onAddToTimeline?.(
          {
            id: targetEffect.id,
            name: targetEffect.name,
            text: targetEffect.text || "CLYPRA",
            presetType: "effect",
            styleId: targetEffect.id,
            styleRevisionId:
              targetEffect.revisionId ?? targetEffect.revision?.revisionId,
            styleContentHash:
              targetEffect.contentHash ?? targetEffect.revision?.contentHash,
            styleSnapshot: targetEffect.scene,
            effectDefinition: targetEffect,
          },
          "text",
        );
      } else {
        // Quick apply template with default customization if bypass preview
        onAddToTimeline?.(
          {
            name: item.name || item.label,
            presetType: "template",
            templateId: item.id,
            templateRevisionId:
              (item as any).revisionId ?? (item as any).revision?.revisionId,
            templateContentHash:
              (item as any).contentHash ?? (item as any).revision?.contentHash,
            templateDefinition: item,
          },
          "text",
        );
      }
    }
  };

  const handleTemplateAdd = (
    template: TemplateDefinition,
    customization: TemplateCustomization,
  ) => {
    // We can pass the customization into the timeline payload for rendering later
    onAddToTimeline?.(
      {
        name: template.name || template.label,
        presetType: "template",
        templateId: template.id,
        templateRevisionId:
          (template as any).revisionId ??
          (template as any).revision?.revisionId,
        templateContentHash:
          (template as any).contentHash ??
          (template as any).revision?.contentHash,
        templateDefinition: template,
        customization: customization,
      },
      "text",
    );
    // Go back to grid and exit source preview mode
    useUIStore.getState().exitSourceMode();
    const session = getActiveSessionOrNull();
    session?.transportAuthority?.setActiveContext("program");
  };

  const handleNewEffectApply = (text: string, effect: any) => {
    onAddToTimeline?.(
      {
        id: effect.id,
        name: effect.name,
        text: text || "CLYPRA",
        presetType: "effect",
        styleId: effect.id,
        styleRevisionId: effect.revisionId ?? effect.revision?.revisionId,
        styleContentHash: effect.contentHash ?? effect.revision?.contentHash,
        styleSnapshot: effect.scene,
        effectDefinition: effect, // ← Pass the full effect definition
      },
      "text",
    );
  };

  if (selectedEffect) {
    return (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-surface/5 p-4 justify-center">
        <NewEffectPreview
          onApply={handleNewEffectApply}
          onCancel={clearSelected}
        />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-surface/5 select-none">
      {/* ── Top Header Control Navigation Row (Overflows X) ────────────── */}
      <div className="flex items-center gap-2.5 p-1 border-b border-border/50 shrink-0 bg-surface/10">
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 flex items-center justify-center gap-1 h-min px-2 py-0.5 cursor-pointer bg-accent/10 rounded-sm transition-all text-[12px] text-accent-soft hover:bg-accent/20 border border-accent/20"
          onClick={() => onAddToTimeline?.({ name: "Text" }, "text")}
        >
          Add Text
        </Button>

        <div className="w-px h-5 bg-border/80 shrink-0" />

        {isKineticV1DevEnabled() && (
          <span
            data-testid="kinetic-dev-badge"
            className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-amber-950 bg-amber-300"
          >
            KINETIC DEV
          </span>
        )}

        <SubTabPills
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel={t("sidebar.tabs.text")}
          items={[
            { value: "effects", label: t("effects.textEffects") },
            { value: "templates", label: t("effects.templates") },
            { value: "ai", label: "AI Create" },
            {
              value: "yours",
              label: t("properties.animation.favorites"),
              count: favorites.length,
            },
          ]}
        />
      </div>

      {/* ── Effects search bar (only shown on effects tab) ── */}
      {activeTab === "effects" && (
        <div className="shrink-0 px-2 py-1.5 border-b border-border/30">
          <div className="relative flex items-center">
            <SearchIcon
              size={11}
              className="absolute left-2 text-text-muted/60 pointer-events-none"
            />
            <input
              type="text"
              value={effectsSearch}
              onChange={(e) => setEffectsSearch(e.target.value)}
              placeholder="Search effects…"
              className="w-full bg-surface-raised/40 border border-border/40 rounded-md pl-6 pr-6 py-1 text-[11px] text-text-primary outline-none transition-colors"
            />
            {effectsSearch && (
              <button
                onClick={() => setEffectsSearch("")}
                className="absolute right-2 text-text-muted/60 hover:text-text-primary transition-colors"
              >
                <CloseIcon size={11} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Main content Scrollable Grid area ───────────────────────── */}
      <div className="grow overflow-y-auto scrollbar-thin">
        <>
          {/* Yours/Favorites — rendered by TemplateGrid filtered to favorites */}
          {activeTab === "yours" && (
            <div className="p-2">
              <h4 className="text-xs font-semibold text-text-muted mb-2.5 uppercase tracking-wide">
                Favorites ({favorites.length})
              </h4>
              {favorites.length === 0 ? (
                <p className="text-xs text-text-muted/60 italic py-2 pl-1">
                  Heart an effect or template to save it here.
                </p>
              ) : (
                <p className="text-xs text-text-muted/60 italic py-2 pl-1">
                  Switch to Effects or Templates to manage your favorites.
                </p>
              )}
            </div>
          )}

          {/* Text Effects Display Grid */}
          {activeTab === "effects" && (
            <TextEffectGrid
              searchQuery={effectsSearch}
              onAddToTimeline={onAddToTimeline}
            />
          )}

          {/* AI Creation with Claude (Release 6) */}
          {activeTab === "ai" && <AiCreationPanel />}

          {/* Templates Display Grid — per-category fetch via TemplateGrid */}
          {activeTab === "templates" && (
            <TemplateGrid
              onPreview={(template) => handlePreview(template, "template")}
              onApply={(template, e) =>
                handleDownloadAndApply(template, "template", e)
              }
            />
          )}
        </>
      </div>
    </div>
  );
};
