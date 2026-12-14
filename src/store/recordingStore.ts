import { create } from "zustand";

export interface RecordingResult {
  filePaths: string[];
  metadata?: {
    screenStartPerfTime?: number;
    webcamStartPerfTime?: number;
    cameraOffsetSeconds?: number;
  };
}

export interface RecordingState {
  isRecording: boolean;
  seconds: number;
  hasWebcam: boolean;
  previewRecording: RecordingResult | null;
  /** Error surfaced from MediaRecorder/track lifecycle — shown in FloatingWidget */
  recordingError: string | null;

  // Voiceover Direct Recording
  voiceoverActive: boolean;
  voiceoverStartTimelineTime: number;
  voiceoverAudioBlob: Blob | null;
  voiceoverCountdown: number | null;
  voiceoverInputLevel: number;
  /** Bounded recent amplitude history used by the live recording waveform. */
  voiceoverWaveform: number[];
  voiceoverElapsedSec: number;
  voiceoverMuteProjectAudio: boolean;
  voiceoverCountdownEnabled: boolean;
  voiceoverSelectedDeviceId: string | null;
  voiceoverTargetTrackId: string | null;

  setIsRecording: (v: boolean) => void;
  setSeconds: (updater: number | ((prev: number) => number)) => void;
  setHasWebcam: (v: boolean) => void;
  setPreviewRecording: (v: RecordingResult | null) => void;
  setRecordingError: (v: string | null) => void;

  setVoiceoverActive: (v: boolean, startTimelineTime?: number) => void;
  setVoiceoverAudioBlob: (blob: Blob | null) => void;
  setVoiceoverCountdown: (count: number | null) => void;
  setVoiceoverTelemetry: (inputLevel: number, elapsedSec: number) => void;
  setVoiceoverMuteProjectAudio: (mute: boolean) => void;
  setVoiceoverCountdownEnabled: (enabled: boolean) => void;
  setVoiceoverSelectedDeviceId: (deviceId: string | null) => void;
  setVoiceoverTargetTrackId: (trackId: string | null) => void;

  reset: () => void;
}

export const useRecordingStore = create<RecordingState>((set) => ({
  isRecording: false,
  seconds: 0,
  hasWebcam: true,
  previewRecording: null,
  recordingError: null,

  voiceoverActive: false,
  voiceoverStartTimelineTime: 0,
  voiceoverAudioBlob: null,
  voiceoverCountdown: null,
  voiceoverInputLevel: 0,
  voiceoverWaveform: [],
  voiceoverElapsedSec: 0,
  voiceoverMuteProjectAudio: true,
  voiceoverCountdownEnabled: true,
  voiceoverSelectedDeviceId: null,
  voiceoverTargetTrackId: null,

  setIsRecording: (v) => set({ isRecording: v }),
  setSeconds: (updater) =>
    set((state) => ({
      seconds: typeof updater === "function" ? updater(state.seconds) : updater,
    })),
  setHasWebcam: (v) => set({ hasWebcam: v }),
  setPreviewRecording: (v) => set({ previewRecording: v }),
  // REC-07 fix: Stop recording state when an error is set, so the timer and UI stop.
  setRecordingError: (v) => set({ recordingError: v, ...(v ? { isRecording: false } : {}) }),

  setVoiceoverActive: (v, startTimelineTime = 0) =>
    set({
      voiceoverActive: v,
      voiceoverStartTimelineTime: startTimelineTime,
      ...(v
        ? { voiceoverWaveform: [] }
        : {
            voiceoverInputLevel: 0,
            voiceoverWaveform: [],
            voiceoverElapsedSec: 0,
            voiceoverTargetTrackId: null,
          }),
    }),
  setVoiceoverAudioBlob: (blob) => set({ voiceoverAudioBlob: blob }),
  setVoiceoverCountdown: (count) => set({ voiceoverCountdown: count }),
  setVoiceoverTelemetry: (inputLevel, elapsedSec) =>
    set((state) => ({
      voiceoverInputLevel: inputLevel,
      voiceoverElapsedSec: elapsedSec,
      voiceoverWaveform: [
        ...state.voiceoverWaveform,
        Math.max(0, Math.min(1, Number.isFinite(inputLevel) ? inputLevel : 0)),
      ].slice(-240),
    })),
  setVoiceoverMuteProjectAudio: (mute) => set({ voiceoverMuteProjectAudio: mute }),
  setVoiceoverCountdownEnabled: (enabled) => set({ voiceoverCountdownEnabled: enabled }),
  setVoiceoverSelectedDeviceId: (deviceId) => set({ voiceoverSelectedDeviceId: deviceId }),
  setVoiceoverTargetTrackId: (trackId) => set({ voiceoverTargetTrackId: trackId }),

  reset: () =>
    set({
      isRecording: false,
      seconds: 0,
      hasWebcam: true,
      previewRecording: null,
      recordingError: null,
      voiceoverActive: false,
      voiceoverStartTimelineTime: 0,
      voiceoverAudioBlob: null,
      voiceoverCountdown: null,
      voiceoverInputLevel: 0,
      voiceoverWaveform: [],
      voiceoverElapsedSec: 0,
      voiceoverTargetTrackId: null,
    }),
}));

