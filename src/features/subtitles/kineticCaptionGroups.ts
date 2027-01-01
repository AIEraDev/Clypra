import {
  KINETIC_TICKS_PER_SECOND,
  createIntroPopV1Template,
  solveKineticChoreography,
} from "@clypra-studio/engine";
import type { CaptionTrack, KineticCaptionGroup } from "@/types/captions";
import type { TextClip } from "@/types";
import type { BeatOverrideDelta } from "@clypra-studio/engine";
import { generateId } from "@/lib/utils/id";
import { KINETIC_CAPTION_PRESETS, type KineticCaptionStyle } from "./kineticCaptions";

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
  existingGroup?: Pick<KineticCaptionGroup, "id" | "kineticOverrides">,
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
  const baseChoreography = templateSnapshot.document.choreography;
  if (!baseChoreography) throw new Error("The retained kinetic renderer has no choreography spec.");
  const still = style.inMotion === "none";
  const choreography = {
    ...baseChoreography,
    timing: {
      ...baseChoreography.timing,
      ...(still ? { inDurationTicks: 0, outDurationTicks: 0 } : {}),
    },
    emphasis: { ...baseChoreography.emphasis, enabled: !still },
    placement: {
      ...baseChoreography.placement,
      presets: ["lower-center" as const],
      avoidSubject: false,
      allowBehindSubject: false,
      behindSubjectBeatRule: "none" as const,
    },
    motion: {
      ...baseChoreography.motion,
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

  const resolvedChoreography = solveKineticChoreography(
    choreography,
    {
      text,
      targetDurationTicks: endTicks - startTicks,
      canvasWidth,
      canvasHeight,
      fps,
      accentColor: style.highlightColor,
      fontFamily: style.fontFamily,
      placementMode: "lower-thirds",
      behindSubjectEnabled: false,
    },
    {
      templateId: templateSnapshot.metadata.id,
      requiredCapabilities: templateSnapshot.document.requiredCapabilities,
      optionalCapabilities: templateSnapshot.document.optionalCapabilities,
    },
  );
  if (still || style.id === KINETIC_CAPTION_PRESETS[0].id) {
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
    kineticOverrides: (existingGroup?.kineticOverrides ?? {}) as Record<string, BeatOverrideDelta>,
  };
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
  return {
    track: {
      ...sourceTrack,
      cues,
      kineticGroups: [...retainedGroups, group],
      directorDecisions,
    },
    group,
    cueIds: group.cueIds,
    text,
    startTicks,
    endTicks,
    templateSnapshot,
  };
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
): { track: CaptionTrack; clips: TextClip[] } {
  let track = sourceTrack;
  const projections = clips.map((clip) => {
    if (!clip.captionCueId) return clip;
    const run = createKineticCaptionRun(
      track, [clip.captionCueId], style, canvasWidth, canvasHeight, fps,
    );
    track = run.track;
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
