import { createIntroPopV1Template } from "@clypra-studio/engine";
import { dlog } from "@/lib/devLog";
import type { TemplateDefinition } from "./types";

let loggedKineticPath: "retained" | "flattened" | null = null;

/**
 * Dev-only flag for Phase 3e / 3d-3 Slice (d) and Phase 3f Item 2(a/b).
 * Defaults to `false` so production builds and baseline OFF arms remain on the
 * existing flattened path with zero catalog changes.
 *
 * Enable locally via any of:
 *   - env `CLYPRA_KINETIC_V1=1` (bridged in `src-tauri/src/lib.rs`)
 *   - `localStorage.setItem("clypra:dev:kineticV1", "1")`
 *   - `globalThis.__CLYPRA_KINETIC_V1 = true`
 */
export function isKineticV1DevEnabled(): boolean {
  let enabled = false;
  try {
    const g = (globalThis as { __CLYPRA_KINETIC_V1?: boolean }).__CLYPRA_KINETIC_V1;
    if (typeof g === "boolean") {
      enabled = g;
    } else if (typeof window !== "undefined") {
      enabled = window.localStorage?.getItem("clypra:dev:kineticV1") === "1";
    }
  } catch {
    // Non-browser or restricted storage environment defaults to OFF.
  }
  const path: "retained" | "flattened" = enabled ? "retained" : "flattened";
  if (loggedKineticPath !== path) {
    loggedKineticPath = path;
    dlog.info("text", "kinetic.path", { path, flagEnabled: enabled });
  }
  return enabled;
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
