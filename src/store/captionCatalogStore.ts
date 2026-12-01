import { create } from "zustand";
import { TextEffectsApi } from "@/features/text-effects/api/textEffectsApi";
import {
  BUILTIN_CAPTION_STYLES,
  mergeCaptionCatalog,
  type CaptionCatalogEntry,
  type CaptionCatalogStatus,
} from "@/features/subtitles/captionCatalog";

interface CaptionCatalogState {
  entries: CaptionCatalogEntry[];
  selectedStyleId: string | null;
  status: CaptionCatalogStatus;
  error: string | null;
  source: "network" | "cache" | null;
  load: (forceRefresh?: boolean) => Promise<void>;
  selectStyle: (id: string | null) => void;
}

export const useCaptionCatalogStore = create<CaptionCatalogState>((set) => ({
  entries: BUILTIN_CAPTION_STYLES,
  selectedStyleId: BUILTIN_CAPTION_STYLES[0]?.id ?? null,
  status: "idle",
  error: null,
  source: null,

  load: async (forceRefresh = false) => {
    set({ status: "loading", error: null });
    try {
      const result = await TextEffectsApi.getCaptionTemplates({ forceRefresh });
      const entries = mergeCaptionCatalog(result.entries);
      set((state) => ({
        entries,
        status: result.source === "cache" ? "stale" : "ready",
        source: result.source,
        selectedStyleId:
          state.selectedStyleId && entries.some((entry) => entry.id === state.selectedStyleId)
            ? state.selectedStyleId
            : entries[0]?.id ?? null,
      }));
      if (result.source === "cache") {
        // Stale-while-revalidate: keep the offline copy visible while a fresh
        // network result updates it in the background.
        void TextEffectsApi.getCaptionTemplates({ forceRefresh: true })
          .then((fresh) => set({ entries: mergeCaptionCatalog(fresh.entries), status: "ready", source: "network", error: null }))
          .catch(() => {
            // The cached copy remains usable while offline.
          });
      }
    } catch (error) {
      set({
        entries: BUILTIN_CAPTION_STYLES,
        status: typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "error",
        source: null,
        error: error instanceof Error ? error.message : "Caption catalog unavailable",
        selectedStyleId: BUILTIN_CAPTION_STYLES[0]?.id ?? null,
      });
    }
  },

  selectStyle: (id) => set({ selectedStyleId: id }),
}));
