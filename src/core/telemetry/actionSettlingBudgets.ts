export type SettlingAction =
  | "applyEffect"
  | "undo"
  | "trim"
  | "drag"
  | "seek";

export interface ActionBudget {
  action: SettlingAction;
  /** Maximum allowed settle time in milliseconds. */
  budgetMs: number;
  description: string;
}

/**
 * Release 1 action settling budgets (UI state + scene evaluation).
 * Interactive pointer actions (trim, drag) target <= 8ms (half a 60fps frame).
 * Command-pattern mutations (applyEffect, undo) target <= 16ms (1 frame).
 * Seek dispatch + scene evaluation targets <= 33ms (2 frames).
 */
export const ACTION_SETTLING_BUDGETS: Record<SettlingAction, ActionBudget> = {
  applyEffect: {
    action: "applyEffect",
    budgetMs: 16,
    description: "Apply effect command + timeline scene evaluation",
  },
  undo: {
    action: "undo",
    budgetMs: 16,
    description: "Undo last command + timeline scene evaluation",
  },
  trim: {
    action: "trim",
    budgetMs: 8,
    description: "Trim clip edge + timeline scene evaluation",
  },
  drag: {
    action: "drag",
    budgetMs: 8,
    description: "Drag clip position + timeline scene evaluation",
  },
  seek: {
    action: "seek",
    budgetMs: 33,
    description: "Seek playhead + timeline scene evaluation",
  },
};

export interface ActionSettleMeasurement<T> {
  action: SettlingAction;
  durationMs: number;
  budgetMs: number;
  withinBudget: boolean;
  result: T;
}

/**
 * Measure the synchronous settling time of an editor action against its budget.
 */
export function measureActionSettle<T>(
  action: SettlingAction,
  fn: () => T,
): ActionSettleMeasurement<T> {
  const budgetMs = ACTION_SETTLING_BUDGETS[action].budgetMs;
  const start = performance.now();
  const result = fn();
  const durationMs = performance.now() - start;
  return {
    action,
    durationMs,
    budgetMs,
    withinBudget: durationMs <= budgetMs,
    result,
  };
}
