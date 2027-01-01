import type {
  AudioFadeCurve,
  AudioFXConfig,
  AudioKeyframe,
  ClipAudioProperties,
} from "./audio";
import type { FrameRate } from "@/store/settingsTypes";
import type { StickerRef } from "@/features/stickers/types";

export type AspectRatio =
  | "original"
  | "16:9"
  | "9:16"
  | "1:1"
  | "4:5"
  | "21:9"
  | "4:3";

export type {
  AudioChannelConfig,
  AudioChannelMode,
  AudioClipOrigin,
  AudioDownmixMode,
  AudioFadeCurve,
  AudioFadeSettings,
  AudioFXConfig,
  AudioKeyframe,
  AudioLinkState,
  AudioSpeedConfig,
  ClipAudioProperties,
} from "./audio";
export {
  AUDIO_MODEL_VERSION,
  dbToLinearGain,
  getClipAudioProperties,
  linearGainToDb,
  normalizeClipAudioProperties,
  synchronizeClipAudioProperties,
} from "./audio";

/**
 * Maximum project name length.
 * CRITICAL: Must match src-tauri/src/commands/project.rs:83 MAX_PROJECT_NAME_LENGTH
 */
export const MAX_PROJECT_NAME_LENGTH = 64;

export const PREVIEW_ASPECT_LABEL: Record<AspectRatio, string> = {
  original: "Original",
  "16:9": "16:9 (YouTube)",
  "9:16": "9:16 (Reels/Shorts)",
  "1:1": "1:1 (Instagram)",
  "4:5": "4:5 (Instagram)",
  "21:9": "21:9 (Cinematic)",
  "4:3": "4:3 (Standard/Tablet)",
};

export enum DensityLevel {
  Low = "low",
  Medium = "medium",
  High = "high",
  Ultra = "ultra",
}

/**
 * CRITICAL: DensityLevel serialization format must match Rust.
 * See: src-tauri/src/thumbnail_engine/types.rs:178-184
 * Serialized as lowercase strings matching the enum values above.
 */

export interface DensityConfig {
  level: DensityLevel;
  interval: number;
  minZoom: number;
  maxZoom: number;
}

export interface ThumbnailRequest {
  videoPath: string;
  timestamps: number[];
  density: DensityLevel;
  width: number;
  height: number;
}

export interface ThumbnailTile {
  time: number;
  path: string;
  density: DensityLevel;
  atlas_coords?: {
    col: number;
    row: number;
    thumb_width: number;
    thumb_height: number;
  };
  actual_width?: number;
  actual_height?: number;
}

export interface FilmstripState {
  tiles: Map<number, ThumbnailTile>;
  loadingTimestamps: Set<number>;
  currentDensity: DensityLevel;
  posterFrame: string | null;
}

export interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
  fps: number;
  size: number;
  /** Source media rotation from container metadata (0, 90, 180, 270) */
  rotation?: number;
  /** Image alpha channel detection */
  has_alpha?: boolean;
}

export interface CanvasBackgroundConfig {
  type: "solid" | "gradient" | "shader" | "media" | "blur";
  color?: string; // HEX/RGBA color
  gradient?: {
    type: "linear" | "radial";
    stops: Array<{ color: string; offset: number }>;
    angle?: number;
  };
  shader?: {
    presetId: "liquid_aurora" | "neon_grid" | "particle_dust" | "gradient_wave";
    speed?: number;
    intensity?: number;
    colors?: string[];
  };
  mediaUrl?: string;
  /** Blur radius in pixels (0–40, default 16). Used when type === "blur". */
  blurRadius?: number;
  opacity?: number;
  isTransparent?: boolean;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  aspectRatio: AspectRatio;
  canvasWidth: number;
  canvasHeight: number;
  frameRate: FrameRate;
  duration: number;
  canvasBackground?: CanvasBackgroundConfig;
  mediaAssets?: MediaAsset[];
  markers?: TimelineMarker[];
  /** Optional live preview snapshot / cover image data URL */
  thumbnail?: string;
  /** First-class exported/customized creator thumbnails (multi-variant support) */
  creatorThumbnails?: CreatorThumbnail[];
  /** Timeline schema version for forward-compatible project migrations. */
  timelineSchemaVersion?: number;
  /** Version of the first-class audio clip model. */
  audioModelVersion?: number;
  /** Version of the first-class caption model. */
  captionModelVersion?: number;
  /** Canonical speech transcripts indexed by transcriptId */
  transcripts?: Record<string, import("./captions").Transcript>;
}

export type ThumbnailPlatformPresetKind =
  | "youtube"
  | "shorts"
  | "tiktok"
  | "instagram"
  | "custom";

export interface ThumbnailPlatformPreset {
  kind: ThumbnailPlatformPresetKind;
  label: string;
  width: number;
  height: number;
  aspectRatioLabel: string;
}

