import { useState, useEffect, useRef, useCallback } from "react";
import { useEffectsStore } from "../store/effectsStore";
import { EffectCard } from "@/components/ui/EffectCard";
import { TextEffectsApi, TEXT_EFFECT_CATEGORIES } from "../api/textEffectsApi";
import type { TextEffectDefinition } from "../types/types";
import { useFavoritesStore } from "@/store/favoritesStore";
import { usePrivateLibraryStore } from "@/store/privateLibraryStore";
import { useAccountStore } from "@/store/accountStore";
import { useUIStore } from "@/store/uiStore";
import { getActiveSessionOrNull } from "@/core/runtime/ProjectSession";

const CATEGORIES = TEXT_EFFECT_CATEGORIES;

/** Cooldown after a successful apply before the button re-enables (ms). */
const APPLY_COOLDOWN_MS = 400;

interface TextEffectGridProps {
  searchQuery?: string;
  onAddToTimeline?: (payload: any, type: any) => void;
}

export function TextEffectGrid({
  searchQuery = "",
  onAddToTimeline,
}: TextEffectGridProps) {
  const [activeCategory, setActiveCategory] = useState<string>("essentials");
  const { index, indexLoading, indexError, loadCategory } = useEffectsStore();

  // Consume global favorites and downloads store
  const {
    favorites,
    downloadedEffects,
    downloadingIds,
    toggleFavorite,
    startDownload,
    completeDownload,
    cancelDownload,
  } = useFavoritesStore();

  const privateLibraryItems = usePrivateLibraryStore((s) => s.items);
  const savePrivateItem = usePrivateLibraryStore((s) => s.saveItem);
  const deletePrivateItem = usePrivateLibraryStore((s) => s.deleteItem);
  const accountToken = useAccountStore((s) => s.token);
  const [bookmarkingIds, setBookmarkingIds] = useState<Set<string>>(new Set());

  const isEffectBookmarked = useCallback(
    (id: string) =>
      privateLibraryItems.some(
        (item) =>
          item.kind === "text-effect" &&
          item.id === id &&
          item.deletedAt === null,
      ),
    [privateLibraryItems],
  );

  const handleToggleBookmark = async (effect: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const itemId = effect.id;
    if (bookmarkingIds.has(itemId)) return;

    if (isEffectBookmarked(itemId)) {
      await deletePrivateItem("text-effect", itemId);
      return;
    }

    setBookmarkingIds((prev) => new Set([...prev, itemId]));
    try {
      const cached = useEffectsStore.getState().definitions[itemId];
      const fullEffect =
        cached ??
        (await TextEffectsApi.getFullEffect(
          effect.category,
          itemId,
          effect.revisionId ? { revisionId: effect.revisionId } : {},
        ));
      const payload = (fullEffect || effect) as unknown as Record<string, unknown>;
      await savePrivateItem({
        kind: "text-effect",
        payload,
        syncMode: accountToken ? "cloud-sync" : "device-only",
      });
    } catch (err) {
      console.error("[TextEffectGrid] Failed to bookmark effect:", err);
    } finally {
      setBookmarkingIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
    }
  };

  // Track which effect IDs are currently being applied (in-flight guard).
  const [applyingIds, setApplyingIds] = useState<Set<string>>(new Set());
  const cooldownTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );

  // Load index when category changes
  useEffect(() => {
    loadCategory(activeCategory);
  }, [activeCategory, loadCategory]);

  // Periodic 30-minute background auto-refresh
  useEffect(() => {
    const timer = setInterval(
      () => {
        loadCategory(activeCategory, { forceRefresh: true });
      },
      30 * 60 * 1000,
    );
    return () => clearInterval(timer);
  }, [activeCategory, loadCategory]);

  // Cleanup cooldown timers on unmount
  useEffect(() => {
    return () => {
      cooldownTimers.current.forEach((t) => clearTimeout(t));
    };
  }, []);

  const items = index[activeCategory] ?? [];
  const filteredItems = items.filter((item) =>
    item.name.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const handleToggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    toggleFavorite(id);
  };

  const applyEffectToTimeline = useCallback(
    (effect: any) => {
      onAddToTimeline?.(
        {
          id: effect.id,
          name: effect.name,
          text: effect.text || "CLYPRA",
          presetType: "effect",
          styleId: effect.id,
          styleRevisionId: effect.revisionId ?? effect.revision?.revisionId,
          styleContentHash: effect.contentHash ?? effect.revision?.contentHash,
          styleSnapshot: effect.scene,
          effectDefinition: effect,
        },
        "text",
      );
    },
    [onAddToTimeline],
  );

  /** Mark an itemId as no longer applying after a short cooldown. */
  const scheduleApplyRelease = useCallback((itemId: string) => {
    // Cancel any existing timer for this ID
    const existing = cooldownTimers.current.get(itemId);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      setApplyingIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
      cooldownTimers.current.delete(itemId);
    }, APPLY_COOLDOWN_MS);
    cooldownTimers.current.set(itemId, timer);
  }, []);

  const handleDownloadAndApply = async (item: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const itemId = item.id;

    // Strict in-flight guard: reject if already downloading OR already applying
    if (downloadingIds.includes(itemId) || applyingIds.has(itemId)) return;

    // Mark as applying immediately so subsequent fast clicks are dropped
    setApplyingIds((prev) => new Set([...prev, itemId]));

    try {
      const cachedEffect = useEffectsStore.getState().definitions[itemId];

      if (downloadedEffects.includes(itemId) && cachedEffect) {
        // ── Fast path: already downloaded — use cached definition, no network call ──
        applyEffectToTimeline(cachedEffect);
        return;
      }

      // ── Slow path: first download ──
      startDownload(itemId);
      try {
        const fullEffect = await TextEffectsApi.getFullEffect(
          item.category,
          item.id,
          item.revisionId ? { revisionId: item.revisionId } : {},
        );
        completeDownload(itemId, "effect");
        applyEffectToTimeline(fullEffect || item);
      } catch (err) {
        console.error("[TextEffectGrid] Failed to load effect:", err);
        cancelDownload(itemId);
      }
    } finally {
      // Release the in-flight guard after a short cooldown so rapid double-
      // clicks are still absorbed, but the button eventually re-enables.
      scheduleApplyRelease(itemId);
    }
  };

  const handlePreview = async (item: any) => {
    console.log(
      `[EffectGrid:Preview] 👁️ Preview requested for: ${item.name} (${item.id})`,
    );

    const itemId = item.id;
    const isDownloaded = downloadedEffects.includes(itemId);

    if (downloadingIds.includes(itemId)) {
      console.log(`[EffectGrid:Preview] ⏸️ Already downloading: ${item.id}`);
      return;
    }

    // Set the latest targeted preview ID immediately to track user intent and resolve race conditions
    useUIStore.getState().setPreviewMedia(itemId);
    console.log(`[EffectGrid:Preview] 🎯 Set preview target: ${itemId}`);

    if (!isDownloaded) {
      console.log(
        `[EffectGrid:Preview] 📥 Effect not downloaded, starting download: ${itemId}`,
      );
      startDownload(itemId);
    } else {
      console.log(
        `[EffectGrid:Preview] ✅ Effect already downloaded: ${itemId}`,
      );
    }

    try {
      const startTime = performance.now();

      // Resolve the full effect configuration.
      // A Studio publish can update an effect without changing its id. Source
      // preview must therefore validate against the latest definition rather
      // than replaying an older memory/IndexedDB copy.
      const fullEffect = await TextEffectsApi.getFullEffect(
        item.category,
        itemId,
        {
          forceRefresh: true,
          ...(item.revisionId ? { revisionId: item.revisionId } : {}),
        },
      );

      const loadTime = (performance.now() - startTime).toFixed(2);
      console.log(
        `[EffectGrid:Preview] ✅ Effect loaded in ${loadTime}ms: ${itemId}`,
      );

      // Mark as downloaded
      completeDownload(itemId, "effect");
      console.log(`[EffectGrid:Preview] ✅ Marked as downloaded: ${itemId}`);

      // Only project to the preview player if this item is still the active preview target
      if (useUIStore.getState().previewMediaId === itemId) {
        console.log(
          `[EffectGrid:Preview] 🎬 Sending to preview player: ${itemId}`,
        );

        // Send directly to the main preview player — same as template preview flow
        useUIStore.getState().previewTextPreset(fullEffect, "effect");

        // Activate transport source context
        const session = getActiveSessionOrNull();
        session?.transportAuthority?.setActiveContext("source");

        console.log(`[EffectGrid:Preview] ✅ Preview active for: ${itemId}`);
      } else {
        console.log(
          `[EffectGrid:Preview] ⚠️ Preview cancelled - target changed to: ${useUIStore.getState().previewMediaId}`,
        );
      }
    } catch (e) {
      console.error(
        `[EffectGrid:Preview] ❌ Failed to load effect ${itemId}:`,
        e,
      );
      cancelDownload(itemId);

      // Fallback: still preview with partial data if this item is still the active target
      if (useUIStore.getState().previewMediaId === itemId) {
        console.log(
          `[EffectGrid:Preview] 🔄 Fallback preview with partial data: ${itemId}`,
        );
        useUIStore.getState().previewTextPreset(item, "effect");
        const session = getActiveSessionOrNull();
        session?.transportAuthority?.setActiveContext("source");
      }
    }
  };

  // Convert EffectIndexItem to TextEffectDefinition for the UI component
  const convertToEffectDefinition = (item: any): TextEffectDefinition => {
    return {
      ...item,
      text: "CLYPRA",
      description: item.description || "",
      tags: item.tags || [],
      font: {
        family: "Inter",
        weight: 700,
        style: "normal",
        letterSpacing: 0,
        lineHeight: 1.2,
      },
      fills: [],
      strokes: [],
      shadows: [],
    };
  };

  return (
    <div className="flex flex-col h-full bg-surface/5">
      {/* ── Category tabs ───────────────────────────────────── */}
      <div className="relative shrink-0 border-b border-border/40 bg-surface/5">
        {/* <div className="absolute left-0 top-0 bottom-0 w-3 bg-linear-to-l to-surface from-transparent pointer-events-none" /> */}
        <div
          className="flex overflow-x-auto gap-0.5 p-1 whitespace-nowrap"
          style={{ scrollbarWidth: "none" }}
        >
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={`px-2 py-1 capitalize text-[11px] font-medium rounded transition-colors cursor-pointer hover:bg-accent/10 hover:text-accent ${activeCategory === cat ? "bg-accent/10 text-accent" : "text-text-muted"}`}
            >
              {cat}
            </button>
          ))}
        </div>
        {/* <div className="absolute right-0 top-0 bottom-0 w-3 bg-linear-to-l from-surface to-transparent pointer-events-none" /> */}
      </div>

      {/* ── Grid body ───────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto p-1 scrollbar-thin">
        {indexLoading && <GridSkeleton />}

        {indexError && (
          <div className="flex flex-col items-center justify-center h-40 gap-2">
            <p className="text-sm text-text-muted">{indexError}</p>
            <button
              onClick={() => loadCategory(activeCategory)}
              className="text-xs text-accent underline cursor-pointer hover:text-accent-soft"
            >
              Retry
            </button>
          </div>
        )}

        {!indexLoading && !indexError && filteredItems.length === 0 && (
          <div className="flex flex-col items-center justify-center h-40 gap-1 text-xs text-text-muted">
            <p>No matching effects found</p>
            <p className="opacity-60">Try searching for other styles</p>
          </div>
        )}

        {!indexLoading && !indexError && filteredItems.length > 0 && (
          <div className="grid grid-cols-3 gap-1.5">
            {filteredItems.map((effect) => (
              <EffectCard
                key={effect.id}
                effect={convertToEffectDefinition(effect)}
                isFavorite={favorites.includes(effect.id)}
                isBookmarked={isEffectBookmarked(effect.id)}
                isDownloading={downloadingIds.includes(effect.id)}
                isDownloaded={downloadedEffects.includes(effect.id)}
                isApplying={applyingIds.has(effect.id)}
                onFavorite={(e) => handleToggleFavorite(effect.id, e)}
                onBookmark={(e) => void handleToggleBookmark(effect, e)}
                onApply={(e) => handleDownloadAndApply(effect, e)}
                onPreview={() => handlePreview(effect)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function GridSkeleton() {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {Array.from({ length: 9 }).map((_, i) => (
        <div
          key={i}
          className="rounded-xl bg-surface-elevated animate-pulse aspect-square"
          style={{ animationDelay: `${i * 45}ms` }}
        />
      ))}
    </div>
  );
}
