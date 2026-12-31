import {
  KINETIC_TICKS_PER_SECOND,
  createIntroPopV1Template,
  solveKineticChoreography,
  type BeatOverrideDelta,
  type ResolvedChoreographyPlan,
} from "@clypra-studio/engine";
import { dlog } from "@/lib/devLog";
import { resolveCanonicalFamily } from "@/core/fonts/fontRegistry";
import introPopThumbnailUrl from "./assets/kinetic-intro-pop-v1.png";
import type { TemplateDefinition } from "./types";

/** Spec constants for default kinetic clip duration derived from beat count. */
export const KINETIC_DEFAULT_MIN_DURATION_SEC = 2.0 as const;
export const KINETIC_DEFAULT_MAX_DURATION_SEC = 12.0 as const;
export const KINETIC_DEFAULT_SEC_PER_BEAT = 1.6 as const;

export function computeDefaultKineticDurationSec(
  beatCount: number,
  speed = 1.0,
): number {
  const safeBeats = Math.max(1, Math.round(beatCount));
  const safeSpeed = Math.min(2.0, Math.max(0.5, Number.isFinite(speed) ? speed : 1.0));
  const raw = (safeBeats * KINETIC_DEFAULT_SEC_PER_BEAT) / safeSpeed;
  return Number(
    Math.min(
      KINETIC_DEFAULT_MAX_DURATION_SEC,
      Math.max(KINETIC_DEFAULT_MIN_DURATION_SEC, raw),
    ).toFixed(2),
  );
}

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
    thumbnail: introPopThumbnailUrl,
    thumbnailUrl: introPopThumbnailUrl,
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

/**
 * Re-solves a kinetic clip when text, duration, speed, or accent color changes,
 * preserving existing per-beat overrides keyed by stable `beatId`.
 */
export function reSolveKineticClip<T extends Record<string, any>>(
  clip: T,
  patch: {
    text?: string;
    duration?: number;
    speed?: number;
    accentColor?: string;
    fontFamily?: string;
    emphasisIntensity?: number;
    placementMode?: "dynamic" | "center" | "lower-thirds" | "auto-avoid-subject";
    canvasWidth?: number;
    canvasHeight?: number;
    fps?: number;
    behindSubjectEnabled?: boolean;
    overrides?: Record<string, BeatOverrideDelta>;
  },
): T & { resolvedChoreography: ResolvedChoreographyPlan; kineticOverrides: Record<string, BeatOverrideDelta> } {
  const artifact = clip.templateSnapshot ?? createIntroPopV1Template();
  const spec = artifact.document?.choreography ?? createIntroPopV1Template().document.choreography!;
  const mergedOverrides: Record<string, BeatOverrideDelta> = {
    ...(clip.kineticOverrides ?? {}),
    ...(patch.overrides ?? {}),
  };
  const nextText = patch.text ?? clip.text ?? "";
  const nextDurSec = Math.max(0.1, patch.duration ?? clip.duration ?? artifact.timing?.duration ?? 5);
  const nextControls: Record<string, unknown> = {
    ...(clip.templateControlValues ?? {}),
    ...(patch.speed !== undefined ? { speed: patch.speed } : {}),
    ...(patch.accentColor !== undefined ? { accentColor: patch.accentColor } : {}),
    ...(patch.fontFamily !== undefined ? { fontFamily: patch.fontFamily } : {}),
    ...(patch.emphasisIntensity !== undefined
      ? { emphasisIntensity: patch.emphasisIntensity }
      : {}),
    ...(patch.placementMode !== undefined ? { placementMode: patch.placementMode } : {}),
    ...(patch.behindSubjectEnabled !== undefined
      ? { behindSubjectEnabled: patch.behindSubjectEnabled }
      : {}),
  };
  const resolvedFont =
    typeof nextControls.fontFamily === "string" && nextControls.fontFamily.trim()
      ? resolveCanonicalFamily(nextControls.fontFamily)
      : undefined;
  const plan = solveKineticChoreography(
    spec,
    {
      text: nextText,
      targetDurationTicks: Math.round(nextDurSec * KINETIC_TICKS_PER_SECOND),
      canvasWidth: patch.canvasWidth ?? clip.resolvedChoreography?.aspectWidth ?? clip.width ?? 1920,
      canvasHeight: patch.canvasHeight ?? clip.resolvedChoreography?.aspectHeight ?? clip.height ?? 1080,
      fps: patch.fps ?? clip.resolvedChoreography?.fps ?? 30,
      speed: typeof nextControls.speed === "number" ? nextControls.speed : undefined,
      accentColor: typeof nextControls.accentColor === "string" ? nextControls.accentColor : undefined,
      fontFamily: resolvedFont,
      emphasisIntensity: typeof nextControls.emphasisIntensity === "number" ? nextControls.emphasisIntensity : undefined,
      placementMode: typeof nextControls.placementMode === "string" ? nextControls.placementMode as any : undefined,
      behindSubjectEnabled:
        typeof nextControls.behindSubjectEnabled === "boolean"
          ? nextControls.behindSubjectEnabled
          : patch.behindSubjectEnabled,
      overrides: mergedOverrides,
    },
    {
      templateId: artifact.metadata?.id ?? clip.templateId ?? "kinetic-intro-pop-v1",
      requiredCapabilities: artifact.document?.requiredCapabilities,
      optionalCapabilities: artifact.document?.optionalCapabilities,
    },
  );
  return {
    ...clip,
    text: nextText,
    duration: nextDurSec,
    templateControlValues: nextControls,
    kineticOverrides: mergedOverrides,
    resolvedChoreography: plan,
  };
}