export interface ThumbnailOverlayLayer {
  id: string;
  kind: "text" | "badge";
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string;
  color: string;
  outlineColor?: string;
  outlineWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
  backgroundColor?: string;
  backgroundPadding?: number;
  borderRadius?: number;
  /** Normalized position 0.0 - 1.0 */
  x: number;
  /** Normalized position 0.0 - 1.0 */
  y: number;
  rotation?: number;
  opacity?: number;
  align?: "left" | "center" | "right";
  /** When true, composites behind the foreground subject cutout */
  behindSubject?: boolean;
}

export interface CreatorThumbnail {
  id: string;
  label: string;
  timestampMs: number;
  platformPreset: ThumbnailPlatformPreset;
  overlayLayers: ThumbnailOverlayLayer[];
  /** Optional user-uploaded source image replacing the selected video frame. */
  sourceImageDataUrl?: string;
  exportedDataUrl?: string;
  createdAt: number;
  updatedAt: number;
}

export type TrackType =
  | "video"
  | "audio"
  | "text"
  | "sticker"
  | "filter"
  | "video-effect"
  | "body-effect"
  | "animated-overlay"
  | "adjustment";

export type TrackHeightPreset = "small" | "medium" | "large";

export interface Track {
  id: string;
  type: TrackType;
  name: string;
  muted: boolean;
  locked: boolean;
  visible: boolean;
  height: number;
  /** Optional user-selected timeline row height preset. */
  heightPreset?: TrackHeightPreset;
  /** Optional track volume multiplier (0.0 to 2.0, default 1.0) */
  volume?: number;
  /** Solo silences all non-solo tracks without changing their mute state. */
  solo?: boolean;
}

/** Audio/video stream metadata cached from the native media probe. */
export interface MediaStreamInfo {
  index: number;
  type: "audio" | "video" | "data" | "subtitle" | "unknown";
  codec: string;
  codecLongName?: string;
  duration?: number;
  timeBaseNum?: number;
  timeBaseDen?: number;
  sampleRate?: number;
  channels?: number;
  channelLayout?: string;
  bitrate?: number;
  language?: string;
  label?: string;
  width?: number;
  height?: number;
  rFrameRate?: string;
  avgFrameRate?: string;
  pixFmt?: string;
  colorSpace?: string;
  colorTransfer?: string;
  colorPrimaries?: string;
  deviceOrigin?: string;
  deviceModel?: string;
  isVfr?: boolean;
  isHighRisk?: boolean;
  riskFactors?: string[];
}

export interface DerivedMediaProvenance {
  sourceAssetId: string;
  sourceStreamIndex: number;
  extractionMethod: "streamCopy" | "transcode";
  operationFingerprint: string;
}

/** Waveform bucket containing peak and RMS amplitude data */
export interface WaveformBucket {
  /** Peak amplitude (absolute max) - range [0.0, 1.0] */
  peak: number;
  /** RMS amplitude (perceived loudness) - range [0.0, 1.0] */
  rms: number;
}

/**
 * MediaAsset interface with optional fields for different media types.
 *
 * Type-specific fields:
 * - width/height: Present for video and image, undefined for audio
 * - posterFrame: Present for video and image
 * - coverArt: Present for audio
 *
 * Use type guards from this module to safely access type-specific properties.
 */
export interface MediaAsset {
  id: string;
  name: string;
  path: string;
  /** Optional stream-compatible MP4 path for quick preview & playback */
  previewPath?: string;
  type: "video" | "audio" | "image";
  duration: number;
  width?: number;
  height?: number;
  posterFrame?: string;
  coverArt?: string;
  /** Optional non-destructive visual content bounds inside the raster source. */
  contentBounds?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  size: number;
  /** Source media rotation from container metadata (0, 90, 180, 270) */
  rotation?: number;
  /** Whether image has alpha channel */
  has_alpha?: boolean;
  /** Sticker source format when this media asset represents a sticker. */
  stickerFormat?: "static" | "gif" | "lottie";
  /** Local cached animation source path for animated stickers. */
  stickerAnimationPath?: string;
  /** Stable sticker library id used to recover cached metadata. */
  stickerSourceId?: string;
  /** Additive provider and content provenance for sticker assets. */
  stickerRef?: StickerRef;
  streams?: MediaStreamInfo[];
  derivedFrom?: DerivedMediaProvenance;
  /** Whether the media asset file was detected as missing/offline on disk */
  isMissing?: boolean;
}

/** Type guard to check if asset has visual dimensions */
export function hasVisualDimensions(
  asset: MediaAsset,
): asset is MediaAsset & { width: number; height: number } {
  return (
    (asset.type === "video" || asset.type === "image") &&
    asset.width !== undefined &&
    asset.height !== undefined
  );
}

