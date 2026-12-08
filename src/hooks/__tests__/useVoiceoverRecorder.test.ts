import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useVoiceoverRecorder, encodePcmWav, resolveVoiceoverTargetTrackId } from "../useVoiceoverRecorder";
import { useRecordingStore } from "@/store/recordingStore";
import { useTimelineStore } from "@/store/timelineStore";

const {
  mockSaveRecording,
  mockExecute,
  mockToastError,
  mockAddMediaAsset,
  mockPlay,
  mockPause,
} = vi.hoisted(() => ({
  mockSaveRecording: vi.fn(async (fileName: string) => `/tmp/${fileName}`),
  mockExecute: vi.fn(),
  mockToastError: vi.fn(),
  mockAddMediaAsset: vi.fn(),
  mockPlay: vi.fn(),
  mockPause: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: mockToastError,
  },
}));

vi.mock("@/core/platform", () => ({
  platform: {
    saveRecording: mockSaveRecording,
  },
}));

vi.mock("@/core/playback", () => ({
  getPlaybackClock: () => ({
    time: 4.5,
    duration: 20,
    play: mockPlay,
    pause: mockPause,
  }),
}));

vi.mock("@/core/runtime/ProjectSession", () => ({
  getActiveSessionOrNull: () => ({
    transportAuthority: {
      play: mockPlay,
      pause: mockPause,
    },
  }),
}));

vi.mock("@/store/projectStore", () => ({
  useProjectStore: {
    getState: () => ({
      addMediaAsset: mockAddMediaAsset,
    }),
  },
}));

vi.mock("@/store/historyStore", () => ({
  useHistoryStore: {
    getState: () => ({ execute: mockExecute }),
  },
}));

describe("useVoiceoverRecorder", () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalAudioContext = window.AudioContext;

  beforeEach(() => {
    vi.clearAllMocks();
    useRecordingStore.getState().reset();
    useRecordingStore.getState().setVoiceoverCountdownEnabled(false);
    useTimelineStore.setState({
      tracks: [
        {
          id: "audio-1",
          name: "Audio 1",
          type: "audio",
          height: 48,
          muted: false,
          solo: false,
          locked: false,
          visible: true,
        } as any,
      ],
      clips: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(navigator, "mediaDevices", {
      value: originalMediaDevices,
      configurable: true,
    });
    window.AudioContext = originalAudioContext;
  });

  function setupMockMic() {
    const stopTrack = vi.fn();
    const mockStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: vi.fn().mockResolvedValue(mockStream),
      },
      configurable: true,
    });

    let processorRef: any = null;
    class MockAudioContext {
      sampleRate = 48000;
      state = "running";
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createMediaStreamSource = () => ({ connect: vi.fn(), disconnect: vi.fn() });
      createGain = () => ({ gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() });
      createScriptProcessor = () => {
        processorRef = {
          onaudioprocess: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
        return processorRef;
      };
    }
    window.AudioContext = MockAudioContext as unknown as typeof AudioContext;
    return { stopTrack, getProcessor: () => processorRef };
  }

  it("encodes valid RIFF/WAVE PCM header", () => {
    const wav = encodePcmWav([new Float32Array([0, 0.5, -0.5, 1])], 48000);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe("RIFF");
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe("WAVE");
    expect(wav.byteLength).toBe(44 + 4 * 2);
  });

  it("routes to a new Voiceover track when existing audio track overlaps playhead", () => {
    const insertTrackAt = vi.fn().mockReturnValue("audio-vo-2");
    const renameTrack = vi.fn();
    const targetId = resolveVoiceoverTargetTrackId(
      [{ id: "audio-1", name: "Voiceover", type: "audio" } as any],
      [{ id: "c1", trackId: "audio-1", startTime: 2, duration: 5 } as any],
      4.5,
      insertTrackAt,
      renameTrack,
    );
    expect(targetId).toBe("audio-vo-2");
    expect(insertTrackAt).toHaveBeenCalledWith("audio", 1);
    expect(renameTrack).toHaveBeenCalledWith("audio-vo-2", "Voiceover 2");
  });

  it("captures AudioContext PCM WAV, starts sync playback, registers media asset, and adds clip", async () => {
    const { stopTrack, getProcessor } = setupMockMic();
    const { result } = renderHook(() => useVoiceoverRecorder());

    await act(async () => {
      await result.current.startVoiceover();
    });

    expect(useRecordingStore.getState().voiceoverActive).toBe(true);
    expect(useRecordingStore.getState().voiceoverStartTimelineTime).toBe(4.5);
    expect(mockPlay).toHaveBeenCalledTimes(1);

    getProcessor().onaudioprocess?.({
      inputBuffer: {
        getChannelData: () => new Float32Array([0.1, -0.2, 0.3, -0.4]),
      },
    });

    await act(async () => {
      await result.current.stopVoiceover();
    });

    expect(useRecordingStore.getState().voiceoverActive).toBe(false);
    expect(mockPause).toHaveBeenCalledTimes(1);
    expect(mockSaveRecording).toHaveBeenCalledTimes(1);
    expect(mockSaveRecording.mock.calls[0][0]).toMatch(/^voiceover_\d+\.wav$/);
    expect(mockAddMediaAsset).toHaveBeenCalledTimes(1);
    expect(mockExecute).toHaveBeenCalledTimes(1);
    const addedClip = mockExecute.mock.calls[0][0].clip;
    expect(addedClip.audioPath).toMatch(/^\/tmp\/voiceover_\d+\.wav$/);
    expect(addedClip.startTime).toBe(4.5);
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  it("supports 3-2-1 countdown and cancelVoiceover without saving a clip", async () => {
    vi.useFakeTimers();
    useRecordingStore.getState().setVoiceoverCountdownEnabled(true);
    const { stopTrack } = setupMockMic();
    const { result } = renderHook(() => useVoiceoverRecorder());

    await act(async () => {
      await result.current.startVoiceover();
    });

    expect(useRecordingStore.getState().voiceoverCountdown).toBe(3);
    expect(useRecordingStore.getState().voiceoverActive).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(useRecordingStore.getState().voiceoverCountdown).toBe(2);

    act(() => {
      result.current.cancelVoiceover();
    });

    expect(useRecordingStore.getState().voiceoverCountdown).toBeNull();
    expect(useRecordingStore.getState().voiceoverActive).toBe(false);
    expect(mockSaveRecording).not.toHaveBeenCalled();
    expect(mockExecute).not.toHaveBeenCalled();
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  it("surfaces toast error and sets recordingError when microphone access fails", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: {
        getUserMedia: vi.fn().mockRejectedValue(new Error("Permission denied")),
      },
      configurable: true,
    });
    window.AudioContext = class {} as unknown as typeof AudioContext;

    const { result } = renderHook(() => useVoiceoverRecorder());

    await act(async () => {
      await result.current.startVoiceover();
    });

    expect(useRecordingStore.getState().voiceoverActive).toBe(false);
    expect(useRecordingStore.getState().recordingError).toBe("Permission denied");
    expect(mockToastError).toHaveBeenCalledWith("Permission denied");
  });
});
