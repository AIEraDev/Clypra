/**
 * ContextMenu keyboard navigation tests (Vitest/jsdom).
 *
 * jsdom + createPortal limitation: both the main ContextMenu and its SubMenu
 * render via createPortal into document.body. React 19's act() flushes state
 * updates but portal unmounts from nested portals are not reliably synchronous
 * in jsdom. Tests that assert submenu portal removal use aria-expanded on the
 * trigger (which IS inside the main React tree and updates synchronously) rather
 * than queryByTestId on the portal itself.
 *
 * Full real-browser keyboard coverage is in tests/e2e/context-menu-submenus.spec.ts.
 */
import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { ContextMenu } from "../ContextMenu";
import type { ContextMenuItem } from "../ContextMenu";

const noop = () => {};

function makeItems(onCut = noop, onCopy = noop): ContextMenuItem[] {
  return [
    { id: "cut", label: "Cut", onClick: onCut },
    { id: "copy", label: "Copy", onClick: onCopy },
    { id: "paste", label: "Paste", disabled: true, onClick: noop },
    {
      id: "speed",
      label: "Speed",
      testId: "submenu-trigger-speed",
      onClick: noop,
      subItems: [
        { id: "half", label: "0.5x", onClick: noop },
        { id: "normal", label: "1x", onClick: noop },
        { id: "double", label: "2x", onClick: noop },
      ],
    },
    { id: "delete", label: "Delete", danger: true, onClick: noop },
  ];
}

describe("ContextMenu keyboard navigation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("ArrowDown moves focus to the next enabled item", () => {
    render(
      <ContextMenu
        items={makeItems()}
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    const menu = screen.getByTestId("context-menu");
    screen.getByRole("menuitem", { name: "Cut" }).focus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Copy" }),
    );
  });

  it("ArrowUp wraps from first item to last enabled item", () => {
    render(
      <ContextMenu
        items={makeItems()}
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    const menu = screen.getByTestId("context-menu");
    screen.getByRole("menuitem", { name: "Cut" }).focus();
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(
      screen.getByRole("menuitem", { name: "Delete" }),
    );
  });

  it("ArrowRight on a submenu trigger sets aria-expanded=true", async () => {
    render(
      <ContextMenu
        items={makeItems()}
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    const menu = screen.getByTestId("context-menu");
    const trigger = screen.getByTestId("submenu-trigger-speed");
    trigger.focus();

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(menu, { key: "ArrowRight" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });

  it("ArrowLeft (window) collapses the open submenu trigger", async () => {
    render(
      <ContextMenu
        items={makeItems()}
        position={{ x: 100, y: 100 }}
        onClose={vi.fn()}
      />,
    );
    const trigger = screen.getByTestId("submenu-trigger-speed");

    // Open via mouseEnter
    act(() => {
      fireEvent.mouseEnter(trigger);
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    // ArrowLeft via window listener collapses it
    act(() => {
      fireEvent.keyDown(window, { key: "ArrowLeft" });
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("Escape (window): first press collapses submenu, second press calls onClose", () => {
    const onClose = vi.fn();
    render(
      <ContextMenu
        items={makeItems()}
        position={{ x: 100, y: 100 }}
        onClose={onClose}
      />,
    );
    const trigger = screen.getByTestId("submenu-trigger-speed");

    act(() => {
      fireEvent.mouseEnter(trigger);
    });
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    // First Escape: collapses submenu (aria-expanded=false), onClose NOT called
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(onClose).not.toHaveBeenCalled();

    // Second Escape: no submenu open → onClose called
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking an item activates it and closes the menu", () => {
    const onCut = vi.fn();
    const onClose = vi.fn();
    render(
      <ContextMenu
        items={makeItems(onCut)}
        position={{ x: 100, y: 100 }}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Cut" }));
    expect(onCut).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("Tab closes the menu", () => {
    const onClose = vi.fn();
    render(
      <ContextMenu
        items={makeItems()}
        position={{ x: 100, y: 100 }}
        onClose={onClose}
      />,
    );
    fireEvent.keyDown(screen.getByTestId("context-menu"), { key: "Tab" });
    expect(onClose).toHaveBeenCalled();
  });

  it("outside click closes the menu", () => {
    const onClose = vi.fn();
    render(
      <ContextMenu
        items={makeItems()}
        position={{ x: 100, y: 100 }}
        onClose={onClose}
      />,
    );
    fireEvent.click(document.body);
    expect(onClose).toHaveBeenCalled();
  });
});
