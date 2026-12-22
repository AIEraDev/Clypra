/**
 * voiceCleanup.ts
 *
 * Release 11c: Voice clean-up (noise reduction, de-essing, and 3-band voice EQ)
 * producing deterministic parameters & FFmpeg filter graphs shared by preview
 * and export.
 */

export interface VoiceCleanupConfig {
  enabled: boolean;
  /** Noise reduction strength in [0, 1]. */
  noiseReduction: number;
  /** De-esser strength in [0, 1] targeting sibilance around 6.5 kHz. */
  deEsser: number;
  /** Low-band EQ gain in dB [-12, 12] (120 Hz warmth). */
  eqLowDb: number;
  /** Mid-band EQ gain in dB [-12, 12] (1.2 kHz presence). */
  eqMidDb: number;
  /** High-band EQ gain in dB [-12, 12] (8 kHz air). */
  eqHighDb: number;
}

export interface VoiceCleanupPreset {
  id: string;
  name: string;
  description: string;
  config: VoiceCleanupConfig;
}

export const VOICE_CLEANUP_PRESETS: readonly VoiceCleanupPreset[] = [
  {
    id: "podcast-warmth",
    name: "Podcast Warmth",
    description: "Gentle noise floor cleanup, smooth sibilance, warm low-mid body",
    config: {
      enabled: true,
      noiseReduction: 0.35,
      deEsser: 0.3,
      eqLowDb: 2.5,
      eqMidDb: 1.5,
      eqHighDb: 1.0,
    },
  },
  {
    id: "broadcast-crisp",
    name: "Broadcast Crisp",
    description: "Clear vocal presence with controlled high-end sibilance",
    config: {
      enabled: true,
      noiseReduction: 0.4,
      deEsser: 0.45,
      eqLowDb: -1.0,
      eqMidDb: 3.0,
      eqHighDb: 2.0,
    },
  },
  {
    id: "noisy-room-rescue",
    name: "Noisy Room Rescue",
    description: "Stronger noise reduction and rumble cut for untreated rooms",
    config: {
      enabled: true,
      noiseReduction: 0.75,
      deEsser: 0.4,
      eqLowDb: -3.0,
      eqMidDb: 2.0,
      eqHighDb: 0.5,
    },
  },
];

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

/**
 * Build a deterministic FFmpeg audio filter chain for Release 11c voice clean-up.
 * Returns "" when disabled or all controls are neutral.
 */
export function buildVoiceCleanupFilterGraph(config: VoiceCleanupConfig): string {
  if (!config.enabled) return "";

  const filters: string[] = [];

  // Rumble high-pass at 80 Hz whenever cleanup is enabled
  filters.push("highpass=f=80");

  const nr = clamp(config.noiseReduction, 0, 1);
  if (nr > 0.01) {
    const nrDb = Math.round((6 + nr * 24) * 10) / 10; // 6..30 dB
    filters.push(`afftdn=nr=${nrDb}:nf=-25`);
  }

  const deEss = clamp(config.deEsser, 0, 1);
  if (deEss > 0.01) {
    const cutDb = -Math.round(deEss * 8 * 10) / 10; // 0..-8 dB at 6.5 kHz
    filters.push(`equalizer=f=6500:width_type=q:w=2.5:g=${cutDb}`);
  }

  const low = clamp(config.eqLowDb, -12, 12);
  if (Math.abs(low) >= 0.1) {
    filters.push(`equalizer=f=120:width_type=q:w=1.0:g=${low}`);
  }
  const mid = clamp(config.eqMidDb, -12, 12);
  if (Math.abs(mid) >= 0.1) {
    filters.push(`equalizer=f=1200:width_type=q:w=1.2:g=${mid}`);
  }
  const high = clamp(config.eqHighDb, -12, 12);
  if (Math.abs(high) >= 0.1) {
    filters.push(`equalizer=f=8000:width_type=q:w=1.0:g=${high}`);
  }

  return filters.join(",");
}
