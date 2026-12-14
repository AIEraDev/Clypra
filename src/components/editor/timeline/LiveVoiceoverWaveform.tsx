import React, { useMemo } from "react";
import { useRecordingStore } from "@/store/recordingStore";

const MAX_BARS = 96;

export function getLiveWaveformBars(samples: number[], maxBars = MAX_BARS): number[] {
  if (samples.length === 0 || maxBars <= 0) return [];
  const barCount = Math.min(maxBars, samples.length);
  const groupSize = samples.length / barCount;
  return Array.from({ length: barCount }, (_, index) => {
    const start = Math.floor(index * groupSize);
    const end = Math.max(start + 1, Math.floor((index + 1) * groupSize));
    let peak = 0;
    for (let sampleIndex = start; sampleIndex < Math.min(end, samples.length); sampleIndex += 1) {
      peak = Math.max(peak, Number.isFinite(samples[sampleIndex]) ? samples[sampleIndex] : 0);
    }
    return Math.max(0, Math.min(1, peak));
  });
}

export const LiveVoiceoverWaveform: React.FC = () => {
  const samples = useRecordingStore((state) => state.voiceoverWaveform);
  const bars = useMemo(() => getLiveWaveformBars(samples), [samples]);

  return (
    <svg
      data-testid="voiceover-live-waveform"
      className="pointer-events-none absolute inset-0 h-full w-full opacity-90"
      viewBox="0 0 96 1"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {bars.map((amplitude, index) => {
        const height = Math.max(0.04, amplitude * 0.72);
        return (
          <rect
            key={`${index}-${amplitude}`}
            x={index + 0.12}
            y={(1 - height) / 2}
            width={0.76}
            height={height}
            rx={0.2}
            fill="var(--clypra-clip-audio-wave)"
          />
        );
      })}
    </svg>
  );
};
