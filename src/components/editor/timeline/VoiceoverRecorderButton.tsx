import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, Mic, Square, Volume2, VolumeX, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { ToolbarRecordVoiceoverIcon } from "@/components/ui/icons";
import { useVoiceoverRecorder } from "@/hooks/useVoiceoverRecorder";
import { useRecordingStore } from "@/store/recordingStore";
import { isTauriRuntime } from "@/lib/platform/tauri";

function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const VU_BAR_THRESHOLDS = [0.1, 0.25, 0.45, 0.65, 0.85];

const LiveVuMeter: React.FC<{ level: number }> = ({ level }) => (
  <div
    className="flex items-end gap-[2px] h-3 px-0.5"
    aria-label="Microphone input level"
  >
    {VU_BAR_THRESHOLDS.map((threshold, idx) => {
      const active = level >= threshold;
      const colorClass =
        idx >= 4
          ? "bg-red-400"
          : idx >= 3
            ? "bg-amber-400"
            : "bg-emerald-400";
      return (
        <span
          key={threshold}
          className={`w-[2.5px] rounded-full transition-all duration-75 ${
            active ? colorClass : "bg-white/15"
          }`}
          style={{ height: `${5 + idx * 1.5}px` }}
        />
      );
    })}
  </div>
);

export const VoiceoverRecorderButton: React.FC = () => {
  const {
    voiceoverActive,
    voiceoverCountdown,
    voiceoverInputLevel,
    voiceoverElapsedSec,
    startVoiceover,
    stopVoiceover,
    cancelVoiceover,
  } = useVoiceoverRecorder();

  const {
    voiceoverMuteProjectAudio,
    voiceoverCountdownEnabled,
    voiceoverSelectedDeviceId,
    setVoiceoverMuteProjectAudio,
    setVoiceoverCountdownEnabled,
    setVoiceoverSelectedDeviceId,
  } = useRecordingStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [audioInputs, setAudioInputs] = useState<Array<{ id: string; label: string }>>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    let cancelled = false;
    if (isTauriRuntime()) {
      void invoke<Array<{ id: string; name: string; isDefault: boolean }>>(
        "list_voiceover_input_devices",
      )
        .then((devices) => {
          if (!cancelled) {
            setAudioInputs(devices.map((d) => ({ id: d.id, label: d.name })));
          }
        })
        .catch(() => undefined);
    } else if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          if (!cancelled) {
            setAudioInputs(
              devices
                .filter((d) => d.kind === "audioinput")
                .map((d, idx) => ({
                  id: d.deviceId,
                  label: d.label || `Microphone ${idx + 1}`,
                })),
            );
          }
        })
        .catch(() => undefined);
    }
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleClickOutside);
    return () => {
      cancelled = true;
      window.removeEventListener("mousedown", handleClickOutside);
    };
  }, [menuOpen]);

  if (voiceoverCountdown !== null) {
    return (
      <div className="flex items-center gap-2 px-2.5 py-1 text-xs font-semibold rounded-md border border-amber-500/40 bg-amber-500/15 text-amber-300 select-none">
        <span className="inline-block w-2 h-2 rounded-full bg-amber-400 animate-ping" />
        <span className="tabular-nums">Starting in {voiceoverCountdown}…</span>
        <LiveVuMeter level={voiceoverInputLevel} />
        <button
          type="button"
          onClick={cancelVoiceover}
          title="Cancel (Esc)"
          aria-label="Cancel voiceover countdown"
          className="p-0.5 rounded hover:bg-white/10 text-amber-200/80 hover:text-white cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  if (voiceoverActive) {
    return (
      <div className="flex items-center gap-2 px-2.5 py-1 text-xs font-semibold rounded-md border border-red-500/50 bg-red-500/15 text-red-300 shadow-[0_0_12px_rgba(239,68,68,0.28)] select-none">
        <span className="inline-block w-2 h-2 rounded-full bg-red-500 animate-pulse" />
        <span className="font-mono tabular-nums text-[11px] text-red-200">
          {formatElapsed(voiceoverElapsedSec)}
        </span>
        <LiveVuMeter level={voiceoverInputLevel} />
        <button
          type="button"
          onClick={stopVoiceover}
          title="Stop & Save Voiceover"
          aria-label="Stop and save voiceover"
          className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/30 hover:bg-red-500/45 text-white text-[11px] cursor-pointer transition-colors"
        >
          <Square className="w-2.5 h-2.5 fill-current" />
          <span>Stop</span>
        </button>
        <button
          type="button"
          onClick={cancelVoiceover}
          title="Discard Take (Esc)"
          aria-label="Discard voiceover recording"
          className="p-0.5 rounded hover:bg-white/10 text-red-200/80 hover:text-white cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative flex items-center">
      <div className="flex items-center rounded-md border border-border/60 bg-surface-raised overflow-hidden">
        <button
          type="button"
          onClick={() => {
            setMenuOpen(false);
            void startVoiceover();
          }}
          className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-text-muted hover:text-text-primary hover:bg-white/5 transition-colors cursor-pointer select-none"
          title="Record Live Voiceover at Playhead"
        >
          <ToolbarRecordVoiceoverIcon size="0.875rem" className="w-3.5 h-3.5" />
          <span>Record Voiceover</span>
        </button>
        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-label="Voiceover recording options"
          title="Voiceover recording options"
          className="px-1.5 py-1 border-l border-border/50 text-text-muted hover:text-text-primary hover:bg-white/5 transition-colors cursor-pointer"
        >
          <ChevronDown className="w-3 h-3" />
        </button>
      </div>

      {menuOpen && (
        <div className="absolute right-0 top-full mt-1.5 z-50 w-64 rounded-lg border border-border-default bg-surface-floating p-2.5 shadow-xl text-xs text-text-primary space-y-2.5">
          <div className="space-y-1">
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-text-secondary">
              <Mic className="w-3 h-3" />
              <span>Input Microphone</span>
            </label>
            <select
              value={voiceoverSelectedDeviceId ?? ""}
              onChange={(e) => setVoiceoverSelectedDeviceId(e.target.value || null)}
              className="w-full rounded border border-border-default bg-surface-input px-2 py-1 text-[11px] text-text-primary outline-none focus:border-accent-primary"
            >
              <option value="">System Default Microphone</option>
              {audioInputs.map((device, idx) => (
                <option key={device.id || idx} value={device.id}>
                  {device.label}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
            <span className="flex items-center gap-1.5 text-[11px] text-text-secondary">
              {voiceoverMuteProjectAudio ? (
                <VolumeX className="w-3.5 h-3.5 text-text-muted" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-text-muted" />
              )}
              Mute timeline while recording
            </span>
            <input
              type="checkbox"
              checked={voiceoverMuteProjectAudio}
              onChange={(e) => setVoiceoverMuteProjectAudio(e.target.checked)}
              className="accent-accent-primary cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
            <span className="text-[11px] text-text-secondary">3s countdown pre-roll</span>
            <input
              type="checkbox"
              checked={voiceoverCountdownEnabled}
              onChange={(e) => setVoiceoverCountdownEnabled(e.target.checked)}
              className="accent-accent-primary cursor-pointer"
            />
          </label>
        </div>
      )}
    </div>
  );
};
