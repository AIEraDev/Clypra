import { create } from "zustand";
import { onClymatteProgress, type ClymatteProgressPayload } from "./clymatteClient";

export interface ClymatteBakeEntry {
  progress: number;
  stage: string;
  clipName?: string;
}

interface ClymatteBakeState {
  bakingClips: Record<string, ClymatteBakeEntry>;
  bakedClips: Record<string, boolean>;
  startBake: (clipId: string, clipName?: string) => void;
  setBakeProgress: (clipId: string, progress: number, stage: string) => void;
  setBakeComplete: (clipId: string) => void;
  setBakeError: (clipId: string) => void;
  clearBake: (clipId: string) => void;
  initProgressListener: () => () => void;
}

let unlisten: (() => void) | null = null;
let listenerRefCount = 0;

export const useClymatteStore = create<ClymatteBakeState>((set, get) => ({
  bakingClips: {},
  bakedClips: {},
  startBake: (clipId, clipName) =>
    set((state) => ({
      bakingClips: {
        ...state.bakingClips,
        [clipId]: {
          progress: state.bakingClips[clipId]?.progress ?? 0,
          stage: state.bakingClips[clipId]?.stage ?? "starting",
          clipName: clipName ?? state.bakingClips[clipId]?.clipName,
        },
      },
    })),
  setBakeProgress: (clipId, progress, stage) =>
    set((state) => ({
      bakingClips: {
        ...state.bakingClips,
        [clipId]: {
          progress,
          stage,
          clipName: state.bakingClips[clipId]?.clipName,
        },
      },
    })),
  setBakeComplete: (clipId) =>
    set((state) => {
      const nextBaking = { ...state.bakingClips };
      delete nextBaking[clipId];
      return {
        bakingClips: nextBaking,
        bakedClips: { ...state.bakedClips, [clipId]: true },
      };
    }),
  setBakeError: (clipId) =>
    set((state) => {
      const nextBaking = { ...state.bakingClips };
      delete nextBaking[clipId];
      return { bakingClips: nextBaking };
    }),
  clearBake: (clipId) =>
    set((state) => {
      const nextBaking = { ...state.bakingClips };
      delete nextBaking[clipId];
      return { bakingClips: nextBaking };
    }),
  initProgressListener: () => {
    listenerRefCount += 1;
    if (!unlisten && listenerRefCount === 1) {
      let active = true;
      void onClymatteProgress((payload: ClymatteProgressPayload) => {
        if (!active) return;
        if (payload.stage.startsWith("error") || payload.stage === "cancelled") {
          get().setBakeError(payload.clipId);
        } else if (payload.stage === "complete" || payload.progress >= 1.0) {
          get().setBakeComplete(payload.clipId);
        } else {
          get().setBakeProgress(payload.clipId, payload.progress, payload.stage);
        }
      }).then((unsub) => {
        if (listenerRefCount <= 0) {
          active = false;
          unsub();
          return;
        }
        unlisten = () => {
          active = false;
          unsub();
          unlisten = null;
        };
      });
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      listenerRefCount = Math.max(0, listenerRefCount - 1);
      if (listenerRefCount === 0 && unlisten) {
        unlisten();
      }
    };
  },
}));
