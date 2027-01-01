/**
 * Canonical Timeline Scene Evaluator
 *
 * This is the SINGLE SOURCE OF TRUTH for NLE timeline evaluation.
 * All rendering paths use this:
 * - Preview
 * - Export
 * - Thumbnails
 * - Proxies
 *
 * NOTE: The function is named evaluateTimelineScene (not evaluateScene) to
 * avoid collision with @clypra-studio/engine's evaluateScene, which takes a
 * SceneDocument and draws directly to a Canvas 2D context. These two
 * functions operate at different layers:
 *
 *   evaluateTimelineScene  → reads Clips/Tracks/Assets → produces EvaluatedScene
 *   engine.evaluateScene   → reads SceneDocument       → draws pixels
 */

import type {
  Clip,
  Track,
  MediaAsset,
  Project,
  TextClip,
  TransitionTimelineItem,
} from "@/types";
import { initialKineticCaptionTransform } from "@/core/captions/kineticCaptionTransform";
import {
  resolveWorldTransform,
  type LocalTransform,
} from "@/features/motion-graphics/parenting";
import { sampleMotionPath } from "@/features/motion-graphics/motionPath";
import type {
  EvaluatedScene,
  EvaluatedVisualLayer,
  EvaluatedMediaLayer,
  EvaluatedTextLayer,
  EvaluatedDrawingLayer,
  EvaluatedAudioLayer,
  EvaluatedTransition,
  SceneMetadata,
  BlendMode,
} from "./types";
import type { CompositorClip } from "@/core/compositor/types";
import type { TimelineIntervalTree } from "./spatialIndex";
import { toCompositorClips } from "../timeline/adapter";
import { getClipEndTime } from "@/lib/timeline/timelineClip";
import { convertFileSrc } from "@tauri-apps/api/core";
import {
  resolveConform,
  resolveTextTemplateArtifact,
  CaptionEngine,
  type CaptionCue,
  type CaptionWord,
  type CaptionPresetDefinition,
} from "@clypra-studio/engine";
import { resolveCaptionAppearance } from "@/features/subtitles/resolveCaptionAppearance";
import { resolveCanonicalFamily } from "@/core/fonts/fontRegistry";
import { applyTextTransform } from "@/lib/text/textClip";

const isExternalOrDataUrl = (value: string) =>
  value.startsWith("data:") ||
  value.startsWith("http") ||
  value.startsWith("asset://");
import {
  getEvaluationCache,
  computeClipVersion,
  computeAssetsVersion,
  computeCanvasBackgroundVersion,
  computeEffectsStoreVersion,
  getOrBuildIntervalTreeBundle,
  invalidateIntervalTree,
} from "./cache";
import { evaluateProperty, evaluateVisualPropertyKeyframes } from "./animation";
import { applyLoopMotion } from "@/core/animation";
import { resolveMotionPhaseDurations } from "@/core/animation/motionPresets";
import { getTextAnimationPreset } from "@/features/text-animations/animationCatalog";
import { workerPerfCollector } from "@/core/monitoring/WorkerPerfCollector";
import { resolveClipSourceTime } from "../timeline/sourceTime";
import { calculateTextAnimationState } from "@/lib/text/textAnimation";
import { normalizeFilterIntensity } from "../render/filterIR";
import {
  resolveTextEffectDefinition,
  resolveTextEffectTypography,
} from "@/lib/text/textClip";
import { evaluateEffectiveAudioState } from "@/core/audio/effectiveAudioState";
import { useEffectsStore } from "@/features/text-effects/store/effectsStore";
import { expandCompoundClips } from "@/core/timeline/compoundClips";
import { compareCompositorClips } from "@/core/compositor/ordering";
import { STARTER_STICKERS } from "@/features/stickers/starterStickers";
import {
  isBehindSubjectEffectivelyActive,
  resolveSubjectMatteSource,
} from "@/core/render/subjectMatteLayering";
import {
  fromTextClipWords,
  toEngineCaptionWords,
  type CanonicalWordTiming,
} from "@/core/text/wordTimingTicks";
import { TICKS_PER_SECOND, type CaptionTrack } from "@/types/captions";
import { captionGroupForClip, resolveCaptionRenderClip } from "@/core/captions/captionOwnership";

/**
 * Caption text edits must update the timed word payload used by caption
 * presets as well as the plain text layer. Keep word timing where possible;
 * when the edited text changes its word count, spread the new words across
 * the previous cue window (or the clip duration when no timings exist).
 */
function resolveCaptionWordsForText(
  text: string,
  words: readonly CanonicalWordTiming[],
  durationSeconds: number,
): CanonicalWordTiming[] {
  const editedWords = text.trim().split(/\s+/u).filter(Boolean);
  if (editedWords.length === 0) return [];

  const currentWords = words.map((word) => word.text.trim()).filter(Boolean);
  if (
    editedWords.length === currentWords.length &&
    editedWords.every((word, index) => word === currentWords[index])
  ) {
    return [...words];
  }

  if (editedWords.length === words.length) {
    return words.map((word, index) => ({ ...word, text: editedWords[index] }));
  }

  const startTicks = words.length > 0
    ? Math.min(...words.map((word) => word.startTicks))
    : 0;
  const latestEndTicks = words.length > 0
    ? Math.max(...words.map((word) => word.endTicks))
    : 0;
  const durationTicks = Math.max(0, Math.round(durationSeconds * TICKS_PER_SECOND));
  const endTicks = latestEndTicks > startTicks ? latestEndTicks : Math.max(startTicks, durationTicks);
  const windowTicks = Math.max(editedWords.length, endTicks - startTicks);
  const totalWeight = editedWords.reduce((sum, word) => sum + Math.max(1, word.length), 0);
  let elapsedWeight = 0;

  return editedWords.map((word, index) => {
    const wordStart = startTicks + Math.round((elapsedWeight / totalWeight) * windowTicks);
    elapsedWeight += Math.max(1, word.length);
    const wordEnd = index === editedWords.length - 1
      ? endTicks
      : startTicks + Math.round((elapsedWeight / totalWeight) * windowTicks);
    return {
      id: words[index]?.id ?? `edited_${index}`,
      text: word,
      startTicks: wordStart,
      endTicks: Math.max(wordStart, wordEnd),
    };
  });
}

/**
 * Module-level reusable scratch buffers for zero-allocation interval-tree queries.
 * Reset to length=0 by the tree before each fill; never allocated mid-RAF.
 */
const _scratchActiveClips: CompositorClip[] = [];
const _scratchFilterClips: CompositorClip[] = [];
const _scratchEffectClips: CompositorClip[] = [];

/**
 * Evaluate the NLE timeline at a specific time.
 * Returns a complete EvaluatedScene ready for rasterization.
 *
 * @param time         - Timeline time in seconds
 * @param clips        - All clips in timeline
 * @param tracks       - All tracks
 * @param assets       - All media assets
 * @param project      - Project settings
 * @param transitions  - Active transition items
 * @param prebuiltTree - Optional pre-built interval tree (passed by cached path to avoid rebuild)
 */
