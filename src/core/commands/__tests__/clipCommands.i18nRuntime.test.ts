/**
 * Runtime i18next resolution test — required by scope fixup check 2.
 * Renders every clip and timeline command label through the REAL i18next instance
 * initialized with the production config (keySeparator, resources, etc.) and
 * asserts each label resolves to a non-English translation in ja and de.
 *
 * Labels containing "." (e.g. "Relink Media...") are highlighted because
 * i18next's default keySeparator="." splits them as nested keys and would
 * silently fall back to the English key string in every locale.
 */
import { describe, expect, it, beforeAll } from "vitest";
import i18n from "@/i18n/i18nInstance";
import { clipCommands } from "@/core/commands/clipCommands";
import { timelineCommands } from "@/core/commands/timelineCommands";

const ALL_LABELS = [
  ...clipCommands.map((c) => c.label),
  ...timelineCommands.map((c) => c.label),
];

const DOTTED_LABELS = ALL_LABELS.filter((l) => l.includes("."));

beforeAll(async () => {
  // Ensure i18next is fully initialised before assertions
  if (!i18n.isInitialized) await new Promise<void>((r) => i18n.on("initialized", r));
});

describe("command labels resolve through real i18next in ja", () => {
  it("resolves every label to a non-empty string in ja", async () => {
    await i18n.changeLanguage("ja");
    for (const label of ALL_LABELS) {
      const result = i18n.t(label);
      expect(result, `ja: "${label}" resolved to empty`).toBeTruthy();
    }
  });

  it("resolves every label to a different string than English in ja", async () => {
    await i18n.changeLanguage("en");
    const enMap: Record<string, string> = {};
    for (const label of ALL_LABELS) enMap[label] = i18n.t(label);

    await i18n.changeLanguage("ja");
    const failed: string[] = [];
    for (const label of ALL_LABELS) {
      const ja = i18n.t(label);
      if (ja === enMap[label]) failed.push(`"${label}" → ja same as en: "${ja}"`);
    }
    if (failed.length > 0) {
      console.warn("[i18n fixup] Labels not differing from English in ja:\n" + failed.join("\n"));
    }
    expect(failed, "Some labels did not resolve to Japanese:\n" + failed.join("\n")).toHaveLength(0);
  });
});

describe("command labels resolve through real i18next in de", () => {
  it("resolves every label to a different string than English in de", async () => {
    await i18n.changeLanguage("en");
    const enMap: Record<string, string> = {};
    for (const label of ALL_LABELS) enMap[label] = i18n.t(label);

    await i18n.changeLanguage("de");
    const failed: string[] = [];
    for (const label of ALL_LABELS) {
      const de = i18n.t(label);
      if (de === enMap[label]) failed.push(`"${label}" → de same as en: "${de}"`);
    }
    if (failed.length > 0) {
      console.warn("[i18n fixup] Labels not differing from English in de:\n" + failed.join("\n"));
    }
    expect(failed, "Some labels did not resolve to German:\n" + failed.join("\n")).toHaveLength(0);
  });
});

describe("dotted label keys (labels containing '.')", () => {
  it("identifies all dotted labels", () => {
    console.info("[i18n fixup] Labels containing '.':", DOTTED_LABELS);
  });

  it("resolves dotted labels correctly despite i18next keySeparator", async () => {
    // With default keySeparator='.', i18next splits "Relink Media..." into
    // ["Relink Media", "", "", ""] and fails to find the key, falling back to
    // the English key string. This test will FAIL if keySeparator is not set
    // to false in the i18next config — that is intentional and must be fixed.
    await i18n.changeLanguage("ja");
    const failed: string[] = [];
    for (const label of DOTTED_LABELS) {
      const result = i18n.t(label);
      if (result === label) {
        failed.push(`"${label}" resolved to itself (key fallback) in ja`);
      }
    }
    expect(
      failed,
      "Dotted labels resolved to their English key string — fix keySeparator: false in i18nInstance.ts:\n" +
        failed.join("\n"),
    ).toHaveLength(0);
  });
});
