import React, { useEffect, useRef } from "react";
import type { AudioFadeCurve, AudioKeyframe, WaveformBucket } from "@/types";
import { evaluateAudioKeyframes, evaluateFadeCurve } from "@/core/audio/effectiveAudioState";
import { useTimelineStore } from "@/store/timelineStore";
import { dspan } from "@/lib/devLog";
import { useWaveformData } from "./useWaveformData";

interface VolumeWaveformProps {
  audioPath: string;
  clipWidthPx: number;
  clipLeftPx?: number;
  duration: number;
  mediaDuration?: number;
  trimIn?: number;
  trimOut?: number;
  volume?: number;
  volumeKeyframes?: AudioKeyframe[];
  fadeIn?: number;
  fadeOut?: number;
  fadeInCurve?: AudioFadeCurve;
  fadeOutCurve?: AudioFadeCurve;
  /** Keep the source waveform stable; the fade is rendered by the overlay. */
  applyFadeToWaveform?: boolean;
  heightPx?: number;
  className?: string;
  /** Alignment of waveform pipes: 'center' (symmetric) or 'bottom' (unidirectional from baseline). Defaults to 'bottom'. */
  alignment?: "center" | "bottom";
  /** Maximum fraction of height the tallest pipe can reach (e.g. 0.65 leaves 35% headroom). */
  maxHeightFraction?: number;
  /** Optional wave fill color override. Defaults to --clypra-clip-audio-wave. */
  waveColor?: string;
}

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

/**
 * Produces waveform pipe geometry.
 * Supports symmetric centered pipes and bottom-anchored unidirectional bars.
 */
export function getWaveformPipeGeometry(
  peak: number,
  rms: number,
  maxPeak: number,
  envelopeVolume: number,
  height: number,
  alignment: "center" | "bottom" = "bottom",
  maxHeightFraction?: number,
): { top: number; height: number } | null {
  if (envelopeVolume <= 0.001 || height <= 0) return null;
  const normalizedPeak = maxPeak > 0 ? clamp(peak, 0, 1) / maxPeak : 0;
  // RMS gives quiet passages a stable visual body while peak retains transients.
  const sourceAmplitude = Math.max(
    Math.pow(normalizedPeak, 0.58),
    Math.pow(clamp(rms, 0, 1), 0.7) * 0.38,
  );
  const fraction =
    maxHeightFraction ?? (alignment === "bottom" ? (height <= 24 ? 0.85 : 0.65) : 0.86);
  const maxAvailableHeight = height * fraction;
  const pipeHeight = Math.min(
    maxAvailableHeight,
    Math.max(
      envelopeVolume > 0.01 ? 1.5 : 0,
      sourceAmplitude * envelopeVolume * maxAvailableHeight,
    ),
  );
  const top =
    alignment === "bottom"
      ? Math.max(0, height - pipeHeight - 1)
      : (height - pipeHeight) / 2;
  return { top, height: pipeHeight };
}

function getVisibleWaveColor(): string {
  if (typeof document !== "undefined") {
    const waveColor = getComputedStyle(document.documentElement)
      .getPropertyValue("--clypra-clip-audio-wave")
      .trim();
    if (waveColor) return waveColor;
  }
  return "transparent";
}

export function getKeyframedVolume(
  keyframes: AudioKeyframe[],
  time: number,
  defaultVolume: number,
): number {
  return evaluateAudioKeyframes(keyframes, time, defaultVolume);
}

export function getEnvelopeVolume(
  time: number,
  duration: number,
  volume: number,
  keyframes: AudioKeyframe[],
  fadeIn: number,
  fadeOut: number,
  fadeInCurve: AudioFadeCurve = "linear",
  fadeOutCurve: AudioFadeCurve = "linear",
): number {
  let result = getKeyframedVolume(keyframes, time, volume);
  if (fadeIn > 0) result *= evaluateFadeCurve(time / fadeIn, fadeInCurve);
  if (fadeOut > 0) result *= evaluateFadeCurve((duration - time) / fadeOut, fadeOutCurve);
  return clamp(result, 0, 1);
}

