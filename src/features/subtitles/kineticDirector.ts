import type { CaptionCue } from "@/types/captions";

export type DirectorIntensity = "subtle" | "balanced" | "heavy";
export const KINETIC_DIRECTOR_VERSION = "0.1.0";
export const KINETIC_DIRECTOR_SCORE_FLOOR = 0.5;
export const KINETIC_DIRECTOR_WEIGHTS = {
  hook: 0.2,
  pause: 0.14,
  pace: 0.14,
  number: 0.09,
  question: 0.09,
  imperative: 0.09,
  shortPunchy: 0.08,
  contrast: 0.07,
} as const;
const BUDGET_FRACTION: Record<DirectorIntensity, number> = {
  subtle: 0.08,
  balanced: 0.16,
  heavy: 0.28,
};
const TICKS_PER_SECOND = 1_000_000;

export interface DirectorProposal {
  id: string;
  cueIds: string[];
  startTicks: number;
  endTicks: number;
  text: string;
  score: number;
  rank: number;
  hero: boolean;
  reasonCodes: string[];
}

export interface DirectorResult {
  proposals: DirectorProposal[];
  selectedRangeRuntimeSeconds: number;
  budgetSeconds: number;
  selectedSeconds: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function hasImperative(text: string): boolean {
  return /^(?:please\s+)?(?:add|allow|ask|begin|bring|call|check|choose|click|come|consider|create|find|follow|give|go|keep|let|look|make|move|open|pick|put|remember|remove|save|select|show|start|stop|take|try|use|watch|write)\b/i.test(text.trim());
}

function hasContrast(text: string): boolean {
  return /\b(?:but|however|instead|rather|yet|although|while|whereas|not|except)\b/i.test(text);
}

function scoreCandidate(
  cues: CaptionCue[],
  previous: CaptionCue | undefined,
  next: CaptionCue | undefined,
  rangeStartTicks: number,
  speakerMedianWordDurationTicks?: number,
): { score: number; reasons: string[] } {
  const startTicks = cues[0].startTicks;
  const endTicks = cues[cues.length - 1].endTicks;
  const text = cues.map((cue) => cue.text.trim()).join(" ");
  const relativeStartSeconds = Math.max(0, (startTicks - rangeStartTicks) / TICKS_PER_SECOND);
  const hook = Math.max(0, 1 - relativeStartSeconds / 4);
  const pauseBefore = previous ? startTicks - previous.endTicks >= 400_000 : false;
  const pauseAfter = next ? next.startTicks - endTicks >= 400_000 : false;
  const wordCount = text.split(/\s+/u).filter(Boolean).length;
  const durationTicks = Math.max(1, endTicks - startTicks);
  const medianWordDurationTicks = durationTicks / Math.max(1, wordCount);
  const pace = speakerMedianWordDurationTicks !== undefined && medianWordDurationTicks >= speakerMedianWordDurationTicks * 1.25;
  const durationSeconds = durationTicks / TICKS_PER_SECOND;
  const values: Array<readonly [number, number]> = [
    [KINETIC_DIRECTOR_WEIGHTS.hook, hook],
    [KINETIC_DIRECTOR_WEIGHTS.pause, pauseBefore || pauseAfter ? 1 : 0],
    ...(speakerMedianWordDurationTicks !== undefined
      ? [[KINETIC_DIRECTOR_WEIGHTS.pace, pace ? 1 : 0] as const]
      : []),
    [KINETIC_DIRECTOR_WEIGHTS.number, /\b\d+(?:[.,]\d+)*\b/u.test(text) ? 1 : 0],
    [KINETIC_DIRECTOR_WEIGHTS.question, /[?？]\s*$/u.test(text) ? 1 : 0],
    [KINETIC_DIRECTOR_WEIGHTS.imperative, hasImperative(text) ? 1 : 0],
    [KINETIC_DIRECTOR_WEIGHTS.shortPunchy, wordCount >= 1 && wordCount <= 5 && durationSeconds <= 2.5 ? 1 : 0],
    [KINETIC_DIRECTOR_WEIGHTS.contrast, hasContrast(text) ? 1 : 0],
  ] as const;
  const observedWeight = values.reduce((sum, [weight]) => sum + weight, 0);
  const score = Math.round((values.reduce((sum, [weight, value]) => sum + weight * value, 0) / observedWeight) * 1000) / 1000;
  const reasons: string[] = [];
  if (hook > 0) reasons.push("HOOK_DECAY");
  if (pauseBefore) reasons.push("PAUSE_BEFORE");
  if (pauseAfter) reasons.push("PAUSE_AFTER");
  if (pace) reasons.push("PACE_SLOWER_THAN_BASELINE");
  if (/\b\d+(?:[.,]\d+)*\b/u.test(text)) reasons.push("NUMBER");
  if (/[?？]\s*$/u.test(text)) reasons.push("QUESTION");
  if (hasImperative(text)) reasons.push("IMPERATIVE");
  if (wordCount >= 1 && wordCount <= 5 && durationSeconds <= 2.5) reasons.push("SHORT_PUNCHY");
  if (hasContrast(text)) reasons.push("CONTRAST_WORD");
  return { score, reasons };
}

/** Deterministic v0 rank selection. Runtime budget is based on the selected clip range. */
export function runKineticDirector(
  sourceCues: CaptionCue[],
  range: { startTicks: number; endTicks: number },
  intensity: DirectorIntensity = "balanced",
  speakerMedianWordDurationTicks?: number,
): DirectorResult {
  const cues = [...sourceCues]
    .filter((cue) => cue.endTicks > range.startTicks && cue.startTicks < range.endTicks)
    .sort((a, b) => a.startTicks - b.startTicks || a.endTicks - b.endTicks || a.id.localeCompare(b.id));
  const candidates = new Map<string, DirectorProposal>();

  for (let start = 0; start < cues.length; start += 1) {
    const run: CaptionCue[] = [];
    for (let end = start; end < cues.length; end += 1) {
      const cue = cues[end];
      if (run.length > 0 && cue.startTicks - run[run.length - 1].endTicks > 600_000) break;
      run.push(cue);
      const durationTicks = run[run.length - 1].endTicks - run[0].startTicks;
      if (durationTicks > 5_000_000) break;
      if (durationTicks < 1_200_000 || run.some((item) => item.endTicks <= item.startTicks)) continue;
      const previous = cues[start - 1];
      const next = cues[end + 1];
      const scored = scoreCandidate(run, previous, next, range.startTicks, speakerMedianWordDurationTicks);
      if (scored.score < KINETIC_DIRECTOR_SCORE_FLOOR) continue;
      const cueIds = run.map((item) => item.id);
      const id = `director-${cueIds.join("-")}`;
      candidates.set(id, {
        id,
        cueIds,
        startTicks: run[0].startTicks,
        endTicks: run[run.length - 1].endTicks,
        text: run.map((item) => item.text.trim()).join(" "),
        score: scored.score,
        rank: 0,
        hero: false,
        reasonCodes: scored.reasons,
      });
    }
  }

  const ranked = [...candidates.values()].sort((a, b) =>
    b.score - a.score || a.startTicks - b.startTicks || a.endTicks - b.endTicks || a.cueIds.join("|").localeCompare(b.cueIds.join("|")),
  );
  const selectedRangeRuntimeSeconds = Math.max(0, range.endTicks - range.startTicks) / TICKS_PER_SECOND;
  const budgetSeconds = selectedRangeRuntimeSeconds * BUDGET_FRACTION[intensity];
  const selected: DirectorProposal[] = [];
  let selectedSeconds = 0;
  for (const candidate of ranked) {
    const runtime = (candidate.endTicks - candidate.startTicks) / TICKS_PER_SECOND;
    const hasConflict = selected.some((item) =>
      candidate.startTicks < item.endTicks + 4_000_000 && item.startTicks < candidate.endTicks + 4_000_000,
    );
    if (hasConflict || selectedSeconds + runtime > budgetSeconds + 1e-9) continue;
    selectedSeconds += runtime;
    selected.push({ ...candidate, rank: selected.length + 1 });
  }
  const heroTopK = Math.max(1, Math.floor(selectedRangeRuntimeSeconds / 60));
  const proposals = selected.map((proposal, index) => ({ ...proposal, hero: index < heroTopK }));
  return { proposals, selectedRangeRuntimeSeconds, budgetSeconds, selectedSeconds };
}

export function scoreDirectorExample(features: {
  hook: number; pause?: boolean; pace?: boolean; number?: boolean;
  question?: boolean; imperative?: boolean; shortPunchy?: boolean; contrast?: boolean;
}): number {
  const numerator = KINETIC_DIRECTOR_WEIGHTS.hook * features.hook
    + KINETIC_DIRECTOR_WEIGHTS.pause * Number(Boolean(features.pause))
    + KINETIC_DIRECTOR_WEIGHTS.pace * Number(Boolean(features.pace))
    + KINETIC_DIRECTOR_WEIGHTS.number * Number(Boolean(features.number))
    + KINETIC_DIRECTOR_WEIGHTS.question * Number(Boolean(features.question))
    + KINETIC_DIRECTOR_WEIGHTS.imperative * Number(Boolean(features.imperative))
    + KINETIC_DIRECTOR_WEIGHTS.shortPunchy * Number(Boolean(features.shortPunchy))
    + KINETIC_DIRECTOR_WEIGHTS.contrast * Number(Boolean(features.contrast));
  return Math.round((numerator / 0.9) * 1000) / 1000;
}
