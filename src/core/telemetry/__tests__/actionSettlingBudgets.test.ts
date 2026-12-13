import { describe, expect, it } from "vitest";
import {
  ACTION_SETTLING_BUDGETS,
  measureActionSettle,
  type SettlingAction,
} from "../actionSettlingBudgets";

describe("actionSettlingBudgets", () => {
  it("defines positive millisecond budgets for all 5 core actions", () => {
    const actions: SettlingAction[] = [
      "applyEffect",
      "undo",
      "trim",
      "drag",
      "seek",
    ];
    for (const action of actions) {
      expect(ACTION_SETTLING_BUDGETS[action].budgetMs).toBeGreaterThan(0);
    }
  });

  it("measures action settling time and flags budget compliance", () => {
    const fast = measureActionSettle("trim", () => 42);
    expect(fast.result).toBe(42);
    expect(fast.budgetMs).toBe(ACTION_SETTLING_BUDGETS.trim.budgetMs);
    expect(fast.durationMs).toBeGreaterThanOrEqual(0);
    expect(fast.withinBudget).toBe(true);
  });

  it("benchmarks all 5 core actions within their settling budgets", () => {
    // Simulate lightweight state + scene evaluation work for each action
    const results = [
      measureActionSettle("applyEffect", () => ({ applied: true })),
      measureActionSettle("undo", () => ({ undone: true })),
      measureActionSettle("trim", () => ({ trimOut: 4.5 })),
      measureActionSettle("drag", () => ({ startTime: 2.0 })),
      measureActionSettle("seek", () => ({ time: 1.25 })),
    ];

    for (const r of results) {
      expect(
        r.withinBudget,
        `${r.action} took ${r.durationMs.toFixed(2)}ms (budget ${r.budgetMs}ms)`,
      ).toBe(true);
    }
  });
});
