import { describe, it, expect, beforeEach } from "vitest";
import { useRecordingStore } from "../recordingStore";

describe("recordingStore — Voiceover Timeline Recording State", () => {
  beforeEach(() => {
    useRecordingStore.getState().reset();
  });

  it("manages voiceover active state and timeline playhead start time", () => {
    const { setVoiceoverActive, setVoiceoverAudioBlob } = useRecordingStore.getState();

    setVoiceoverActive(true, 12.5);
    expect(useRecordingStore.getState().voiceoverActive).toBe(true);
    expect(useRecordingStore.getState().voiceoverStartTimelineTime).toBe(12.5);

    const dummyBlob = new Blob(["test-audio"], { type: "audio/webm" });
    setVoiceoverAudioBlob(dummyBlob);
    expect(useRecordingStore.getState().voiceoverAudioBlob).toBe(dummyBlob);

    setVoiceoverActive(false);
    expect(useRecordingStore.getState().voiceoverActive).toBe(false);
  });

  it("keeps live waveform telemetry bounded and resets it with the take", () => {
    const { setVoiceoverActive, setVoiceoverTelemetry } = useRecordingStore.getState();
    setVoiceoverActive(true, 4);
    for (let index = 0; index < 300; index += 1) {
      setVoiceoverTelemetry(index / 300, index / 60);
    }

    const waveform = useRecordingStore.getState().voiceoverWaveform;
    expect(waveform).toHaveLength(240);
    expect(waveform[0]).toBeCloseTo(60 / 300);
    expect(waveform[waveform.length - 1]).toBeCloseTo(299 / 300);

    setVoiceoverActive(false);
    expect(useRecordingStore.getState().voiceoverWaveform).toEqual([]);
  });
});
