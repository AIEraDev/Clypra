import { create } from "zustand";
import type { PersistedSubjectMatteArtifact } from "@/types";
import { useTimelineStore } from "@/store/timelineStore";
import { requestPreviewRepaint } from "@/core/preview/previewRepaintCoordinator";
import { dlog } from "@/lib/devLog";
import {
  cancelClymatteBake,
  onClymatteProgress,
  type ClymatteProgressPayload,
} from "./clymatteClient";

export interface ClymatteBakeEntry {
  jobId: string;
  progress: number;
  stage: string;
  clipName?: string;
  clipHash?: string;
  targetTextClipId?: string;
  artifact?: PersistedSubjectMatteArtifact;
  status: "queued" | "running" | "finalizing" | "cancelRequested";
}

export interface ClymatteBakeCompletion {
  jobId: string;
  clipId: string;
  clipHash?: string;
  artifactPath?: string;
  targetTextClipId?: string;
  artifact?: PersistedSubjectMatteArtifact;
}

type BakeCompletionListener = (completion: ClymatteBakeCompletion) => void;

export interface StartBakeTarget {
  targetTextClipId?: string;
  artifact?: PersistedSubjectMatteArtifact;
}

interface ClymatteBakeState {
  bakingClips: Record<string, ClymatteBakeEntry>;
  bakedClips: Record<string, boolean>;
  startBake: (
    clipId: string,
    jobId: string,
    clipName?: string,
    clipHash?: string,
    target?: StartBakeTarget,
  ) => void;
  setBakeProgress: (payload: ClymatteProgressPayload) => boolean;
  setBakeComplete: (payload: ClymatteProgressPayload) => boolean;
  setBakeError: (payload: ClymatteProgressPayload) => boolean;
  cancelBake: (clipId: string, jobId?: string) => void;
  clearBake: (clipId: string, jobId?: string) => void;
  invalidateAllBakes: () => string[];
  initProgressListener: () => () => void;
}

let unlisten: (() => void) | null = null;
let listenerRefCount = 0;
const completionListeners = new Set<BakeCompletionListener>();

export function onClymatteBakeCompletion(
  listener: BakeCompletionListener,
): () => void {
  completionListeners.add(listener);
  return () => completionListeners.delete(listener);
}

/**
 * Reconcile in-flight subject-matte bakes and text-behind source references
 * after `SplitClipCommand` replaces `originalClipId` with two new clip IDs.
 *
 * Option A safety guard: cancels orphaned Rust bakes immediately so split
 * actions never leave runaway inference or dangling `subjectMatteSourceClipId`
 * references pointing at the deleted pre-split clip ID.
 */
export function reconcileSubjectMatteOnSplit(
  originalClipId: string,
  leftClipId: string,
  rightClipId: string,
  cancelNativeBake: (clipId: string) => Promise<boolean> = cancelClymatteBake,
): { cancelledSourceClipIds: string[]; clearedTextClipIds: string[] } {
  const store = useClymatteStore.getState();
  const cancelledSourceClipIds: string[] = [];
  const clearedTextClipIds: string[] = [];

  // 1. Original clip was the baking source video clip.
  const directBake = store.bakingClips[originalClipId];
  if (directBake) {
    store.cancelBake(originalClipId, directBake.jobId);
    cancelledSourceClipIds.push(originalClipId);
    void cancelNativeBake(originalClipId).catch(() => undefined);
  }

  // 2. Original clip was the target text clip of an active bake on another video clip.
  for (const [sourceClipId, entry] of Object.entries(store.bakingClips)) {
    if (entry.targetTextClipId === originalClipId) {
      store.cancelBake(sourceClipId, entry.jobId);
      if (!cancelledSourceClipIds.includes(sourceClipId)) {
        cancelledSourceClipIds.push(sourceClipId);
      }
      void cancelNativeBake(sourceClipId).catch(() => undefined);
    }
  }

  // 3. Reconcile any text clips pointing at the deleted original video clip ID,
  // and ensure split halves never carry a stale in-flight bake artifact if a
  // bake targeting the original text clip was cancelled.
  const timelineState = useTimelineStore.getState();
  for (const clip of timelineState.clips) {
    if (clip.kind !== "text") continue;
    if (clip.subjectMatteSourceClipId === originalClipId) {
      const nextArtifact = clip.subjectMatteArtifact
        ? { ...clip.subjectMatteArtifact, status: "missing" as const }
        : undefined;
      timelineState.updateClip(clip.id, {
        subjectMatteSourceClipId: undefined,
        ...(nextArtifact ? { subjectMatteArtifact: nextArtifact } : {}),
      });
      clearedTextClipIds.push(clip.id);
    } else if (
      cancelledSourceClipIds.length > 0 &&
      (clip.id === leftClipId || clip.id === rightClipId) &&
      clip.subjectMatteArtifact &&
      clip.subjectMatteArtifact.status !== "ready"
    ) {
      timelineState.updateClip(clip.id, {
        subjectMatteArtifact: {
          ...clip.subjectMatteArtifact,
          status: "missing" as const,
        },
      });
      clearedTextClipIds.push(clip.id);
    }
  }

  if (cancelledSourceClipIds.length > 0 || clearedTextClipIds.length > 0) {
    dlog.info("preview", "clymatte:bake-reconciled-on-split", {
      originalClipId,
      leftClipId,
      rightClipId,
      cancelledSourceClipIds,
      clearedTextClipIds,
    });
  }

  return { cancelledSourceClipIds, clearedTextClipIds };
}

