import type { ProgramPreviewPresenter } from "@/core/preview/programPreviewPresenterState";
import {
  choosePreviewRoute,
  getPreviewPlatformCapabilities,
} from "./previewRoutePolicy";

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
  return choosePreviewRoute({
    platform: input.platform,
    capabilities: getPreviewPlatformCapabilities(input.platform),
    isPlaying: input.isPlaying,
    nativeSurfaceUsable: input.surfaceUsable,
    nativeRequestAvailable: true,
    pausedNativeSurfaceEligible: input.pausedNativeSurfaceEligible,
    overlayNeeded: false,
  }).presenter;
}
