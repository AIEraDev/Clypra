import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { KeyboardShortcutsModal } from "../KeyboardShortcutsModal";
import { useShortcutStore } from "@/store/shortcutStore";

describe("KeyboardShortcutsModal", () => {
  const mockOnClose = vi.fn();
  const mockOnCustomize = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    useShortcutStore.getState().resetAll();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <KeyboardShortcutsModal
        isOpen={false}
        onClose={mockOnClose}
        onCustomize={mockOnCustomize}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders categories and shortcuts when open", () => {
    render(
      <KeyboardShortcutsModal
        isOpen={true}
        onClose={mockOnClose}
        onCustomize={mockOnCustomize}
      />,
    );

    expect(screen.getByRole("dialog")).toBeDefined();
    expect(screen.getByText("Keyboard Shortcuts")).toBeDefined();
    expect(screen.getByText("Timeline Navigation")).toBeDefined();
    expect(screen.getByText("Editing Tools")).toBeDefined();
    expect(screen.getByText("Export & Render")).toBeDefined();
    expect(screen.getByText("Play / Pause")).toBeDefined();
    expect(screen.getByText("Split at Playhead")).toBeDefined();
    expect(screen.getByText("Quick Export Timeline")).toBeDefined();
  });

  it("filters shortcuts by search query and category tabs", () => {
    render(
      <KeyboardShortcutsModal
        isOpen={true}
        onClose={mockOnClose}
        onCustomize={mockOnCustomize}
      />,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Editing" }));
    expect(screen.getByText("Editing Tools")).toBeDefined();
    expect(screen.queryByText("Timeline Navigation")).toBeNull();
    expect(screen.queryByText("Export & Render")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "All" }));
    const searchInput = screen.getByPlaceholderText(/Search action or key/i);
    fireEvent.change(searchInput, { target: { value: "Split Selected" } });

    expect(screen.getByText("Split Selected at Playhead")).toBeDefined();
    expect(screen.queryByText("Play / Pause")).toBeNull();
  });

  it("reflects custom keybindings from shortcutStore", () => {
    useShortcutStore
      .getState()
      .setShortcut("split-at-playhead", { key: "b", ctrl: false });

    render(
      <KeyboardShortcutsModal
        isOpen={true}
        onClose={mockOnClose}
        onCustomize={mockOnCustomize}
      />,
    );

    const row = screen.getByText("Split at Playhead").closest("li");
    expect(row?.textContent).toContain("B");
  });

  it("calls onClose on Escape and onCustomize when clicking Customize Keybindings", () => {
    render(
      <KeyboardShortcutsModal
        isOpen={true}
        onClose={mockOnClose}
        onCustomize={mockOnCustomize}
      />,
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(mockOnClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Customize Keybindings"));
    expect(mockOnCustomize).toHaveBeenCalledTimes(1);
  });
});
