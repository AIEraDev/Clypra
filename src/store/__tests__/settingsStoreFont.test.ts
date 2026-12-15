import { describe, it, expect, beforeEach } from "vitest";
import { useSettingsStore, applyFontFamily, type FontFamily } from "../settingsStore";

describe("SettingsStore Font Family Application", () => {
  beforeEach(() => {
    useSettingsStore.setState({ fontFamily: "google-sans-flex" });
  });

  it("locks fontFamily state to google-sans-flex", () => {
    useSettingsStore.getState().setFontFamily("inter" as unknown as FontFamily);
    expect(useSettingsStore.getState().fontFamily).toBe("google-sans-flex");
  });

  it("applies Google Sans Flex to document root and body when applyFontFamily is invoked", () => {
    applyFontFamily("google-sans-flex");
    const rootFont = document.documentElement.style.getPropertyValue("--font-sans");
    expect(rootFont).toContain("Google Sans Flex");
    expect(document.body.style.fontFamily).toContain("Google Sans Flex");
  });

  it("falls back to Google Sans Flex even if a legacy font key is passed", () => {
    applyFontFamily("montserrat" as unknown as FontFamily);
    expect(document.documentElement.style.getPropertyValue("--font-sans")).toContain(
      "Google Sans Flex",
    );
  });
});
