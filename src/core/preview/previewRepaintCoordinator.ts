/**
 * previewRepaintCoordinator
 *
 * Decouples preview render-invalidation and repaint requests from the React component tree.
 * Allows interaction layers, stores, menus, and overlays to request a repaint of the
 * active preview surface without importing NativeProgramPreview directly.
 */

import { dlog } from "@/lib/devLog";

type RepaintHandler = (invalidation?: PreviewInvalidation) => void;
type WakeHandler = () => void;

export type PreviewInvalidationScope = "frame" | "layer" | "scene";

export interface PreviewInvalidation {
  generation: number;
  reason: string;
  scope: PreviewInvalidationScope;
  targetTime: number | null;
}

let _repaintHandler: RepaintHandler | null = null;
let _pendingRepaint: PreviewInvalidation | null = null;
let _wakeHandler: WakeHandler | null = null;
let _generation = 0;

/**
 * Registers the active preview render loop's repaint handler.
 * If a repaint was requested before the render loop mounted, it is executed immediately.
 */
export function registerPreviewRepaintHandler(handler: RepaintHandler): () => void {
  _repaintHandler = handler;
  if (_pendingRepaint !== null) {
    const pending = _pendingRepaint;
    _pendingRepaint = null;
    try {
      handler(pending);
    } catch (e) {
      console.warn("[previewRepaintCoordinator] Failed executing pending repaint:", e);
    }
  }
  return () => {
    if (_repaintHandler === handler) {
      _repaintHandler = null;
    }
  };
}

/**
 * Registers the active preview render loop's RAF wake function.
 * External callers that suppress native-surface presentation (e.g. overlay menus)
 * must call wakeNativeProgramPreviewRenderLoop() when they are done so the RAF
 * loop restarts if it went idle. No-op during active playback (loop self-schedules).
 */
export function registerPreviewWakeHandler(handler: WakeHandler): () => void {
  _wakeHandler = handler;
  return () => {
    if (_wakeHandler === handler) {
      _wakeHandler = null;
    }
  };
}

/**
 * Request an immediate or next-RAF repaint of the active program preview.
 * Safe to call at any time, even before the preview render loop is mounted.
 */
export function requestPreviewRepaint(
  reason = "external",
  scope: PreviewInvalidationScope = "scene",
  targetTime: number | null = null,
): PreviewInvalidation {
  const invalidation: PreviewInvalidation = {
    generation: ++_generation,
    reason,
    scope,
    targetTime,
  };
  dlog.debug("preview", "preview.invalidation", { ...invalidation });
  if (_repaintHandler) {
    _repaintHandler(invalidation);
  } else {
    _pendingRepaint = invalidation;
  }
  return invalidation;
}

/**
 * Wake the preview RAF render loop after an overlay/dropdown is dismissed.
 * No-op when the loop is already running (active playback) or not yet mounted.
 * Matches the documented contract in NativeProgramPreview (line ~365).
 */
export function wakeNativeProgramPreviewRenderLoop(): void {
  _wakeHandler?.();
}

/**
 * Check if a repaint is currently pending execution.
 * (Primarily useful for testing).
 */
export function isPreviewRepaintPending(): boolean {
  return _pendingRepaint !== null;
}

/** Returns the latest monotonic preview invalidation generation. */
export function getPreviewInvalidationGeneration(): number {
  return _generation;
}

/** Returns whether an async preview result still belongs to the current invalidation. */
export function isPreviewInvalidationCurrent(generation: number): boolean {
  return generation === _generation;
}

/**
 * Reset coordinator state (for test isolation).
 */
export function resetPreviewRepaintCoordinator(): void {
  _repaintHandler = null;
  _pendingRepaint = null;
  _wakeHandler = null;
  _generation = 0;
}

/**
 * Backward-compatible alias for existing callers.
 */
export const forceRepaintNativeProgramPreview = requestPreviewRepaint;
