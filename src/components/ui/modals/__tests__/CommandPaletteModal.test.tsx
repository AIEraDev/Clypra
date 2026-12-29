import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/i18n";
import { CommandPaletteModal } from "../CommandPaletteModal";
import { useUIStore } from "@/store/uiStore";

describe("CommandPaletteModal", () => {
  it("filters commands and executes selected action via keyboard", () => {
    const onClose = vi.fn();
    const toggleSettingsSpy = vi.spyOn(useUIStore.getState(), "toggleSettingsModal");

    render(
      <I18nProvider>
        <CommandPaletteModal isOpen={true} onClose={onClose} />
      </I18nProvider>,
    );

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "settings" } });
    expect(screen.getByText("Open Settings")).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(toggleSettingsSpy).toHaveBeenCalledTimes(1);
    toggleSettingsSpy.mockRestore();
  });

  it("closes on Escape and shows empty state when no command matches", () => {
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <CommandPaletteModal isOpen={true} onClose={onClose} />
      </I18nProvider>,
    );

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "zzzz-nonexistent" } });
    expect(screen.getByText("No matching commands")).toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
