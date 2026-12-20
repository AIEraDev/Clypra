import type { ProgramPreviewPresenter } from "./programPreviewPresenterState";

export type PreviewPlatform = "macos" | "windows" | "linux" | "unknown";

export interface PreviewPresenterPolicyInput {
  platform: PreviewPlatform;
  isPlaying: boolean;
  surfaceUsable: boolean;
  pausedNativeSurfaceEligible: boolean;
}

/**
 * Selects the visible Program Preview presenter without touching playback or
 * timeline state. Windows uses the WebView canvas whenever playback is paused
 * because its native child surface cannot reliably pass pointer hit-testing to
 * WebView2. macOS retains the native paused-presenter path.
 */
export function choosePreviewPresenter(
  input: PreviewPresenterPolicyInput,
): ProgramPreviewPresenter {
  if (!input.surfaceUsable) return "dom-canvas";
  if (input.isPlaying) return "native-surface";
  if (input.platform === "windows") return "dom-canvas";
  return input.pausedNativeSurfaceEligible ? "native-surface" : "dom-canvas";
}
