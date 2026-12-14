/**
 * Canonical audio evaluation contract.
 *
 * Playback, export, waveform rendering, and the property UI must use these
 * pure functions rather than independently interpreting legacy clip fields.
 */

import type { AudioFadeCurve, AudioKeyframe, Clip, Track } from "@/types";
import { dbToLinearGain, getClipAudioProperties } from "@/types/audio";
import { evaluateNumericKeyframes } from "@/core/evaluation/animation";

export const DEFAULT_DUCKING_AMOUNT_DB = -12;
export const DEFAULT_DUCKING_ATTACK_SECONDS = 0.15;
export const DEFAULT_DUCKING_RELEASE_SECONDS = 0.35;
export const DEFAULT_LOUDNESS_TRUE_PEAK_DBTP = -1;

export function computeLoudnessNormalizationGainDb(
  measuredLufs: number,
  measuredTruePeakDbtp: number,
  targetLufs: -14 | -16,
  truePeakDbtp = DEFAULT_LOUDNESS_TRUE_PEAK_DBTP,
): number {
  if (!Number.isFinite(measuredLufs) || !Number.isFinite(measuredTruePeakDbtp)) return 0;
  const targetGain = targetLufs - measuredLufs;
  const peakLimitedGain = truePeakDbtp - measuredTruePeakDbtp;
  return Math.max(-24, Math.min(24, Math.min(targetGain, peakLimitedGain)));
}