export type ClipKind =
  | "video"
  | "audio"
  | "image"
  | "sticker"
  | "text"
  | "text-template"
  | "filter"
  | "video-effect"
  | "body-effect"
  | "animated-overlay"
  | "smart-overlay"
  | "drawing"
  | "adjustment"
  | "compound";
/** Semantic participation of a clip in the compositor. */
export type ClipRole =
  | "primary"
  | "overlay"
  | "text"
  | "effect"
  | "background"
  | "audio";

/** Persisted identity and geometry for a baked subject matte. */
export interface SubjectMatteModelIdentity {
  schemaVersion: 1;
  modelId: string;
  checkpointSha256: string;
  runtime: string;
  preprocessing: string;
  postProcessVersion: string;
  qualityProfile: string;
}

/** Coverage recorded by the native bake for the frames in a matte artifact. */
export interface SubjectMatteCoverageStats {
  frameCount: number;
  nonEmptyFrameCount: number;
  emptyFrameCount: number;
  minForegroundRatio: number;
  maxForegroundRatio: number;
  meanForegroundRatio: number;
  noPersonFound: boolean;
}

export interface PersistedSubjectMatteArtifact {
  version: number;
  clipHash: string;
  modelSignature: string;
  /** Readable identity used to explain and validate modelSignature. */
  modelIdentity?: SubjectMatteModelIdentity;
  startUs: number;
  endUs: number;
  fpsNum: number;
  fpsDen: number;
  width: number;
  height: number;
  status: "ready" | "missing" | "stale" | "failed" | "legacy" | "no-person";
  coverage?: SubjectMatteCoverageStats;
}
export type {
  SmartOverlayClip,
  SmartOverlayType,
  SmartOverlayContentUnion,
  SmartOverlayStyle,
  SmartOverlayPreset,
} from "./smartOverlay";
export * from "./drawing";

// ─── Per-clip time remapping ──────────────────────────────────────────────────
//
// A clip's source-time is derived from global timeline time via a PlaybackMapping.
// This is the single abstraction that covers freeze-frames, slow-motion, speed
// ramps, reverse playback, and all future time-remapping effects:
//
//   timeline_time → PlaybackMapping → source_time
//
// The evaluator calls resolveClipSourceTime() which dispatches on the mapping kind.
// Freeze is just "constant source_time". SpeedRamp integrates a speed curve.
// Normal is trimIn + localTime * speed. Reverse is trimOut − localTime.
//
// NOTE: These are per-clip settings, fully independent of the global PlaybackClock
// pause/play state. A frozen clip stays frozen while other clips keep playing.

/** Constant-speed playback (speed=1 for normal, >1 for fast, <1 for slow). */
export interface PlaybackMappingNormal {
  kind: "normal";
  /** Playback rate multiplier. 1.0 = real-time. Must be > 0. */
  speed: number;
}

/** Clip plays from trimOut back to trimIn at the given speed. */
export interface PlaybackMappingReverse {
  kind: "reverse";
  /** Playback rate multiplier applied to reverse playback. Default 1.0. */
  speed: number;
}

/** Source time is held constant at `atSourceTime` regardless of timeline position. */
export interface PlaybackMappingFreeze {
  kind: "freeze";
  /** Source-media time (seconds) to hold. */
  atSourceTime: number;
}

/**
 * Variable-speed playback driven by a sequence of (timeline_time, speed) keyframes.
 * Source time is the integral of the speed curve from 0 to localTime.
 */
export interface PlaybackMappingSpeedRamp {
  kind: "speed_ramp";
  keyframes: Array<{
    /** Timeline-local time in seconds (relative to clip start). */
    time: number;
    /** Instantaneous playback speed at this keyframe. Must be > 0. */
    speed: number;
    /** Optional cubic bezier easing to the next keyframe [x1,y1,x2,y2]. */
    easing?: [number, number, number, number];
  }>;
}

/**
 * Per-clip time-remapping policy.
 *
 * Absent or undefined → treated as `{ kind: "normal", speed: 1 }`.
 */
export type PlaybackMapping =
  | PlaybackMappingNormal
  | PlaybackMappingReverse
  | PlaybackMappingFreeze
  | PlaybackMappingSpeedRamp;

export interface Clip {
  id: string;
  name?: string;
  trackId: string;
  mediaId: string;
  startTime: number;
  duration: number;
  trimIn: number;
  trimOut: number;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  rotation: number;
  /** Vector drawing strokes stored normalized to the frame (kind === "drawing"). */
  drawingStrokes?: import("./drawing").DrawingStroke[];

