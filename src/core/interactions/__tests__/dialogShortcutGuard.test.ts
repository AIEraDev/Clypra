import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUIStore } from "@/store/uiStore";
import {
  _resetNativeDialogDepthForTests,
  isDialogBlockingEditorShortcuts,
  isNativeDialogOrUnfocused,
  withNativeDialogGuard,
} from "../dialogShortcutGuard";

describe("dialogShortcutGuard", () => {
  beforeEach(() => {
    _resetNativeDialogDepthForTests();
    useUIStore.setState({
      showExportModal: false,
      showNewProjectModal: false,
      showSettingsModal: false,
      showTransferModal: false,
      pasteAttributesDialogOpen: false,
    });
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });

  afterEach(() => {
    _resetNativeDialogDepthForTests();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("allows editor shortcuts when window is focused and no modal is open", () => {
    expect(isNativeDialogOrUnfocused()).toBe(false);
    expect(isDialogBlockingEditorShortcuts()).toBe(false);
  });

  it("blocks shortcuts when document does not have focus (e.g. native macOS Save dialog)", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    expect(isNativeDialogOrUnfocused()).toBe(true);
    expect(isDialogBlockingEditorShortcuts()).toBe(true);
  });

  it("blocks shortcuts for the lifetime of withNativeDialogGuard even if it rejects", async () => {
    let blockedInside = false;
    await expect(
      withNativeDialogGuard(async () => {
        blockedInside = isDialogBlockingEditorShortcuts();
        throw new Error("cancelled");
      }),
    ).rejects.toThrow("cancelled");

    expect(blockedInside).toBe(true);
    expect(isNativeDialogOrUnfocused()).toBe(false);
    expect(isDialogBlockingEditorShortcuts()).toBe(false);
  });

  it("blocks shortcuts when any built-in uiStore modal is open", () => {
    for (const key of [
      "showExportModal",
      "showNewProjectModal",
      "showSettingsModal",
      "showTransferModal",
      "pasteAttributesDialogOpen",
    ] as const) {
      useUIStore.setState({ [key]: true });
      expect(isDialogBlockingEditorShortcuts()).toBe(true);
      useUIStore.setState({ [key]: false });
    }
    expect(isDialogBlockingEditorShortcuts()).toBe(false);
  });

  it("blocks shortcuts when an aria-modal dialog is mounted in the DOM", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    document.body.appendChild(dialog);

    expect(isDialogBlockingEditorShortcuts()).toBe(true);
  });
});
