import React, { useEffect, useState } from "react";
import { Columns2 } from "lucide-react";
import { PreviewTransport } from "./PreviewTransport";
import { PreviewZoomControl } from "./PreviewZoomControl";
import { PlaybackSpeedSelector } from "./PlaybackSpeedSelector";
import { AspectSelector } from "./AspectSelector";
import { VolumeControl } from "./VolumeControl";
import { getPlaybackClock } from "@/hooks/usePlaybackClock";
import { useUIStore } from "@/store/uiStore";
import { useI18n } from "@/i18n";
import type { AspectRatio } from "@/types";

export interface ConnectedProgramTransportProps {
  duration: number;
  frameRate: number;
  disabled: boolean;
  onPlayPause: () => void;
  onSeek: (time: number) => void;
  onScrubStart?: (time: number) => void;
  onScrubUpdate?: (time: number) => void;
  onScrubEnd?: (time: number) => void;
  formatTime: (seconds: number) => string;
  onStepBack: (currentTime: number) => void;
  onStepForward: (currentTime: number) => void;
  speedMenuRef: React.RefObject<HTMLDivElement | null>;
  speedMenuOpen: boolean;
  setSpeedMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  transportSetSpeed: (speed: number) => void;
  aspectMenuRef: React.RefObject<HTMLDivElement | null>;
  aspectMenuOpen: boolean;
  setAspectMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  previewAspectPreset: AspectRatio;
  selectAspectPreset: (preset: AspectRatio) => void;
  canvasWidth: number;
  canvasHeight: number;
  isMuted: boolean;
  setIsMuted: React.Dispatch<React.SetStateAction<boolean>>;
  volume: number;
  setVolume: React.Dispatch<React.SetStateAction<number>>;
  programInPoint: number | null;
  programOutPoint: number | null;
  programLoopEnabled: boolean;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onClearMarks: () => void;
  onToggleLoop: () => void;
}

/**
 * Program transport is a live readout, not a render dependency. Read the
 * same singleton used by the timeline playhead on animation frames so a React
 * subscription or project-lifecycle transition can never leave the controls
 * displaying an obsolete clock snapshot.
 */
function useAuthoritativeProgramTransportClock() {
  const [snapshot, setSnapshot] = useState(() => getPlaybackClock().getState());

  useEffect(() => {
    let rafId = 0;
    let lastPublishedAt = -Infinity;
    const tick = (now: number) => {
      const next = getPlaybackClock().getState();
      // 30Hz is visually smooth for the scrub bar but confines React work to
      // this small transport leaf. State transitions publish immediately.
      if (now - lastPublishedAt >= 1000 / 30) {
        lastPublishedAt = now;
        setSnapshot((previous) => {
          if (
            previous.state === next.state &&
            previous.speed === next.speed &&
            previous.duration === next.duration &&
            Math.abs(previous.time - next.time) < 1 / 120
          ) {
            return previous;
          }
          return next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // The singleton is intentionally resolved inside tick().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return snapshot;
}

export const ConnectedProgramTransport: React.FC<ConnectedProgramTransportProps> =
  React.memo((props) => {
    useI18n();
    const clockState = useAuthoritativeProgramTransportClock();
    const compareWipeEnabled = useUIStore((s) => s.compareWipeEnabled);
    const toggleCompareWipe = useUIStore((s) => s.toggleCompareWipe);
    return (
      <PreviewTransport
        currentTime={clockState.time}
        duration={props.duration || clockState.duration}
        isPlaying={clockState.state === "playing"}
        disabled={props.disabled}
        frameRate={props.frameRate}
        onPlayPause={props.onPlayPause}
        onSeek={props.onSeek}
        onScrubStart={props.onScrubStart}
        onScrubUpdate={props.onScrubUpdate}
        onScrubEnd={props.onScrubEnd}
        formatTime={props.formatTime}
        inPoint={props.programInPoint}
        outPoint={props.programOutPoint}
        onStepBack={() => props.onStepBack(clockState.time)}
        onStepForward={() => props.onStepForward(clockState.time)}
        leftActions={
          <div className="relative" ref={props.speedMenuRef}>
            <PlaybackSpeedSelector
              playbackSpeed={clockState.speed}
              speedMenuOpen={props.speedMenuOpen}
              setSpeedMenuOpen={props.setSpeedMenuOpen}
              setSpeed={props.transportSetSpeed}
            />
          </div>
        }
        rightActions={
          <>
            <PreviewZoomControl />

            <button
              type="button"
              onClick={toggleCompareWipe}
              disabled={clockState.state === "playing"}
              aria-pressed={compareWipeEnabled}
              title={
                clockState.state === "playing"
                  ? "Pause playback to use Before / After Compare Wipe"
                  : "Before / After Compare Wipe"
              }
              className={`p-1.5 rounded-lg transition-colors flex items-center justify-center ${
                clockState.state === "playing"
                  ? "text-text-muted/40 cursor-not-allowed"
                  : compareWipeEnabled
                    ? "bg-accent text-white shadow-sm"
                    : "text-text-muted hover:text-text-primary hover:bg-white/5"
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>

            <div className="relative shrink-0" ref={props.aspectMenuRef}>
              <AspectSelector
                aspectMenuOpen={props.aspectMenuOpen}
                setAspectMenuOpen={props.setAspectMenuOpen}
                previewAspectPreset={props.previewAspectPreset}
                selectAspectPreset={props.selectAspectPreset}
                canvasWidth={props.canvasWidth}
                canvasHeight={props.canvasHeight}
              />
            </div>

            <div className="hidden @[360px]:block w-px h-4 bg-white/10 mx-0.5" />
            <VolumeControl
              isMuted={props.isMuted}
              setIsMuted={props.setIsMuted}
              volume={props.volume}
              setVolume={props.setVolume}
            />
          </>
        }
      />
    );
  });
