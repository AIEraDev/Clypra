/**
 * Canonical Evaluated Scene Types
 *
 * This is the UNIVERSAL ENGINE CURRENCY.
 * Everything consumes this structure:
 * - Preview rendering
 * - Export rendering
 * - Thumbnail generation
 * - Proxy rendering
 * - Timeline validation
 *
 * The renderer should ONLY know about EvaluatedScene, not clips/tracks/timeline.
 */

import type { ClipRole } from "../compositor/types";
import type { RenderResourceHandle } from "../resources/types";
import type { CanvasBackgroundConfig, ClipKind, TextClip } from "@/types";
import type { KineticCaptionTransform } from "@/types/captions";

/**
 * Base properties shared by all visual layers.
 */
interface BaseVisualLayer {
  /** Unique layer ID (for React keys, caching) */
  readonly layerId: string;

  /** Source clip ID (for debugging, cache invalidation) */
  readonly clipId: string;

  /** Semantic role (for compositing logic) */
  readonly role: ClipRole;

  /** Semantic kind of the clip */
  readonly clipKind?: ClipKind;

  /** Z-order (0 = background, higher = foreground) */
  readonly zIndex: number;

  /** Track index of the clip */
  readonly trackIndex?: number;

  /** Layer type discriminator */
  readonly layerType: "media" | "text" | "drawing";

  // ─── Transform ────────────────────────────────────────────────────────────

  /** Canvas position X */
  readonly x: number;

  /** Canvas position Y */
  readonly y: number;

  /** Render width */
  readonly width: number;

  /** Render height */
  readonly height: number;

  /** Rotation in degrees (clockwise) */
  readonly rotation: number;

  /** Opacity (0.0 - 1.0, includes transition fade) */
  readonly opacity: number;

  // ─── Transition State ─────────────────────────────────────────────────────

  /** Whether this layer is currently in a transition */
  readonly inTransition: boolean;

  /** Transition type (if in transition) - supports all TransitionRenderer types */
  readonly transitionType?: EvaluatedTransition["type"];

  /** Transition progress (0.0 - 1.0, if in transition) */
  readonly transitionProgress?: number;

  /** Blend mode for compositing */
  readonly blendMode: BlendMode;

  // ─── Effects (Phase 2) ────────────────────────────────────────────────────

  /** Active effects at this time (future) */
  readonly effects?: EvaluatedEffect[];

  // ─── Masks (Phase 3) ──────────────────────────────────────────────────────

  /** Active masks at this time (future) */
  readonly masks?: EvaluatedMask[];
}

/**
 * Evaluated media layer (video/image) at a specific time.
 * All time-dependent properties are resolved (transitions, keyframes, etc.)
 */
export interface EvaluatedMediaLayer extends BaseVisualLayer {
  readonly layerType: "media";

  // ─── Source Media ─────────────────────────────────────────────────────────

  /** Media asset ID */
  readonly mediaId: string;

  /** Media type */
  readonly mediaType: "video" | "image";

  /** Source file path (Tauri-converted URL) */
  readonly sourcePath: string;

  /** Track index (for compositor debugging and z-order verification) */
  readonly trackIndex?: number;

  /** Render resource handle (for pre-resolved resources) */
  readonly resourceHandle?: RenderResourceHandle;

  /** Poster frame for video (optional) */
  readonly posterFrame?: string;

  /** Time within source media (accounting for trim + playback position) */
  readonly sourceTime: number;

  /** Source media rotation from container metadata (0, 90, 180, 270) */
  readonly sourceRotation?: number;

  /** Sticker-specific settings */
  readonly stickerSettings?: { speed: number; loop: boolean };
  readonly stickerFormat?: "static" | "gif" | "lottie";
  readonly stickerAnimationPath?: string;
  readonly stickerSourceId?: string;

  /** Active color filter on this layer */
  readonly filter?: {
    id: string;
    name: string;
    intensity: number;
    gradingParams?: import("@clypra-studio/engine").GradingParams;
    lutId?: string;
  };

  /** Layout parameters for the clip fitting/cropping/transforming */
  readonly layout?: any;

  /** Normalized crop margins [left, top, right, bottom] in range [0..1] */
  readonly crop?: import("../media/cropMath").NormalizedCrop;

