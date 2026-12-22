import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CustomSelect } from "../CustomSelect";

describe("CustomSelect", () => {
  const options = [
    { value: "24", label: "24 fps" },
    { value: "30", label: "30 fps" },
    { value: "60", label: "60 fps" },
    { value: "120", label: "120 fps", disabled: true },
  ];

  it("renders selected option label and selects a new option on click", () => {
    const onChange = vi.fn();
    render(
      <CustomSelect
        aria-label="Frame Rate"
        value="30"
        options={options}
        onChange={onChange}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Frame Rate" });
    expect(trigger).toHaveTextContent("30 fps");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("option", { name: "60 fps" }));
    expect(onChange).toHaveBeenCalledWith("60");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("supports keyboard navigation (ArrowDown, Enter, Escape) and skips disabled options", () => {
    const onChange = vi.fn();
    render(
      <CustomSelect
        aria-label="Frame Rate"
        value="30"
        options={options}
        onChange={onChange}
      />,
    );

    const trigger = screen.getByRole("combobox", { name: "Frame Rate" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    // Move from 30 -> 60 -> (skips disabled 120) -> wraps to 24
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("24");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    // Open and dismiss with Escape
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("renders grouped options with group headers", () => {
    const onChange = vi.fn();
    render(
      <CustomSelect
        aria-label="Font"
        value="Inter"
        onChange={onChange}
        groups={[
          { label: "System", options: [{ value: "Arial", label: "Arial" }] },
          { label: "Web", options: [{ value: "Inter", label: "Inter" }] },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Font" }));
    expect(screen.getByText("System")).toBeInTheDocument();
    expect(screen.getByText("Web")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Arial" }));
    expect(onChange).toHaveBeenCalledWith("Arial");
  });
});
