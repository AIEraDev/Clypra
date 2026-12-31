import { create } from "zustand";
import {
  TemplateDefinition,
  TemplateCustomization,
  TemplateCategory,
  RenderedFrameSequence,
} from "./types";
import { renderToFrameSequence } from "./FrameRenderer";
import { TextEffectsApi } from "@/features/text-effects/api/textEffectsApi";
import { resolveTextTemplateArtifact } from "@clypra-studio/engine";
import { buildDevIntroPopV1TemplateEntry, isKineticV1DevEnabled } from "./kineticV1DevFlag";

interface TemplateState {
  templates: TemplateDefinition[];
  selectedTemplate: TemplateDefinition | null;
  customization: TemplateCustomization;
  isRendering: boolean;
  isLoading: boolean;
  isApiConnected: boolean;
  renderProgress: number; // 0–100
  activeCategory: TemplateCategory | "all";
  searchQuery: string;

  // Actions
  loadTemplates: () => Promise<void>;
  selectTemplate: (template: TemplateDefinition | null) => Promise<void>;
  updateCustomization: (partial: Partial<TemplateCustomization>) => void;
  setCategory: (category: TemplateCategory | "all") => void;
  setSearchQuery: (query: string) => void;
  startRender: () => Promise<RenderedFrameSequence>;
  cancelRender: () => void;
  preloadTemplatesAndFontsForClips: (clips: any[]) => Promise<void>;
  reset: () => void;
}

let renderCancelToken = { cancelled: false };

