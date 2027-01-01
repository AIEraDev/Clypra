import type { DragGeometry } from "@/core/interactions";
import type { Clip, TextClip } from "@/types";
import type { CaptionTrack } from "@/types/captions";
import { captionGroupForClip } from "@/core/captions/captionOwnership";
import { initialKineticCaptionTransform, transformKineticCaptionGroup } from "@/core/captions/kineticCaptionTransform";
import type { DragPreviewBaseline } from "./dragPreviewDemand";

export interface DragPreviewSessionState {
  clipId: string | null;
  sessionId: number;
  revision: number;
  geometry: DragGeometry | null;
  startGeometry: DragPreviewBaseline | null;
  forceFullRender: boolean;
  pendingCommit: boolean;
  commitBaseClips: Clip[] | null;
}

export function createDragPreviewSessionState(): DragPreviewSessionState {
  return {
    clipId: null,
    sessionId: 0,
    revision: 0,
    geometry: null,
    startGeometry: null,
    forceFullRender: false,
    pendingCommit: false,
    commitBaseClips: null,
  };
}

/** Keep track-owned kinetic geometry in the private preview scene during a drag. */
export function resolveDragPreviewCaptionTracks(
  state: DragPreviewSessionState, clips: Clip[], tracks: CaptionTrack[], width: number, height: number,
): CaptionTrack[] {
  if (!state.clipId || !state.startGeometry || !state.geometry || state.pendingCommit) return tracks;
  const clip = clips.find((item) => item.id === state.clipId);
  if (!clip || clip.kind !== "text") return tracks;
  const group = captionGroupForClip(clip as TextClip, tracks);
  if (!group || group.convertedToText) return tracks;
  const initial = group.transform ?? initialKineticCaptionTransform(group, clip, width, height);
  const next = transformKineticCaptionGroup(group, initial, state.startGeometry, state.geometry);
  return tracks.map((track) => track.kineticGroups?.some((item) => item.id === group.id)
    ? { ...track, kineticGroups: track.kineticGroups.map((item) => item.id === group.id ? next : item) }
    : track);
}

export function beginOrUpdateDragPreview(
  state: DragPreviewSessionState,
  clipId: string,
  geometry: DragGeometry,
  sessionId: number,
  revision: number,
): void {
  if (sessionId !== state.sessionId || revision === 0) {
    state.forceFullRender = false;
    state.commitBaseClips = null;
    state.startGeometry = {
      x: geometry.x,
      y: geometry.y,
      width: geometry.width,
      height: geometry.height,
      rotation: geometry.rotation ?? 0,
    };
  }
  state.clipId = clipId;
  state.sessionId = sessionId;
  state.revision = revision;
  state.geometry = geometry;
  state.pendingCommit = false;
}

export function endDragPreview(
  state: DragPreviewSessionState,
  sessionId: number,
  finalGeometry: DragGeometry,
  commitBaseClips: Clip[] | null,
): void {
  state.sessionId = sessionId;
  state.revision += 1;
  state.geometry = finalGeometry;
  state.pendingCommit = true;
  state.commitBaseClips = commitBaseClips;
}

/**
 * Reconcile the ephemeral drag preview state with the latest timeline clips.
 *
 * Text resize commits (`assembleTextCommitTransform`) intentionally adjust
 * `height` and `y` to the newly authored layout bounds, so `currentClip.height`
 * often differs from `finalGeometry.height`. Checking only geometry equality
 * leaves `pendingCommit` and `clipId` stuck for the rest of the session,
 * poisoning subsequent edits and freezing `lastNativeFrameRequest`. Clearing as
 * soon as `baseClips` advances past the pre-commit snapshot (or the clip is
 * removed / matches) ensures the committed state always becomes authoritative.
 */
export function resolveDragPreviewRenderClips(
  state: DragPreviewSessionState,
  baseClips: Clip[],
): { clips: Clip[]; previewRevision: number } {
  if (!state.clipId || !state.geometry) {
    return { clips: baseClips, previewRevision: 0 };
  }

  const previewGeometry = state.geometry;
  const previewClipId = state.clipId;
  const previewRevision = state.revision;

  if (state.pendingCommit) {
    const currentClip = baseClips.find((c) => c.id === previewClipId);
    const baseClipsUpdated =
      state.commitBaseClips !== null && baseClips !== state.commitBaseClips;
    const matchesFinal = Boolean(
      currentClip &&
        Math.abs(currentClip.x - previewGeometry.x) < 1 &&
        Math.abs(currentClip.y - previewGeometry.y) < 1 &&
        Math.abs(currentClip.width - previewGeometry.width) < 1 &&
        Math.abs(currentClip.height - previewGeometry.height) < 1,
    );
    if (baseClipsUpdated || !currentClip || matchesFinal) {
      state.pendingCommit = false;
      state.clipId = null;
      state.geometry = null;
      state.startGeometry = null;
      state.commitBaseClips = null;
      state.forceFullRender = false;
      return { clips: baseClips, previewRevision: 0 };
    }
  }

  const previewClips = baseClips.map((clip) =>
    clip.id === previewClipId
      ? applyDragPreviewGeometry(clip, previewGeometry, state.startGeometry)
      : clip,
  );
  return { clips: previewClips, previewRevision };
}

/**
 * Applies the signal-plane transform to the private clip snapshot consumed by
 * the preview evaluator. This deliberately does not write Zustand or history.
 *
 * Text resize has a different live contract from its committed state: during
 * the pointer gesture, the already-correct texture is scaled as one unit with
 * its panel, glyphs, and origin. Re-rasterizing a new font/layout on every
 * pointer frame races the transform border and lets the panel shift relative
 * to the handles. The final command persists the new font/base layout at
 * mouse-up, then the normal raster path replaces this scaled preview.
 */
export function applyDragPreviewGeometry(
  clip: Clip,
  geometry: DragGeometry,
  baseline?: DragPreviewBaseline | null,
): Clip {
  const transformed: Clip = {
    ...clip,
    x: geometry.x,
    y: geometry.y,
    width: geometry.width,
    height: geometry.height,
    rotation: geometry.rotation,
    ...(geometry.conform ? { conform: geometry.conform } : {}),
  };

  if (!("text" in clip)) {
    return transformed;
  }

  // Preserve the drag-start text raster contract. `width` / `height` are the
  // live presentation rectangle; nativeTextPreview derives its scale from
  // those values against this unchanged authored base rectangle.
  return {
    ...transformed,
    baseWidth: clip.baseWidth ?? baseline?.width ?? clip.width,
    baseHeight: clip.baseHeight ?? baseline?.height ?? clip.height,
  } as TextClip;
}