  // ── Time remapping ─────────────────────────────────────────────────────────
  /**
   * Per-clip playback mapping. Absent → normal speed (1.0).
   *
   * Use this instead of the legacy `speed` scalar when you need freeze-frames,
   * reverse, or variable-speed ramps. resolveClipSourceTime dispatches on this.
   */
  playbackMapping?: PlaybackMapping;
  /**
   * Legacy flat-scalar speed. Kept for backward compat with clips that predate
   * `playbackMapping`. resolveClipSourceTime reads `playbackMapping` first;
   * this field is the fallback.
   * @deprecated Prefer `playbackMapping: { kind: "normal", speed }`.
   */
  speed?: number;
  /** Compositor layer blend mode (e.g. normal, multiply, screen, overlay, additive, difference) */
  blendMode?: BlendMode;
  /** Base unscaled dimensions for GPU quad transform calculation */
  baseWidth?: number;
  baseHeight?: number;
  /** When true, places this overlay clip behind foreground segmented subject(s) */
  behindSubject?: boolean;
  /**
   * Optional timeline clip that provides the foreground subject matte.
   * When omitted, evaluation chooses the nearest underlying video/image layer.
   */
  subjectMatteSourceClipId?: string;
  /** Persisted bake identity for the selected subject matte source. */
  subjectMatteArtifact?: PersistedSubjectMatteArtifact;
  /** Soft edge feathering in pixels for subject cutout (default 4) */
  subjectFeather?: number;
  // Transform constraints
  aspectRatioLocked?: boolean; // Default true for video/images
  sourceAspectRatio?: number; // Original aspect ratio (width/height)
  /** Placement fit mode used for deterministic reset/re-fit behavior. */
  fitMode?: "contain" | "cover" | "fill" | "stretch" | "original";
  /** Professional conform settings */
  conform?: import("@clypra-studio/engine").ClipConform;
  /** Audio volume (0.0 to 1.0, default 1.0) */
  volume?: number;
  /** Audio fade in duration in seconds */
  fadeIn?: number;
  /** Audio fade out duration in seconds */
  fadeOut?: number;
  /** Audio fade in curve profile */
  fadeInCurve?: AudioFadeCurve;
  /** Audio fade out curve profile */
  fadeOutCurve?: AudioFadeCurve;
  /** Audio volume automation keyframe points */
  volumeKeyframes?: AudioKeyframe[];
  /** Audio FX processing configuration (EQ, Noise, Compressor, Pan) */
  audioFX?: AudioFXConfig;
  /** Canonical first-class audio model. Legacy fields above remain during migration. */
  audio?: ClipAudioProperties;
  /** Semantic compositor role. Background/effect roles are structural; normal visual clips stack by track. */
  role?: ClipRole;
  /** Persisted ordering within a track. Lower values draw first. */
  zIndex?: number;
  /** Stable final tie-breaker for otherwise identical clip placement. */
  evaluationPriority?: number;
  kind?: ClipKind; // Optional for backward compatibility
  /** Video overlays (actual video files like smoke, fire, light leaks) */
  overlays?: ClipOverlay[];
  /** Video effects (behavior-driven like shake, blur, glitch) */
  effects?: ClipEffect[];
  /** Legacy filter support (deprecated, use effects instead) */
  filter?: {
    id: string;
    name: string;
    intensity: number; // 0.0 to 1.0
  };
  stickerFormat?: "static" | "gif" | "lottie";
  stickerAnimationPath?: string;
  stickerSourceId?: string;
  /** Additive provider and content provenance for sticker clips. */
  stickerRef?: StickerRef;
  stickerImagePath?: string;
  stickerSettings?: StickerSettings;
  /** Text template ID for text clips */
  templateId?: string;
  /** Template catalog version captured when this clip was created. */
  templateVersion?: number;
  /** Immutable template revision captured when this clip was created. */
  templateRevisionId?: string;
  templateContentHash?: string;
  templateSnapshot?:
    | import("@clypra-studio/engine").TextTemplate
    | import("@clypra-studio/engine").TextTemplateArtifact;
  templateControlValues?: Record<string, unknown>;
  /** Complete immutable dependency manifest for canonical template clips. */
  templateDependencySnapshot?: import("@clypra-studio/engine").TemplateDependencyManifest;
  templateDependencies?: Array<{
    effectId: string;
    revisionId: string;
    contentHash: string;
    snapshot?: import("@clypra-studio/engine").SceneDocument;
  }>;
  /** Direct visual URL retained by template image children when no media asset exists. */
  mediaUrl?: string;
  adjustments?: import("@clypra-studio/engine").ColorAdjustments;
  /** GPU UltraKey Chroma Key configuration */
  chromaKey?: import("./compositor").ChromaKeyConfig;
  /** GPU Color grading and 3D LUT uniforms */
  colorGrade?: import("./compositor").ColorGradeUniforms;
  /** Clip-level markers pinned to local clip time */
  markers?: ClipMarker[];
  /** Visual property animation keyframes */
  visualKeyframes?: Partial<
    Record<VisualPropertyKey, VisualPropertyKeyframe[]>
  >;
  /** One-click kinetic motion preset configuration (In, Out, Loop) */
  motion?: import("./motion").ClipMotionConfig;
  /** Cinematic GPU shutter motion blur configuration */
  motionBlur?: ClipMotionBlurConfig;
  audioPath?: string;
  /** Source clip identity for generated detach-audio clips. */
  detachedFromClipId?: string;
  /** Nested children for a persisted compound/group clip. Child times are relative to the parent. */
  compoundChildren?: Clip[];
  /** Optional preview image used by the compact parent timeline block. */
  compoundPreview?: string;
  /** Phase 4 D1: Optional vector shape specification (strictly optional). */
  shapeSpec?: import("./motionGraphics").ShapeSpec;
  /** Phase 4 D2: Optional parent clip ID for hierarchical transform inheritance. */
  parentClipId?: string | null;
  /** Phase 4 D3: Optional cubic Bezier spatial motion path. */
  motionPath?: import("./motionGraphics").MotionPathSpec;
  /** Phase 4 D4: Optional track matte mask sourced from another clip. */
  trackMatte?: import("./motionGraphics").TrackMatteSpec;
  /** Shared geometric SDF mask applied during GPU compositing. */
  mask?: import("./motionGraphics").ClipMaskConfig;
}

