import {
  KINETIC_TICKS_PER_SECOND,
  KINETIC_SOLVER_VERSION,
  createIntroPopV1Template,
  solveKineticChoreography,
} from "@clypra-studio/engine";
import { createSyntheticWordTicks, type CaptionTrack, type KineticCaptionGroup } from "@/types/captions";
import type { TextClip } from "@/types";
import type { BeatOverrideDelta } from "@clypra-studio/engine";
import { generateId } from "@/lib/utils/id";
import { findCaptionMotionStyle, type KineticCaptionStyle } from "./kineticCaptions";
import { remapKineticOverrides } from "./kineticOverrideRemap";
import { dlog } from "@/lib/devLog";
import { speechWordsForCue, type CaptionSpeechWord } from "./captionSpeechWords";
import { captionPlanHash, isCaptionProjection, rebuildCaptionProjections } from "@/core/captions/captionOwnership";
import { initialKineticCaptionTransform } from "@/core/captions/kineticCaptionTransform";
import { composeWordHighlight, solveWordHighlightPages } from "./wordHighlightPlan";
import { solveRevealBuildPages } from "./revealBuildPlan";
import { partitionCaptionRun } from "./partitionCaptionRun";

export interface KineticCaptionRun {
  track: CaptionTrack;
  group: KineticCaptionGroup;
  cueIds: string[];
  text: string;
  startTicks: number;
  endTicks: number;
  templateSnapshot: ReturnType<typeof createIntroPopV1Template>;
}