export interface EffectiveAudioState {
  muted: boolean;
  gain: number;
  staticGain: number;
  automationGain: number;
  fadeGain: number;
  pan: number;
  fadeIn: { duration: number; curve: AudioFadeCurve };
  fadeOut: { duration: number; curve: AudioFadeCurve };
  keyframes: AudioKeyframe[];
  effects: ReturnType<typeof getClipAudioProperties>["effects"];
  preservePitch: boolean;
  channelConfig: ReturnType<typeof getClipAudioProperties>["channelConfig"];
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function evaluateAudioKeyframes(
  keyframes: AudioKeyframe[] | undefined,
  time: number,
  defaultGain = 1,
  presorted = false,
): number {
  return evaluateNumericKeyframes(
    keyframes?.map((keyframe) => ({
      time: keyframe.time,
      value: keyframe.gain,
      easing: keyframe.easing,
    })),
    time,
    defaultGain,
    {
      presorted,
      easingSide: "right",
      bezierFallback: "smoothstep",
    },
  );
}

export function evaluateFadeCurve(progress: number, curve: AudioFadeCurve): number {
  const t = clamp(progress, 0, 1);
  switch (curve) {
    case "exponential": return t * t;
    case "logarithmic": return Math.sqrt(t);
    case "s-curve": return t * t * (3 - 2 * t);
    default: return t;
  }
}

export function isTrackAudible(track: Track | undefined, tracks: Track[] = []): boolean {
  if (!track || track.muted) return false;
  const hasSolo = tracks.some((candidate) => candidate.solo);
  return !hasSolo || Boolean(track.solo);
}

export function evaluateEffectiveAudioState(
  clip: Clip,
  track: Track | undefined,
  timelineTime: number,
  options: {
    tracks?: Track[];
    masterVolume?: number;
    masterMuted?: boolean;
    /** Preview transport speed is a monitoring control, so it keeps pitch stable. */
    preserveTransportPitch?: boolean;
  } = {},
): EffectiveAudioState {
  const audio = getClipAudioProperties(clip);
  const timeIntoClip = clamp(timelineTime - clip.startTime, 0, Math.max(0, clip.duration));
  const automationGain = evaluateAudioKeyframes(audio.volumeKeyframes, timeIntoClip, 1, true);
  const fadeInGain = audio.fadeIn.duration > 0
    ? evaluateFadeCurve(timeIntoClip / audio.fadeIn.duration, audio.fadeIn.curve)
    : 1;
  const fadeOutGain = audio.fadeOut.duration > 0
    ? evaluateFadeCurve((clip.duration - timeIntoClip) / audio.fadeOut.duration, audio.fadeOut.curve)
    : 1;
  const muted = Boolean(options.masterMuted) || audio.muted || !isTrackAudible(track, options.tracks) || (track?.volume ?? 1) <= 0 || (options.masterVolume ?? 1) <= 0;
  const loudness = audio.effects?.loudnessNormalization;
  const loudnessGainDb = loudness?.enabled && Number.isFinite(loudness.appliedGainDb)
    ? loudness.appliedGainDb
    : 0;
  const staticGain = dbToLinearGain(audio.gainDb + loudnessGainDb) * (track?.volume ?? 1) * (options.masterVolume ?? 1);
  const fadeGain = Math.min(fadeInGain, fadeOutGain);
  return {
    muted,
    staticGain,
    automationGain,
    fadeGain,
    gain: muted ? 0 : staticGain * automationGain * fadeGain,
    pan: audio.pan,
    fadeIn: audio.fadeIn,
    fadeOut: audio.fadeOut,
    keyframes: audio.volumeKeyframes,
    effects: audio.effects,
    preservePitch: options.preserveTransportPitch === true || audio.speed.preservePitch,
    channelConfig: audio.channelConfig,
  };
}

/** Keyframes rebased to an exported/native slice, including boundary samples. */
export function buildAudioAutomationSlice(
  keyframes: AudioKeyframe[] | undefined,
  clipLocalStart: number,
  duration: number,
): AudioKeyframe[] {
  const source = [...(keyframes ?? [])].sort((a, b) => a.time - b.time);
  const end = clipLocalStart + Math.max(0, duration);
  const points: AudioKeyframe[] = [
    { id: "slice-start", time: 0, gain: evaluateAudioKeyframes(source, clipLocalStart, 1, true), easing: "linear" },
    ...source.filter((point) => point.time > clipLocalStart && point.time < end)
      .map((point) => ({ ...point, time: point.time - clipLocalStart })),
  ];
  if (duration > 0) points.push({ id: "slice-end", time: duration, gain: evaluateAudioKeyframes(source, end, 1, true), easing: "linear" });
  return points;
}

function isDialogueOrVoiceoverClip(clip: Clip, track: Track | undefined): boolean {
  const audio = getClipAudioProperties(clip);
  if (audio.origin === "recorded") return true;
  const trackName = track?.name.toLocaleLowerCase() ?? "";
  return /voice|dialogue|dialog|speech/.test(trackName);
}

/**
 * Builds a smooth timeline envelope for music/bed clips under voiceover or dialogue.
 * The envelope is presence-based because the timeline has no shared RMS analysis yet;
 * a future loudness detector can replace the source-span predicate without changing
 * the preview/export contract.
 */
export function buildAutomaticDuckingKeyframes(
  targetClip: Clip,
  sourceClips: Clip[],
  tracks: Track[],
): AudioKeyframe[] {
  const targetAudio = getClipAudioProperties(targetClip);
  const ducking = targetAudio.effects?.ducking;
  if (ducking?.enabled === false) return [];
  if (ducking?.enabled !== true && targetAudio.origin !== "standalone") return [];

  const trackMap = new Map(tracks.map((track) => [track.id, track]));
  const duckingAmountDb = Number.isFinite(ducking?.duckingAmount)
    ? Math.max(-60, Math.min(0, ducking!.duckingAmount))
    : DEFAULT_DUCKING_AMOUNT_DB;
  const duckGain = Math.pow(10, duckingAmountDb / 20);
  const attack = DEFAULT_DUCKING_ATTACK_SECONDS;
  const release = DEFAULT_DUCKING_RELEASE_SECONDS;
  const targetStart = targetClip.startTime;
  const targetEnd = targetStart + targetClip.duration;
  const spans = sourceClips
    .filter((clip) => clip.id !== targetClip.id)
    .filter((clip) => isDialogueOrVoiceoverClip(clip, trackMap.get(clip.trackId)))
    .map((clip) => ({
      start: Math.max(targetStart, clip.startTime),
      end: Math.min(targetEnd, clip.startTime + clip.duration),
    }))
    .filter((span) => span.end > span.start)
    .sort((a, b) => a.start - b.start);

  if (spans.length === 0) return [];

  const merged: Array<{ start: number; end: number }> = [];
  for (const span of spans) {
    const previous = merged[merged.length - 1];
    if (previous && span.start <= previous.end) {
      previous.end = Math.max(previous.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }

  const points: AudioKeyframe[] = [];
  const addPoint = (time: number, gain: number, suffix: string) => {
    const clampedTime = clamp(time - targetStart, 0, targetClip.duration);
    const previous = points[points.length - 1];
    if (previous && Math.abs(previous.time - clampedTime) < 1e-6) {
      previous.gain = gain;
      return;
    }
    points.push({ id: `duck-${suffix}-${points.length}`, time: clampedTime, gain });
  };

  merged.forEach((span, index) => {
    addPoint(span.start - attack, 1, `${index}-attack-start`);
    addPoint(span.start, 1, `${index}-voice-start`);
    addPoint(Math.min(span.end, span.start + attack), duckGain, `${index}-duck-in`);
    addPoint(Math.max(span.start, span.end - release), duckGain, `${index}-duck-out`);
    addPoint(span.end, 1, `${index}-voice-end`);
  });

  return points.sort((a, b) => a.time - b.time);
}