export * from "./motion";
export * from "./motionGraphics";

export interface StickerSettings {
  speed: number;
  loop: boolean;
}

import type { Keyframe, KeyframeEasing } from "./keyframes";

export type EasingType = KeyframeEasing;

export interface VisualPropertyKeyframe extends Keyframe<number> {
  easing?: EasingType;
}

export interface ClipMotionBlurConfig {
  enabled: boolean;
  /** Shutter angle in degrees (e.g. 180 standard, 360 full frame exposure) */
  shutterAngle?: number;
  /** Number of directional blur accumulation samples (8, 16, 32) */
  samples?: number;
}

export type VisualPropertyKey =
  | "x"
  | "y"
  | "width"
  | "height"
  | "rotation"
  | "opacity"
  | "blur";

/** Video overlay applied to a clip (actual video file) */
export interface ClipOverlay {
  id: string;
  effectId: string; // Reference to OverlayAsset
  type: "overlay";
  url: string; // Object URL of downloaded overlay

  // Transform
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;

  // Appearance
  opacity: number;
  blendMode: BlendMode;

  // Timing (relative to clip)
  startTime: number;
  duration: number;
  loop: boolean;
}

/** Video effect applied to a clip (behavior-driven) */
export interface ClipEffect {
  id: string;
  effectId: string; // Reference to EffectPreset
  type: "effect";
  renderer: string; // "shake", "blur", "glitch", etc.
  params: Record<string, any>; // Effect-specific parameters
  name?: string;

  // Timing (relative to clip)
  startTime: number;
  duration: number;

  // Intensity control
  intensity: number; // 0-1
  keyframes?: Array<{
    time: number;
    intensity: number;
    easing: string;
  }>;
}

/** Blend modes for overlays */
export type BlendMode =
  | "normal"
  | "multiply"
  | "screen"
  | "overlay"
  | "darken"
  | "lighten"
  | "color-dodge"
  | "color-burn"
  | "hard-light"
  | "soft-light"
  | "difference"
  | "exclusion"
  | "hue"
  | "saturation"
  | "color"
  | "luminosity"
  | "add"
  | "additive"
  | "subtract";

export interface VideoClip extends Clip {
  kind: "video";
}

export interface AudioClip extends Clip {
  kind: "audio";
  /** Direct audio file path (used for audio library items that bypass mediaAssets) */
  audioPath?: string;
}

export interface ImageClip extends Clip {
  kind: "image";
}

export interface StickerClip extends Clip {
  kind: "sticker";
}

export interface DrawingClip extends Clip {
  kind: "drawing";
  drawingStrokes: import("./drawing").DrawingStroke[];
}

export interface FilterClip extends Clip {
  kind: "filter";
  name: string;
  intensity: number; // 0.0 to 1.0
  /** V2 MPG stack from Filter Lab — rendered via MPG pipeline when present */
  pipeline?: "v2";
  effectStack?: Array<{ type: string; params?: Record<string, unknown> }>;
}

export interface VideoEffectClip extends Clip {
  kind: "video-effect";
  name: string;
  intensity: number; // 0.0 to 1.0
  renderer: string; // "shake", "blur", "glitch", etc.
  params: Record<string, any>; // Effect-specific parameters
}

