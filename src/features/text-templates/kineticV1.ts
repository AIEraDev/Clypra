import {
  KINETIC_TICKS_PER_SECOND,
  createIntroPopV1Template,
  solveKineticChoreography,
  type BeatOverrideDelta,
  type ResolvedChoreographyPlan,
} from "@clypra-studio/engine";
import { resolveCanonicalFamily } from "@/core/fonts/fontRegistry";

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
