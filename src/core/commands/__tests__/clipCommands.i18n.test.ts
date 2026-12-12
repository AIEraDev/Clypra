/**
 * Slice 3 — i18n coverage for clip and timeline context-menu command labels.
 *
 * Every command label used in ClipContextMenu / TrackContextMenu /
 * TimelineEmptySpaceContextMenu must be a registered key in en.json and
 * must have a translation in all 9 supported locale catalogs.
 *
 * This test was written BEFORE the keys were added to the catalogs (failing
 * state) so the green run after adding them proves the keys really landed.
 */
import { describe, expect, it } from "vitest";
import { catalogs } from "@/i18n/catalogs";
import { clipCommands } from "../clipCommands";
import { timelineCommands } from "../timelineCommands";

const ALL_LOCALES = Object.keys(catalogs) as (keyof typeof catalogs)[];

describe("clip command labels are i18n keys", () => {
  it("every clip command label exists as a key in en.json", () => {
    const missing: string[] = [];
    for (const cmd of clipCommands) {
      if (!(cmd.label in catalogs.en)) {
        missing.push(`clip command "${cmd.id}" label "${cmd.label}" not in en.json`);
      }
    }
    expect(missing, missing.join("\n")).toHaveLength(0);
  });

  it("every clip command label key is translated in all 9 locales", () => {
    const missing: string[] = [];
    for (const cmd of clipCommands) {
      for (const locale of ALL_LOCALES) {
        if (!(cmd.label in catalogs[locale])) {
          missing.push(`"${cmd.label}" missing in ${locale}`);
        }
      }
    }
    expect(missing, missing.join("\n")).toHaveLength(0);
  });
});

describe("timeline command labels are i18n keys", () => {
  it("every timeline command label exists as a key in en.json", () => {
    const missing: string[] = [];
    for (const cmd of timelineCommands) {
      if (!(cmd.label in catalogs.en)) {
        missing.push(`timeline command "${cmd.id}" label "${cmd.label}" not in en.json`);
      }
    }
    expect(missing, missing.join("\n")).toHaveLength(0);
  });

  it("every timeline command label key is translated in all 9 locales", () => {
    const missing: string[] = [];
    for (const cmd of timelineCommands) {
      for (const locale of ALL_LOCALES) {
        if (!(cmd.label in catalogs[locale])) {
          missing.push(`"${cmd.label}" missing in ${locale}`);
        }
      }
    }
    expect(missing, missing.join("\n")).toHaveLength(0);
  });
});