export interface BodyEffectClip extends Clip {
  kind: "body-effect";
  name: string;
  intensity: number; // 0.0 to 1.0
  renderer: string; // "body_glow", "body_outline", etc.
  params: Record<string, any>; // Effect-specific parameters
  requirements?: {
    bodySegmentation?: boolean;
    minConfidence?: number;
  };
}

export interface AnimatedOverlayClip extends Clip {
  kind: "animated-overlay";
  name: string;
  sourceUrl: string; // Local cached video path (via convertFileSrc)
  opacity: number; // 0.0 to 1.0
  blendMode: BlendMode;
  loop: boolean;
}

/** Word-level timestamp for karaoke-style caption highlighting */
export interface CaptionWord {
  word: string; // "Welcome"
  start: number; // 0.0 (relative to segment start)
  end: number; // 0.5
  probability?: number; // 0.98 (Whisper confidence score)
}

export type TextAnimationType =
  | "none"
  | "fade"
  | "slide-up"
  | "slide-down"
  | "slide-left"
  | "slide-right"
  | "scale"
  | "zoom-in"
  | "zoom-out";

export interface TextAnimation {
  type: TextAnimationType;
  duration: number; // in seconds
  easing: "linear" | "ease-in" | "ease-out" | "ease-in-out";
}

export interface TextBackdropConfig {
  /** Darkness scrim behind text in [0, 1] (0 = none, 1 = black). */
  dim?: number;
  /** Video/media blur radius behind text in pixels [0, 64]. */
  blur?: number;
  /** Backdrop coverage (8a supports full-frame; 8d adds behind-text). */
  scope?: "full-frame";
}

/**
 * Per-run style overrides for Release 8b mixed-style phrases.
 * Omitted fields inherit from the parent TextClip's base style.
 */
export interface TextRunStyle {
  fontFamily?: string;
  fontId?: string;
  /** Explicit font size in pixels (takes precedence over fontSizeScale). */
  fontSize?: number;
  /** Relative font size multiplier over the clip's base fontSize (e.g. 1.25). */
  fontSizeScale?: number;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  color?: string;
  letterSpacing?: number;
  textTransform?: "uppercase" | "lowercase" | "capitalize" | "none";
  textDecoration?: "underline" | "none";
  /** Per-run opacity multiplier in [0, 1] (used by Release 8c word states). */
  opacity?: number;
  /** Per-run blur radius in px (used by Release 8c word states). */
  blur?: number;
  /** Release 8k: Highlight pill/box color drawn behind this word/run. */
  highlightColor?: string;
  highlightRadius?: number;
  /** Optional shape and progress for word highlight backgrounds. */
  highlightShape?: "fill" | "outline" | "band" | "sweep";
  highlightProgress?: number;
  /** Optional word-highlight geometry in em units. */
  highlightPaddingXEm?: number;
  highlightPaddingYEm?: number;
  highlightGapEm?: number;
  underlineColor?: string;
  underlineDouble?: boolean;
  underlineOffsetEm?: number;
  underlineWidthEm?: number;
  underlineGapEm?: number;
  underlineBackingColor?: string;
  glowColor?: string;
  glowBlur?: number;
  /** Skip the layer's outline for dark text on a light highlight. */
  suppressStroke?: boolean;
  /** Release 8k: Draw-on underline progress in [0, 1] (1 = full underline). */
  underlineProgress?: number;
}

/**
 * Release 8k: Clip-level text finishing effects (reveal wipe, draw-on underline,
 * animated letter spacing).
 */
export interface TextFinishingConfig {
  /** Reveal wipe direction and duration in seconds. */
  revealWipe?: {
    direction: "left-to-right" | "right-to-left" | "bottom-up";
    duration: number;
  };
  /** Animate underline drawing from left to right over `duration` seconds. */
  underlineDrawOn?: {
    enabled: boolean;
    duration: number;
    color?: string;
  };
  /** Animate letter spacing from `from` px to `to` px over `duration` seconds. */
  animatedTracking?: {
    from: number;
    to: number;
    duration: number;
  };
}

/** Persisted visual motion controls for cinematic text packs. */
export type CinematicMotionEasing = TextAnimation["easing"];

export interface CinematicMotionConfig {
  /** Master visual speed multiplier. Values above 1 play transitions faster. */
  speed?: number;
  /** Easing used by cinematic word and finishing transitions. */
  easing?: CinematicMotionEasing;
  /** Blend window around each word timestamp, in seconds. */
  wordTransitionDuration?: number;
}

/**
 * Persisted configuration for cinematic text that reveals speech-sized lines
 * consecutively inside one TextClip.
 */
/**
 * Styling applied to words in a specific transcript timing state (Release 8c).
 */
