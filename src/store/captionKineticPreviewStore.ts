import { create } from "zustand";
import type { Clip } from "@/types";
import type { CaptionTrack } from "@/types/captions";

interface CaptionKineticPreview {
  baseTracks: CaptionTrack[] | null;
  tracks: CaptionTrack[] | null;
  clips: Clip[] | null;
  revision: number;
  show: (base: CaptionTrack[], tracks: CaptionTrack[], clips: Clip[]) => void;
  clear: () => void;
}

/** Session-only render overlay. Never participates in project persistence or history. */
export const useCaptionKineticPreviewStore = create<CaptionKineticPreview>((set) => ({
  baseTracks: null, tracks: null, clips: null, revision: 0,
  show: (baseTracks, tracks, clips) => set((s) => ({ baseTracks, tracks, clips, revision: s.revision + 1 })),
  clear: () => set((s) => s.tracks
    ? { baseTracks: null, tracks: null, clips: null, revision: s.revision + 1 } : s),
}));
