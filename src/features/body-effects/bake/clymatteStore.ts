import { create } from "zustand";
import type { PersistedSubjectMatteArtifact } from "@/types";
import { useTimelineStore } from "@/store/timelineStore";
import { useProjectStore } from "@/store/projectStore";
import { requestPreviewRepaint } from "@/core/preview/previewRepaintCoordinator";
import { dlog } from "@/lib/devLog";
import { isTauriRuntime } from "@/lib/platform/tauri";
import {
  bakeClymatteClip,
  cancelClymatteBake,
  checkClymatteStatus,
  createClymatteJobId,
  onClymatteProgress,
  type ClymatteProgressPayload,
} from "./clymatteClient";
import { createPersistedMatteArtifact } from "./matteArtifact";

export interface ClymatteBakeEntry {
  jobId: string;
  progress: number;
  stage: string;
  clipName?: string;
  clipHash?: string;
  targetTextClipId?: string;
  targetEffectClipIds?: string[];
  artifact?: PersistedSubjectMatteArtifact;
  status: "queued" | "running" | "finalizing" | "cancelRequested";
}

export interface ClymatteBakeCompletion {
  jobId: string;
  clipId: string;
  clipHash?: string;
  artifactPath?: string;
  targetTextClipId?: string;
  targetEffectClipIds?: string[];
  artifact?: PersistedSubjectMatteArtifact;
}

type BakeCompletionListener = (completion: ClymatteBakeCompletion) => void;

export interface StartBakeTarget {
  targetTextClipId?: string;
  targetEffectClipId?: string;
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
let listenerGeneration = 0;
let listenerInitInFlight = false;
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

