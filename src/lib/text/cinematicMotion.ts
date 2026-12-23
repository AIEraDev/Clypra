import type {
  CinematicMotionConfig,
  CinematicMotionEasing,
} from "@/types";

export interface ResolvedCinematicMotion {
  speed: number;
  easing: CinematicMotionEasing;
  wordTransitionDuration: number;
}

export const DEFAULT_CINEMATIC_MOTION: ResolvedCinematicMotion = {
  speed: 1,
  easing: "ease-out",
  wordTransitionDuration: 0,
};

export function resolveCinematicMotion(
  config: CinematicMotionConfig | undefined,
): ResolvedCinematicMotion {
  const speed = Number(config?.speed);
  const transitionDuration = Number(config?.wordTransitionDuration);

  return {
    speed: Number.isFinite(speed) ? Math.min(4, Math.max(0.25, speed)) : DEFAULT_CINEMATIC_MOTION.speed,
    easing: config?.easing ?? DEFAULT_CINEMATIC_MOTION.easing,
    wordTransitionDuration: Number.isFinite(transitionDuration)
      ? Math.min(1, Math.max(0, transitionDuration))
      : DEFAULT_CINEMATIC_MOTION.wordTransitionDuration,
  };
}

/** Convert an authored duration into the effective duration at the chosen speed. */
export function scaleCinematicDuration(
  duration: number,
  config: CinematicMotionConfig | undefined,
): number {
  const speed = resolveCinematicMotion(config).speed;
  return Math.max(0, duration) / speed;
}

export function applyCinematicEasing(
  progress: number,
  easing: CinematicMotionEasing,
): number {
  const t = Math.max(0, Math.min(1, progress));
  switch (easing) {
    case "linear":
      return t;
    case "ease-in":
      return t * t;
    case "ease-out":
      return t * (2 - t);
    case "ease-in-out":
      return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    default:
      return t;
  }
}
