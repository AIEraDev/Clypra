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
import { KINETIC_CAPTION_PRESETS, type KineticCaptionStyle } from "./kineticCaptions";
import { isKineticV1DevEnabled } from "@/features/text-templates/kineticV1DevFlag";
import { remapKineticOverrides } from "./kineticOverrideRemap";
import { dlog } from "@/lib/devLog";
import { speechWordsForCue, type CaptionSpeechWord } from "./captionSpeechWords";
import { captionPlanHash } from "@/core/captions/captionOwnership";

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
  const startTicks = ordered[0].startTicks;
  const endTicks = ordered[ordered.length - 1].endTicks;
  if (endTicks <= startTicks) throw new Error("Kinetic caption group timing is invalid.");
  const text = ordered.map((cue) => cue.text.trim()).filter(Boolean).join(" ");
  const templateSnapshot = createIntroPopV1Template();
  const enabled = existingGroup
    ? existingGroup.renderMode === "choreography" : isKineticV1DevEnabled();
  const baseChoreography = templateSnapshot.document.choreography;
  if (!baseChoreography) throw new Error("The retained kinetic renderer has no choreography spec.");
  const still = style.inMotion === "none";
  const choreography = {
    ...baseChoreography,
    timing: {
      ...baseChoreography.timing,
      ...(enabled && !still ? { inDurationTicks: 140_000, outDurationTicks: 100_000 } : {}),
      ...(still ? { inDurationTicks: 0, outDurationTicks: 0 } : {}),
    },
    emphasis: { ...baseChoreography.emphasis, enabled: !still,
      ...(enabled ? { scaleMultiplier: 1.10, colorOverride: style.highlightColor } : {}) },
    placement: {
      ...baseChoreography.placement,
      presets: ["lower-center" as const],
      avoidSubject: false,
      allowBehindSubject: false,
      behindSubjectBeatRule: "none" as const,
    },
    motion: {
      ...baseChoreography.motion,
      ...(enabled ? { spring: { stiffness: 210, damping: 22, mass: 1 } } : {}),
      inStyle: still || style.inMotion.includes("fade")
        ? "fade" as const
        : style.inMotion.includes("blur")
          ? "blur-in" as const
          : style.inMotion.includes("rise") || style.inMotion.includes("slide") || style.inMotion.includes("glide")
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

  const words = enabled ? ordered.flatMap((cue) => {
    const speech = speechWordsForCue(speechWords, cue);
    return trackWords(sourceTrack, cue, speech);
  }).map((word) => ({ ...word, startTicks: Math.max(0, word.startTicks - startTicks),
    endTicks: Math.min(endTicks, word.endTicks) - startTicks })) : undefined;
  const inputs = {
      text,
      targetDurationTicks: endTicks - startTicks,
      canvasWidth,
      canvasHeight,
      fps,
      accentColor: style.highlightColor,
      fontFamily: style.fontFamily,
      placementMode: "lower-thirds" as const,
      behindSubjectEnabled: false,
      wordTimings: words,
  };
  const meta = {
      templateId: templateSnapshot.metadata.id,
      requiredCapabilities: templateSnapshot.document.requiredCapabilities,
      optionalCapabilities: templateSnapshot.document.optionalCapabilities,
  };
  let resolvedChoreography = solveKineticChoreography(
    choreography,
    inputs, meta,
  );
  const beatWords = Object.fromEntries(resolvedChoreography.beats.map((beat) => [
    beat.beatId, (words ?? []).slice(beat.wordRange[0], beat.wordRange[1]).map((word) => word.id),
  ]));
  let overrides = existingGroup?.kineticOverrides ?? {};
  if (enabled && existingGroup) {
    const remap = remapKineticOverrides(existingGroup.resolvedChoreography, resolvedChoreography,
      overrides, existingGroup.beatWordIds, beatWords);
    overrides = remap.overrides;
    resolvedChoreography = solveKineticChoreography(choreography, { ...inputs, overrides }, meta);
    resolvedChoreography.orphanedOverrides = {
      ...existingGroup.resolvedChoreography.orphanedOverrides, ...remap.orphaned,
    };
    resolvedChoreography.orphanedOverrides = Object.fromEntries(
      Object.entries(resolvedChoreography.orphanedOverrides).slice(-128));
  }
  if (!enabled && (still || style.id === KINETIC_CAPTION_PRESETS[0].id)) {
    resolvedChoreography.beats = resolvedChoreography.beats.map((beat) => ({
      ...beat,
      ...(still ? { inDurationTicks: 0, outDurationTicks: 0 } : {}),
      motion: { ...beat.motion, inStyle: still ? "fade" : "word-pop", outStyle: still ? "fade" : "blur-out" },
    }));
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
    ...(enabled ? { renderMode: "choreography" as const, beatWordIds: beatWords } : {}),
  };
  if (enabled) dlog.info("text", "caption.kinetic.solve", {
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
  if (enabled) for (const cue of ordered) {
    if (!syntheticWordTicksByCueId[cue.id] && !speechWordsForCue(speechWords, cue).length)
      syntheticWordTicksByCueId[cue.id] = createSyntheticWordTicks(cue.id, cue.text, cue.startTicks, cue.endTicks);
  }
  return {
    track: {
      ...sourceTrack,
      cues,
      kineticGroups: [...retainedGroups, group],
      directorDecisions,
      ...(enabled ? { syntheticWordTicksByCueId } : {}),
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
  const projections = clips.map((clip) => {
    if (!clip.captionCueId) return clip;
    const run = createKineticCaptionRun(
      track, [clip.captionCueId], style, canvasWidth, canvasHeight, fps, undefined, speechWords,
    );
    track = run.track;
    if (run.group.renderMode === "choreography") return {
      ...clip, captionGroupId: run.group.id, captionCueIds: run.cueIds,
      captionPlanHash: captionPlanHash(run.group.resolvedChoreography),
    };
    return {
      ...clip,
      captionGroupId: run.group.id,
      captionCueIds: run.cueIds,
      presetId: style.id,
      templateId: run.templateSnapshot.metadata.id,
      templateSnapshot: run.templateSnapshot,
      resolvedChoreography: run.group.resolvedChoreography,
      kineticOverrides: run.group.kineticOverrides,
      wordTiming: { ...style.wordTiming, enabled: true },
    };
  });
  return { track, clips: projections };
}
