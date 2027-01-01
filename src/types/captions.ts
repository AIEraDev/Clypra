import type { TemplateTextProperties } from "@/features/text-templates/types";
import type {
  BeatOverrideDelta,
  ResolvedChoreographyPlan,
} from "@clypra-studio/engine";

export const CAPTION_MODEL_VERSION = 2;
export const TICKS_PER_SECOND = 1_000_000;

/** Single word in a media transcript with source-relative millisecond timing */
export interface TranscriptWord {
  id: string;
  text: string;
  startMs: number; // Source-media relative ms (from source media start 0ms)
  endMs: number;   // Source-media relative ms
  probability?: number;
}

/** Canonical speech transcript for an imported or recorded media asset */
export interface Transcript {
  id: string; // e.g. "transcript-<mediaAssetId>"
  sourceMediaId?: string;
  mediaId?: string;
  language: string;
  text?: string;
  words: TranscriptWord[];
  createdAt?: number;
  updatedAt?: number;
}

/** JSON data-only caption styling preset */
export interface CaptionPresetDefinition {
  id: string;
  name: string;
  font: string; // Bundled OFL font: e.g. "Inter Variable", "Outfit Variable", "Montserrat Variable"
  size: number;
  weight: string | number;
  fill: string;
  activeFill: string;
  activeScale: number;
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
  box?: {
    color: string;
    paddingX: number;
    paddingY: number;
    borderRadius: number;
  };
  maxWordsPerLine: number;
  position: "bottom" | "middle" | "top";
  entryAnimation?: "none" | "pop" | "fade" | "slide-up";
  exitAnimation?: "none" | "fade" | "slide-down";
  caseTransform?: "uppercase" | "lowercase" | "capitalize" | "none";
  /** Forward-compatible with property animation tracks without schema migrations */
  propertyTracks?: Record<string, unknown>;
}

export interface CaptionCue {
  id: string;
  startTicks: number; // 1,000,000 ticks/sec (1MHz)
  endTicks: number;
  text: string;
  speaker?: string; // Reserved for v2 diarization
  styleOverride?: Partial<TemplateTextProperties>;
  styleVersion: number;
  effectVersion?: number;
  groupId?: string;
  timingSource?: "speech" | "typed";
  /** Origin of a cue reconstructed from a legacy caption bar. */
  source?: "migrated-from-clip";
}

export interface CaptionWordTick {
  id: string;
  cueId: string;
  text: string;
  startTicks: number;
  endTicks: number;
  probability?: number;
}

/** User-authored placement transform shared by every beat in a kinetic caption group. */
export interface KineticCaptionTransform {
  /** Normalized center of the unmodified choreography used as the transform pivot. */
  anchorX: number;
  anchorY: number;
  /** Project-space offset from the choreography anchor. */
  offsetX: number;
  offsetY: number;
  scaleX: number;
  scaleY: number;
  rotationDeg: number;
}

export interface KineticCaptionGroup {
  id: string;
  cueIds: string[];
  packId: string;
  presetId: string;
  rendererVersion: string;
  resolvedChoreography: ResolvedChoreographyPlan;
  kineticOverrides: Record<string, BeatOverrideDelta>;
  /** Placement applied after choreography evaluation, persisted with the track owner. */
  transform?: KineticCaptionTransform;
  solverVersion?: string;
  renderMode?: "choreography";
  /** Preserve the accessibility setting when a highlight group is re-solved. */
  highlightReducedMotion?: boolean;
  /** Optional word highlight composed with a reveal preset. */
  highlightStyleId?: string;
  revealReducedMotion?: boolean;
  /** Cues remain available for sidecar export after conversion. */
  convertedToText?: boolean;
  /** Stable contributors used to remap sparse overrides when a group is solved again. */
  beatWordIds?: Record<string, string[]>;
}