  /** Professional conform settings */
  readonly conform?: import("@clypra-studio/engine").ClipConform;
  readonly adjustments?: import("@clypra-studio/engine").ColorAdjustments;
  /** Native-capable clip color grade and LUT binding. */
  readonly colorGrade?: import("@/types/compositor").ColorGradeUniforms;
  /** Shared geometric SDF mask applied during GPU compositing. */
  readonly mask?: import("@/types/motionGraphics").ClipMaskConfig;

  /** Dimensions of the original source media file */
  readonly sourceWidth?: number;
  readonly sourceHeight?: number;

  /** Combined transition-driven opacity fade contribution */
  readonly transitionOpacity?: number;
}

/**
 * Evaluated text layer at a specific time.
 * This is a SYNTHETIC layer - content generated at render time.
 */
export interface EvaluatedTextLayer extends BaseVisualLayer {
  readonly layerType: "text";
  /** Keep a fixed raster box for animated word-highlight variants. */
  readonly preserveRasterBounds?: boolean;

  /** The current playhead time in seconds */
  readonly time?: number;

  /**
   * Whether this layer's template contains any animation nodes
   * (entrance/exit/propertyKeyframes/splitAnimator).
   *
   * Computed once in the evaluator from the embedded templateSnapshot and
   * stored here so the raster cache-key builder (buildNativeTextKeyObject)
   * never needs to re-parse the template document per frame.
   *
   * When false (static template or no templateId), `time` is excluded from
   * the raster key, giving the cache a stable hit for the entire clip duration.
   */
  readonly templateAnimated?: boolean;

  /** Caption text may wrap by default; title text is point text unless constrained. */
  readonly textRole?: "caption" | "title";

  /** Explicit user-authored width constraint for automatic wrapping. */
  readonly maxWidth?: number;

  /** Unscaled base layout dimensions before text animation scale is applied. */
  readonly baseWidth?: number;
  readonly baseHeight?: number;

  /** The clip start time on timeline */
  readonly clipStartTime?: number;

  /** The clip duration */
  readonly clipDuration?: number;

  /** Text lifecycle segment active at the evaluated playhead. */
  readonly animationOperation?: "render" | "entrance" | "exit" | "animation";
  readonly animationType?: string;

  /** Clip-level keyframed blur radius in pixels (0/undefined = sharp). */
  readonly blur?: number;

  /** Optional video dim & blur behind text. */
  readonly backdrop?: import("@/types").TextBackdropConfig;

  /** Optional per-range rich text runs (Release 8b mixed-style phrases). */
  readonly textRuns?: import("@/types").TextRun[];

  /** Optional word-timed text configuration (Release 8c). */
  readonly wordTiming?: import("@/types").WordTimingConfig;

  /** Optional persisted cinematic motion controls. */
  readonly cinematicMotion?: import("@/types").CinematicMotionConfig;

  /** Optional text finishing effects (Release 8k). */
  readonly textFinishing?: import("@/types").TextFinishingConfig;

  /**
   * Active motion preset config — forwarded to the rasterizer for per-glyph
   * animation. Undefined when no motion preset is applied to this clip.
   */
  readonly motion?: import("@/types/motion").ClipMotionConfig;

  /**
   * Normalized in-animation progress [0, 1] at the current eval time.
   * Defined only while the in-preset animation window is active.
   * Used by the glyph rasterizer to evaluate stagger-based presets.
   */
  readonly motionInProgress?: number;

  /**
   * Normalized out-animation progress [0, 1] at the current eval time.
   * Defined only while the out-preset animation window is active.
   * 0 = just started exiting, 1 = fully exited.
   */
  readonly motionOutProgress?: number;

  /**
   * Normalized loop-animation progress [0, 1) at the current eval time.
   * Defined when a loop preset is active so staggered loop presets can be
   * evaluated consistently in preview, thumbnails, and export.
   */
  readonly motionLoopProgress?: number;

  // ─── Text Content ─────────────────────────────────────────────────────────

  /** Text content to render */
  readonly text: string;

  /**
   * Stable font identifier propagated from TextClip.fontId.
   * Present when the source clip had a fontId assigned (all clips created
   * after the fontRegistry was introduced). Used for missing-font detection
   * and registry lookups without re-normalising the family string.
   */
  readonly fontId?: string;

  /** Font family */
  readonly fontFamily: string;

  /** Font size in pixels (at canvas resolution) */
  readonly fontSize: number;

  /** Text color (CSS color string) */
  readonly color: string;

