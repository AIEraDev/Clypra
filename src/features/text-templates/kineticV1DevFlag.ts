import { createIntroPopV1Template } from "@clypra-studio/engine";
import type { TemplateDefinition } from "./types";

/**
 * Dev-only flag for Phase 3e / 3d-3 Slice (d).
 * Defaults to `false` so production builds and baseline OFF arms remain on the
 * existing flattened path with zero catalog changes.
 *
 * Enable locally via either:
 *   - `localStorage.setItem("clypra:dev:kineticV1", "1")`
 *   - `globalThis.__CLYPRA_KINETIC_V1 = true`
 */
export function isKineticV1DevEnabled(): boolean {
  try {
    if ((globalThis as { __CLYPRA_KINETIC_V1?: boolean }).__CLYPRA_KINETIC_V1 === true) {
      return true;
    }
    if (typeof window !== "undefined" && window.localStorage?.getItem("clypra:dev:kineticV1") === "1") {
      return true;
    }
  } catch {
    // Non-browser or restricted storage environment defaults to OFF.
  }
  return false;
}

/**
 * Local, unpublished `Intro Pop v1` template entry (`status: "local-validated"`).
 * Zero network or API calls; never published to the catalog.
 */
export function buildDevIntroPopV1TemplateEntry(): TemplateDefinition {
  const artifact = createIntroPopV1Template();
  return {
    id: artifact.metadata.id,
    name: "Intro Pop v1 (Local Dev)",
    category: "kinetic-type",
    description:
      "Unpublished local kinetic typography vertical slice (beat choreography, emphasis, blur-in, optional behind-subject via baked .clymatte).",
    thumbnail: "",
    duration: artifact.timing.duration,
    tags: [...artifact.metadata.tags, "local-validated", "unpublished", "dev-only"],
    aspectRatio: "16:9",
    canvasWidth: artifact.document.canvas.width,
    canvasHeight: artifact.document.canvas.height,
    templateData: artifact,
    lottieData: artifact,
    elements: [],
    status: "local-validated",
    revisionId: artifact.revision.revisionId,
    rendererVersion: artifact.revision.rendererVersion,
  } as TemplateDefinition;
}