/**
 * Project-level atomic commit of a completed subject-matte bake onto its
 * original target text clip, independent of mounted panels or selection.
 */
function commitBakeToTargetTextClip(completion: ClymatteBakeCompletion): void {
  const { targetTextClipId, artifact, clipId, clipHash, jobId } = completion;
  if (!targetTextClipId || !artifact) return;

  const timelineState = useTimelineStore.getState();
  const targetClip = timelineState.clips.find((c) => c.id === targetTextClipId);
  if (!targetClip || targetClip.kind !== "text") {
    dlog.info("preview", "clymatte:bake-applied-to-text", {
      jobId,
      sourceClipId: clipId,
      targetTextClipId,
      clipHash: clipHash ?? artifact.clipHash,
      outcome: "skipped-missing",
    });
    return;
  }

  if (!targetClip.behindSubject) {
    dlog.info("preview", "clymatte:bake-applied-to-text", {
      jobId,
      sourceClipId: clipId,
      targetTextClipId,
      outcome: "skipped-behind-subject-disabled",
    });
    return;
  }

  if (
    targetClip.subjectMatteSourceClipId &&
    targetClip.subjectMatteSourceClipId !== clipId
  ) {
    dlog.info("preview", "clymatte:bake-applied-to-text", {
      jobId,
      sourceClipId: clipId,
      targetTextClipId,
      clipHash: clipHash ?? artifact.clipHash,
      currentSourceClipId: targetClip.subjectMatteSourceClipId,
      outcome: "skipped-source-changed",
    });
    return;
  }

  const currentArtifact = targetClip.subjectMatteArtifact;
  if (
    currentArtifact &&
    (currentArtifact.clipHash !== artifact.clipHash ||
      currentArtifact.modelSignature !== artifact.modelSignature)
  ) {
    dlog.info("preview", "clymatte:bake-applied-to-text", {
      jobId,
      sourceClipId: clipId,
      targetTextClipId,
      clipHash: artifact.clipHash,
      currentClipHash: currentArtifact.clipHash,
      outcome: "skipped-artifact-changed",
    });
    return;
  }

  const readyArtifact: PersistedSubjectMatteArtifact = {
    ...artifact,
    status: artifact.coverage?.noPersonFound ? "no-person" : "ready",
  };
  timelineState.updateClip(targetTextClipId, {
    subjectMatteSourceClipId: clipId,
    subjectMatteArtifact: readyArtifact,
  });
  dlog.info("preview", "clymatte:bake-applied-to-text", {
    jobId,
    sourceClipId: clipId,
    targetTextClipId,
    clipHash: readyArtifact.clipHash,
    outcome: "applied",
  });
  requestPreviewRepaint("subject-matte-ready", "scene");
}

function commitBakeFailureToTargetTextClip(
  entry: ClymatteBakeEntry,
  payload: ClymatteProgressPayload,
): void {
  if (!entry.targetTextClipId || !entry.artifact) return;
  const targetClip = useTimelineStore.getState().clips.find(
    (clip) => clip.id === entry.targetTextClipId && clip.kind === "text",
  );
  if (
    !targetClip ||
    !targetClip.behindSubject ||
    (targetClip.subjectMatteSourceClipId && targetClip.subjectMatteSourceClipId !== payload.clipId) ||
    (targetClip.subjectMatteArtifact &&
      (targetClip.subjectMatteArtifact.clipHash !== entry.artifact.clipHash ||
        targetClip.subjectMatteArtifact.modelSignature !== entry.artifact.modelSignature))
  ) {
    dlog.info("preview", "clymatte:bake-failed-to-text", {
      jobId: payload.jobId,
      sourceClipId: payload.clipId,
      targetTextClipId: entry.targetTextClipId,
      outcome: "skipped-stale-failure",
    });
    return;
  }
  useTimelineStore.getState().updateClip(entry.targetTextClipId, {
    subjectMatteArtifact: { ...entry.artifact, status: "failed" },
  });
  requestPreviewRepaint("subject-matte-failed", "scene");
}

