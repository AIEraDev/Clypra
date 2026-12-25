/**
 * AudioVoiceChangerTab.tsx
 *
 * Voice changer EQ/character presets for video and audio clips.
 * Stored on `clip.audio.effects.voiceChanger` and executed identically
 * during live native audio preview and FFmpeg export.
 */

import React from "react";
import { useI18n } from "@/i18n";
import type { Clip } from "@/types";
import type { VoiceChangerPreset } from "@/types/audio";

interface AudioVoiceChangerTabProps {
  selectedClip?: Clip;
  handleUpdate?: (key: string, value: unknown) => void;
}

const VOICE_CHANGER_PRESETS: ReadonlyArray<{
  id: VoiceChangerPreset;
  labelKey: string;
  descKey: string;
}> = [
  { id: "none", labelKey: "properties.voiceChanger.none", descKey: "properties.voiceChanger.noneDesc" },
  { id: "deep", labelKey: "properties.voiceChanger.deep", descKey: "properties.voiceChanger.deepDesc" },
  { id: "chipmunk", labelKey: "properties.voiceChanger.chipmunk", descKey: "properties.voiceChanger.chipmunkDesc" },
  { id: "radio", labelKey: "properties.voiceChanger.radio", descKey: "properties.voiceChanger.radioDesc" },
  { id: "telephone", labelKey: "properties.voiceChanger.telephone", descKey: "properties.voiceChanger.telephoneDesc" },
  { id: "warm", labelKey: "properties.voiceChanger.warm", descKey: "properties.voiceChanger.warmDesc" },
];

export const AudioVoiceChangerTab: React.FC<AudioVoiceChangerTabProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const activePreset: VoiceChangerPreset =
    selectedClip?.audio?.effects?.voiceChanger ?? "none";

  const handleSelect = (preset: VoiceChangerPreset) => {
    if (!selectedClip || !handleUpdate) return;
    const prevAudio = selectedClip.audio ?? {};
    const prevEffects = selectedClip.audio?.effects ?? {};
    handleUpdate("audio", {
      ...prevAudio,
      effects: {
        ...prevEffects,
        voiceChanger: preset === "none" ? undefined : preset,
      },
    });
  };

  return (
    <div className="p-2 space-y-2" data-testid="voice-changer-panel">
      <div className="grid grid-cols-2 gap-1.5">
        {VOICE_CHANGER_PRESETS.map((preset) => {
          const isActive = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleSelect(preset.id)}
              className={`text-left p-2 rounded-md border transition-colors cursor-pointer ${
                isActive
                  ? "bg-accent-primary/15 border-accent-primary text-text-primary"
                  : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary hover:bg-surface-hover"
              }`}
            >
              <div className="text-[11px] font-semibold leading-tight">
                {t(preset.labelKey)}
              </div>
              <div className="text-[10px] text-text-muted mt-0.5 leading-snug">
                {t(preset.descKey)}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