export interface CaptionDirectorDecision {
  id: string;
  source: "user" | "director";
  locked: boolean;
  score: number;
  reasonCodes: string[];
  directorVersion: string;
  presetId: string;
  packId: string;
  groupId: string;
  cueIds: string[];
}

export interface CaptionTrack {
  id: string;
  captionModelVersion: number;
  /** Timeline lane used by derived caption bars. */
  timelineTrackId?: string;
  name: string;
  visible: boolean;
  locked: boolean;
  defaultStyle: TemplateTextProperties;
  cues: CaptionCue[];
  kineticGroups?: KineticCaptionGroup[];
  directorDecisions?: CaptionDirectorDecision[];
  syntheticWordTicksByCueId?: Record<string, CaptionWordTick[]>;
}

export const DEFAULT_CAPTION_STYLE: TemplateTextProperties = {
  text: "",
  fontFamily: "Inter Variable",
  fontSize: 36,
  color: "#ffffff",
  align: "center",
  verticalAlign: "middle",
  fontWeight: 700,
  fontStyle: "normal",
  lineHeight: 1.25,
  letterSpacing: 0,
};

export function secondsToTicks(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) return 0;
  return Math.round(seconds * TICKS_PER_SECOND);
}

export function ticksToSeconds(ticks: number): number {
  if (!Number.isFinite(ticks) || ticks <= 0) return 0;
  return ticks / TICKS_PER_SECOND;
}

export function ticksToFrameIndex(ticks: number, fps: number): number {
  if (!Number.isFinite(ticks) || ticks <= 0) return 0;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  return Math.round((ticks / TICKS_PER_SECOND) * safeFps);
}

export function frameIndexToTicks(frameIndex: number, fps: number): number {
  if (!Number.isFinite(frameIndex) || frameIndex <= 0) return 0;
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  return Math.round((frameIndex / safeFps) * TICKS_PER_SECOND);
}

/** Create deterministic synthetic word ticks for authored typed caption text. */
export function createSyntheticWordTicks(
  cueId: string,
  text: string,
  startTicks: number,
  endTicks: number,
): CaptionWordTick[] {
  const tokens = text.trim().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0 || endTicks <= startTicks) return [];
  const span = endTicks - startTicks;
  return tokens.map((word, index) => ({
    id: `tw_${cueId}_${index}`,
    cueId,
    text: word,
    startTicks: startTicks + Math.floor((span * index) / tokens.length),
    endTicks: startTicks + Math.floor((span * (index + 1)) / tokens.length),
  }));
}

// ---------------------------------------------------------------------------
// Legacy / Whisper Bridge types
// ---------------------------------------------------------------------------

export interface WordTimestamp {
  word: string;
  startMs: number;
  endMs: number;
  startTicks?: number;
  endTicks?: number;
}

export interface SubtitleSegment {
  id: number;
  text: string;
  startMs: number;
  endMs: number;
  startTicks?: number;
  endTicks?: number;
  words: WordTimestamp[];
}

export interface KaraokeStyleConfig {
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  textTransform?: "uppercase" | "none" | "capitalize";
  activeColor: string;
  spokenColor: string;
  upcomingColor: string;
  backgroundColor: string;
  glowColor: string;
  enableGlow: boolean;
  enableScalePop: boolean;
  position: "bottom" | "middle" | "top";
  maxLines: number;
}

export const DEFAULT_KARAOKE_STYLE: KaraokeStyleConfig = {
  fontFamily: "Outfit Variable, sans-serif",
  fontSize: 36,
  fontWeight: "800",
  textTransform: "uppercase",
  activeColor: "#facc15", // Vibrant Yellow
  spokenColor: "#ffffff", // Crisp White
  upcomingColor: "rgba(255, 255, 255, 0.5)", // Dimmed White
  backgroundColor: "rgba(0, 0, 0, 0.65)",
  glowColor: "rgba(250, 204, 21, 0.8)",
  enableGlow: true,
  enableScalePop: true,
  position: "bottom",
  maxLines: 2,
};
