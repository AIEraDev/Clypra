import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Clip } from "@/types";
import { VOICE_CLEANUP_PRESETS } from "@/features/polish/voiceCleanup";
import { AudioFXSection } from "../AudioFXSection";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

const makeAudioClip = (overrides: Partial<Clip> = {}): Clip =>
  ({
    id: "audio-1",
    kind: "audio",
    trackId: "track-a1",
    mediaId: "media-a1",
    startTime: 0,
    duration: 10,
    trimIn: 0,
    trimOut: 10,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    opacity: 1,
    rotation: 0,
    ...overrides,
  }) as Clip;

describe("Phase 3 / C4 — AudioFXSection voice cleanup", () => {
  it("applies a voice clean-up preset, marks it active, and toggles back to neutral", () => {
    const handleUpdate = vi.fn();
    const { rerender } = render(
      <AudioFXSection
        selectedClip={makeAudioClip()}
        handleUpdate={handleUpdate}
      />,
    );

    // Expand the collapsed FX header
    fireEvent.click(screen.getByText("properties.audioFX.title"));

    const podcastBtn = screen.getByRole("button", {
      name: "properties.audioFX.preset.podcast-warmth",
    });
    expect(podcastBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(podcastBtn);
    const presetCfg = VOICE_CLEANUP_PRESETS[0].config;
    expect(handleUpdate).toHaveBeenCalledWith("audioFX", {
      noiseSuppression: presetCfg.noiseReduction,
      deEsser: presetCfg.deEsser,
      eq: {
        low: presetCfg.eqLowDb,
        mid: presetCfg.eqMidDb,
        high: presetCfg.eqHighDb,
      },
    });

    // Re-render with matching audioFX — active state highlighted
    rerender(
      <AudioFXSection
        selectedClip={makeAudioClip({
          audioFX: {
            noiseSuppression: presetCfg.noiseReduction,
            deEsser: presetCfg.deEsser,
            eq: {
              low: presetCfg.eqLowDb,
              mid: presetCfg.eqMidDb,
              high: presetCfg.eqHighDb,
            },
          },
        })}
        handleUpdate={handleUpdate}
      />,
    );
    expect(podcastBtn).toHaveAttribute("aria-pressed", "true");

    // Clicking active preset toggles cleanly back to neutral
    fireEvent.click(podcastBtn);
    expect(handleUpdate).toHaveBeenLastCalledWith("audioFX", {
      noiseSuppression: 0,
      deEsser: 0,
      eq: { low: 0, mid: 0, high: 0 },
    });
  });
});
