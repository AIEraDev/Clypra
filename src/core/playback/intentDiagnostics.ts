import { dlog } from "@/lib/devLog";

export interface PlaybackIntentMetadata {
  intentId: string;
  source: string;
  reason: string;
  target: number;
}

let activeIntent: PlaybackIntentMetadata | null = null;
let directIntentSequence = 0;

export function captureIntentStack(): string[] | null {
  if (typeof __DEVLOG__ !== "undefined" && !__DEVLOG__) return null;
  const stack = new Error().stack?.split("\n").slice(2, 8);
  return stack && stack.length > 0 ? stack : null;
}

export function logPlaybackIntent(
  layer: string,
  metadata: PlaybackIntentMetadata,
): void {
  dlog.info("audio", "audio.seek_intent", {
    layer,
    intentId: metadata.intentId,
    reason: metadata.reason,
    source: metadata.source,
    target: metadata.target,
    stack: captureIntentStack(),
  });
}

export function withPlaybackIntent<T>(
  metadata: PlaybackIntentMetadata,
  callback: () => T,
): T {
  const previous = activeIntent;
  activeIntent = metadata;
  try {
    return callback();
  } finally {
    activeIntent = previous;
  }
}

export function getActivePlaybackIntent(): PlaybackIntentMetadata | null {
  return activeIntent;
}

export function makeDirectPlaybackIntent(
  target: number,
  reason = "direct-clock-seek",
): PlaybackIntentMetadata {
  directIntentSequence += 1;
  return {
    intentId: `clock-${directIntentSequence}`,
    source: "direct-clock",
    reason,
    target,
  };
}
