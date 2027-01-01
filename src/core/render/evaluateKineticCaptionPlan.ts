import { evaluatePlanAt, type EvaluatedBeatState, type ResolvedChoreographyPlan } from "@clypra-studio/engine";

const beatIndexes = new WeakMap<ResolvedChoreographyPlan, Map<string, ResolvedChoreographyPlan["beats"][number]>>();

/**
 * Highlight rasters each contain the entire page. During a word or page
 * transition, drawing both rasters doubles the glyphs. Choose the most recent
 * highlight state while leaving ordinary kinetic reveal beats untouched.
 * This also repairs overlap in plans already stored in projects.
 */
export function evaluateKineticCaptionPlanAt(
  plan: ResolvedChoreographyPlan, ticks: number, fps: number,
): EvaluatedBeatState[] {
  const states = evaluatePlanAt(plan, ticks, fps);
  if (states.length < 2 && !states[0]?.rasterKey?.startsWith("wh_")) return states;
  let index = beatIndexes.get(plan);
  if (!index) {
    index = new Map(plan.beats.map((beat) => [beat.beatId, beat]));
    beatIndexes.set(plan, index);
  }
  const pageKey = (id: string) => id.startsWith("highlight:")
    ? "standalone"
    : id.replace(/:draw:\d+$/u, "").replace(/:highlight:\d+$/u, "");
  const latestByPage = new Map<string, EvaluatedBeatState>();
  for (const state of states) {
    if (!state.rasterKey.startsWith("wh_")) continue;
    const key = pageKey(state.beatId);
    const previous = latestByPage.get(key);
    const a = previous && index.get(previous.beatId);
    const b = index.get(state.beatId);
    if (!previous || (b && (!a || b.startTicks > a.startTicks ||
      (b.startTicks === a.startTicks && b.ordinal > a.ordinal)))) latestByPage.set(key, state);
  }
  return states.flatMap((state) => {
    if (!state.rasterKey.startsWith("wh_")) return [state];
    if (state !== latestByPage.get(pageKey(state.beatId))) return [];
    // Word-highlight changes are page replacements. Keep the page visible
    // at the boundary instead of fading the replacement over an old page.
    const isWordChange = state.beatId.startsWith("highlight:") || state.beatId.includes(":highlight:");
    return [{ ...state, ...(isWordChange ? { opacity: 1 } : {}) }];
  });
}