export interface WordStateStyle {
  /** Opacity multiplier in [0, 1] (0 = hidden until spoken). */
  opacity?: number;
  /** Relative font size multiplier (e.g. 1.08 for active, 0.88 for past). */
  scale?: number;
  /** Per-word blur radius in pixels (0 = sharp). */
  blur?: number;
  /** Optional color override for this state. */
  color?: string;
  /** Optional font weight override. */
  fontWeight?: string | number;
}

/**
 * Release 8c: Word-timed text configuration driven by transcript timing.
 */
export interface WordTimingConfig {
  enabled: boolean;
  presetId?: string;
  /** Words not yet spoken (localTime < word.start). */
  coming?: WordStateStyle;
  /** Currently spoken word (word.start <= localTime <= word.end). */
  active?: WordStateStyle;
  /** Words already spoken (localTime > word.end). */
  past?: WordStateStyle;
  /** Max words per speech-sized line (0/undefined = natural wrapping). */
  maxWordsPerLine?: number;
  /** Stacked lines mode: earlier lines shrink, fade, and blur as newer lines arrive. */
  stackedLines?: boolean;
  /** Scale multiplier per older line in stacked mode (default 0.85). */
  pastLineScale?: number;
  /** Opacity multiplier per older line in stacked mode (default 0.5). */
  pastLineOpacity?: number;
  /** Blur radius in px for older lines in stacked mode (default 2). */
  pastLineBlur?: number;
  /** When true, swaps scale/blur/stacking motion for a readable color/weight highlight. */
  reduceMotion?: boolean;
}

/**
 * A character-range style run within TextClip.text (start inclusive, end exclusive).
 */
export interface TextRun {
  start: number;
  end: number;
  style: TextRunStyle;
}

export interface TextClip extends Clip {
  kind: "text";
  text: string;
  /**
   * Stable font identifier from the Clypra font registry.
   * Derived from the registry's FontRecord.id at clip creation time.
   * When present, takes priority over fontFamily for registry lookups.
   * For bundled fonts: e.g. "inter-variable", "bebas-neue", "impact".
   * For unknown/user fonts: a lowercased slug of the family name.
   * Optional for backward-compat — old clips without this field remain valid.
   */
  fontId?: string;
  fontFamily: string;
  fontSize: number;
  fontWeight?: string | number;
  fontStyle?: "normal" | "italic";
  textDecoration?: "underline" | "none";
  textTransform?: "uppercase" | "lowercase" | "capitalize" | "none";
  color: string;
  backgroundColor?: string;
  align: "left" | "center" | "right";
  valign: "top" | "middle" | "bottom";
  lineHeight: number;
  letterSpacing?: number;
  maxWidth?: number;
  paddingX: number;
  paddingY: number;
  styleId?: string;
  /** Effect catalog version captured when this clip was created. */
  styleVersion?: number;
  /** Immutable effect revision captured when this clip was created. */
  styleRevisionId?: string;
  styleContentHash?: string;
  styleSnapshot?: import("@clypra-studio/engine").SceneDocument;
  /** Effect parameters captured when this clip was created. */
  parameterOverrides?: Record<string, any>;
  templateId?: string;
  templateDefinition?: any;
  templateSnapshot?: any;
  templateControlValues?: Record<string, unknown>;
  customization?: any;
  /** Role of the text clip: caption for subtitles, title for decorative text/graphics */
  textRole?: "caption" | "title";
  /** Legacy caption without an unambiguous canonical cue. */
  captionDetached?: boolean;
  /** Canonical CaptionCue projected by this timeline clip. */
  captionCueId?: string;
  /** Canonical kinetic group projected by this timeline clip. */
  captionGroupId?: string;
  /** Fingerprint of the track-owned choreography, for derived caption bars. */
  captionPlanHash?: string;
  captionCueIds?: string[];
  /** Independent text layer created from a kinetic group. */
  convertedKinetic?: boolean;
  convertedKineticBounds?: { x: number; y: number; width: number; height: number; rotation: number };
  resolvedChoreography?: import("@clypra-studio/engine").ResolvedChoreographyPlan;
  kineticOverrides?: Record<string, import("@clypra-studio/engine").BeatOverrideDelta>;
  /** ID of the source media clip on the timeline linked to this caption */
  linkedClipId?: string;
  /** ID of the canonical media transcript in project.transcripts */
  transcriptId?: string;
  /** Active caption preset identifier */
  presetId?: string;
  /** Resolved cloud caption preset used by the word-timed caption rasterizer. */
  captionPreset?: import("@clypra-studio/engine").CaptionPresetDefinition;
  /** Optional per-clip overrides for preset styling */
  presetOverrides?: Partial<import("./captions").CaptionPresetDefinition>;
  /** Word-level timestamps for karaoke-style caption highlighting (optional) */
  words?: CaptionWord[];
  /** Optional clip-level Gaussian blur radius in pixels (0 = sharp). */
  blur?: number;
  /** Optional full-frame video dim & blur behind this text clip. */
  backdrop?: TextBackdropConfig;
  /** Persisted visual timing controls for cinematic text motion. */
  cinematicMotion?: CinematicMotionConfig;
  /** Optional per-word/per-range rich text runs (Release 8b mixed-style phrases). */
  textRuns?: TextRun[];
  /** Optional word-timed text state styling (Release 8c). */
  wordTiming?: WordTimingConfig;
  /** Persisted Release 8f cinematic style-pack selection. */
  cinematicStylePackId?: string;
  /** Optional text finishing effects (Release 8k). */
  textFinishing?: TextFinishingConfig;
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
    opacity?: number;
    height?: number;
    width?: number;
    yOffset?: number;
    style?: "rectangle" | "split" | string;
    bubblePresetId?: string;
  };
  styleDefinition?: import("@clypra-studio/engine").TextEffectDefinition;
  /** Entrance animation */
  entranceAnimation?: TextAnimation;
  /** Exit animation */
  exitAnimation?: TextAnimation;
}

