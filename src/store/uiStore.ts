/**
 * UI Store
 *
 * OWNERSHIP: Ephemeral UI interaction state
 * PERSISTENCE: Non-persistent (reset on project switch)
 * MUTABILITY: Mutable (user interactions)
 *
 * Responsibilities:
 * - Track current selections (clips, tracks)
 * - Manage preview mode (program vs source)
 * - Handle source mode state (in/out points)
 * - UI-only state that doesn't affect render output
 *
 * Does NOT:
 * - Persist to disk (intentionally ephemeral)
 * - Own timeline data (timelineStore owns that)
 * - Manage runtime resources (ProjectSession handles that)
 * - Manage transform state (TransformController handles that)
 * - Manage viewport state (ViewportController handles that)
 *
 * Architecture principle:
 * This is session-scoped interaction state. It's reset by ProjectSession
 * on project switch because selections don't carry across projects.
 *
 * High-frequency interactions (>4Hz) are managed by imperative controllers:
 * - Transform drag → TransformController
 * - Viewport zoom/pan → ViewportController
 *
 * This store only contains user action state (<4Hz).
 *
 * Future consideration:
 * Some "UI" state may become workspace state (layouts, bookmarks, etc.)
 * and should migrate to a separate persistentWorkspaceStore.
 */

import { create } from "zustand";
import type { MediaAsset } from "@/types";
import { useTimelineStore } from "@/store/timelineStore";
import { hideNativeSurfaceWhenIdle } from "@/core/runtime/nativeSurfaceLifecycle";
import { getPlaybackClock } from "@/core/playback/PlaybackClock";

interface UIStore {
  selectedClipIds: string[]; // Multi-select support
  selectedGapId: string | null; // Gap selection (exclusive with clip selection)
  selectedTransitionId: string | null; // Selected transition
  selectedTrackId: string | null;
  // previewMediaId is used for MediaPanel selection state only.
  previewMediaId: string | null;
  activePanel: "media" | "properties";
  showExportModal: boolean;
  showNewProjectModal: boolean;
  showSettingsModal: boolean;
  showTransferModal: boolean;
  showAccountModal: boolean;
  showShortcutsModal: boolean;
  pasteAttributesDialogOpen: boolean;
  activeOverlayIds: string[];
  drawingMode: boolean;
  compareWipeEnabled: boolean;
  compareWipePosition: number;
  showSafeOverlay: boolean;
  overlayDismissNonce: number;
  settingsInitialTab:
    | "appearance"
    | "editor"
    | "shortcuts"
    | "captions"
    | "subject"
    | "cache"
    | "about"
    | "feedback"
    | null;

  expandedKeyframeClipIds: string[];
  activeCurveEditor: {
    clipId: string;
    property: string;
    keyframeIndex?: number;
  } | null;

  toggleKeyframeLane: (clipId: string) => void;
  openCurveEditor: (
    clipId: string,
    property: string,
    keyframeIndex?: number,
  ) => void;
  closeCurveEditor: () => void;

  previewMode: "program" | "source";
  sourceAsset:
    | (Omit<MediaAsset, "type"> & {
        type: "video" | "audio" | "image" | "text";
      })
    | null;
  sourceTextPreset: any | null;
  sourceInPoint: number | null;
  sourceOutPoint: number | null;
  programInPoint: number | null;
  programOutPoint: number | null;
  programLoopEnabled: boolean;

  selectClip: (clipId: string | null) => void;
  toggleClipSelection: (clipId: string) => void;
  selectAllClipsInTrack: (trackId: string) => void;
  selectGap: (gapId: string | null) => void;
  selectTransition: (transitionId: string | null) => void;
  clearSelection: () => void;
  selectTrack: (trackId: string | null) => void;
  setPreviewMedia: (mediaId: string | null) => void;
  setActivePanel: (panel: "media" | "properties") => void;
  toggleExportModal: () => void;
  toggleNewProjectModal: () => void;
  toggleSettingsModal: () => void;
  toggleTransferModal: () => void;
  toggleAccountModal: () => void;
  toggleShortcutsModal: () => void;
  setShortcutsModal: (open: boolean) => void;
  setDrawingMode: (enabled: boolean) => void;
  toggleDrawingMode: () => void;
  toggleCompareWipe: () => void;
  setCompareWipePosition: (position: number) => void;
  setShowSafeOverlay: (visible: boolean) => void;
  toggleSafeOverlay: () => void;
  setTransferModal: (open: boolean) => void;
  setPasteAttributesDialogOpen: (open: boolean) => void;
  registerOverlay: (id: string) => void;
  unregisterOverlay: (id: string) => void;
  dismissAllOverlaysForPlayback: () => void;
  openSettingsModal: (
    tab?:
      | "appearance"
      | "editor"
      | "shortcuts"
      | "captions"
      | "subject"
      | "cache"
      | "about"
      | "feedback",
  ) => void;

