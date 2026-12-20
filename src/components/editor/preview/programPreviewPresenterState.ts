/**
 * Shared, ephemeral presenter decision for program-preview consumers.
 *
 * This is intentionally outside React/Zustand: it changes at frame cadence
 * and is not project state. The transform overlay only subscribes so it can
 * choose geometry from the same presenter as the visible program frame.
 */
export type ProgramPreviewPresenter = "native-surface" | "dom-canvas";

export type PreviewSceneSource =
  | "native-surface"
  | "native-readback"
  | "dom-render";
export type PreviewOverlayOwner = "native" | "dom" | "none";
export type PreviewInteractionOwner = "native" | "dom" | "none";

export interface PreviewRoute {
  presenter: ProgramPreviewPresenter;
  sceneSource: PreviewSceneSource;
  overlayOwner: PreviewOverlayOwner;
  interactionOwner: PreviewInteractionOwner;
  nativeSurfaceVisible: boolean;
}

let activeProgramPreviewPresenter: ProgramPreviewPresenter | null = null;
let activePreviewRoute: PreviewRoute | null = null;
const listeners = new Set<() => void>();

export function getActiveProgramPreviewPresenter(): ProgramPreviewPresenter | null {
  return activeProgramPreviewPresenter;
}

export function subscribeToActiveProgramPreviewPresenter(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getActivePreviewRoute(): PreviewRoute | null {
  return activePreviewRoute;
}

export function subscribeToActivePreviewRoute(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setActivePreviewRoute(route: PreviewRoute | null): void {
  const sameRoute =
    activePreviewRoute?.presenter === route?.presenter &&
    activePreviewRoute?.sceneSource === route?.sceneSource &&
    activePreviewRoute?.overlayOwner === route?.overlayOwner &&
    activePreviewRoute?.interactionOwner === route?.interactionOwner &&
    activePreviewRoute?.nativeSurfaceVisible === route?.nativeSurfaceVisible;
  if (sameRoute) return;
  activePreviewRoute = route;
  activeProgramPreviewPresenter = route?.presenter ?? null;
  listeners.forEach((listener) => listener());
}

export function setActiveProgramPreviewPresenter(
  presenter: ProgramPreviewPresenter | null,
): void {
  if (presenter === null) {
    setActivePreviewRoute(null);
    return;
  }
  setActivePreviewRoute({
    presenter,
    sceneSource:
      presenter === "native-surface" ? "native-surface" : "dom-render",
    overlayOwner: "none",
    interactionOwner: "none",
    nativeSurfaceVisible: presenter === "native-surface",
  });
}