export type TimelineItemKind =
  | "video"
  | "audio"
  | "image"
  | "text"
  | "transition";
export type TimelineItemRole =
  | "primary"
  | "overlay"
  | "text"
  | "effect"
  | "background"
  | "audio";

export interface TimelinePlacement {
  trackId: string;
  startTime: number;
  duration: number;
  role: TimelineItemRole;
  zIndex: number;
}

export interface TimelineSourceRange {
  mediaId: string;
  trimIn: number;
  trimOut: number;
  playbackRate: number;
  reverse: boolean;
}

export interface TimelineTransform {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  rotation: number;
  /** Vector drawing strokes stored normalized to the frame (kind === "drawing"). */
  drawingStrokes?: import("./drawing").DrawingStroke[];
  aspectRatioLocked?: boolean;
  sourceAspectRatio?: number;
  fitMode?: Clip["fitMode"];
}

export interface TimelineAudioProperties {
  volume: number;
  pan: number;
  muted: boolean;
}

export interface TimelineEffectStack {
  effects: unknown[];
  version: number;
}

export interface BaseTimelineItem {
  id: string;
  kind: TimelineItemKind;
  placement: TimelinePlacement;
  effects: TimelineEffectStack;
  metadata?: Record<string, unknown>;
}

export interface MediaTimelineItem extends BaseTimelineItem {
  kind: "video" | "audio" | "image";
  source: TimelineSourceRange;
  transform: TimelineTransform;
  audio?: TimelineAudioProperties;
}

export interface TextTimelineItem extends BaseTimelineItem {
  kind: "text";
  transform: TimelineTransform;
  text: Omit<TextClip, keyof Clip>;
}

// Legacy transition type for timeline compatibility - maps to TransitionRenderer
export type TransitionType = "fade" | "dissolve" | "canvas";
export type TransitionAlignment = "center" | "start" | "end";

// Extended easing functions matching TransitionRenderer
export type TransitionEasing = import("@clypra-studio/engine").EasingFunction;

export interface TransitionTimelineItem extends BaseTimelineItem {
  kind: "transition";
  type: TransitionType;
  /** Renderer ID for GPU transition (e.g., "cross-dissolve", "push", "glitch") - used to resolve GPU implementation */
  renderer?: string;
  fromItemId: string;
  toItemId: string;
  alignment: TransitionAlignment;
  easing: TransitionEasing;
}

export type TimelineItem =
  | MediaTimelineItem
  | TextTimelineItem
  | TransitionTimelineItem;

export type DragItem =
  | { type: "MEDIA_ASSET"; asset: MediaAsset }
  | { type: "CLIP"; clip: Clip };

// Transform system types
export type TransformHandle =
  | "move"
  | "nw"
  | "n"
  | "ne"
  | "w"
  | "e"
  | "sw"
  | "s"
  | "se"
  | "rotate";

export interface TransformState {
  clipId: string;
  handle: TransformHandle;
  startTransform: {
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    conform?: any;
  };
  startMousePos: {
    x: number;
    y: number;
  };
  aspectRatioLocked: boolean;
  sourceAspectRatio: number;
}

export interface TransformConstraints {
  aspectRatioLocked: boolean;
  minWidth: number;
  minHeight: number;
  maxWidth?: number;
  maxHeight?: number;
  canvasWidth: number;
  canvasHeight: number;
  snapToGrid?: boolean;
  snapThreshold?: number;
}

export interface TimelineMarker {
  id: string;
  time: number;
  name: string;
  color: string;
}

export interface ClipMarker {
  id: string;
  localTime: number; // Time relative to clip start
  name: string;
  color: string;
}

export * from "./export";
export * from "./gap";
export * from "./serialization";
export * from "./compositor";
export * from "./captions";
export * from "./keyframes";
export * from "./textBubbles";