/** Solve one contiguous cue run once and store that plan on its track group. */
export function createKineticCaptionRun(
  sourceTrack: CaptionTrack,
  cueIds: string[],
  style: KineticCaptionStyle,
  canvasWidth: number,
  canvasHeight: number,
  fps: number,
  existingGroup?: KineticCaptionGroup,
  speechWords?: readonly CaptionSpeechWord[],
  sourceBounds?: Pick<TextClip, "x" | "y" | "width" | "height" | "rotation">,
): KineticCaptionRun {
  const ids = [...new Set(cueIds)];
  const ordered = sourceTrack.cues.filter((cue) => ids.includes(cue.id));
  if (ordered.length === 0 || ordered.length !== ids.length) {
    throw new Error("A kinetic caption group needs existing cues from one track.");
  }
  const sourceOrder = sourceTrack.cues.map((cue) => cue.id);
  const indexes = ordered.map((cue) => sourceOrder.indexOf(cue.id));
  if (indexes.some((index, i) => i > 0 && index !== indexes[i - 1] + 1)) {
    throw new Error("Kinetic caption group cues must form a contiguous run.");
  }

  const groupId = existingGroup?.id ?? generateId("kinetic-group");
  const fontFamily = ordered[0].styleOverride?.fontFamily || style.fontFamily;
  const startTicks = ordered[0].startTicks;
  const endTicks = ordered[ordered.length - 1].endTicks;
  if (endTicks <= startTicks) throw new Error("Kinetic caption group timing is invalid.");
  const text = ordered.map((cue) => cue.text.trim()).filter(Boolean).join(" ");
  const templateSnapshot = createIntroPopV1Template();
  const baseChoreography = templateSnapshot.document.choreography;
  if (!baseChoreography) throw new Error("The retained kinetic renderer has no choreography spec.");
  const still = style.inMotion === "none" || Boolean(existingGroup?.revealReducedMotion);
  const buildReveal = style.revealModel === "build";
  const isRevealPreset = style.category === "caption-reveal";
  const revealWordsIndividually = isRevealPreset && style.activeWordMotion !== "line-wipe";
  const choreography = {
    ...baseChoreography,
    segmentation: {
      ...baseChoreography.segmentation,
      ...(revealWordsIndividually ? { granularity: "word" as const, maxWordsPerBeat: 1 } : {}),
    },
    timing: {
      ...baseChoreography.timing,
      ...(!still ? {
        inDurationTicks: isRevealPreset ? 360_000 : 140_000,
        outDurationTicks: isRevealPreset ? 180_000 : 100_000,
      } : {}),
      ...(still ? { inDurationTicks: 0, outDurationTicks: 0 } : {}),
    },
    emphasis: { ...baseChoreography.emphasis, enabled: !still && !isRevealPreset,
      scaleMultiplier: 1.10, colorOverride: style.highlightColor },
    placement: {
      ...baseChoreography.placement,
      presets: ["lower-center" as const],
      avoidSubject: false,
      allowBehindSubject: false,
      behindSubjectBeatRule: "none" as const,
    },
    motion: {
      ...baseChoreography.motion,
      spring: { stiffness: 210, damping: 22, mass: 1 },
      inStyle: still || style.inMotion.includes("fade")
        ? "fade" as const
        : style.inMotion.includes("blur")
          ? "blur-in" as const
          : style.inMotion.includes("rise") || style.inMotion.includes("slide") ||
            style.inMotion.includes("glide") || style.inMotion.includes("line-reveal")
            ? "line-mask-reveal" as const
            : "word-pop" as const,
      outStyle: style.outMotion.includes("blur")
        ? "blur-out" as const
        : style.outMotion.includes("drop") || style.outMotion.includes("slide")
          ? "slide-down" as const
          : "fade" as const,
    },
  };
  templateSnapshot.document.choreography = choreography;

  const words = ordered.flatMap((cue) => {
    const speech = speechWordsForCue(speechWords, cue);
    return trackWords(sourceTrack, cue, speech);
  }).map((word) => ({ ...word, startTicks: Math.max(0, word.startTicks - startTicks),
    endTicks: Math.min(endTicks, word.endTicks) - startTicks }));
  const inputs = {
      text,
      targetDurationTicks: endTicks - startTicks,
      canvasWidth,
      canvasHeight,
      fps,
      accentColor: style.highlightColor,
      fontFamily,
      placementMode: "lower-thirds" as const,
      behindSubjectEnabled: false,
      wordTimings: words,
  };
  const meta = {
      templateId: templateSnapshot.metadata.id,
      requiredCapabilities: templateSnapshot.document.requiredCapabilities,
      optionalCapabilities: templateSnapshot.document.optionalCapabilities,
  };
  const solve = (overrides: Record<string, BeatOverrideDelta>) => {
    const plan = solveKineticChoreography(choreography, { ...inputs, overrides }, meta);
    if (buildReveal) {
      return solveRevealBuildPages(plan, choreography, ordered.map((cue) => {
        const speech = speechWordsForCue(speechWords, cue);
        return {
          id: cue.id, text: cue.text,
          startTicks: cue.startTicks - startTicks, endTicks: cue.endTicks - startTicks,
          words: speech.map((word) => ({
            ...word,
            startTicks: Math.max(startTicks, word.startTicks) - startTicks,
            endTicks: Math.min(endTicks, word.endTicks) - startTicks,
          })),
        };
      }), { still, textColor: style.highlightColor ?? "#F8FAFC", fontFamily }, overrides);
    }
    if (style.mode !== "word-highlight") {
      const highlight = findCaptionMotionStyle(existingGroup?.highlightStyleId);
      return highlight?.mode === "word-highlight"
        ? composeWordHighlight(plan, words, highlight.highlightColor ?? "#FFD166",
            Boolean(existingGroup?.highlightReducedMotion), overrides, highlight.highlightTreatment)
        : plan;
    }
    return solveWordHighlightPages(plan, choreography, ordered.map((cue) => ({
      id: cue.id, text: cue.text, startTicks: cue.startTicks - startTicks,
      endTicks: cue.endTicks - startTicks,
      words: trackWords(sourceTrack, cue, speechWordsForCue(speechWords, cue)).map((word) => ({
        ...word, startTicks: word.startTicks - startTicks, endTicks: word.endTicks - startTicks,
      })),
    })), style.highlightColor ?? "#FFD166", fontFamily, overrides,
      Boolean(style.wordTiming.reduceMotion || existingGroup?.highlightReducedMotion), style.highlightTreatment);
  };
  let resolvedChoreography = solve({});
  const beatWords = Object.fromEntries(resolvedChoreography.beats.map((beat) => [
    beat.beatId, (words ?? []).slice(beat.wordRange[0], beat.wordRange[1]).map((word) => word.id),
  ]));
  let overrides = existingGroup?.kineticOverrides ?? {};
  if (existingGroup) {
    const remap = remapKineticOverrides(existingGroup.resolvedChoreography, resolvedChoreography,
      overrides, existingGroup.beatWordIds, beatWords);
    overrides = remap.overrides;
    resolvedChoreography = solve(overrides);
    resolvedChoreography.orphanedOverrides = {
      ...existingGroup.resolvedChoreography.orphanedOverrides, ...remap.orphaned,
    };
    resolvedChoreography.orphanedOverrides = Object.fromEntries(
      Object.entries(resolvedChoreography.orphanedOverrides).slice(-128));
  }
  const group: KineticCaptionGroup = {
    id: groupId,
    cueIds: ordered.map((cue) => cue.id),
    packId: "kinetic-captions-v1",
    presetId: style.id,
    rendererVersion: templateSnapshot.revision.rendererVersion,
    resolvedChoreography,
    kineticOverrides: overrides,
    solverVersion: resolvedChoreography.solverVersion ?? KINETIC_SOLVER_VERSION,
    renderMode: "choreography",
    ...(buildReveal ? { revealReducedMotion: still } : {}),
    ...(existingGroup && !buildReveal && style.mode !== "word-highlight" && findCaptionMotionStyle(existingGroup.highlightStyleId)?.mode === "word-highlight"
      ? { highlightStyleId: existingGroup.highlightStyleId, highlightReducedMotion: existingGroup.highlightReducedMotion,
          revealReducedMotion: still } : {}),
    ...(style.mode === "word-highlight" ? {
      highlightReducedMotion: Boolean(style.wordTiming.reduceMotion || existingGroup?.highlightReducedMotion),
    } : {}),
    beatWordIds: beatWords,
  };
  group.transform = existingGroup?.transform ?? (sourceBounds
    ? initialKineticCaptionTransform(group, sourceBounds, canvasWidth, canvasHeight) : undefined);
  dlog.info("text", "caption.kinetic.solve", {
    solverVersion: KINETIC_SOLVER_VERSION, cueCount: ordered.length, beatCount: resolvedChoreography.beats.length,
  });
  const replacedGroupIds = new Set(
    ordered.map((cue) => cue.groupId).filter((id): id is string => Boolean(id)),
  );
  const replacedCueIds = new Set(
    sourceTrack.kineticGroups
      ?.filter((candidate) => replacedGroupIds.has(candidate.id))
      .flatMap((candidate) => candidate.cueIds) ?? [],
  );
  const retainedGroups = (sourceTrack.kineticGroups ?? []).filter(
    (candidate) => !replacedGroupIds.has(candidate.id),
  );
  const cues = sourceTrack.cues.map((cue) => {
    if (ordered.some((member) => member.id === cue.id)) return { ...cue, groupId };
    if (replacedCueIds.has(cue.id)) return { ...cue, groupId: undefined };
    return cue;
  });
  const directorDecisions = (sourceTrack.directorDecisions ?? []).filter(
    (decision) => !replacedGroupIds.has(decision.groupId),
  );
  const syntheticWordTicksByCueId = { ...sourceTrack.syntheticWordTicksByCueId };
  for (const cue of ordered) {
    if (!syntheticWordTicksByCueId[cue.id] && !speechWordsForCue(speechWords, cue).length)
      syntheticWordTicksByCueId[cue.id] = createSyntheticWordTicks(cue.id, cue.text, cue.startTicks, cue.endTicks);
  }
  return {
    track: {
      ...sourceTrack,
      cues,
      kineticGroups: [...retainedGroups, group],
      directorDecisions,
      syntheticWordTicksByCueId,
    },
    group,
    cueIds: group.cueIds,
    text,
    startTicks,
    endTicks,
    templateSnapshot,
  };
}

