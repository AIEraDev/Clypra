/**
 * soundHits.ts
 *
 * Release 8h: Automatic sound hits (whoosh, hit, riser) placed on text
 * entrances and video cuts, sourced from the audio library's sound-effects
 * and transitions categories and ducked under speech.
 */

import type { Clip } from "@/types";
import { createAudioClip } from "@/lib/timeline/timelineClip";

export type SoundHitKind = "whoosh" | "hit" | "riser";

export interface SoundHitPreset {
  kind: SoundHitKind;
  label: string;
  category: "sound-effects" | "transitions";
  /** Offset relative to anchor time in seconds (negative = lead-in before cut/text). */
  leadInSeconds: number;
  durationSeconds: number;
  defaultVolume: number;
  duckedVolume: number;
}

export interface PlannedSoundHit {
  id: string;
  kind: SoundHitKind;
  category: "sound-effects" | "transitions";
  anchorClipId: string;
  anchorType: "text-entrance" | "video-cut";
  startTime: number;
  duration: number;
  volume: number;
  duckedUnderSpeech: boolean;
}

export interface SoundHitAudioSource {
  id: string;
  name: string;
  path: string;
  duration: number;
}

/**
 * Materialize a validated plan as ordinary timeline audio clips.
 *
 * This deliberately does not add clips or mutate stores. Callers can submit
 * the returned clips through AddClipCommand (or a history transaction), so
 * sound hits remain undoable and use the same preview/export audio pipeline as
 * every other audio clip.
 */
export function materializeSoundHitClips(
  plannedHits: readonly PlannedSoundHit[],
  source: SoundHitAudioSource,
  trackId: string,
): Clip[] {
  if (!source.path || source.duration <= 0 || !Number.isFinite(source.duration)) {
    return [];
  }

  return plannedHits.map((hit) => {
    const duration = Math.max(0.01, Math.min(hit.duration, source.duration));
    return createAudioClip({
      id: hit.id,
      name: `${source.name} · ${hit.anchorType}`,
      trackId,
      mediaId: source.id,
      audioPath: source.path,
      startTime: hit.startTime,
      duration,
      volume: hit.volume,
      origin: "standalone",
    });
  });
}

export const SOUND_HIT_PRESETS: Record<SoundHitKind, SoundHitPreset> = {
  whoosh: {
    kind: "whoosh",
    label: "Whoosh",
    category: "transitions",
    leadInSeconds: -0.12,
    durationSeconds: 0.45,
    defaultVolume: 0.72,
    duckedVolume: 0.34,
  },
  hit: {
    kind: "hit",
    label: "Impact Hit",
    category: "sound-effects",
    leadInSeconds: 0,
    durationSeconds: 0.35,
    defaultVolume: 0.78,
    duckedVolume: 0.38,
  },
  riser: {
    kind: "riser",
    label: "Riser",
    category: "transitions",
    leadInSeconds: -0.6,
    durationSeconds: 0.7,
    defaultVolume: 0.68,
    duckedVolume: 0.3,
  },
};

/**
 * Plan automatic sound hits for text entrances and/or video cuts, ducking
 * volume whenever an unmuted speech/audio clip overlaps the hit window.
 */
export function planSoundHitsForTimeline(
  clips: readonly (Pick<Clip, "id" | "kind" | "startTime" | "duration"> & { muted?: boolean })[],
  options: {
    kind?: SoundHitKind;
    includeTextEntrances?: boolean;
    includeVideoCuts?: boolean;
    minSpacingSeconds?: number;
  } = {},
): PlannedSoundHit[] {
  const preset = SOUND_HIT_PRESETS[options.kind ?? "whoosh"];
  const includeText = options.includeTextEntrances ?? true;
  const includeCuts = options.includeVideoCuts ?? true;
  const minSpacing = options.minSpacingSeconds ?? 0.35;

  const speechClips = clips.filter(
    (c) => (c.kind === "audio" || c.kind === "video") && !c.muted,
  );

  const anchors: Array<{
    clipId: string;
    time: number;
    type: "text-entrance" | "video-cut";
  }> = [];

  for (const clip of clips) {
    if (includeText && clip.kind === "text") {
      anchors.push({ clipId: clip.id, time: clip.startTime, type: "text-entrance" });
    }
    if (includeCuts && clip.kind === "video" && clip.startTime > 0.05) {
      anchors.push({ clipId: clip.id, time: clip.startTime, type: "video-cut" });
    }
  }

  anchors.sort((a, b) => a.time - b.time);

  const planned: PlannedSoundHit[] = [];
  let lastPlacedTime = -Infinity;

  for (const anchor of anchors) {
    const startTime = Math.max(0, Math.round((anchor.time + preset.leadInSeconds) * 1000) / 1000);
    if (startTime - lastPlacedTime < minSpacing) continue;

    const endTime = startTime + preset.durationSeconds;
    const overlapsSpeech = speechClips.some(
      (sc) => sc.startTime < endTime && sc.startTime + sc.duration > startTime,
    );

    planned.push({
      id: `sfx-${preset.kind}-${anchor.clipId}`,
      kind: preset.kind,
      category: preset.category,
      anchorClipId: anchor.clipId,
      anchorType: anchor.type,
      startTime,
      duration: preset.durationSeconds,
      volume: overlapsSpeech ? preset.duckedVolume : preset.defaultVolume,
      duckedUnderSpeech: overlapsSpeech,
    });
    lastPlacedTime = startTime;
  }

  return planned;
}