export function evaluateTimelineScene(
  time: number,
  clips: Clip[],
  tracks: Track[],
  assets: MediaAsset[],
  project: Project | null,
  captionTracks: CaptionTrack[],
  transitions: TransitionTimelineItem[] = [],
  prebuiltTree?: TimelineIntervalTree<CompositorClip> | null,
  prebuiltCompositorClips?: CompositorClip[] | null,
): EvaluatedScene {
  const evalStartMs = performance.now();
  let keyframeEvaluationsCount = 0;
  let springEvaluationsCount = 0;
  let responsiveRetimesCount = 0;

  // Convert to compositor clips only when not already built for this (clipVersion, epoch)
  const compositorClips =
    prebuiltCompositorClips ??
    toCompositorClips(expandCompoundClips(clips), tracks);

  // Build lookup maps for performance
  const trackMap = new Map(tracks.map((track) => [track.id, track]));
  const assetMap = new Map(assets.map((asset) => [asset.id, asset]));

  // O(1) maxEndTime from tree if available; otherwise O(N) reduce (uncached path only)
  const maxEndTime = prebuiltTree
    ? prebuiltTree.maxEndTime
    : compositorClips.reduce((max, clip) => {
        const clipEnd = clip.startTime + clip.duration;
        return Math.max(max, clipEnd);
      }, 0);

  // If time is exactly at or slightly past the end of the active timeline (and not in a gap),
  // clamp it slightly back (e.g., by 0.001s) so that the final frame remains active and rendered.
  let evalTime = time;
  if (
    maxEndTime > 0 &&
    evalTime >= maxEndTime &&
    evalTime < maxEndTime + 0.001
  ) {
    evalTime = Math.max(0, maxEndTime - 0.001);
  }

  // ─── 1. Active Clip Resolution (Contract §1) ─────────────────────────────

  const transitionWindows =
    transitions.length > 0
      ? resolveActiveTransitionWindows(transitions, compositorClips, evalTime)
      : [];

  const frameRate = project?.frameRate || 30;
  const frameDuration = 1 / frameRate;

  // Build a Set of clip IDs participating in active transitions (O(M), M ≤ transitions)
  const transitionClipIds = new Set<string>();
  for (const tw of transitionWindows) {
    transitionClipIds.add(tw.fromClip.id);
    transitionClipIds.add(tw.toClip.id);
  }

  let activeClips: CompositorClip[];

  if (prebuiltTree) {
    // ── Fast path: O(log N + K) interval tree point query, zero allocations ──
    const treeHits = prebuiltTree.queryPoint(evalTime, 1e-4, _scratchActiveClips);

    // Apply visibility filter + include any transition-participant clips missed by time bounds
    _scratchFilterClips.length = 0;  // reuse as "extra transition clips" accumulator
    if (transitionWindows.length > 0) {
      for (const tw of transitionWindows) {
        for (const clip of [tw.fromClip, tw.toClip]) {
          const track = trackMap.get(clip.trackId);
          if (track?.visible ?? true) {
            let alreadyIncluded = false;
            for (const hit of treeHits) {
              if (hit.id === clip.id) { alreadyIncluded = true; break; }
            }
            if (!alreadyIncluded) {
              for (const extra of _scratchFilterClips) {
                if (extra.id === clip.id) { alreadyIncluded = true; break; }
              }
            }
            if (!alreadyIncluded) {
              _scratchFilterClips.push(clip as CompositorClip);
            }
          }
        }
      }
    }

    activeClips = [];
    for (const clip of treeHits) {
      const track = trackMap.get(clip.trackId);
      if (track?.visible ?? true) {
        activeClips.push(clip);
      }
    }
    for (const clip of _scratchFilterClips) {
      activeClips.push(clip);
    }
  } else {
    // ── Fallback linear path (uncached evaluation, O(N)) ──
    activeClips = compositorClips.filter((clip) => {
      const clipEnd = getClipEndTime(clip);
      // Allow boundary tolerance (1e-4s = 0.1ms) to guard against IEEE-754 precision drift
      // and sub-millisecond timer variance on frame boundaries.
      const isInTimeBounds =
        clip.startTime <= evalTime + 1e-4 && evalTime < clipEnd;
      const track = trackMap.get(clip.trackId);
      const isVisible = track?.visible ?? true;
      const isInTransition = transitionClipIds.has(clip.id);
      return (isInTimeBounds || isInTransition) && isVisible;
    });
  }

  // ─── 2. Compositing Order (Contract §2) ───────────────────────────────────

  let activeFilterClip: CompositorClip | null = null;
  let activeEffectClips: CompositorClip[];

  if (prebuiltTree) {
    // Filter and effect clips come from the same query results — no extra scan needed.
    // We scan only the already-resolved activeClips list (K elements, K << N).
    _scratchFilterClips.length = 0;
    _scratchEffectClips.length = 0;

    for (const c of activeClips) {
      if (c.kind === "filter") {
        _scratchFilterClips.push(c);
      } else if (c.kind === "video-effect" || c.kind === "body-effect") {
        _scratchEffectClips.push(c);
      }
    }

    _scratchFilterClips.sort((a, b) => a.trackIndex - b.trackIndex);
    _scratchEffectClips.sort((a, b) => a.trackIndex - b.trackIndex);
    activeFilterClip = _scratchFilterClips[0] ?? null;
    activeEffectClips = _scratchEffectClips;
  } else {
    // Find active timeline filter clip at this time (lowest trackIndex = top in UI)
    const activeFilterClips = compositorClips
      .filter((c) => {
        const track = trackMap.get(c.trackId);
        return (
          c.kind === "filter" &&
          (track?.visible ?? true) &&
          c.startTime <= evalTime + 1e-4 &&
          evalTime < c.startTime + c.duration
        );
      })
      .sort((a, b) => a.trackIndex - b.trackIndex);
    activeFilterClip = activeFilterClips[0] ?? null;

    activeEffectClips = compositorClips
      .filter((c) => {
        const track = trackMap.get(c.trackId);
        return (
          (c.kind === "video-effect" || c.kind === "body-effect") &&
          (track?.visible ?? true) &&
          c.startTime <= evalTime + 1e-4 &&
          evalTime < c.startTime + c.duration
        );
      })
      .sort((a, b) => a.trackIndex - b.trackIndex);
  }

  const sortedClips = activeClips.sort(compareCompositorClips);

  // ─── 3. Evaluate Visual Layers ────────────────────────────────────────────

  const visualLayers: EvaluatedVisualLayer[] = [];
  const activeAdjustmentClips: Array<{
    clip: CompositorClip;
    offset: number;
    opacity: number;
  }> = [];

  for (let i = 0; i < sortedClips.length; i++) {
    const clip = sortedClips[i];
    const offset = Math.max(0, evalTime - clip.startTime);
    const vkf = clip.visualKeyframes;
    const kf = (clip as any).keyframes || {};

    if (vkf) {
      if (vkf.x?.length) {
        keyframeEvaluationsCount++;
        if (vkf.x.some((k) => k.spring)) springEvaluationsCount++;
        if (vkf.x.some((k) => k.anchor)) responsiveRetimesCount++;
      }
      if (vkf.y?.length) {
        keyframeEvaluationsCount++;
        if (vkf.y.some((k) => k.spring)) springEvaluationsCount++;
        if (vkf.y.some((k) => k.anchor)) responsiveRetimesCount++;
      }
      if (vkf.width?.length) keyframeEvaluationsCount++;
      if (vkf.height?.length) keyframeEvaluationsCount++;
      if (vkf.rotation?.length) keyframeEvaluationsCount++;
      if (vkf.opacity?.length) keyframeEvaluationsCount++;
      if (vkf.blur?.length) keyframeEvaluationsCount++;
    }

    let evalX: number;
    let evalY: number;

    evalX = vkf?.x?.length
      ? evaluateVisualPropertyKeyframes(vkf.x, offset, clip.x, clip.duration)
      : kf.x !== undefined
        ? evaluateProperty(kf.x, offset, clip.duration)
        : clip.x;
    evalY = vkf?.y?.length
      ? evaluateVisualPropertyKeyframes(vkf.y, offset, clip.y, clip.duration)
      : kf.y !== undefined
        ? evaluateProperty(kf.y, offset, clip.duration)
        : clip.y;
    let evalW = vkf?.width?.length
      ? evaluateVisualPropertyKeyframes(
          vkf.width,
          offset,
          clip.width,
          clip.duration,
        )
      : kf.width !== undefined
        ? evaluateProperty(kf.width, offset, clip.duration)
        : clip.width;
    let evalH = vkf?.height?.length
      ? evaluateVisualPropertyKeyframes(
          vkf.height,
          offset,
          clip.height,
          clip.duration,
        )
      : kf.height !== undefined
        ? evaluateProperty(kf.height, offset, clip.duration)
        : clip.height;

    let conformedW = clip.width;
    let conformedH = clip.height;
    let conformedX = clip.x;
    let conformedY = clip.y;

    const effectiveSourceWidth =
      clip.conform?.sourceWidth ||
      clip.width ||
      assetMap.get(clip.mediaId)?.width ||
      0;
    const effectiveSourceHeight =
      clip.conform?.sourceHeight ||
      clip.height ||
      assetMap.get(clip.mediaId)?.height ||
      0;

    if (clip.conform && effectiveSourceWidth && effectiveSourceHeight) {
      const conformed = resolveConform(
        {
          ...clip.conform,
          sourceWidth: effectiveSourceWidth,
          sourceHeight: effectiveSourceHeight,
        },
        project?.canvasWidth ?? 1920,
        project?.canvasHeight ?? 1080,
      );
      conformedW = conformed.width;
      conformedH = conformed.height;
      conformedX = conformed.x;
      conformedY = conformed.y;
      // The conform override applies for initial placement only.
      // When the user has manually adjusted position (clip.baseWidth set by the
      // scale UI), clip.width/height/x/y are authoritative and must not be
      // silently replaced by the conform-derived values. Keyframed props also
      // always take precedence.
      const hasManualScale = (clip as any).baseWidth != null;
      evalX =
        vkf?.x?.length || kf.x !== undefined || hasManualScale
          ? evalX
          : conformed.x;
      evalY =
        vkf?.y?.length || kf.y !== undefined || hasManualScale
          ? evalY
          : conformed.y;
      evalW =
        vkf?.width?.length || kf.width !== undefined || hasManualScale
          ? evalW
          : conformed.width;
      evalH =
        vkf?.height?.length || kf.height !== undefined || hasManualScale
          ? evalH
          : conformed.height;
    }

    // Auto-center scale when X/Y are not keyframed:
    // If width/height are animated by keyframes but X/Y have no keyframes, maintain
    // the clip's authored center position so it scales symmetrically from center.
    const hasXKeyframes = Boolean(vkf?.x?.length || kf.x !== undefined);
    const hasYKeyframes = Boolean(vkf?.y?.length || kf.y !== undefined);
    const hasWidthKeyframes = Boolean(
      vkf?.width?.length || kf.width !== undefined,
    );
    const hasHeightKeyframes = Boolean(
      vkf?.height?.length || kf.height !== undefined,
    );

    if (!hasXKeyframes && hasWidthKeyframes) {
      const baseW =
        clip.width !== undefined && (clip as any).baseWidth != null
          ? clip.width
          : conformedW;
      const baseX =
        clip.x !== undefined && (clip as any).baseWidth != null
          ? clip.x
          : conformedX;
      const centerX = baseX + baseW / 2;
      evalX = centerX - evalW / 2;
    }

    if (!hasYKeyframes && hasHeightKeyframes) {
      const baseH =
        clip.height !== undefined && (clip as any).baseWidth != null
          ? clip.height
          : conformedH;
      const baseY =
        clip.y !== undefined && (clip as any).baseWidth != null
          ? clip.y
          : conformedY;
      const centerY = baseY + baseH / 2;
      evalY = centerY - evalH / 2;
    }

    let evalRot = vkf?.rotation?.length
      ? evaluateVisualPropertyKeyframes(
          vkf.rotation,
          offset,
          clip.rotation ?? 0,
          clip.duration,
        )
      : kf.rotation !== undefined
        ? evaluateProperty(kf.rotation, offset, clip.duration)
        : (clip.rotation ?? 0);
    let evalOpacity = vkf?.opacity?.length
      ? evaluateVisualPropertyKeyframes(
          vkf.opacity,
          offset,
          clip.opacity ?? 1.0,
          clip.duration,
        )
      : kf.opacity !== undefined
        ? evaluateProperty(kf.opacity, offset, clip.duration)
        : (clip.opacity ?? 1.0);

    // Apply continuous loop emphasis motion (Float, Pulse, Wiggle, etc.)
    if (clip.motion?.loopPreset && clip.motion.loopPreset !== "none") {
      const modulated = applyLoopMotion(
        clip.motion.loopPreset,
        offset,
        {
          x: evalX,
          y: evalY,
          width: evalW,
          height: evalH,
          rotation: evalRot,
          opacity: evalOpacity,
        },
        clip.motion.loopSpeed,
        clip.motion.loopIntensity,
      );
      evalX = modulated.x;
      evalY = modulated.y;
      evalW = modulated.width;
      evalH = modulated.height;
      evalRot = modulated.rotation;
      evalOpacity = modulated.opacity;
    }

    const isTextClip = clip.kind === "text" || clip.kind === "text-template";

    if (isTextClip) {
      const sourceText = clip as unknown as TextClip;
      const owningCaptionGroup = captionGroupForClip(sourceText, captionTracks);
      if (owningCaptionGroup?.convertedToText) continue;
      const textClip = resolveCaptionRenderClip(sourceText, captionTracks, project?.transcripts, clips);
      const templateArtifact =
        clip.kind === "text-template"
          ? resolveTextTemplateArtifact((clip as any).templateSnapshot)
          : null;
      const templateTextNode = templateArtifact?.document.nodes.find(
        (node: any) => node.type === "text",
      ) as any;

      // Compute once here — never re-parsed per render frame.
      // Stored on EvaluatedTextLayer so buildNativeTextKeyObject can read
      // layer.templateAnimated instead of re-parsing the artifact document
      // on every call (which was the per-frame O(n-nodes) hotspot).
      const templateAnimated = Boolean(
        templateArtifact?.document.nodes.some((node: any) => {
          const a = node.animation;
          return (
            a &&
            ((a.in && a.in !== "none") ||
              (a.out && a.out !== "none") ||
              Boolean(a.propertyKeyframes) ||
              Boolean(node.splitAnimator))
          );
        }),
      );
      const transitionState = evaluateTransitionState(clip, transitionWindows);

      const catalogStyleDefinition = resolveTextEffectDefinition(
        textClip.styleId,
        textClip.styleDefinition,
        textClip.styleRevisionId,
        textClip.styleContentHash,
      );

      // make intent explicit
      const styleDefinition =
        catalogStyleDefinition != null || textClip.styleSnapshot != null
          ? ({
              ...(catalogStyleDefinition ?? {}),
              id: textClip.styleId,
              scene:
                textClip.styleSnapshot ??
                (catalogStyleDefinition as any)?.scene,
            } as any)
          : undefined;

      const styleTypography = resolveTextEffectTypography(styleDefinition);
      const templateStyle = templateTextNode?.style || {};

      const evalFontSize =
        kf.fontSize !== undefined
          ? evaluateProperty(kf.fontSize, offset, clip.duration)
          : (textClip.fontSize ??
            templateStyle.fontSize ??
            styleTypography.fontSize ??
            48);
      const evalColor =
        kf.color !== undefined
          ? evaluateProperty(kf.color, offset, clip.duration)
          : textClip.color || templateStyle.textColor || "#ffffff";
      const baseLetterSpacing =
        kf.letterSpacing !== undefined
          ? evaluateProperty(kf.letterSpacing, offset, clip.duration)
          : (textClip.letterSpacing ??
            templateStyle.letterSpacing ??
            styleTypography.letterSpacing ??
            0);
      const evalLetterSpacing =
        clip.motion?.loopPreset && clip.motion.loopPreset !== "none"
          ? (applyLoopMotion(
              clip.motion.loopPreset,
              offset,
              {
                x: evalX,
                y: evalY,
                width: evalW,
                height: evalH,
                rotation: evalRot,
                opacity: evalOpacity,
                letterSpacing: baseLetterSpacing,
              },
              clip.motion.loopSpeed,
              clip.motion.loopIntensity,
            ).letterSpacing ?? baseLetterSpacing)
          : baseLetterSpacing;
      const evalLineHeight =
        kf.lineHeight !== undefined
          ? evaluateProperty(kf.lineHeight, offset, clip.duration)
          : (textClip.lineHeight ??
            templateStyle.lineHeight ??
            styleTypography.lineHeight ??
            1.2);

      // ── Calculate Text Animations ──────────────────────────────────────────
      const animationState = calculateTextAnimationState(
        evalTime,
        clip.startTime,
        clip.duration,
        textClip.entranceAnimation,
        textClip.exitAnimation,
        frameDuration,
      );

      // Apply animation opacity (multiply with transition opacity)
      const finalOpacity =
        evalOpacity * (transitionState.opacity ?? 1.0) * animationState.opacity;

      // Apply animation transforms to position
      const finalX = evalX + animationState.translateX;
      const finalY = evalY + animationState.translateY;

      // Apply animation scale to dimensions
      const finalWidth = evalW * animationState.scale;
      const finalHeight = evalH * animationState.scale;

      // ── Word-timed Caption Evaluation ──
      let captionCue: CaptionCue | undefined;
      let activeWordIndex: number | undefined;
      let captionPreset: CaptionPresetDefinition | undefined;
      let captionTimeMs: number | undefined;

      if (textClip.textRole === "caption" || textClip.words?.length || textClip.presetId) {
        const canonicalWords = resolveCaptionWordsForText(
          textClip.text ?? "",
          fromTextClipWords(textClip.words ?? []),
          clip.duration,
        );
        const rawWords: CaptionWord[] = toEngineCaptionWords(canonicalWords);

        captionCue = {
          id: `cue_${clip.id}`,
          words: rawWords,
          text: textClip.text ?? "",
          startMs: 0,
          endMs: Math.round(clip.duration * 1000),
        };

        const localTimeMs = Math.round(Math.max(0, evalTime - clip.startTime) * 1000);
        captionTimeMs = localTimeMs;
        activeWordIndex = CaptionEngine.resolveActiveWordIndex(captionCue, localTimeMs);
        captionPreset = resolveCaptionAppearance(textClip, evalColor, evalFontSize);
      }

      // ── Per-glyph motion animation progress ────────────────────────────────
      // Compute normalized [0,1] in/out progress so the rasterizer can evaluate
      // character-staggered presets (e.g. "Flip In") without flattening them
      // into clip-level visualKeyframes. Mirrors the loop-motion pattern above.
      let motionInProgress: number | undefined;
      let motionOutProgress: number | undefined;
      let motionLoopProgress: number | undefined;
      const resolvedDurations = resolveMotionPhaseDurations(
        clip.motion,
        clip.duration,
      );
      if (resolvedDurations.hasIn) {
        // offset = time elapsed since clip start
        if (offset < resolvedDurations.inDuration) {
          motionInProgress = Math.max(
            0,
            Math.min(1, offset / resolvedDurations.inDuration),
          );
        }
      }
      if (resolvedDurations.hasOut) {
        const timeFromEnd = clip.duration - offset;
        if (timeFromEnd < resolvedDurations.outDuration) {
          motionOutProgress = Math.max(
            0,
            Math.min(1, 1 - timeFromEnd / resolvedDurations.outDuration),
          );
        }
      }
      if (clip.motion?.loopPreset && clip.motion.loopPreset !== "none") {
        const loopPreset = getTextAnimationPreset(clip.motion.loopPreset);
        if (loopPreset?.phase === "loop") {
          const period =
            Math.max(0.1, loopPreset.defaultDuration ?? 1.2) /
            Math.max(0.1, clip.motion.loopSpeed ?? 1);
          motionLoopProgress = ((offset % period) + period) % period / period;
        }
      }

      const rawBlur = vkf?.blur?.length
        ? evaluateVisualPropertyKeyframes(
            vkf.blur,
            offset,
            textClip.blur ?? 0,
            clip.duration,
          )
        : kf.blur !== undefined
          ? evaluateProperty(kf.blur, offset, clip.duration)
          : (textClip.blur ?? 0);
      const evalBlur =
        typeof rawBlur === "number" && Number.isFinite(rawBlur)
          ? Math.max(0, Math.min(64, rawBlur))
          : 0;

      const rawBackdrop = textClip.backdrop;
      const evalBackdrop =
        rawBackdrop &&
        ((typeof rawBackdrop.dim === "number" && rawBackdrop.dim > 0) ||
          (typeof rawBackdrop.blur === "number" && rawBackdrop.blur > 0))
          ? {
              ...(typeof rawBackdrop.dim === "number" && Number.isFinite(rawBackdrop.dim)
                ? { dim: Math.max(0, Math.min(1, rawBackdrop.dim)) }
                : {}),
              ...(typeof rawBackdrop.blur === "number" && Number.isFinite(rawBackdrop.blur)
                ? { blur: Math.max(0, Math.min(64, rawBackdrop.blur)) }
                : {}),
              scope: rawBackdrop.scope ?? ("full-frame" as const),
            }
          : undefined;

      const textLayer: EvaluatedTextLayer = {
        layerId: clip.id,
        clipId: clip.id,
        role: clip.role,
        clipKind: clip.kind,
        zIndex: i,
        trackIndex: clip.trackIndex,
        layerType: "text",
        time: evalTime,
        clipStartTime: clip.startTime,
        clipDuration: clip.duration,
        animationOperation:
          animationState.operation === "render" && Object.keys(kf).length > 0
            ? "animation"
            : animationState.operation,
        animationType: animationState.animationType,
        textRole: textClip.textRole,
        convertedKinetic: textClip.convertedKinetic,
        convertedKineticBounds: textClip.convertedKineticBounds,
        maxWidth: textClip.maxWidth,
        baseWidth: (textClip as any).baseWidth ?? evalW,
        baseHeight: (textClip as any).baseHeight ?? evalH,
        x: finalX,
        y: finalY,
        width: finalWidth,
        height: finalHeight,
        rotation: evalRot,
        opacity: finalOpacity,
        ...(evalBlur > 0 ? { blur: evalBlur } : {}),
        ...(evalBackdrop ? { backdrop: evalBackdrop } : {}),
        ...(textClip.textRuns && textClip.textRuns.length > 0
          ? { textRuns: textClip.textRuns }
          : {}),
        ...(textClip.wordTiming?.enabled
          ? { wordTiming: textClip.wordTiming }
          : {}),
        ...(textClip.cinematicMotion
          ? { cinematicMotion: textClip.cinematicMotion }
          : {}),
        ...(textClip.textFinishing
          ? { textFinishing: textClip.textFinishing }
          : {}),
        inTransition: transitionState.inTransition,
        transitionType: transitionState.type,
        transitionProgress: transitionState.progress,
        blendMode: (clip as any).blendMode || "normal",
        // An explicitly empty clip is intentionally invisible. "Text" is
        // only the creation-time default; it must not reappear during
        // evaluation after the user clears the editor field.
        text:
          templateTextNode?.text ??
          (textClip.textTransform && textClip.text
            ? applyTextTransform(textClip.text, textClip.textTransform)
            : (textClip.text ?? "")),
        fontFamily: normalizeFontFamily(
          textClip.fontFamily ||
            templateStyle.fontFamily ||
            styleTypography.fontFamily ||
            "Inter Variable",
        ),
        // Propagate stable fontId so renderers and missing-font detection
        // can do O(1) registry lookups without re-normalising the family.
        fontId: textClip.fontId,
        fontSize: evalFontSize,
        color: evalColor,
        fontWeight: (textClip.fontWeight ??
          templateStyle.fontWeight ??
          styleTypography.fontWeight ??
          "normal") as "normal" | "bold" | number,
        fontStyle:
          textClip.fontStyle ||
          templateStyle.fontStyle ||
          styleTypography.fontStyle ||
          "normal",
        textDecoration: textClip.textDecoration || "none",
        textTransform: textClip.textTransform || "none",
        textAlign: textClip.align || templateStyle.textAlign || "center",
        verticalAlign:
          templateStyle.verticalAlign || textClip.valign || "middle",
        lineHeight: evalLineHeight,
        letterSpacing: evalLetterSpacing,
        captionCue,
        captionGroupId: textClip.textRole === "caption" && !textClip.captionDetached
          ? captionGroupForClip(textClip, captionTracks)?.id ?? textClip.captionGroupId
          : textClip.captionGroupId,
        captionGroupTransform: owningCaptionGroup
          ? owningCaptionGroup.transform ?? initialKineticCaptionTransform(
              owningCaptionGroup, sourceText, project?.canvasWidth ?? 1920, project?.canvasHeight ?? 1080,
            )
          : undefined,
        activeWordIndex,
        captionPreset,
        captionTimeMs,
        stroke: textClip.stroke,
        shadow: textClip.shadow,
        background: textClip.background,
        styleId: textClip.styleId,
        styleVersion: textClip.styleVersion,
        styleRevisionId: textClip.styleRevisionId,
        styleContentHash: textClip.styleContentHash,
        styleSnapshot: textClip.styleSnapshot,
        parameterOverrides: textClip.parameterOverrides,
        styleDefinition,
        templateId: textClip.templateId,
        templateRevisionId: textClip.templateRevisionId,
        templateContentHash: textClip.templateContentHash,
        templateSnapshot: textClip.templateSnapshot,
        ...((textClip.textRole === "caption" && !textClip.captionDetached
          ? captionGroupForClip(textClip, captionTracks)?.resolvedChoreography
          : textClip.resolvedChoreography)
          ? { resolvedChoreography: textClip.textRole === "caption" && !textClip.captionDetached
              ? captionGroupForClip(textClip, captionTracks)?.resolvedChoreography
              : textClip.resolvedChoreography }
          : {}),
        templateControlValues: textClip.templateControlValues,
        templateDependencySnapshot: textClip.templateDependencySnapshot,
        templateDependencies: textClip.templateDependencies,
        customization: textClip.customization,
        templateAnimated:
          clip.kind === "text-template" || textClip.templateId
            ? Boolean(templateAnimated)
            : undefined,
        // Per-glyph motion animation — forwarded to the rasterizer so it can
        // evaluate character-stagger presets without clip-level keyframe lossy
        // flattening. Only attached when a glyph animation is active this frame.
        ...(clip.motion ? { motion: clip.motion } : {}),
        ...(motionInProgress !== undefined ? { motionInProgress } : {}),
        ...(motionOutProgress !== undefined ? { motionOutProgress } : {}),
        ...(motionLoopProgress !== undefined ? { motionLoopProgress } : {}),
      };

      visualLayers.push(textLayer);

      continue;
    }

    // ── Vector Drawing layers (Release 4) ─────────────────────────────────────
    if (clip.kind === "drawing") {
      const drawingLayer: EvaluatedDrawingLayer = {
        layerId: clip.id,
        clipId: clip.id,
        role: clip.role,
        clipKind: clip.kind,
        zIndex: i,
        trackIndex: clip.trackIndex,
        layerType: "drawing",
        x: clip.x ?? 0,
        y: clip.y ?? 0,
        width: Math.max(1, clip.width || (project?.canvasWidth ?? 1920)),
        height: Math.max(1, clip.height || (project?.canvasHeight ?? 1080)),
        rotation: clip.rotation ?? 0,
        opacity: Math.max(0, Math.min(1, clip.opacity ?? 1)),
        blendMode: "normal",
        inTransition: false,
        strokes: clip.drawingStrokes ?? [],
        ...(clip.shapeSpec ? { shapeSpec: clip.shapeSpec } : {}),
      };
      visualLayers.push(drawingLayer);
      continue;
    }

    // ── Adjustment layers (Release 7) ─────────────────────────────────────────
    // Collected here and applied in a post-pass to all visual media layers on
    // tracks below it (higher trackIndex) once all visual layers are emitted.
    if (clip.kind === "adjustment") {
      const adjOpacity = Math.max(0, Math.min(1, evalOpacity));
      if (adjOpacity > 0) {
        activeAdjustmentClips.push({ clip, offset, opacity: adjOpacity });
      }
      continue;
    }

    // ── Media layers ──────────────────────────────────────────────────────────
    let asset = assetMap.get(clip.mediaId);
    if (
      !asset &&
      (clip.kind === "sticker" || clip.mediaId.startsWith("sticker-"))
    ) {
      const starter = clip.stickerSourceId
        ? STARTER_STICKERS.find((s) => s.id === clip.stickerSourceId)
        : null;
      const fallbackPath =
        (clip as any).stickerImagePath ||
        clip.stickerAnimationPath ||
        starter?.svgThumbnail ||
        starter?.lottieUrl ||
        "";
      asset = {
        id: clip.mediaId,
        name: clip.name || starter?.name || "Sticker",
        path: fallbackPath,
        type: "image",
        duration: clip.duration,
        size: 0,
        stickerFormat: clip.stickerFormat,
        stickerAnimationPath: clip.stickerAnimationPath,
        stickerSourceId: clip.stickerSourceId,
      };
    }
    if (
      asset &&
      !asset.path &&
      (clip.kind === "sticker" || clip.mediaId.startsWith("sticker-"))
    ) {
      const starter = clip.stickerSourceId
        ? STARTER_STICKERS.find((s) => s.id === clip.stickerSourceId)
        : null;
      asset = {
        ...asset,
        path:
          (clip as any).stickerImagePath ||
          clip.stickerAnimationPath ||
          starter?.svgThumbnail ||
          starter?.lottieUrl ||
          "",
      };
    }
    if (!asset && clip.kind === "image" && clip.mediaUrl) {
      asset = {
        id: clip.mediaId,
        name: clip.name || "Template Image",
        path: clip.mediaUrl,
        type: "image",
        duration: clip.duration,
        size: 0,
      };
    }
    // Explicit audio clips can retain their source video asset so the audio
    // router can resolve the embedded/direct audio path. They must never enter
    // the visual compositor as video layers.
    if (
      clip.kind === "audio" ||
      !asset ||
      asset.isMissing ||
      (asset.type !== "video" && asset.type !== "image")
    )
      continue;

    const sourceTime = resolveClipSourceTime(clip, evalTime, {
      clampToRange: true,
      frameRate: project?.frameRate ?? 30,
    }).sourceTime;
    const sourcePath = asset.path
      ? isExternalOrDataUrl(asset.path)
        ? asset.path
        : convertFileSrc(asset.path)
      : asset.posterFrame || "";
    if (!sourcePath) continue;

    const transitionState = evaluateTransitionState(clip, transitionWindows);

    const mediaLayer: EvaluatedMediaLayer = {
      layerId: clip.id,
      clipId: clip.id,
      role: clip.role,
      clipKind: clip.kind,
      zIndex: i,
      trackIndex: clip.trackIndex, // ADDED: Include track index for compositor debugging
      layerType: "media",
      mediaId: clip.mediaId,
      mediaType: asset.type === "video" ? "video" : "image",
      sourcePath,
      posterFrame: asset.posterFrame,
      sourceWidth: asset.width,
      sourceHeight: asset.height,
      sourceTime,
      sourceRotation: asset.rotation,
      conform: (clip as any).conform,
      adjustments: clip.adjustments,
      colorGrade: clip.colorGrade,
      ...(clip.mask ? { mask: clip.mask } : {}),
      layout: (clip as any).layout,
      crop: (clip as any).layout?.crop ?? (clip as any).crop,
      x: evalX,
      y: evalY,
      width: evalW,
      height: evalH,
      rotation: evalRot,
      opacity: evalOpacity,
      transitionOpacity: transitionState.opacity ?? 1.0,
      inTransition: transitionState.inTransition,
      transitionType: transitionState.type,
      transitionProgress: transitionState.progress,
      blendMode: (clip as any).blendMode || "normal",
      stickerSettings: (clip as any).stickerSettings,
      stickerFormat:
        (clip as any).stickerFormat ?? (asset as any).stickerFormat,
      stickerAnimationPath:
        (clip as any).stickerAnimationPath ??
        (asset as any).stickerAnimationPath,
      stickerSourceId:
        (clip as any).stickerSourceId ?? (asset as any).stickerSourceId,
      effects: [
        ...(clip.effects || []).map((fx) => {
          const resolvedRenderer = fx.renderer || fx.effectId || fx.id;
          return {
            effectId: fx.effectId || fx.id,
            type:
              resolvedRenderer === "body_cutout" ||
              resolvedRenderer === "subject_cutout"
                ? ("body_effect" as const)
                : ("video_effect" as const),
            renderer: resolvedRenderer,
            parameters: { ...(fx.params || {}), name: fx.name },
            intensity: normalizeEffectIntensity(fx.intensity),
            localTime: Math.max(0, offset - (fx.startTime || 0)),
          };
        }),
        ...activeEffectClips.map((fxClip) => ({
          effectId: fxClip.mediaId || fxClip.id,
          type:
            fxClip.kind === "body-effect"
              ? ("body_effect" as const)
              : ("video_effect" as const),
          renderer: (fxClip as any).renderer || fxClip.mediaId || fxClip.id,
          parameters: { ...((fxClip as any).params || {}), name: fxClip.name },
          intensity: normalizeEffectIntensity((fxClip as any).intensity),
          localTime: Math.max(0, evalTime - fxClip.startTime),
        })),
      ],
      // Apply filter from clip (if directly attached) OR from activeFilterClip (timeline filter track)
      filter: clip.filter
        ? {
            ...clip.filter,
            gradingParams: (clip as any).gradingParams,
            lutId: (clip as any).lutId || (clip as any).lut,
          }
        : activeFilterClip
          ? {
              id: activeFilterClip.mediaId,
              name: activeFilterClip.name || "",
              intensity: normalizeFilterIntensity(
                (activeFilterClip as any).intensity,
              ),
              gradingParams: (activeFilterClip as any).gradingParams,
              lutId:
                (activeFilterClip as any).lutId ||
                (activeFilterClip as any).lut,
            }
          : undefined,
    };

    visualLayers.push(mediaLayer);
  }

  // ─── 3.1 Synthesize Foreground Subject Cutouts for "Behind Subject" Overlays ───
  const behindSubjectClips = sortedClips.filter((c) =>
    isBehindSubjectEffectivelyActive({
      behindSubject: Boolean((c as any).behindSubject),
      matteArtifact: (c as any).subjectMatteArtifact,
    }),
  );
  if (behindSubjectClips.length > 0) {
    const synthesizedCutouts: EvaluatedMediaLayer[] = [];
    const mediaLayers = visualLayers.filter(
      (layer): layer is EvaluatedMediaLayer =>
        layer.layerType === "media" &&
        !layer.layerId.endsWith(":subject-cutout") &&
        (layer.mediaType === "video" || layer.mediaType === "image"),
    );

    for (const behindClip of behindSubjectClips) {
      const overlayLayers = visualLayers.filter(
        (layer) => layer.clipId === behindClip.id,
      );
      for (const overlayLayer of overlayLayers) {
        const feather =
          typeof (behindClip as any).subjectFeather === "number"
            ? (behindClip as any).subjectFeather
            : 4;

        const sourceResolution = resolveSubjectMatteSource({
          explicitSourceClipId: (behindClip as any).subjectMatteSourceClipId,
          overlayZIndex: overlayLayer.zIndex,
          mediaLayers,
        });
        const media = sourceResolution.source;
        if (!media) continue;

        const cutoutLayerId = `${media.layerId}:subject-cutout`;
        if (synthesizedCutouts.some((s) => s.layerId === cutoutLayerId))
          continue;

        synthesizedCutouts.push({
          ...media,
          layerId: cutoutLayerId,
          zIndex: overlayLayer.zIndex + 0.5,
          effects: [
            ...(media.effects ?? []),
            {
              effectId: `fx-body-cutout-${media.layerId}`,
              type: "body_effect" as const,
              renderer: "body_cutout",
              parameters: {
                feather,
                matteSourceClipId: (behindClip as any).subjectMatteSourceClipId || media.clipId,
                matteArtifact: (behindClip as any).subjectMatteArtifact,
                // Text-behind-subject is artifact-only; pending bakes must stay
                // in front instead of silently switching to live segmentation.
                requiresBakedMatte: true,
              },
              intensity: 1.0,
              localTime: media.sourceTime,
            },
          ],
        });
      }
    }

    if (synthesizedCutouts.length > 0) {
      const allVisual = [...visualLayers, ...synthesizedCutouts].sort(
        (a, b) => a.zIndex - b.zIndex,
      );
      visualLayers.length = 0;
      for (let idx = 0; idx < allVisual.length; idx++) {
        visualLayers.push({
          ...allVisual[idx],
          zIndex: idx,
        });
      }
    }
  }

  // Phase 4 D3: Cubic Bezier spatial motion paths (runs before D2 parenting).
  let motionPathMap: Map<string, (typeof clips)[number]> | null = null;
  for (let cIdx = 0; cIdx < clips.length; cIdx++) {
    const clip = clips[cIdx];
    if (clip.motionPath?.segments?.length) {
      if (!motionPathMap) motionPathMap = new Map();
      motionPathMap.set(clip.id, clip);
    }
  }
  if (motionPathMap) {
    for (let lIdx = 0; lIdx < visualLayers.length; lIdx++) {
      const layer = visualLayers[lIdx];
      const srcClip = motionPathMap.get(layer.clipId);
      if (!srcClip?.motionPath) continue;
      const sample = sampleMotionPath(srcClip.motionPath, time - srcClip.startTime);
      if (!sample) continue;
      visualLayers[lIdx] = {
        ...layer,
        x: sample.x,
        y: sample.y,
        ...(srcClip.motionPath.orientToPath
          ? { rotation: layer.rotation + sample.angleDeg }
          : {}),
      };
    }
  }

  // Phase 4 D2: Hierarchical transform parenting post-pass (zero cost when unused).
  const parentById = new Map<string, string | null | undefined>();
  for (let cIdx = 0; cIdx < clips.length; cIdx++) {
    const clip = clips[cIdx];
    if (clip.parentClipId) {
      parentById.set(clip.id, clip.parentClipId);
    }
  }
  if (parentById.size > 0) {
    const localById = new Map<string, LocalTransform>();
    for (let lIdx = 0; lIdx < visualLayers.length; lIdx++) {
      const layer = visualLayers[lIdx];
      localById.set(layer.clipId, {
        x: layer.x,
        y: layer.y,
        width: layer.width,
        height: layer.height,
        rotation: layer.rotation,
        opacity: layer.opacity,
      });
    }
    for (let lIdx = 0; lIdx < visualLayers.length; lIdx++) {
      const layer = visualLayers[lIdx];
      if (!parentById.has(layer.clipId)) continue;
      const world = resolveWorldTransform(layer.clipId, localById, parentById);
      visualLayers[lIdx] = {
        ...layer,
        x: world.x,
        y: world.y,
        rotation: world.rotation,
        opacity: world.opacity,
      };
    }
  }

  // Apply active adjustment layers to visual media layers on tracks below them
  // (higher trackIndex = lower in the timeline stack).
  if (activeAdjustmentClips.length > 0) {
    activeAdjustmentClips.sort(
      (a, b) => b.clip.trackIndex - a.clip.trackIndex,
    );
    for (const { clip: adjClip, offset, opacity: adjOpacity } of activeAdjustmentClips) {
      const adjValues = adjClip.adjustments as
        | Record<string, unknown>
        | undefined;
      const adjEffects = (adjClip.effects || []).map((fx) => ({
        effectId: fx.effectId || fx.id,
        type: "video_effect" as const,
        renderer: fx.renderer || fx.effectId || fx.id,
        parameters: { ...(fx.params || {}), name: fx.name },
        intensity: normalizeEffectIntensity(fx.intensity) * adjOpacity,
        localTime: Math.max(0, offset - (fx.startTime || 0)),
      }));

      for (let lIdx = 0; lIdx < visualLayers.length; lIdx++) {
        const layer = visualLayers[lIdx];
        if (layer.layerType !== "media") continue;
        if (
          layer.trackIndex !== undefined &&
          layer.trackIndex <= adjClip.trackIndex
        )
          continue;

        let nextAdjustments = layer.adjustments;
        if (adjValues) {
          const merged: Record<string, unknown> = {
            ...((layer.adjustments as Record<string, unknown> | undefined) ??
              {}),
          };
          for (const [key, rawVal] of Object.entries(adjValues)) {
            if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
              const prevVal =
                typeof merged[key] === "number" && Number.isFinite(merged[key])
                  ? (merged[key] as number)
                  : 0;
              merged[key] = prevVal + rawVal * adjOpacity;
            } else if (merged[key] === undefined && rawVal !== undefined) {
              merged[key] = rawVal;
            }
          }
          nextAdjustments = merged as EvaluatedMediaLayer["adjustments"];
        }
        const nextColorGrade = adjClip.colorGrade
          ? {
              ...(layer.colorGrade ?? {}),
              ...adjClip.colorGrade,
              ...(typeof adjClip.colorGrade.lutIntensity === "number"
                ? { lutIntensity: adjClip.colorGrade.lutIntensity * adjOpacity }
                : {}),
            }
          : layer.colorGrade;
        const nextEffects =
          adjEffects.length > 0
            ? [...(layer.effects ?? []), ...adjEffects]
            : layer.effects;
        visualLayers[lIdx] = {
          ...layer,
          adjustments: nextAdjustments,
          colorGrade: nextColorGrade,
          effects: nextEffects,
        };
      }
    }
  }

  // ─── 4. Evaluate Audio Layers ─────────────────────────────────────────────

  const audioLayers: EvaluatedAudioLayer[] = [];

  for (const clip of sortedClips) {
    const asset = assetMap.get(clip.mediaId);
    const track = trackMap.get(clip.trackId);
    const directAudioPath = (clip as any).audioPath as string | undefined;
    // Audio layer creation:
    // - Explicit audio role clips always create audio
    // - Video assets with primary OR overlay role create audio (video tracks have audio)
    const hasAudio =
      clip.kind === "audio" ||
      asset?.type === "audio" ||
      asset?.type === "video" ||
      Boolean(directAudioPath) ||
      Boolean(clip.audio);
    if (!hasAudio || (!asset && !directAudioPath) || asset?.isMissing) continue;

    const sourceTime = resolveClipSourceTime(clip, evalTime, {
      clampToRange: true,
      frameRate: project?.frameRate ?? 30,
    }).sourceTime;
    const rawAudioPath = directAudioPath || asset?.path || "";
    const sourcePath = rawAudioPath
      ? isExternalOrDataUrl(rawAudioPath)
        ? rawAudioPath
        : convertFileSrc(rawAudioPath)
      : "";
    if (!sourcePath) continue;

    const effectiveAudio = evaluateEffectiveAudioState(clip, track, evalTime, {
      tracks,
    });
    const effectiveVolume = Math.max(0, Math.min(3.0, effectiveAudio.gain));

    audioLayers.push({
      layerId: `${clip.id}-audio`,
      clipId: clip.id,
      mediaId: clip.mediaId,
      sourcePath,
      sourceTime,
      pan: effectiveAudio.pan,
      priority: clip.trackIndex,
      volume: effectiveVolume,
      muted: effectiveAudio.muted,
    });
  }

  audioLayers.sort((a, b) => b.priority - a.priority);

  // ─── 5. Transitions ───────────────────────────────────────────────────────
  const evaluatedTransitions: EvaluatedTransition[] = transitionWindows
    .map<EvaluatedTransition | null>((transition) => {
      const outgoingLayer = visualLayers.find(
        (layer) => layer.clipId === transition.fromClip.id,
      );
      const incomingLayer = visualLayers.find(
        (layer) => layer.clipId === transition.toClip.id,
      );
      if (!outgoingLayer || !incomingLayer) return null;
      return {
        transitionId: transition.transition.id,
        type: transition.transition.type,
        renderer: transition.transition.renderer, // Pass renderer from timeline transition
        // Transition parameters are authored by Studio and persisted on the
        // timeline item metadata. Keep them in the canonical scene so native
        // preview/export and the compatibility compositor receive identical
        // authoring data.
        params: (transition.transition.metadata?.params ??
          {}) as EvaluatedTransition["params"],
        progress: transition.progress,
        duration: transition.transition.placement.duration,
        outgoingLayer: outgoingLayer.layerId,
        incomingLayer: incomingLayer.layerId,
        blendMode: "normal" as BlendMode,
      };
    })
    .filter(
      (transition): transition is EvaluatedTransition => transition !== null,
    );

  // A track group owns one drawable block. Legacy caption bars may coexist
  // with a newer group projection until projection rebuild; retain one proxy
  // for that group so overlapping representations cannot paint duplicate text.
  const seenCaptionGroups = new Set<string>();
  const singleSourceLayers = visualLayers.filter((layer) => {
    if (layer.layerType !== "text" || layer.textRole !== "caption" || !layer.captionGroupId) return true;
    if (seenCaptionGroups.has(layer.captionGroupId)) return false;
    seenCaptionGroups.add(layer.captionGroupId);
    return true;
  });
  visualLayers.splice(0, visualLayers.length, ...singleSourceLayers);

  // ─── 6. Metadata ──────────────────────────────────────────────────────────

  const activeMediaHash = visualLayers
    .filter((l) => l.layerType === "media")
    .map((l) => l.clipId)
    .sort()
    .join("|");

  const metadata: SceneMetadata = {
    time: evalTime,
    canvasWidth: project?.canvasWidth ?? 1920,
    canvasHeight: project?.canvasHeight ?? 1080,
    frameRate: project?.frameRate ?? 30,
    isGap: visualLayers.length === 0,
    fallbackStrategy: visualLayers.length === 0 ? "black" : undefined,
    activeMediaHash,
    canvasBackground: project?.canvasBackground,
  };

  const activeFilter = activeFilterClip
    ? {
        id: activeFilterClip.mediaId,
        name: activeFilterClip.name || "",
        intensity: normalizeFilterIntensity(
          (activeFilterClip as any).intensity,
        ),
        gradingParams: (activeFilterClip as any).gradingParams,
        pipeline: (activeFilterClip as any).pipeline as "v2" | undefined,
        effectStack: (activeFilterClip as any).effectStack as
          | Array<{ type: string; params?: Record<string, unknown> }>
          | undefined,
      }
    : undefined;

  const evalDurationMs = performance.now() - evalStartMs;
  workerPerfCollector.recordAnimationEval({
    durationMs: evalDurationMs,
    activeClips: activeClips.length,
    visualLayers: visualLayers.length,
    keyframeEvaluations: keyframeEvaluationsCount,
    springEvaluations: springEvaluationsCount,
    responsiveRetimes: responsiveRetimesCount,
    culledLayers: 0,
  });

  return {
    visualLayers,
    audioLayers,
    transitions: evaluatedTransitions,
    metadata,
    activeFilter,
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Top-Down Occlusion Culling for Professional NLE Multi-Track Compositing.
 *
 * Evaluates visual layers from foreground (highest z-index/top track) to background.
 * If a foreground layer is 100% opaque, uses normal blend mode, has no masks/effects/chroma-key,
 * and covers the full canvas, all layers beneath it are completely invisible and culled
 * from video frame decoding, texture upload, and GPU compositing.
 */
export function isOpaqueFullFrameOccluder(
  layer: EvaluatedVisualLayer,
  canvasWidth: number,
  canvasHeight: number,
  transitionWindows: ActiveTransitionWindow[] = [],
): boolean {
  // Only video media layers can act as solid full-frame occluders. Still images (PNG, WebP, SVG)
  // and stickers frequently contain alpha channels and must never falsely cull underlying video tracks.
  if (
    layer.layerType !== "media" ||
    (layer as EvaluatedMediaLayer).mediaType !== "video"
  )
    return false;

  // Stickers can never act as occluders
  if (
    (layer as EvaluatedMediaLayer).clipKind === "sticker" ||
    Boolean((layer as EvaluatedMediaLayer).stickerSourceId) ||
    Boolean(layer.stickerFormat) ||
    Boolean((layer as any).stickerAnimationPath)
  ) {
    return false;
  }

  // Must be fully opaque
  if (layer.opacity < 0.999) return false;

  // Must use standard 'normal' blend mode (other blend modes blend with background)
  if (layer.blendMode && layer.blendMode !== "normal") return false;

  // Cannot have body segmentation effects, chroma key, or custom alpha shaders
  if (
    layer.effects &&
    layer.effects.some((fx) => {
      const r = (fx.renderer || fx.effectId || "").toLowerCase();
      return (
        r.includes("body") ||
        r.includes("chroma") ||
        r.includes("key") ||
        r.includes("mask") ||
        r.includes("alpha") ||
        r.includes("glitch") ||
        r.includes("dissolve")
      );
    })
  ) {
    return false;
  }

  // Cannot have masks
  if (layer.masks && layer.masks.length > 0) return false;

  // Cannot have crop
  const crop = (layer as any).crop;
  if (
    crop &&
    (crop.left > 0.001 ||
      crop.top > 0.001 ||
      crop.right > 0.001 ||
      crop.bottom > 0.001)
  ) {
    return false;
  }

  // Cannot be part of an active transition window
  const isInTransition =
    layer.inTransition ||
    transitionWindows.some(
      (tw) => tw.fromClip.id === layer.clipId || tw.toClip.id === layer.clipId,
    );
  if (isInTransition) return false;

  // Must not have rotation (or rotation must be multiple of 360)
  const normRotation = Math.abs(layer.rotation % 360);
  if (normRotation > 0.01 && normRotation < 359.99) return false;

  // Must cover the full canvas area (with 1.0px subpixel float tolerance)
  const coversX = layer.x <= 1.0 && layer.x + layer.width >= canvasWidth - 1.0;
  const coversY =
    layer.y <= 1.0 && layer.y + layer.height >= canvasHeight - 1.0;

  return coversX && coversY;
}

/**
 * Check whether a foreground layer completely occludes a background layer,
 * even if neither layer covers the entire canvas (e.g. two stacked clips of the
 * same size, or a larger clip stacked directly over a smaller clip).
 */
export function doesLayerOccludeLayer(
  top: EvaluatedVisualLayer,
  bottom: EvaluatedVisualLayer,
  transitionWindows: ActiveTransitionWindow[] = [],
): boolean {
  if (
    top.layerType !== "media" ||
    (top as EvaluatedMediaLayer).mediaType !== "video"
  )
    return false;
  if (
    (top as EvaluatedMediaLayer).clipKind === "sticker" ||
    Boolean((top as EvaluatedMediaLayer).stickerSourceId) ||
    Boolean(top.stickerFormat) ||
    Boolean((top as any).stickerAnimationPath)
  ) {
    return false;
  }
  if (top.opacity < 0.999) return false;
  if (top.blendMode && top.blendMode !== "normal") return false;

  if (
    top.effects &&
    top.effects.some((fx) => {
      const r = (fx.renderer || fx.effectId || "").toLowerCase();
      return (
        r.includes("body") ||
        r.includes("chroma") ||
        r.includes("key") ||
        r.includes("mask") ||
        r.includes("alpha") ||
        r.includes("glitch") ||
        r.includes("dissolve")
      );
    })
  ) {
    return false;
  }

  if (top.masks && top.masks.length > 0) return false;

  const crop = (top as any).crop;
  if (
    crop &&
    (crop.left > 0.001 ||
      crop.top > 0.001 ||
      crop.right > 0.001 ||
      crop.bottom > 0.001)
  ) {
    return false;
  }

  const isInTransition =
    top.inTransition ||
    transitionWindows.some(
      (tw) => tw.fromClip.id === top.clipId || tw.toClip.id === top.clipId,
    );
  if (isInTransition) return false;

  const normRotation = Math.abs(top.rotation % 360);
  if (normRotation > 0.01 && normRotation < 359.99) return false;

  // Top must completely enclose bottom's bounding box (with 1.0px subpixel float tolerance)
  const coversX =
    top.x <= bottom.x + 1.0 &&
    top.x + top.width >= bottom.x + bottom.width - 1.0;
  const coversY =
    top.y <= bottom.y + 1.0 &&
    top.y + top.height >= bottom.y + bottom.height - 1.0;

  return coversX && coversY;
}

export function cullOccludedVisualLayers(
  visualLayers: readonly EvaluatedVisualLayer[],
  canvasWidth: number,
  canvasHeight: number,
  transitionWindows: ActiveTransitionWindow[] = [],
): EvaluatedVisualLayer[] {
  if (visualLayers.length <= 1) return [...visualLayers];
  const startMs = performance.now();

  // 1. Top-down full-frame occlusion check:
  // If an opaque layer covers the full canvas, all layers beneath it are discarded.
  let remaining = [...visualLayers];
  for (let i = remaining.length - 1; i >= 0; i--) {
    const layer = remaining[i];
    if (
      isOpaqueFullFrameOccluder(
        layer,
        canvasWidth,
        canvasHeight,
        transitionWindows,
      )
    ) {
      remaining = remaining.slice(i);
      break;
    }
  }

  let finalLayers = remaining;
  if (remaining.length > 1) {
    // 2. Relative layer-over-layer occlusion check:
    // Discard any bottom layer that is completely covered by an opaque foreground layer.
    finalLayers = remaining.filter((layer, index) => {
      for (let j = index + 1; j < remaining.length; j++) {
        if (doesLayerOccludeLayer(remaining[j], layer, transitionWindows)) {
          return false;
        }
      }
      return true;
    });
  }

  const culledCount = visualLayers.length - finalLayers.length;
  if (culledCount > 0) {
    const durationMs = performance.now() - startMs;
    workerPerfCollector.record({
      domain: "compositor:occlusion",
      operation: "cullOccludedVisualLayers",
      durationMs,
      itemsCount: culledCount,
      overBudget: durationMs > 5,
    });
  }

  return finalLayers;
}

function normalizeEffectIntensity(value: unknown): number {
  const numeric = typeof value === "number" ? value : 1;
  if (!Number.isFinite(numeric)) return 1;
  return Math.max(0, Math.min(1, numeric));
}

interface ActiveTransitionWindow {
  transition: TransitionTimelineItem;
  fromClip: Clip;
  toClip: Clip;
  progress: number;
}

function resolveActiveTransitionWindows(
  transitions: TransitionTimelineItem[],
  clips: Clip[],
  time: number,
): ActiveTransitionWindow[] {
  return transitions
    .map((transition) => {
      const start = transition.placement.startTime;
      const duration = transition.placement.duration;
      const end = start + duration;
      if (duration <= 0 || time < start || time > end) return null;

      const fromClip = clips.find((clip) => clip.id === transition.fromItemId);
      const toClip = clips.find((clip) => clip.id === transition.toItemId);
      if (!fromClip || !toClip) return null;

      // Invariant: Transitions are valid only between adjacent clips on the same track
      if (fromClip.trackId !== toClip.trackId) return null;
      const cutPoint = fromClip.startTime + fromClip.duration;
      if (Math.abs(cutPoint - toClip.startTime) > 0.05) return null;

      const rawProgress = Math.max(0, Math.min(1, (time - start) / duration));
      // Map legacy "easeInOut" to "ease-in-out" for compatibility
      const easing =
        (transition.easing as string) === "easeInOut"
          ? "ease-in-out"
          : transition.easing;
      const progress =
        easing === "ease-in-out"
          ? rawProgress * rawProgress * (3 - 2 * rawProgress)
          : rawProgress;
      return { transition, fromClip, toClip, progress };
    })
    .filter(
      (transition): transition is ActiveTransitionWindow => transition !== null,
    );
}

function evaluateTransitionState(
  clip: Clip,
  transitionWindows: ActiveTransitionWindow[],
): {
  inTransition: boolean;
  type?: EvaluatedTransition["type"];
  progress?: number;
  opacity?: number;
} {
  const transition = transitionWindows.find(
    (candidate) =>
      candidate.fromClip.id === clip.id || candidate.toClip.id === clip.id,
  );
  if (!transition) return { inTransition: false, opacity: 1.0 };

  const isOutgoing = transition.fromClip.id === clip.id;
  const opacity = isOutgoing ? 1 - transition.progress : transition.progress;
  return {
    inTransition: true,
    type: transition.transition.type,
    progress: transition.progress,
    opacity,
  };
}

// ─── Cached variant ───────────────────────────────────────────────────────────

/**
 * Evaluate the NLE timeline with LRU caching and epoch-based invalidation.
 * This is the recommended entry point for all preview/render paths.
 */
/**
 * Pre-computed version strings for evaluateTimelineSceneCached.
 * Pass these from the render loop to avoid re-running the O(n log n)
 * sort+hash on every RAF tick (Audit 1.3 fix).
 */
export interface PrecomputedSceneVersions {
  clipVersion: string;
  assetsVersion: string;
  effectsStoreVersion: string;
}

export function evaluateTimelineSceneCached(
  time: number,
  clips: Clip[],
  tracks: Track[],
  assets: MediaAsset[],
  project: Project | null,
  captionTracks: CaptionTrack[],
  epoch: number = 0,
  transitions: TransitionTimelineItem[] = [],
  /** Optional: pass memoized hashes to skip O(n log n) recomputation on every RAF tick. */
  precomputed?: PrecomputedSceneVersions,
): EvaluatedScene {
  const cache = getEvaluationCache();

  // Audit 1.3 fix: use caller-supplied precomputed hashes when available so the RAF
  // loop doesn't re-run the full sort+hash pipeline on every frame.
  const clipVersion =
    precomputed?.clipVersion ?? computeClipVersion(clips, transitions);
  const assetsVersion =
    precomputed?.assetsVersion ?? computeAssetsVersion(assets);
  const effectsStoreVersion =
    precomputed?.effectsStoreVersion ??
    computeEffectsStoreVersion(useEffectsStore.getState().definitions);

  // ── Interval Tree: build once per (clipVersion, epoch), reuse across RAF frames ──
  const { tree: intervalTree, compositorClips } = getOrBuildIntervalTreeBundle(
    () => toCompositorClips(expandCompoundClips(clips), tracks),
    clipVersion,
    epoch,
  );

  // O(1) maxEndTime from tree eliminates the O(N) reduce in the cached path.
  const maxEndTime = intervalTree.maxEndTime;
  const cacheTime =
    maxEndTime > 0 && time >= maxEndTime && time < maxEndTime + 0.001
      ? Math.max(0, maxEndTime - 0.001)
      : time;

  const canvasWidth = project?.canvasWidth ?? 1920;
  const canvasHeight = project?.canvasHeight ?? 1080;
  const backgroundVersion = computeCanvasBackgroundVersion(
    project?.canvasBackground,
  );
  const cacheKey = {
    time: cacheTime,
    epoch,
    clipVersion,
    assetsVersion,
    canvasWidth,
    canvasHeight,
    backgroundVersion,
    effectsStoreVersion,
  };

  const cached = cache.get(cacheKey);
  if (cached) {
    return cached;
  }

  // Pass the pre-built interval tree and compositor clips to avoid rebuilding inside the evaluator.
  const scene = evaluateTimelineScene(
    time,
    clips,
    tracks,
    assets,
    project, captionTracks,
    transitions,
    intervalTree,
    compositorClips,
  );
  cache.set(cacheKey, scene);
  return scene;
}

export function getEvaluationCacheStats() {
  return getEvaluationCache().getStats();
}

export function clearEvaluationCache() {
  getEvaluationCache().clear();
}

export function invalidateEvaluationCache(epoch: number) {
  // Invalidate both the LRU scene cache and the interval tree so the new
  // epoch gets a freshly built tree on its first evaluation call.
  getEvaluationCache().invalidateEpoch(epoch);
  invalidateIntervalTree();
}

/**
 * Resolve and normalize font family strings to exact loaded Fontsource font stacks.
 *
 * Delegates to the canonical font registry's O(1) alias map rather than
 * maintaining a separate if-chain here. Fixes:
 *   - "Roboto Condensed" → "Roboto Condensed Variable" (was "Roboto Condensed")
 *   - "inter" → "Inter Variable" (was "Inter" for exact-match only)
 *   - All bundled aliases resolve consistently with FontLoader
 */
export function normalizeFontFamily(family: string): string {
  return resolveCanonicalFamily(family);
}