function trackWords(
  track: CaptionTrack, cue: CaptionTrack["cues"][number],
  speech?: readonly { id: string; text: string; startTicks: number; endTicks: number }[],
) {
  return track.syntheticWordTicksByCueId?.[cue.id] ??
    (speech?.length ? speech : createSyntheticWordTicks(cue.id, cue.text, cue.startTicks, cue.endTicks));
}

export function ticksToGroupDurationSeconds(startTicks: number, endTicks: number): number {
  return (endTicks - startTicks) / KINETIC_TICKS_PER_SECOND;
}

/** Attach the selected choreography to each newly generated caption projection. */
export function applyGeneratedKineticCaptions(
  sourceTrack: CaptionTrack,
  clips: TextClip[],
  style: KineticCaptionStyle,
  canvasWidth: number,
  canvasHeight: number,
  fps: number,
  speechWords?: readonly CaptionSpeechWord[],
): { track: CaptionTrack; clips: TextClip[] } {
  let track = sourceTrack;
  if (style.mode === "word-highlight") {
    const byCue = new Map(clips.filter((clip) => clip.captionCueId).map((clip) => [clip.captionCueId!, clip]));
    let run: CaptionTrack["cues"] = [];
    const flush = () => {
      for (const ids of partitionCaptionRun(run)) {
        const first = byCue.get(ids[0]);
        track = createKineticCaptionRun(track, ids, style, canvasWidth, canvasHeight, fps,
          undefined, speechWords, first).track;
      }
      run = [];
    };
    for (const cue of sourceTrack.cues) {
      const clip = byCue.get(cue.id);
      if (!clip) { flush(); continue; }
      const previous = run.length ? byCue.get(run[run.length - 1].id) : undefined;
      if (previous && previous.linkedClipId !== clip.linkedClipId) flush();
      run.push(cue);
    }
    flush();
    return { track, clips: rebuildCaptionProjections(clips, [track], canvasWidth, canvasHeight)
      .filter(isCaptionProjection) };
  }
  const projections = clips.map((clip) => {
    if (!clip.captionCueId) return clip;
    const run = createKineticCaptionRun(
      track, [clip.captionCueId], style, canvasWidth, canvasHeight, fps, undefined, speechWords, clip,
    );
    track = run.track;
    return {
      ...clip, captionGroupId: run.group.id, captionCueIds: run.cueIds,
      captionPlanHash: captionPlanHash(run.group.resolvedChoreography),
    };
  });
  return { track, clips: projections };
}
