import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { useRecordingStore } from "@/store/recordingStore";
import { LiveVoiceoverWaveform, getLiveWaveformBars } from "../LiveVoiceoverWaveform";

describe("LiveVoiceoverWaveform", () => {
  beforeEach(() => {
    useRecordingStore.getState().reset();
  });

  afterEach(() => {
    cleanup();
  });

  it("reduces a long amplitude history to bounded peak bars", () => {
    const samples = Array.from({ length: 240 }, (_, index) => (index % 10) / 10);
    const bars = getLiveWaveformBars(samples, 24);

    expect(bars).toHaveLength(24);
    expect(bars[0]).toBeCloseTo(0.9);
    expect(bars.every((bar) => bar >= 0 && bar <= 1)).toBe(true);
  });

  it("renders the current recording amplitude history", () => {
    useRecordingStore.getState().setVoiceoverActive(true, 0);
    useRecordingStore.getState().setVoiceoverTelemetry(0.2, 0.1);
    useRecordingStore.getState().setVoiceoverTelemetry(0.8, 0.2);

    render(<LiveVoiceoverWaveform />);

    expect(screen.getByTestId("voiceover-live-waveform").querySelectorAll("rect")).toHaveLength(2);
  });

  it("clears the waveform when recording stops", () => {
    useRecordingStore.getState().setVoiceoverActive(true, 0);
    useRecordingStore.getState().setVoiceoverTelemetry(0.8, 0.2);
    useRecordingStore.getState().setVoiceoverActive(false);

    expect(useRecordingStore.getState().voiceoverWaveform).toEqual([]);
  });
});