export const useClymatteStore = create<ClymatteBakeState>((set, get) => ({
  bakingClips: {},
  bakedClips: {},
  startBake: (clipId, jobId, clipName, clipHash, target) =>
    set((state) => {
      const nextBaked = { ...state.bakedClips };
      delete nextBaked[clipId];
      return {
        bakingClips: {
          ...state.bakingClips,
          [clipId]: {
            jobId,
            progress: 0,
            stage: "queued",
            status: "queued",
            clipHash,
            clipName,
            ...(target?.targetTextClipId
              ? { targetTextClipId: target.targetTextClipId }
              : {}),
            ...(target?.artifact ? { artifact: target.artifact } : {}),
          },
        },
        bakedClips: nextBaked,
      };
    }),
  setBakeProgress: (payload) => {
    let accepted = false;
    set((state) => {
      const current = state.bakingClips[payload.clipId];
      if (!current || current.jobId !== payload.jobId || current.status === "cancelRequested") {
        return state;
      }
      if (current.clipHash && payload.clipHash && current.clipHash !== payload.clipHash) {
        const nextBaking = { ...state.bakingClips };
        delete nextBaking[payload.clipId];
        return { bakingClips: nextBaking };
      }
      accepted = true;
      const status = payload.stage === "finalizing" ? "finalizing" : "running";
      return {
        bakingClips: {
          ...state.bakingClips,
          [payload.clipId]: {
            ...current,
            progress: Math.min(1, Math.max(0, payload.progress)),
            stage: payload.stage,
            status,
          },
        },
      };
    });
    return accepted;
  },
  setBakeComplete: (payload) => {
    let accepted = false;
    let completedEntry: ClymatteBakeEntry | undefined;
    set((state) => {
      const current = state.bakingClips[payload.clipId];
      if (!current || current.jobId !== payload.jobId || current.status === "cancelRequested") {
        return state;
      }
      if (current.clipHash && payload.clipHash && current.clipHash !== payload.clipHash) {
        const nextBaking = { ...state.bakingClips };
        delete nextBaking[payload.clipId];
        return { bakingClips: nextBaking };
      }
      accepted = true;
      completedEntry = current;
      const nextBaking = { ...state.bakingClips };
      delete nextBaking[payload.clipId];
      return {
        bakingClips: nextBaking,
        bakedClips: { ...state.bakedClips, [payload.clipId]: true },
      };
    });
    if (accepted) {
      const completion: ClymatteBakeCompletion = {
        jobId: payload.jobId,
        clipId: payload.clipId,
        clipHash: payload.clipHash ?? completedEntry?.clipHash,
        artifactPath: payload.artifactPath,
        targetTextClipId: completedEntry?.targetTextClipId,
        artifact: completedEntry?.artifact
          ? {
              ...completedEntry.artifact,
              ...(payload.coverage ? { coverage: payload.coverage } : {}),
              status: payload.coverage?.noPersonFound ? "no-person" : "ready",
            }
          : undefined,
      };
      commitBakeToTargetTextClip(completion);
      completionListeners.forEach((listener) => listener(completion));
    }
    return accepted;
  },
  setBakeError: (payload) => {
    let accepted = false;
    let failedEntry: ClymatteBakeEntry | undefined;
    set((state) => {
      const current = state.bakingClips[payload.clipId];
      if (!current || current.jobId !== payload.jobId) return state;
      accepted = true;
      failedEntry = current;
      const nextBaking = { ...state.bakingClips };
      delete nextBaking[payload.clipId];
      return { bakingClips: nextBaking };
    });
    if (accepted && failedEntry) {
      commitBakeFailureToTargetTextClip(failedEntry, payload);
    }
    return accepted;
  },
  cancelBake: (clipId, jobId) =>
    set((state) => {
      const current = state.bakingClips[clipId];
      if (jobId && current && current.jobId !== jobId) return state;
      const nextBaking = { ...state.bakingClips };
      if (!current) return state;
      delete nextBaking[clipId];
      return { bakingClips: nextBaking };
    }),
  clearBake: (clipId, jobId) =>
    set((state) => {
      const current = state.bakingClips[clipId];
      if (jobId && current && current.jobId !== jobId) return state;
      const nextBaking = { ...state.bakingClips };
      delete nextBaking[clipId];
      return { bakingClips: nextBaking };
    }),
  invalidateAllBakes: () => {
    const clipIds = Object.keys(get().bakingClips);
    set({ bakingClips: {} });
    return clipIds;
  },
  initProgressListener: () => {
    listenerRefCount += 1;
    if (!unlisten && listenerRefCount === 1) {
      let active = true;
      void onClymatteProgress((payload: ClymatteProgressPayload) => {
        if (!active) return;
        if (payload.stage.startsWith("error")) {
          get().setBakeError(payload);
        } else if (payload.stage === "cancelled") {
          get().clearBake(payload.clipId, payload.jobId);
        } else if (payload.stage === "complete") {
          get().setBakeComplete(payload);
        } else {
          get().setBakeProgress(payload);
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
