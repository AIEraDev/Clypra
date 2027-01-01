import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";

export type CaptionGenerationStatus = "idle" | "running" | "cancelling";

interface CaptionGenerationState {
  status: CaptionGenerationStatus;
  activeJobId: string | null;
  generationProgress: string | null;
  beginGeneration: (progress?: string | null) => void;
  setGenerationProgress: (progress: string | null) => void;
  setActiveJobId: (jobId: string | null) => void;
  finishGeneration: () => void;
  cancelActiveJob: () => Promise<void>;
}

export const useCaptionGenerationStore = create<CaptionGenerationState>((set, get) => ({
  status: "idle",
  activeJobId: null,
  generationProgress: null,

  beginGeneration: (progress = null) => set({ status: "running", generationProgress: progress, activeJobId: null }),
  setGenerationProgress: (generationProgress) => set({ generationProgress }),
  setActiveJobId: (activeJobId) => set({ activeJobId }),
  finishGeneration: () => set({ status: "idle", activeJobId: null, generationProgress: null }),

  cancelActiveJob: async () => {
    const jobId = get().activeJobId;
    set({ status: "cancelling" });
    if (!jobId) return;
    try {
      await invoke("cancel_caption_transcription", { jobId });
    } finally {
      if (get().activeJobId === jobId) set({ activeJobId: null });
    }
  },
}));
