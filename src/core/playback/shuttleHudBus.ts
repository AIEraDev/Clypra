/**
 * Imperative event bus for the top-center J-K-L Shuttle Speed HUD.
 *
 * Kept out of Zustand so rapid J/K/L key presses never trigger editor-wide
 * re-renders; only `ShuttleSpeedHud` subscribes and updates in place.
 */

export type ShuttleHudDirection =
  | "forward"
  | "reverse"
  | "paused"
  | "step-forward"
  | "step-backward";

export interface ShuttleHudPayload {
  direction: ShuttleHudDirection;
  speed: number;
}

type ShuttleHudListener = (payload: ShuttleHudPayload) => void;

const listeners = new Set<ShuttleHudListener>();

export function emitShuttleHud(payload: ShuttleHudPayload): void {
  for (const listener of listeners) {
    try {
      listener(payload);
    } catch {
      // Listeners must never break keyboard transport handling
    }
  }
}

export function subscribeShuttleHud(listener: ShuttleHudListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