  /** Font weight (normal, bold, or numeric 100-900) */
  readonly fontWeight: "normal" | "bold" | number;

  /** Font style */
  readonly fontStyle: "normal" | "italic";

  /** Text decoration */
  readonly textDecoration?: "underline" | "none";

  /** Text transform */
  readonly textTransform?: "uppercase" | "lowercase" | "capitalize" | "none";

  /** Text alignment */
  readonly textAlign: "left" | "center" | "right";

  /** Vertical alignment */
  readonly verticalAlign: "top" | "middle" | "bottom";

  /** Line height multiplier */
  readonly lineHeight: number;

  /** Letter spacing in pixels */
  readonly letterSpacing: number;

  /** Resolved caption cue and active word index for word-timed animated caption rendering */
  readonly captionCue?: import("@clypra-studio/engine").CaptionCue;
  /** Owning track group for caption projections, including group-only legacy bars. */
  readonly captionGroupId?: string;
  readonly captionGroupTransform?: KineticCaptionTransform;
  readonly activeWordIndex?: number;
  readonly captionPreset?: import("@clypra-studio/engine").CaptionPresetDefinition;
  /** Resolved from the owning caption group or an independent text template. */
  readonly convertedKinetic?: boolean;
  readonly convertedKineticBounds?: TextClip["convertedKineticBounds"];
  readonly resolvedChoreography?: import("@clypra-studio/engine").ResolvedChoreographyPlan;
  /** Local caption playback time in milliseconds for shared cue animation. */
  readonly captionTimeMs?: number;

  // ─── Text Styling (Phase 2) ───────────────────────────────────────────────

  /** Text stroke/outline */
  readonly stroke?: {
    color: string;
    width: number;
  };

  /** Text shadow */
  readonly shadow?: {
    color: string;
    blur: number;
    offsetX: number;
    offsetY: number;
  };

  /** Background box */
  readonly background?: {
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

  /** Style preset ID for text effects */
  readonly styleId?: string;
  readonly styleVersion?: number;
  readonly styleRevisionId?: string;
  readonly styleContentHash?: string;
  readonly styleSnapshot?: import("@clypra-studio/engine").SceneDocument;
  readonly parameterOverrides?: Record<string, any>;
  readonly styleDefinition?: import("@clypra-studio/engine").TextEffectDefinition;

  /** Template-specific settings */
  readonly templateId?: string;
  readonly templateRevisionId?: string;
  readonly templateContentHash?: string;
  readonly templateSnapshot?:
    | import("@clypra-studio/engine").TextTemplate
    | import("@clypra-studio/engine").TextTemplateArtifact;
  readonly templateControlValues?: Record<string, unknown>;
  readonly templateDependencySnapshot?: import("@clypra-studio/engine").TemplateDependencyManifest;
  readonly templateDependencies?: ReadonlyArray<{
    effectId: string;
    revisionId: string;
    contentHash: string;
    snapshot?: import("@clypra-studio/engine").SceneDocument;
  }>;
  readonly customization?: any;
}

export interface EvaluatedDrawingLayer extends BaseVisualLayer {
  readonly layerType: "drawing";

  /** Vector strokes stored normalized to the frame [0..1] */
  readonly strokes: readonly import("@/types/drawing").DrawingStroke[];

  /** Phase 4 D1: optional vector shape; rasterized instead of strokes when set. */
  readonly shapeSpec?: import("@/types/motionGraphics").ShapeSpec;
}

/**
 * Union type for all visual layers.
 * Renderer uses this to handle media, text, and vector drawings uniformly.
 */
export type EvaluatedVisualLayer =
  | EvaluatedMediaLayer
  | EvaluatedTextLayer
  | EvaluatedDrawingLayer;

/**
 * Evaluated audio layer at a specific time.
 */
export interface EvaluatedAudioLayer {
  /** Unique layer ID */
  readonly layerId: string;

  /** Source clip ID */
  readonly clipId: string;

  /** Media asset ID */
  readonly mediaId: string;

  /** Source file path */
  readonly sourcePath: string;

  /** Time within source media */
  readonly sourceTime: number;

  /** Volume (0.0 - 1.0) */
  readonly volume: number;

  /** Pan (-1.0 left, 0.0 center, 1.0 right) */
  readonly pan: number;

  /** Audio priority (higher = more important for mixing) */
  readonly priority: number;