export const useTemplateStore = create<TemplateState>((set, get) => ({
  templates: [],
  selectedTemplate: null,
  customization: {
    primaryText: "Clypra",
    secondaryText: "",
    accentText: "",
  },
  isRendering: false,
  isLoading: false,
  isApiConnected: false,
  renderProgress: 0,
  activeCategory: "all",
  searchQuery: "",

  loadTemplates: async () => {
    set({ isLoading: true });

    try {
      // The template API owns the revision-aware IndexedDB cache. Do not put
      // the catalog through the generic localStorage API cache as well.
      const apiTemplates = await TextEffectsApi.getTemplatesIndex();
      const templates = isKineticV1DevEnabled()
        ? [
            ...apiTemplates.filter((t) => t.id !== "kinetic-intro-pop-v1"),
            buildDevIntroPopV1TemplateEntry(),
          ]
        : apiTemplates;

      set({
        templates,
        isApiConnected: true,
        isLoading: false,
      });
    } catch (err) {
      console.warn(
        "[Clypra:TemplateStore] Failed to fetch templates from API:",
        err,
      );
      set({
        templates: [],
        isApiConnected: false,
        isLoading: false,
      });
    }
  },

  selectTemplate: async (template) => {
    if (!template) {
      set({
        selectedTemplate: null,
        customization: {
          primaryText: "Clypra",
          secondaryText: "",
          accentText: "",
        },
      });
      return;
    }

    let loadedTemplate = { ...template };

    // Check if template data is already loaded
    const existingPayload = [
      loadedTemplate.templateData,
      loadedTemplate.lottieData,
      loadedTemplate,
    ].find((candidate) => Boolean(resolveTextTemplateArtifact(candidate)));
    if (!existingPayload) {
      try {
        set({ isLoading: true });
        const revisionId = (loadedTemplate as any).revisionId;
        const data = revisionId
          ? await TextEffectsApi.getTemplateData(
              loadedTemplate.category,
              loadedTemplate.id,
              { revisionId },
            )
          : await TextEffectsApi.getTemplateData(
              loadedTemplate.category,
              loadedTemplate.id,
            );
        loadedTemplate.templateData = data;
        loadedTemplate.lottieData = data;

        // TextEffectsApi owns the revision-aware persistent cache. Keep only
        // the resolved payload in the Zustand session store.
        set((state) => ({
          templates: state.templates.map((t) =>
            t.id === loadedTemplate.id
              ? { ...t, templateData: data, lottieData: data }
              : t,
          ),
          isLoading: false,
        }));
      } catch (err) {
        console.error(
          `[Clypra:TemplateStore] Failed to load template data for template ${loadedTemplate.id}:`,
          err,
        );
        set({ isLoading: false });
        loadedTemplate.templateData = {};
        loadedTemplate.lottieData = {};
      }
    }

    // Initialize customisation with defaults from the selected template
    const fullTemplate =
      loadedTemplate.templateData ||
      loadedTemplate.lottieData ||
      loadedTemplate;
    const artifact = resolveTextTemplateArtifact(fullTemplate);
    const textLayers = (artifact?.document.nodes || []).filter(
      (node: any) => node.type === "text",
    ) as any[];
    const primary =
      textLayers.find((tl) => tl.role === "primary")?.text ||
      textLayers[0]?.text ||
      "Clypra";
    const secondary =
      textLayers.find((tl) => tl.role === "secondary")?.text || "";
    const accent = textLayers.find((tl) => tl.role === "accent")?.text || "";

    set({
      selectedTemplate: loadedTemplate,
      customization: {
        primaryText: primary,
        secondaryText: secondary,
        accentText: accent,
      },
    });
  },

  updateCustomization: (partial) => {
    set((state) => ({
      customization: {
        ...state.customization,
        ...partial,
      },
    }));
  },

  setCategory: (category) => {
    set({ activeCategory: category });
  },

  setSearchQuery: (query) => {
    set({ searchQuery: query });
  },

  startRender: async (): Promise<RenderedFrameSequence> => {
    const selected = get().selectedTemplate;
    if (!selected) {
      throw new Error("No template selected for rendering");
    }

    set({ isRendering: true, renderProgress: 0 });
    renderCancelToken.cancelled = false;
    const activeToken = renderCancelToken;

    try {
      // 1. Prepare customizable Template object
      let data = selected.templateData || selected.lottieData || selected;

      // Ensure template data is dynamically fetched if we bypass standard select
      if (!resolveTextTemplateArtifact(data)) {
        try {
          data = await TextEffectsApi.getTemplateData(
            selected.category,
            selected.id,
          );
        } catch (e) {
          data = selected;
        }
      }

      // 2. Perform the frame-by-frame render
      const sequence = await renderToFrameSequence(
        data,
        get().customization,
        (progress) => {
          if (activeToken.cancelled) {
            throw new Error("Render cancelled by user");
          }
          set({ renderProgress: progress });
        },
      );

      set({ isRendering: false, renderProgress: 100 });
      return sequence;
    } catch (err: any) {
      set({ isRendering: false, renderProgress: 0 });
      throw err;
    }
  },

  cancelRender: () => {
    renderCancelToken.cancelled = true;
    set({ isRendering: false, renderProgress: 0 });
  },

  preloadTemplatesAndFontsForClips: async (clips: any[]) => {
    if (!clips?.length) return;

    // Filter clips that have templateId
    const templateIds = Array.from(
      new Set(
        clips
          .map((clip) => clip?.templateId)
          .filter(
            (id): id is string => typeof id === "string" && id.length > 0,
          ),
      ),
    );

    if (templateIds.length === 0) return;

    try {
      // 1. Ensure templates list is loaded (check cache first)
      let templates = get().templates;
      if (templates.length === 0) {
        await get().loadTemplates();
        templates = get().templates;
      }

      // 2. Fetch template data for each missing template (check cache first)
      const fontDescriptors: {
        family: string;
        weight: number;
        style: "normal" | "italic";
      }[] = [];

      await Promise.all(
        templateIds.map(async (id) => {
          const rawTemplate = templates.find((t) => t.id === id);
          if (!rawTemplate) return;

          let templateData = rawTemplate.templateData || rawTemplate.lottieData;

          if (!templateData) {
            try {
              const revisionId = (rawTemplate as any).revisionId;
              templateData = revisionId
                ? await TextEffectsApi.getTemplateData(
                    rawTemplate.category,
                    rawTemplate.id,
                    { revisionId },
                  )
                : await TextEffectsApi.getTemplateData(
                    rawTemplate.category,
                    rawTemplate.id,
                  );

              set((state) => ({
                templates: state.templates.map((t) =>
                  t.id === id
                    ? { ...t, templateData, lottieData: templateData }
                    : t,
                ),
              }));

              import("@/store/timelineStore")
                .then(({ useTimelineStore }) => {
                  useTimelineStore.getState().incrementEpoch();
                })
                .catch(() => {});
            } catch (err) {
              console.error(
                `[Clypra:TemplateStore] Preload failed for template ${id}:`,
                err,
              );
              return;
            }
          }

          const artifact = resolveTextTemplateArtifact(templateData);
          if (artifact) {
            for (const node of artifact.document.nodes) {
              const family = (node as any).style?.fontFamily;
              if (family)
                fontDescriptors.push({
                  family,
                  weight: (node as any).style?.fontWeight ?? 400,
                  style: "normal",
                });
            }
            // Collect fonts from template layers
          } else if (templateData && templateData.layers) {
            for (const layer of templateData.layers) {
              if (layer.kind === "text" && layer.fontFamily) {
                fontDescriptors.push({
                  family: layer.fontFamily,
                  weight: layer.fontWeight || 400,
                  style: "normal" as const,
                });
              }
            }
          }
        }),
      );

      // 3. Preload all collected fonts
      if (fontDescriptors.length > 0) {
        const { getFontLoader } = await import("@/core/fonts/FontLoader");
        try {
          await getFontLoader().ensureFonts(fontDescriptors);
          const { useTimelineStore } = await import("@/store/timelineStore");
          useTimelineStore.getState().incrementEpoch();
        } catch (fontErr) {
          console.warn(
            "[Clypra:TemplateStore] Failed to preload template fonts:",
            fontErr,
          );
        }
      }
    } catch (err) {
      console.warn(
        "[Clypra:TemplateStore] Preload templates and fonts failed:",
        err,
      );
    }
  },

  reset: () => {
    get().cancelRender();
    set({
      selectedTemplate: null,
      customization: {
        primaryText: "Clypra",
        secondaryText: "",
        accentText: "",
      },
      isRendering: false,
      renderProgress: 0,
      activeCategory: "all",
      searchQuery: "",
    });
  },
}));
