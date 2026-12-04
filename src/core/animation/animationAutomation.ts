import type {
  ClipMotionConfig,
  MotionBehaviorCategory,
  MotionSubCategory,
} from "@/types/motion";

export type AnimationAutomationTone = "subtle" | "balanced" | "expressive";

export interface AutomationPresetCandidate {
  id: string;
  name: string;
  phase: MotionBehaviorCategory;
  subCategory?: MotionSubCategory;
  tags?: readonly string[];
  defaultDuration?: number;
  minDuration?: number;
  maxDuration?: number;
}

export interface AutomaticMotionSelection {
  motion: ClipMotionConfig;
  presetIds: Partial<Record<MotionBehaviorCategory, string>>;
}

export interface AutomaticMotionOptions {
  tone?: AnimationAutomationTone;
  phases?: readonly MotionBehaviorCategory[];
}

const PHASES: readonly MotionBehaviorCategory[] = ["in", "out", "loop"];

function toneSubCategories(tone: AnimationAutomationTone): readonly MotionSubCategory[] {
  if (tone === "subtle") return ["Basic", "Motion", "3D", "Glitch"];
  if (tone === "expressive") return ["Glitch", "3D", "Motion", "Basic"];
  return ["Motion", "Basic", "3D", "Glitch"];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizedTags(candidate: AutomationPresetCandidate): Set<string> {
  return new Set((candidate.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean));
}

function tagOverlap(left: Set<string>, right: Set<string>): number {
  let overlap = 0;
  for (const tag of left) {
    if (right.has(tag)) overlap += 1;
  }
  return overlap;
}

function chooseCandidate(
  candidates: readonly AutomationPresetCandidate[],
  tone: AnimationAutomationTone,
  anchor: AutomationPresetCandidate | undefined,
  usedIds: ReadonlySet<string>,
): AutomationPresetCandidate | undefined {
  const anchorTags = anchor ? normalizedTags(anchor) : new Set<string>();
  const preferredSubCategories = toneSubCategories(tone);

  return candidates
    .filter((candidate) => !usedIds.has(candidate.id))
    .map((candidate) => {
      const subCategoryScore = candidate.subCategory
        ? Math.max(0, preferredSubCategories.length - preferredSubCategories.indexOf(candidate.subCategory))
        : 0;
      const overlapScore = anchor ? tagOverlap(anchorTags, normalizedTags(candidate)) * 10 : 0;
      return { candidate, score: overlapScore + subCategoryScore };
    })
    .sort((left, right) =>
      right.score - left.score ||
      left.candidate.name.localeCompare(right.candidate.name) ||
      left.candidate.id.localeCompare(right.candidate.id),
    )[0]?.candidate;
}

function durationFor(candidate: AutomationPresetCandidate, tone: AnimationAutomationTone): number {
  const preferred = candidate.defaultDuration ?? (candidate.phase === "loop" ? 1.2 : 0.6);
  const multiplier = tone === "subtle" ? 1.15 : tone === "expressive" ? 0.85 : 1;
  const min = candidate.minDuration ?? 0.1;
  const max = candidate.maxDuration ?? 5;
  return Number(clamp(preferred * multiplier, min, max).toFixed(3));
}

/**
 * Selects a stable, compatible motion set from whatever catalog phases are
 * available. The function is intentionally pure so the editor, Studio, and
 * future generation scripts can share the same duplicate-avoidance contract.
 */
export function selectAutomaticMotion(
  candidates: readonly AutomationPresetCandidate[],
  options: AutomaticMotionOptions = {},
): AutomaticMotionSelection {
  const tone = options.tone ?? "balanced";
  const phases = options.phases ?? PHASES;
  const byPhase = new Map<MotionBehaviorCategory, AutomationPresetCandidate[]>();

  for (const candidate of candidates) {
    if (!phases.includes(candidate.phase)) continue;
    const phaseCandidates = byPhase.get(candidate.phase) ?? [];
    if (!phaseCandidates.some((existing) => existing.id === candidate.id)) {
      phaseCandidates.push(candidate);
      byPhase.set(candidate.phase, phaseCandidates);
    }
  }

  const usedIds = new Set<string>();
  const presetIds: Partial<Record<MotionBehaviorCategory, string>> = {};
  const selected: Partial<Record<MotionBehaviorCategory, AutomationPresetCandidate>> = {};

  for (const phase of phases) {
    const candidate = chooseCandidate(
      byPhase.get(phase) ?? [],
      tone,
      selected.in,
      usedIds,
    );
    if (!candidate) continue;
    selected[phase] = candidate;
    presetIds[phase] = candidate.id;
    usedIds.add(candidate.id);
  }

  const motion: ClipMotionConfig = {};
  const inPreset = selected.in;
  const outPreset = selected.out;
  const loopPreset = selected.loop;
  if (inPreset) {
    motion.inPreset = inPreset.id;
    motion.inDuration = durationFor(inPreset, tone);
  }
  if (outPreset) {
    motion.outPreset = outPreset.id;
    motion.outDuration = durationFor(outPreset, tone);
  }
  if (loopPreset) {
    motion.loopPreset = loopPreset.id;
    motion.loopSpeed = tone === "subtle" ? 0.8 : tone === "expressive" ? 1.25 : 1;
    motion.loopIntensity = tone === "subtle" ? 0.7 : tone === "expressive" ? 1.25 : 1;
  }

  return { motion, presetIds };
}
