import { describe, expect, test } from "vitest";
import {
  TEXT_EFFECT_CATEGORIES,
  TEXT_EFFECT_CATEGORY_OPTIONS,
} from "./textEffectCategories";

describe("text effect category ownership", () => {
  test("keeps captions out of the Text Effect catalog", () => {
    expect(TEXT_EFFECT_CATEGORIES).not.toContain("caption");
    const optionIds: readonly string[] = TEXT_EFFECT_CATEGORY_OPTIONS.map((option) => option.id);
    expect(optionIds).not.toContain("caption");
  });
});
