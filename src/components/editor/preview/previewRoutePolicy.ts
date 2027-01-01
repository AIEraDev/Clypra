import type {
  PreviewInteractionOwner,
  PreviewOverlayOwner,
  PreviewRoute,
} from "@/core/preview/programPreviewPresenterState";
import type { PreviewPlatform } from "./previewPresenterPolicy";

export interface PreviewPlatformCapabilities {
  nativePausedSurface: boolean;
  nativeOverlayHitTesting: boolean;
}

export function getPreviewPlatformCapabilities(
  platform: PreviewPlatform,
): PreviewPlatformCapabilities {
  switch (platform) {
    case "windows":
    case "macos":
    case "linux":
    case "unknown":
      return {
        // Unified Option A architecture: all desktop platforms use the shared
        // high-resolution DOM canvas and DOM interaction overlay while paused,
        // and the zero-copy native GPU surface for active playback.
        nativePausedSurface: false,
        nativeOverlayHitTesting: false,
      };
  }
}

export interface PreviewRoutePolicyInput {
  platform: PreviewPlatform;
  capabilities: PreviewPlatformCapabilities;
  isPlaying: boolean;
  nativeSurfaceUsable: boolean;
  nativeRequestAvailable: boolean;
  pausedNativeSurfaceEligible: boolean;
  overlayNeeded: boolean;
}

function resolveDomRoute(
  input: PreviewRoutePolicyInput,
): PreviewRoute {
  // A paused DOM route must own interaction before a clip is selected: this
  // layer performs the hit test that creates the first selection.
  const overlayOwner: PreviewOverlayOwner = input.isPlaying ? "none" : "dom";
  const interactionOwner: PreviewInteractionOwner = input.isPlaying
    ? "none"
    : "dom";
  return {
    presenter: "dom-canvas",
    sceneSource:
      input.nativeRequestAvailable ? "native-readback" : "dom-render",
    overlayOwner,
    interactionOwner,
    nativeSurfaceVisible: false,
  };
}

/**
 * Resolves the complete preview route. Presenter, scene source, input, and
 * overlay ownership are intentionally decided together so an OS-specific
 * fallback cannot render the same editor overlay twice.
 */
export function choosePreviewRoute(input: PreviewRoutePolicyInput): PreviewRoute {
  if (!input.nativeSurfaceUsable || !input.nativeRequestAvailable) {
    return resolveDomRoute(input);
  }

  if (input.isPlaying) {
    return {
      presenter: "native-surface",
      sceneSource: "native-surface",
      overlayOwner: "none",
      interactionOwner: "none",
      nativeSurfaceVisible: true,
    };
  }

  if (
    input.capabilities.nativePausedSurface &&
    input.pausedNativeSurfaceEligible
  ) {
    return {
      presenter: "native-surface",
      sceneSource: "native-surface",
      overlayOwner:
        input.overlayNeeded && input.capabilities.nativeOverlayHitTesting
          ? "native"
          : "none",
      interactionOwner: input.overlayNeeded ? "native" : "none",
      nativeSurfaceVisible: true,
    };
  }

  return resolveDomRoute(input);
}