  // Preview mode actions
  previewAsset: (asset: MediaAsset) => void;
  previewTextPreset: (preset: any, type: "effect" | "template") => void;
  exitSourceMode: () => void;
  markSourceIn: (time: number | null) => void;
  markSourceOut: (time: number | null) => void;
  markProgramIn: (time: number | null) => void;
  markProgramOut: (time: number | null) => void;
  setProgramLoopEnabled: (enabled: boolean) => void;
}

// const PREVIEW_ZOOM_MIN = 0.1;
// const PREVIEW_ZOOM_MAX = 5.0;
// const PREVIEW_ZOOM_SNAP_EPSILON = 0.005; // tight band so wheel remains responsive

export const useUIStore = create<UIStore>((set, get) => ({
  selectedClipIds: [],
  selectedGapId: null,
  selectedTransitionId: null,
  selectedTrackId: null,
  previewMediaId: null,
  activePanel: "media",
  showExportModal: false,
  showNewProjectModal: false,
  showSettingsModal: false,
  showTransferModal: false,
  showAccountModal: false,
  showShortcutsModal: false,
  pasteAttributesDialogOpen: false,
  activeOverlayIds: [],
  drawingMode: false,
  compareWipeEnabled: false,
  compareWipePosition: 0.5,
  showSafeOverlay: false,
  overlayDismissNonce: 0,
  settingsInitialTab: null,
  expandedKeyframeClipIds: [],
  activeCurveEditor: null,

  previewMode: "program",
  sourceAsset: null,
  sourceTextPreset: null,
  sourceInPoint: null,
  sourceOutPoint: null,
  programInPoint: null,
  programOutPoint: null,
  programLoopEnabled: false,

  selectClip: (clipId) => {
    set({
      selectedClipIds: clipId ? [clipId] : [],
      selectedGapId: null, // Clear gap selection when selecting clip
      selectedTransitionId: null, // Clear transition selection when selecting clip
    });
  },

  selectGap: (gapId) => {
    set({
      selectedGapId: gapId,
      selectedClipIds: [], // Clear clip selection when selecting gap
      selectedTransitionId: null, // Clear transition selection when selecting gap
    });
  },

  selectTransition: (transitionId) => {
    set({
      selectedTransitionId: transitionId,
      selectedClipIds: [],
      selectedGapId: null,
    });
  },

  toggleClipSelection: (clipId) => {
    set((state) => {
      const already = state.selectedClipIds.includes(clipId);
      return {
        selectedClipIds: already
          ? state.selectedClipIds.filter((id) => id !== clipId)
          : [...state.selectedClipIds, clipId],
        selectedTransitionId: null,
        selectedGapId: null, // TL-07 fix: Clear gap selection when toggling clip selection
      };
    });
  },

  selectAllClipsInTrack: (trackId) => {
    const clips = useTimelineStore
      .getState()
      .clips.filter((c) => c.trackId === trackId);
    set({
      selectedClipIds: clips.map((c) => c.id),
      selectedGapId: null,
      selectedTransitionId: null,
    });
  },

  clearSelection: () => {
    set({
      selectedClipIds: [],
      selectedGapId: null,
      selectedTransitionId: null,
    });
  },

  selectTrack: (trackId) => {
    set({ selectedTrackId: trackId });
  },

  setPreviewMedia: (mediaId) => {
    set({ previewMediaId: mediaId });
  },

  setActivePanel: (panel) => {
    set({ activePanel: panel });
  },

  toggleExportModal: () => {
    set((state) => {
      const next = !state.showExportModal;
      if (next) {
        const clock = getPlaybackClock();
        if (clock.state === "playing") {
          clock.pause();
        }
        void hideNativeSurfaceWhenIdle().catch(() => undefined);
      }
      return { showExportModal: next };
    });
  },

  toggleNewProjectModal: () => {
    set((state) => {
      const next = !state.showNewProjectModal;
      if (next) void hideNativeSurfaceWhenIdle().catch(() => undefined);
      return { showNewProjectModal: next };
    });
  },

  toggleSettingsModal: () => {
    set((state) => {
      const next = !state.showSettingsModal;
      if (next) void hideNativeSurfaceWhenIdle().catch(() => undefined);
      return {
        showSettingsModal: next,
        settingsInitialTab: null,
      };
    });
  },

  toggleTransferModal: () => {
    set((state) => {
      const next = !state.showTransferModal;
      if (next) void hideNativeSurfaceWhenIdle().catch(() => undefined);
      return { showTransferModal: next };
    });
  },

  toggleAccountModal: () => {
    set((state) => {
      const next = !state.showAccountModal;
      if (next) void hideNativeSurfaceWhenIdle().catch(() => undefined);
      return { showAccountModal: next };
    });
  },
  toggleShortcutsModal: () => {
    set((state) => {
      const next = !state.showShortcutsModal;
      if (next) void hideNativeSurfaceWhenIdle().catch(() => undefined);
      return { showShortcutsModal: next };
    });
  },
  setShortcutsModal: (open: boolean) => {
    if (open) void hideNativeSurfaceWhenIdle().catch(() => undefined);
    set({ showShortcutsModal: open });
  },

  toggleCompareWipe: () => {
    set((state) => ({ compareWipeEnabled: !state.compareWipeEnabled }));
  },

  setCompareWipePosition: (position: number) => {
    const clamped = Math.min(0.95, Math.max(0.05, Number.isFinite(position) ? position : 0.5));
    set({ compareWipePosition: clamped });
  },

  setShowSafeOverlay: (visible: boolean) => {
    set({ showSafeOverlay: visible });
  },

  toggleSafeOverlay: () => {
    set((state) => ({ showSafeOverlay: !state.showSafeOverlay }));
  },

  setTransferModal: (open: boolean) => {
    if (open) void hideNativeSurfaceWhenIdle().catch(() => undefined);
    set({
      showTransferModal: open,
    });
  },
  setDrawingMode: (enabled: boolean) => {
    if (enabled) void hideNativeSurfaceWhenIdle().catch(() => undefined);
    set({ drawingMode: enabled });
  },
  toggleDrawingMode: () => {
    set((state) => {
      const next = !state.drawingMode;
      if (next) void hideNativeSurfaceWhenIdle().catch(() => undefined);
      return { drawingMode: next };
    });
  },

  setPasteAttributesDialogOpen: (open) => {
    set({ pasteAttributesDialogOpen: open });
  },

  registerOverlay: (id: string) => {
    void hideNativeSurfaceWhenIdle().catch(() => undefined);
    set((state) => {
      if (state.activeOverlayIds.includes(id)) return state;
      return { activeOverlayIds: [...state.activeOverlayIds, id] };
    });
  },

  unregisterOverlay: (id: string) => {
    set((state) => {
      if (!state.activeOverlayIds.includes(id)) return state;
      return {
        activeOverlayIds: state.activeOverlayIds.filter((item) => item !== id),
      };
    });
  },

  dismissAllOverlaysForPlayback: () => {
    set((state) => ({
      showExportModal: false,
      showNewProjectModal: false,
      showSettingsModal: false,
      showTransferModal: false,
      showAccountModal: false,
      showShortcutsModal: false,
      activeCurveEditor: null,
      activeOverlayIds: [],
      drawingMode: false,
      compareWipeEnabled: false,
      overlayDismissNonce: state.overlayDismissNonce + 1,
    }));
  },

  openSettingsModal: (tab) => {
    void hideNativeSurfaceWhenIdle().catch(() => undefined);
    set({
      showSettingsModal: true,
      settingsInitialTab: tab || null,
    });
  },

  toggleKeyframeLane: (clipId) => {
    set((state) => ({
      expandedKeyframeClipIds: state.expandedKeyframeClipIds.includes(clipId)
        ? state.expandedKeyframeClipIds.filter((id) => id !== clipId)
        : [...state.expandedKeyframeClipIds, clipId],
    }));
  },

  openCurveEditor: (clipId, property, keyframeIndex) => {
    set({
      activeCurveEditor: { clipId, property, keyframeIndex },
    });
  },

  closeCurveEditor: () => {
    set({
      activeCurveEditor: null,
    });
  },

  // Preview mode actions
  // Transport context switching (program ↔ source) is handled
  // by the consuming component via session.transportAuthority.setActiveContext().
  // This store only manages UI state (which panel is shown, in/out points).
  previewAsset: (asset) => {
    void hideNativeSurfaceWhenIdle().catch(() => undefined);
    set({
      previewMode: "source",
      sourceAsset: asset as any,
      sourceInPoint: null,
      sourceOutPoint: null,
      previewMediaId: asset.id,
    });
  },

  previewTextPreset: (preset, type) => {
    void hideNativeSurfaceWhenIdle().catch(() => undefined);
    set({
      previewMode: "source",
      sourceAsset: {
        id: preset.id,
        name: preset.name || preset.defaultText || "Text",
        type: "text",
        path: "",
        duration: 3.0,
        size: 0,
      } as any,
      sourceTextPreset: { ...preset, presetType: type },
      sourceInPoint: null,
      sourceOutPoint: null,
      previewMediaId: preset.id,
    });
  },

  exitSourceMode: () => {
    set({
      previewMode: "program",
      sourceAsset: null,
      sourceTextPreset: null,
      sourceInPoint: null,
      sourceOutPoint: null,
      previewMediaId: null,
    });
  },

  markSourceIn: (time) => {
    set({ sourceInPoint: time });
  },

  markSourceOut: (time) => {
    set({ sourceOutPoint: time });
  },

  markProgramIn: (time) => {
    set({ programInPoint: time });
  },

  markProgramOut: (time) => {
    set({ programOutPoint: time });
  },

  setProgramLoopEnabled: (enabled) => {
    set({ programLoopEnabled: enabled });
  },
}));
