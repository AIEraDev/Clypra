import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface TextPreset {
  id: string;
  name: string;
  fontFamily: string;
  fontSize: number;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  color: string;
  backgroundColor?: string;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  lineHeight: number;
  letterSpacing?: number;
  stroke?: {
    color: string;
    width: number;
  };
  shadow?: {
    color: string;
    blur: number;
    offsetX: number;
    offsetY: number;
  };
  background?: {
    color: string;
    padding: number;
    borderRadius: number;
  };
  keyframes?: Record<string, any>;
  isCustom?: boolean;
}

interface PresetStore {
  presets: TextPreset[];
  savePreset: (name: string, presetData: Omit<TextPreset, "id" | "name" | "isCustom">) => void;
  deletePreset: (id: string) => void;
}

const DEFAULT_PRESETS: TextPreset[] = [
  {
    id: "preset-minimal",
    name: "Minimalist Sans",
    fontFamily: "Inter Variable",
    fontSize: 36,
    fontWeight: "normal",
    color: "#ffffff",
    align: "center",
    valign: "middle",
    lineHeight: 1.4,
    letterSpacing: 1,
  },
  {
    id: "preset-editorial",
    name: "Classic Editorial",
    fontFamily: "Playfair Display Variable",
    fontSize: 54,
    fontWeight: "bold",
    fontStyle: "italic",
    color: "#f5f5f7",
    align: "center",
    valign: "middle",
    lineHeight: 1.1,
    letterSpacing: 0,
  },
  {
    id: "preset-subtitles",
    name: "Subtitle Highlight",
    fontFamily: "Montserrat Variable",
    fontSize: 32,
    fontWeight: "bold",
    color: "#ffffff",
    align: "center",
    valign: "bottom",
    lineHeight: 1.2,
    letterSpacing: 1,
    stroke: {
      color: "#000000",
      width: 3,
    },
    background: {
      color: "rgba(0, 0, 0, 0.7)",
      padding: 12,
      borderRadius: 8,
    },
  },
];

export const usePresetStore = create<PresetStore>()(
  persist(
    (set) => ({
      presets: DEFAULT_PRESETS,

      savePreset: (name, presetData) => {
        set((state) => {
          const newPreset: TextPreset = {
            ...presetData,
            id: `custom-preset-${Date.now()}`,
            name,
            isCustom: true,
          };
          return {
            presets: [...state.presets, newPreset],
          };
        });
      },

      deletePreset: (id) => {
        set((state) => ({
          presets: state.presets.filter((p) => p.id !== id),
        }));
      },
    }),
    {
      name: "clypra-text-presets",
      // Remove the retired built-in from persisted stores created before it
      // was removed from DEFAULT_PRESETS. Custom presets remain untouched.
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<PresetStore>;
        return {
          ...currentState,
          ...persisted,
          presets: (persisted.presets ?? currentState.presets).filter(
            (preset) => preset.id !== "preset-neon",
          ),
        };
      },
    }
  )
);