/**
 * Compact, centered clip waveform whose height follows the current volume
 * envelope and source energy. Unlike a bottom-anchored level meter, it stays
 * visually balanced in both the small video-audio lane and full audio clips.
 */
export const VolumeWaveform: React.FC<VolumeWaveformProps> = ({
  audioPath,
  clipWidthPx,
  clipLeftPx,
  duration,
  mediaDuration,
  trimIn = 0,
  trimOut,
  volume = 1,
  volumeKeyframes = [],
  fadeIn = 0,
  fadeOut = 0,
  fadeInCurve = "linear",
  fadeOutCurve = "linear",
  applyFadeToWaveform = false,
  heightPx = 16,
  className = "",
  alignment = "center",
  maxHeightFraction,
  waveColor,
}) => {
  const scrollLeft = useTimelineStore((s) => s.scrollLeft);
  const viewportWidth = useTimelineStore((s) => s.viewportWidth);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Filmstrip-tile pattern: retain previously committed waveform data so the
  // visual wave never flashes empty or disappears during zoom transitions or
  // background LOD queries.
  const committedWaveformRef = useRef<WaveformBucket[]>([]);
  const { waveformData, availableFraction = 1, isLoading, hasError } = useWaveformData({
    audioPath,
    clipWidthPx,
    duration,
    mediaDuration,
    trimIn,
    trimOut,
  });

  if (waveformData && waveformData.length > 0) {
    committedWaveformRef.current = waveformData;
  }
  const activeData =
    waveformData.length > 0 ? waveformData : committedWaveformRef.current;

  const width = Math.max(1, clipWidthPx);
  const isWindowed =
    clipLeftPx !== undefined &&
    viewportWidth > 0 &&
    width > viewportWidth + 400;
  const windowLeft = isWindowed
    ? Math.max(0, Math.floor(scrollLeft - clipLeftPx - 200))
    : 0;
  const windowRight = isWindowed
    ? Math.min(width, Math.ceil(scrollLeft + viewportWidth - clipLeftPx + 200))
    : width;
  const windowWidth = Math.max(1, windowRight - windowLeft);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || activeData.length === 0) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const height = Math.max(8, heightPx);
    // Guard against GPU texture/canvas allocation limits at extreme zoom
    const maxDimension = 16384;
    const canvasWidth = Math.min(maxDimension, Math.ceil(windowWidth * dpr));
    const canvasHeight = Math.min(maxDimension, Math.ceil(height * dpr));
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;

    const scaleX = canvasWidth / windowWidth;
    const scaleY = canvasHeight / height;
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
    ctx.clearRect(0, 0, windowWidth, height);

    ctx.fillStyle = waveColor || getVisibleWaveColor();

    const sortedKeyframes = [...volumeKeyframes].sort(
      (a, b) => a.time - b.time,
    );

    // Centered symmetric pill-bar waveform:
    // Clean, evenly-spaced vertical capsules with rounded ends.
    const barPitchPx = height <= 24 ? 2.4 : 3.2;
    const barWidthPx = height <= 24 ? 1.2 : 1.8;
    const totalBars = Math.max(1, Math.round(width / barPitchPx));
    const actualBucketWidth = width / totalBars;
    const pipeWidth = Math.max(1, Math.round(barWidthPx * dpr)) / dpr;

    let maxPeak = 0;
    for (const bucket of activeData) {
      maxPeak = Math.max(maxPeak, clamp(bucket.peak, 0, 1));
    }

    const startBarIdx = isWindowed
      ? Math.max(0, Math.floor((windowLeft / width) * totalBars) - 1)
      : 0;
    const endBarIdx = isWindowed
      ? Math.min(totalBars - 1, Math.ceil((windowRight / width) * totalBars) + 1)
      : totalBars - 1;
    // Progressive streaming: only draw bars that have already arrived from
    // Rust so available bars appear immediately left-to-right instead of
    // rendering placeholder flat lines for not-yet-decoded audio.
    const availableEndBarIdx =
      availableFraction < 0.999
        ? Math.min(endBarIdx, Math.floor(availableFraction * totalBars) - 1)
        : endBarIdx;

    const drawSpan = dspan("timeline", "timeline.waveform.draw", {
      isWindowed,
      windowWidth,
      totalBars,
      drawnBars: Math.max(0, availableEndBarIdx - startBarIdx + 1),
    });

    for (let barIdx = startBarIdx; barIdx <= availableEndBarIdx; barIdx++) {
      const barFraction = totalBars > 1 ? barIdx / (totalBars - 1) : 0;
      const time = barFraction * Math.max(0, duration);
      const envelopeVolume = applyFadeToWaveform
        ? getEnvelopeVolume(
            time,
            duration,
            volume,
            sortedKeyframes,
            fadeIn,
            fadeOut,
            fadeInCurve,
            fadeOutCurve,
          )
        : getKeyframedVolume(sortedKeyframes, time, volume);
      if (envelopeVolume <= 0.001) continue;

      // Sample peak and RMS from activeData with smooth linear interpolation
      const dataPos = barFraction * (activeData.length - 1);
      const i0 = Math.floor(dataPos);
      const i1 = Math.min(activeData.length - 1, i0 + 1);
      const t = dataPos - i0;
      const b0 = activeData[i0] || { peak: 0, rms: 0 };
      const b1 = activeData[i1] || b0;
      const peak = (1 - t) * b0.peak + t * b1.peak;
      const rms = (1 - t) * b0.rms + t * b1.rms;

      const geometry = getWaveformPipeGeometry(
        peak,
        rms,
        maxPeak,
        envelopeVolume,
        height,
        alignment,
        maxHeightFraction,
      );
      if (!geometry) continue;

      const center = barIdx * actualBucketWidth + actualBucketWidth / 2;
      // Snap the pipe to the device-pixel grid so it stays sharp at 1x and
      // high-DPI displays alike.
      const x = Math.round((center - windowLeft - pipeWidth / 2) * dpr) / dpr;
      const barHeight = Math.max(pipeWidth, geometry.height);
      const y =
        alignment === "center"
          ? Math.max(0, (height - barHeight) / 2)
          : geometry.top;
      if (typeof ctx.roundRect === "function") {
        ctx.beginPath();
        ctx.roundRect(x, y, pipeWidth, barHeight, pipeWidth / 2);
        ctx.fill();
      } else {
        ctx.fillRect(x, y, pipeWidth, barHeight);
      }
    }
    drawSpan.end();
  }, [
    activeData,
    availableFraction,
    width,
    windowLeft,
    windowRight,
    windowWidth,
    isWindowed,
    heightPx,
    volume,
    volumeKeyframes,
    fadeIn,
    fadeOut,
    fadeInCurve,
    fadeOutCurve,
    applyFadeToWaveform,
    duration,
    alignment,
    maxHeightFraction,
    waveColor,
  ]);

  if (hasError) {
    return (
      <div
        data-testid="clip-audio-empty"
        className={`h-full w-full opacity-35 flex items-center justify-center select-none pointer-events-none ${className}`}
        title="No audio"
        aria-label="No audio"
      >
        <div className="w-full h-px border-b border-dashed border-clypra-clip-fg/25" />
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 w-full items-center">
      {isLoading && activeData.length === 0 && (
        <div
          data-testid="volume-waveform-loading"
          className="absolute inset-0 animate-pulse bg-clypra-clip-waveform-bg/80 flex items-center justify-center pointer-events-none"
        >
          <div className="w-full h-px bg-clypra-clip-waveform-border/60 animate-pulse" />
        </div>
      )}
      <canvas
        ref={canvasRef}
        data-testid="volume-waveform-canvas"
        className={isWindowed ? `block h-full ${className}` : `block h-full w-full ${className}`}
        style={{
          minHeight: heightPx,
          opacity: isLoading && activeData.length === 0 ? 0 : 1,
          ...(isWindowed
            ? { position: "absolute", left: `${windowLeft}px`, width: `${windowWidth}px` }
            : {}),
        }}
      />
    </div>
  );
};