  // 2. Original clip was the target text or body-effect clip of an active bake on another video clip.
  for (const [sourceClipId, entry] of Object.entries(store.bakingClips)) {
    const matchesEffect = entry.targetEffectClipIds?.includes(originalClipId);
    if (entry.targetTextClipId === originalClipId || matchesEffect) {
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

function commitBakeToTargetEffectClips(completion: ClymatteBakeCompletion): void {
  const targetIds = completion.targetEffectClipIds;
  const { artifact, clipId, clipHash } = completion;
  if (!targetIds?.length || !artifact) return;

  const timelineState = useTimelineStore.getState();
  let updatedAny = false;
  for (const targetEffectClipId of targetIds) {
    const targetClip = timelineState.clips.find(
      (c) => c.id === targetEffectClipId && c.kind === "body-effect",
    );
    if (!targetClip) continue;
    const params = ((targetClip as any).params ?? {}) as Record<string, unknown>;
    const currentSource = params.matteSourceClipId;
    if (typeof currentSource === "string" && currentSource !== clipId) {
      continue;
    }
    const existingArtifact = params.matteArtifact as PersistedSubjectMatteArtifact | undefined;
    if (existingArtifact) {
      const expectedHash = clipHash ?? artifact.clipHash;
      if (
        existingArtifact.clipHash &&
        expectedHash &&
        existingArtifact.clipHash !== expectedHash
      ) {
        continue;
      }
      if (
        existingArtifact.modelSignature &&
        artifact.modelSignature &&
        existingArtifact.modelSignature !== artifact.modelSignature
      ) {
        continue;
      }
    }
    timelineState.updateClip(targetEffectClipId, {
      params: {
        ...params,
        matteSourceClipId: clipId,
        matteArtifact: {
          ...artifact,
          status: artifact.coverage?.noPersonFound ? "no-person" : "ready",
        },
      },
    } as any);
    updatedAny = true;
  }
  if (updatedAny) {
    requestPreviewRepaint("subject-matte-ready", "scene");
  }
}

function commitBakeFailureToTargetEffectClips(
  entry: ClymatteBakeEntry,
  payload: ClymatteProgressPayload,
): void {
  const targetIds = entry.targetEffectClipIds;
  if (!targetIds?.length || !entry.artifact) return;

  const timelineState = useTimelineStore.getState();
  let updatedAny = false;
  for (const targetEffectClipId of targetIds) {
    const targetClip = timelineState.clips.find(
      (c) => c.id === targetEffectClipId && c.kind === "body-effect",
    );
    if (!targetClip) continue;
    const params = ((targetClip as any).params ?? {}) as Record<string, unknown>;
    if (
      typeof params.matteSourceClipId === "string" &&
      params.matteSourceClipId !== payload.clipId
    ) {
      continue;
    }
    timelineState.updateClip(targetEffectClipId, {
      params: {
        ...params,
        matteSourceClipId: payload.clipId,
        matteArtifact: {
          ...entry.artifact,
          status: "failed",
        },
      },
    } as any);
    updatedAny = true;
  }
  if (updatedAny) {
    requestPreviewRepaint("subject-matte-failed", "scene");
  }
}

const activeAutoBakeListeners = new Map<string, () => void>();

function releaseAutoBakeListener(sourceClipId: string): void {
  const release = activeAutoBakeListeners.get(sourceClipId);
  if (release) {
    activeAutoBakeListeners.delete(sourceClipId);
    release();
  }
}

/**
 * Automatically locate the primary overlapping video clip for a body-effect
 * clip, attach its matte reference, reuse an existing `.clymatte` if already
 * on disk, or start a silent background bake with zero manual button clicks.
 */
export async function autoBakeBodyEffectClip(
  effectClipId: string,
): Promise<{ started: boolean; reused: boolean; sourceClipId?: string }> {
  const timelineState = useTimelineStore.getState();
  const effectClip = timelineState.clips.find(
    (c) => c.id === effectClipId && c.kind === "body-effect",
  );
  if (!effectClip) return { started: false, reused: false };

  const fxStart = effectClip.startTime;
  const fxEnd = fxStart + Math.max(0, effectClip.duration);
  const overlappingVideos = timelineState.clips
    .filter((c) => {
      if (c.kind !== "video") return false;
      const cEnd = c.startTime + Math.max(0, c.duration);
      return c.startTime < fxEnd && cEnd > fxStart;
    })
    .sort((a, b) => {
      const overlapA =
        Math.min(fxEnd, a.startTime + a.duration) - Math.max(fxStart, a.startTime);
      const overlapB =
        Math.min(fxEnd, b.startTime + b.duration) - Math.max(fxStart, b.startTime);
      return overlapB - overlapA;
    });

  const sourceClip = overlappingVideos[0];
  if (!sourceClip) {
    return { started: false, reused: false };
  }

  const mediaAssets = useProjectStore.getState().mediaAssets;
  const sourceAsset = mediaAssets.find((a) => a.id === sourceClip.mediaId);
  if (!sourceAsset?.path) {
    return { started: false, reused: false, sourceClipId: sourceClip.id };
  }

  const initialProjectId = useProjectStore.getState().project?.id ?? null;
  const baseParams = ((effectClip as any).params ?? {}) as Record<string, unknown>;
  const artifact = createPersistedMatteArtifact(sourceClip, sourceAsset);

  if (!isTauriRuntime()) {
    timelineState.updateClip(effectClipId, {
      params: {
        ...baseParams,
        matteSourceClipId: sourceClip.id,
        matteArtifact: { ...artifact, status: "missing" },
      },
    } as any);
    return { started: false, reused: false, sourceClipId: sourceClip.id };
  }

  // Reuse an existing .clymatte artifact immediately without re-baking.
  try {
    const status = await checkClymatteStatus(
      sourceClip.id,
      artifact.clipHash,
      artifact.modelSignature,
    );
    if ((useProjectStore.getState().project?.id ?? null) !== initialProjectId) {
      return { started: false, reused: false };
    }
    const freshAfterCheck = useTimelineStore
      .getState()
      .clips.find((c) => c.id === effectClipId && c.kind === "body-effect");
    if (!freshAfterCheck) {
      return { started: false, reused: false };
    }
    if (status.exists) {
      const freshParams = ((freshAfterCheck as any).params ?? {}) as Record<string, unknown>;
      useTimelineStore.getState().updateClip(effectClipId, {
        params: {
          ...freshParams,
          matteSourceClipId: sourceClip.id,
          matteArtifact: { ...artifact, status: "ready" },
        },
      } as any);
      requestPreviewRepaint("subject-matte-ready", "scene");
      return { started: false, reused: true, sourceClipId: sourceClip.id };
    }
  } catch {
    // Proceed to background bake if status check fails.
  }

  if ((useProjectStore.getState().project?.id ?? null) !== initialProjectId) {
    return { started: false, reused: false };
  }
  const freshEffectClip = useTimelineStore
    .getState()
    .clips.find((c) => c.id === effectClipId && c.kind === "body-effect");
  if (!freshEffectClip) {
    return { started: false, reused: false };
  }
  const freshBaseParams = ((freshEffectClip as any).params ?? {}) as Record<string, unknown>;

  // Attach pending matte metadata immediately so inspector shows live status.
  useTimelineStore.getState().updateClip(effectClipId, {
    params: {
      ...freshBaseParams,
      matteSourceClipId: sourceClip.id,
      matteArtifact: { ...artifact, status: "missing" },
    },
  } as any);

  const store = useClymatteStore.getState();
  const existingBake = store.bakingClips[sourceClip.id];
  if (existingBake) {
    const hashMatches =
      !existingBake.clipHash || existingBake.clipHash === artifact.clipHash;
    const modelMatches =
      !existingBake.artifact?.modelSignature ||
      existingBake.artifact.modelSignature === artifact.modelSignature;
    if (!hashMatches || !modelMatches) {
      // Mismatched in-flight bake for the same clip (e.g. trimmed or model changed);
      // do not piggyback stale matte results onto this effect clip.
      return { started: false, reused: false, sourceClipId: sourceClip.id };
    }
    // Piggyback on the in-flight bake instead of starting duplicate inference.
    useClymatteStore.setState((state) => {
      const current = state.bakingClips[sourceClip.id];
      if (!current) return state;
      const prevIds = current.targetEffectClipIds ?? [];
      if (prevIds.includes(effectClipId)) return state;
      return {
        bakingClips: {
          ...state.bakingClips,
          [sourceClip.id]: {
            ...current,
            targetEffectClipIds: [...prevIds, effectClipId],
            artifact: current.artifact ?? artifact,
          },
        },
      };
    });
    return { started: false, reused: true, sourceClipId: sourceClip.id };
  }

  // Ensure the global progress listener stays alive until this bake finishes.
  if (!activeAutoBakeListeners.has(sourceClip.id)) {
    activeAutoBakeListeners.set(sourceClip.id, store.initProgressListener());
  }

  const jobId = createClymatteJobId();
  store.startBake(
    sourceClip.id,
    jobId,
    sourceAsset.name || sourceClip.name || undefined,
    artifact.clipHash,
    { targetEffectClipId: effectClipId, artifact },
  );

  void bakeClymatteClip({
    jobId,
    clipId: sourceClip.id,
    videoPath: sourceAsset.path,
    clipHash: artifact.clipHash,
    modelSignature: artifact.modelSignature,
    startSecs: artifact.startUs / 1_000_000,
    endSecs: artifact.endUs / 1_000_000,
    fps: artifact.fpsNum / artifact.fpsDen,
    width: artifact.width,
    height: artifact.height,
  }).catch((error) => {
    useClymatteStore.getState().setBakeError({
      jobId,
      clipId: sourceClip.id,
      progress: 0,
      elapsedMs: 0,
      stage: "error:invoke",
    });
    console.warn("[autoBakeBodyEffectClip] Background matte bake failed", error);
  });

  return { started: true, reused: false, sourceClipId: sourceClip.id };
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
            ...(target?.targetEffectClipId
              ? { targetEffectClipIds: [target.targetEffectClipId] }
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
        targetEffectClipIds: completedEntry?.targetEffectClipIds,
        artifact: completedEntry?.artifact
          ? {
              ...completedEntry.artifact,
              ...(payload.coverage ? { coverage: payload.coverage } : {}),
              status: payload.coverage?.noPersonFound ? "no-person" : "ready",
            }
          : undefined,
      };
      commitBakeToTargetTextClip(completion);
      commitBakeToTargetEffectClips(completion);
      releaseAutoBakeListener(payload.clipId);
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
      commitBakeFailureToTargetEffectClips(failedEntry, payload);
      releaseAutoBakeListener(payload.clipId);
    }
    return accepted;
  },
  cancelBake: (clipId, jobId) => {
    set((state) => {
      const current = state.bakingClips[clipId];
      if (jobId && current && current.jobId !== jobId) return state;
      const nextBaking = { ...state.bakingClips };
      if (!current) return state;
      delete nextBaking[clipId];
      return { bakingClips: nextBaking };
    });
    releaseAutoBakeListener(clipId);
  },
  clearBake: (clipId, jobId) => {
    set((state) => {
      const current = state.bakingClips[clipId];
      if (jobId && current && current.jobId !== jobId) return state;
      const nextBaking = { ...state.bakingClips };
      delete nextBaking[clipId];
      return { bakingClips: nextBaking };
    });
    releaseAutoBakeListener(clipId);
  },
  invalidateAllBakes: () => {
    const clipIds = Object.keys(get().bakingClips);
    for (const id of clipIds) releaseAutoBakeListener(id);
    set({ bakingClips: {} });
    return clipIds;
  },
  initProgressListener: () => {
    listenerRefCount += 1;
    if (!unlisten && !listenerInitInFlight) {
      const gen = ++listenerGeneration;
      listenerInitInFlight = true;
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
      })
        .then((unsub) => {
          if (gen !== listenerGeneration || listenerRefCount <= 0) {
            active = false;
            unsub();
            return;
          }
          listenerInitInFlight = false;
          unlisten = () => {
            active = false;
            unsub();
            unlisten = null;
          };
        })
        .catch((error) => {
          if (gen === listenerGeneration) {
            listenerInitInFlight = false;
          }
          active = false;
          console.warn("[clymatteStore] Failed to register progress listener", error);
        });
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      listenerRefCount = Math.max(0, listenerRefCount - 1);
      if (listenerRefCount === 0) {
        listenerGeneration += 1;
        listenerInitInFlight = false;
        if (unlisten) {
          unlisten();
        }
      }
    };
  },
}));