  /** Whether this audio is muted */
  readonly muted: boolean;
}

/**
 * Evaluated transition between two layers.
 */
export interface EvaluatedTransition {
  /** Transition ID */
  readonly transitionId: string;

  /** Transition type - uses TransitionRenderer from @clypra-studio/engine for single source of truth */
  readonly type: import("@clypra-studio/engine").TransitionRendererType;

  /** GPU transition renderer ID (from API or engine) - used to resolve actual GPU implementation */
  readonly renderer?: string;

  /** Progress (0.0 - 1.0) */
  readonly progress: number;

  /** Duration in seconds */
  readonly duration: number;

  /** Outgoing layer (fading out) */
  readonly outgoingLayer: string; // layerId

  /** Incoming layer (fading in) */
  readonly incomingLayer: string; // layerId

  /** Blend mode */
  readonly blendMode: BlendMode;

  /** Optional transition parameters from @clypra-studio/engine */
  readonly params?: import("@clypra-studio/engine").TransitionParameters;
}

/**
 * Blend modes for compositing.
 */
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

/**
 * Evaluated effect (future).
 */
export interface EvaluatedEffect {
  readonly effectId: string;
  readonly type: "video_effect" | "body_effect";
  readonly renderer: string;
  readonly parameters: Record<string, any>;
  readonly intensity: number;
  readonly localTime: number;
}

/**
 * Evaluated mask (future).
 */
export interface EvaluatedMask {
  readonly maskId: string;
  readonly type: "rectangle" | "circle" | "polygon";
  readonly geometry: any; // TBD
  readonly feather: number;
  readonly inverted: boolean;
}

/**
 * Scene metadata.
 */
export interface SceneMetadata {
  /** Timeline time this scene represents */
  readonly time: number;

  /** Canvas dimensions */
  readonly canvasWidth: number;
  readonly canvasHeight: number;

  /** Frame rate */
  readonly frameRate: number;

  /** Whether this is a gap (no content) */
  readonly isGap: boolean;

  /** Fallback strategy if gap */
  readonly fallbackStrategy?:
    | "black"
    | "freeze"
    | "transparent"
    | "placeholder";

  /** Timeline epoch (for cache invalidation) */
  readonly epochId?: string;

  /** Hash of currently active media clips (for sync effect triggering) */
  readonly activeMediaHash?: string;

  /** Project-level canvas background used by preview and export renderers. */
  readonly canvasBackground?: CanvasBackgroundConfig;
}

/**
 * Complete evaluated scene at a specific time.
 *
 * This is the CANONICAL structure that all renderers consume.
 * The renderer should ONLY know about this, not clips/tracks/timeline.
 */
export interface EvaluatedScene {
  /** Visual layers (sorted bottom-to-top for compositing) */
  readonly visualLayers: readonly EvaluatedVisualLayer[];

  /** Audio layers (sorted by priority) */
  readonly audioLayers: readonly EvaluatedAudioLayer[];

  /** Active transitions */
  readonly transitions: readonly EvaluatedTransition[];

  /** Scene metadata */
  readonly metadata: SceneMetadata;

  /** Active track-level filter at this playhead time */
  readonly activeFilter?: {
    id: string;
    name: string;
    intensity: number;
    gradingParams?: import("@clypra-studio/engine").GradingParams;
    pipeline?: "v2";
    effectStack?: ReadonlyArray<{
      type: string;
      params?: Record<string, unknown>;
    }>;
  };
}

/**
 * Evaluation cache key.
 * Used to cache evaluated scenes and avoid re-evaluation.
 */
export interface EvaluationCacheKey {
  /** Timeline time (rounded to frame precision) */
  readonly time: number;

  /** Timeline epoch (invalidates cache when timeline changes) */
  readonly epochId: string;

  /** Clip version (invalidates cache when clips change) */
  readonly clipVersion: number;

  /** Transform version (invalidates cache when transforms change) */
  readonly transformVersion: number;
}

/**
 * Evaluation result with cache metadata.
 */
export interface EvaluationResult {
  /** The evaluated scene */
  readonly scene: EvaluatedScene;

  /** Cache key for this evaluation */
  readonly cacheKey: EvaluationCacheKey;

  /** Whether this came from cache */
  readonly fromCache: boolean;

  /** Evaluation time in ms */
  readonly evaluationTimeMs: number;
}
