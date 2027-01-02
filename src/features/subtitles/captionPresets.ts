export interface CaptionStylePreset {
  id: string;
  name: string;
  description: string;
  fillColor: string;
  strokeColor?: string;
  strokeWidth?: number;
  backgroundColor?: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  bold: boolean;
}

/** The curated local styles that predate the remote caption catalog. */
export const CAPTION_STYLE_PRESETS: CaptionStylePreset[] = [
  { id: "classic-yellow", name: "Classic Yellow", description: "High-contrast yellow text with bold black outline.", fillColor: "#FFE600", strokeColor: "#000000", strokeWidth: 4, fontFamily: "Anton", fontSize: 38, fontWeight: 400, bold: true },
  { id: "dark-pill", name: "Dark Pill", description: "White text inside a semi-transparent dark rounded pill.", fillColor: "#FFFFFF", backgroundColor: "rgba(0,0,0,0.75)", fontFamily: "Inter Variable", fontSize: 34, fontWeight: 700, bold: true },
  { id: "outline-white", name: "Outline White", description: "Broadcast-standard white text with a clean dark outline.", fillColor: "#FFFFFF", strokeColor: "#1a1a1a", strokeWidth: 3, fontFamily: "Space Grotesk Variable", fontSize: 32, fontWeight: 700, bold: true },
  { id: "neon-pop", name: "Neon Pop", description: "Electric cyan with a vivid blue glow for high-energy content.", fillColor: "#00FFFF", strokeColor: "#0044EE", strokeWidth: 3, fontFamily: "Bebas Neue", fontSize: 42, fontWeight: 400, bold: true },
  { id: "minimal-clean", name: "Minimal Clean", description: "Understated white text with a soft shadow.", fillColor: "#FFFFFF", strokeColor: "rgba(0,0,0,0.3)", strokeWidth: 1.5, fontFamily: "Raleway Variable", fontSize: 32, fontWeight: 500, bold: false },
  { id: "fire-orange", name: "Fire Orange", description: "Bold warm orange with a dark outline for action content.", fillColor: "#FF6B1A", strokeColor: "#1A0800", strokeWidth: 4, fontFamily: "Oswald Variable", fontSize: 40, fontWeight: 700, bold: true },
  { id: "frosted-glass", name: "Frosted Glass", description: "A modern translucent glass pill for lifestyle and brand content.", fillColor: "#FFFFFF", backgroundColor: "rgba(255,255,255,0.12)", strokeColor: "rgba(255,255,255,0.3)", strokeWidth: 1, fontFamily: "Playfair Display Variable", fontSize: 34, fontWeight: 700, bold: true },
];

export function getCaptionPresetById(id: string): CaptionStylePreset | undefined {
  return CAPTION_STYLE_PRESETS.find((preset) => preset.id === id);
}
