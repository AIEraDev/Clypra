export type MaskLookaheadMode = "playback" | "paused";

export interface MaskLookaheadRequest {
  time: number;
  priority: "visible" | "lookahead";
}

export interface MaskLookaheadOptions {
  currentTime: number;
  duration?: number;
  mode: MaskLookaheadMode;
  direction?: 1 | -1;
  frameStep?: number;
  playbackFrames?: number;
  pausedFrames?: number;
}

const DEFAULT_FRAME_STEP = 1 / 30;
const DEFAULT_PLAYBACK_FRAMES = 2;
const DEFAULT_PAUSED_FRAMES = 1;
export const LOOKAHEAD_WINDOW_SECONDS = 0.5;

export function makeMaskLookaheadWindowKey(
  time: number,
  mode: MaskLookaheadMode,
  direction: 1 | -1,
): string {
  const window = Math.max(0, Math.floor(Math.max(0, time) / LOOKAHEAD_WINDOW_SECONDS));
  return `${mode}:${direction}:${window}`;
}

/**
 * Returns bounded, deduplicated timestamps around the visible frame.
 * Playback favors the forward path; paused preview favors both sides of a seek.
 */
export function buildMaskLookaheadRequests(
  options: MaskLookaheadOptions,
): MaskLookaheadRequest[] {
  const frameStep = Number.isFinite(options.frameStep) && (options.frameStep ?? 0) > 0
    ? options.frameStep!
    : DEFAULT_FRAME_STEP;
  const currentTime = clampTime(options.currentTime, options.duration);
  const direction = options.direction === -1 ? -1 : 1;
  const count = options.mode === "playback"
    ? Math.max(0, Math.floor(options.playbackFrames ?? DEFAULT_PLAYBACK_FRAMES))
    : Math.max(0, Math.floor(options.pausedFrames ?? DEFAULT_PAUSED_FRAMES));
  const requests: MaskLookaheadRequest[] = [
    { time: currentTime, priority: "visible" },
  ];
  const seen = new Set([quantizeTime(currentTime, frameStep)]);

  for (let index = 1; index <= count; index += 1) {
    const offsets = options.mode === "playback"
      ? [index * direction]
      : [index * direction, -index * direction];
    for (const offset of offsets) {
      const time = clampTime(currentTime + offset * frameStep, options.duration);
      const key = quantizeTime(time, frameStep);
      if (seen.has(key)) continue;
      seen.add(key);
      requests.push({ time, priority: "lookahead" });
    }
  }

  return requests;
}

function clampTime(time: number, duration?: number): number {
  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  if (!Number.isFinite(duration) || (duration ?? 0) <= 0) return safeTime;
  return Math.min(safeTime, duration!);
}

function quantizeTime(time: number, frameStep: number): number {
  return Math.round(time / frameStep);
}
