export interface BeatDetectionOptions {
  /** Minimum interval between consecutive beats in seconds (default 0.25s = 240 BPM max). */
  minBeatIntervalSeconds?: number;
  /** Adaptive threshold multiplier over local std-dev (default 1.35). */
  sensitivity?: number;
  /** Window size for frame energy in seconds (default 0.02s = 50 Hz). */
  hopSeconds?: number;
}

export interface BeatDetectionResult {
  /** Beat timestamps in seconds relative to start of the provided PCM buffer. */
  beats: number[];
  /** Estimated BPM from median inter-beat interval, or null if < 2 beats. */
  bpm: number | null;
}

/**
 * Pure onset-flux beat detector over mono PCM samples.
 * Runs inside beatDetection.worker.ts in production and directly in test/SSR fallback.
 */
export function analyzeBeatsFromPcm(
  samples: Float32Array,
  sampleRate: number,
  options: BeatDetectionOptions = {},
): BeatDetectionResult {
  if (!samples.length || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return { beats: [], bpm: null };
  }

  const hopSeconds = options.hopSeconds ?? 0.02;
  const minInterval = options.minBeatIntervalSeconds ?? 0.25;
  const sensitivity = options.sensitivity ?? 1.35;

  const hopSize = Math.max(1, Math.round(sampleRate * hopSeconds));
  const frameCount = Math.floor(samples.length / hopSize);
  if (frameCount < 3) {
    return { beats: [], bpm: null };
  }

  // 1. Short-time RMS energy per hop frame
  const energies = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const start = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < hopSize; i++) {
      const s = samples[start + i];
      sumSq += s * s;
    }
    energies[f] = Math.sqrt(sumSq / hopSize);
  }

  // 2. Half-wave rectified energy flux (onsets only)
  const flux = new Float32Array(frameCount);
  for (let f = 1; f < frameCount; f++) {
    const diff = energies[f] - energies[f - 1];
    flux[f] = diff > 0 ? diff : 0;
  }

  // 3. Adaptive local threshold (rolling +/- 10 frames = ~0.4s window)
  const halfWin = 10;
  const beats: number[] = [];
  let lastBeatTime = -Infinity;

  for (let f = 1; f < frameCount - 1; f++) {
    const winStart = Math.max(1, f - halfWin);
    const winEnd = Math.min(frameCount - 1, f + halfWin);
    const count = winEnd - winStart + 1;

    let mean = 0;
    for (let j = winStart; j <= winEnd; j++) {
      mean += flux[j];
    }
    mean /= count;

    let variance = 0;
    for (let j = winStart; j <= winEnd; j++) {
      const d = flux[j] - mean;
      variance += d * d;
    }
    const stdDev = Math.sqrt(variance / count);
    const threshold = mean + sensitivity * stdDev;

    const val = flux[f];
    const isLocalPeak = val > flux[f - 1] && val >= flux[f + 1];
    if (isLocalPeak && val > threshold && val > 1e-4) {
      const timeSec = (f * hopSize) / sampleRate;
      if (timeSec - lastBeatTime >= minInterval) {
        beats.push(Number(timeSec.toFixed(3)));
        lastBeatTime = timeSec;
      }
    }
  }

  // 4. Estimate dominant BPM from median inter-beat interval
  let bpm: number | null = null;
  if (beats.length >= 2) {
    const intervals: number[] = [];
    for (let i = 1; i < beats.length; i++) {
      intervals.push(beats[i] - beats[i - 1]);
    }
    intervals.sort((a, b) => a - b);
    const medianIbi = intervals[Math.floor(intervals.length / 2)];
    if (medianIbi > 0) {
      bpm = Math.round(60 / medianIbi);
    }
  }

  return { beats, bpm };
}

/**
 * Mixes an AudioBuffer down to mono Float32Array and runs beat detection
 * off the main thread in a Web Worker (Tier 2 Compute Boundary, Invariant 9).
 */
export async function detectBeatsOffThread(
  samples: Float32Array,
  sampleRate: number,
  options: BeatDetectionOptions = {},
): Promise<BeatDetectionResult> {
  if (typeof Worker === "undefined") {
    return analyzeBeatsFromPcm(samples, sampleRate, options);
  }

  return new Promise<BeatDetectionResult>((resolve) => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(
        new URL("../../workers/beatDetection.worker.ts", import.meta.url),
        { type: "module" },
      );
      worker.onmessage = (event: MessageEvent<BeatDetectionResult>) => {
        worker?.terminate();
        resolve(event.data);
      };
      worker.onerror = () => {
        worker?.terminate();
        resolve(analyzeBeatsFromPcm(samples, sampleRate, options));
      };
      // Copy buffer so caller retains ownership if needed
      const copy = new Float32Array(samples);
      worker.postMessage({ samples: copy, sampleRate, options }, [copy.buffer]);
    } catch {
      worker?.terminate();
      resolve(analyzeBeatsFromPcm(samples, sampleRate, options));
    }
  });
}

/**
 * Maps clip-local source-time beat timestamps to timeline positions.
 */
export function mapSourceBeatsToTimeline(
  sourceBeats: number[],
  clipStartTime: number,
  trimIn: number,
  duration: number,
  speed = 1,
): number[] {
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1;
  const maxSourceTime = trimIn + duration * safeSpeed;
  const mapped: number[] = [];

  for (const beat of sourceBeats) {
    if (beat < trimIn - 1e-4 || beat > maxSourceTime + 1e-4) continue;
    const timelineTime = clipStartTime + (beat - trimIn) / safeSpeed;
    if (
      timelineTime >= clipStartTime - 1e-4 &&
      timelineTime <= clipStartTime + duration + 1e-4
    ) {
      mapped.push(Number(timelineTime.toFixed(3)));
    }
  }

  return mapped;
}

/**
 * Fetches and decodes audio from a resolved URL/asset source, runs off-thread
 * beat detection, and returns source-time beat timestamps + estimated BPM.
 */
export async function detectBeatsFromAudioUrl(
  url: string,
  options: BeatDetectionOptions = {},
): Promise<BeatDetectionResult> {
  if (!url || typeof fetch === "undefined") {
    return { beats: [], bpm: null };
  }
  const AudioCtx =
    typeof window !== "undefined"
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      : undefined;
  if (!AudioCtx) {
    return { beats: [], bpm: null };
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load audio for beat detection (${response.status})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const channelCount = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;
    const mono = new Float32Array(length);
    for (let ch = 0; ch < channelCount; ch++) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += data[i] / channelCount;
      }
    }
    return detectBeatsOffThread(mono, audioBuffer.sampleRate, options);
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

