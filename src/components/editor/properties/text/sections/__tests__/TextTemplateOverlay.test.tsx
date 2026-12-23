import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import {
  normalizeTextTemplateArtifact,
  resolveTemplateControlValues,
} from "@clypra-studio/engine";
import { TextTemplateOverlay } from "../TextTemplateOverlay";
import { instantiateTemplate } from "@/features/text-templates/instantiateTemplate";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k }),
}));

describe("TextTemplateOverlay regression: editing text preserves template styling", () => {
  it("does not inject #ffffff primaryColor/secondaryColor or blank secondaryText on text edit", () => {
    const artifact = normalizeTextTemplateArtifact({
      id: "lower-third-clean-bar",
      label: "Clean Bar Lower Third",
      category: "lower-third",
      duration: 5,
      canvas: { width: 1920, height: 1080 },
      nodes: [
        {
          id: "panel",
          name: "Panel",
          type: "shape",
          x: 100,
          y: 850,
          width: 700,
          height: 120,
          style: { fillColor: "#0B1020" },
        },
        {
          id: "bar",
          name: "Bar",
          type: "shape",
          x: 100,
          y: 850,
          width: 12,
          height: 120,
          style: { fillColor: "#00E5FF" },
        },
        {
          id: "name",
          name: "Name",
          role: "primary",
          type: "text",
          x: 130,
          y: 860,
          width: 640,
          height: 50,
          text: "Alex Morgan",
          style: { fontFamily: "Outfit Variable", fontSize: 44, textColor: "#FFFFFF" },
        },
        {
          id: "role",
          name: "Role",
          role: "secondary",
          type: "text",
          x: 130,
          y: 915,
          width: 640,
          height: 36,
          text: "Producer",
          style: { fontFamily: "Inter Variable", fontSize: 34, textColor: "#9FE9FF" },
        },
      ],
      controls: [
        {
          id: "name-text",
          label: "Name",
          type: "text",
          defaultValue: "Alex Morgan",
          target: { nodeId: "name", propertyPath: "text" },
        },
        {
          id: "role-text",
          label: "Role",
          type: "text",
          defaultValue: "Producer",
          target: { nodeId: "role", propertyPath: "text" },
        },
        {
          id: "accent-color",
          label: "Accent color",
          type: "color",
          defaultValue: "#00E5FF",
          target: { nodeId: "bar", propertyPath: "style.fillColor" },
        },
        {
          id: "panel-color",
          label: "Panel color",
          type: "color",
          defaultValue: "#0B1020",
          target: { nodeId: "panel", propertyPath: "style.fillColor" },
        },
        {
          id: "name-color",
          label: "Name color",
          type: "color",
          defaultValue: "#FFFFFF",
          target: { nodeId: "name", propertyPath: "style.textColor" },
        },
      ],
    });

    const clip: any = instantiateTemplate(artifact as any, {
      trackId: "t1",
      startTime: 0,
      canvasWidth: 1920,
      canvasHeight: 1080,
    });

    const handleUpdateMultiple = vi.fn();
    const { container } = render(
      <TextTemplateOverlay
        textClip={clip}
        templateDef={artifact}
        innerTemplate={artifact}
        onDetach={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    const textarea = container.querySelector("textarea")!;
    expect(container.querySelector('[data-testid="template-layer-editor"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="template-compact-controls"]')).toBeNull();
    expect(textarea).toBeTruthy();
    fireEvent.change(textarea, { target: { value: "Alex Morga" } });

    expect(handleUpdateMultiple).toHaveBeenCalledTimes(1);
    const update = handleUpdateMultiple.mock.calls[0][0];

    expect(update.customization.primaryColor).toBeUndefined();
    expect(update.customization.secondaryColor).toBeUndefined();
    expect(update.customization.secondaryText).toBeUndefined();
    expect(update.templateControlValues["name-text"]).toBe("Alex Morga");

    const resolved = resolveTemplateControlValues(artifact as any, {
      customization: update.customization,
      templateControlValues: update.templateControlValues,
      fallbackText: update.text,
    });
    expect(resolved["panel-color"]).toBe("#0B1020");
    expect(resolved["accent-color"]).toBe("#00E5FF");
    expect(resolved["name-color"]).toBe("#FFFFFF");
    expect(resolved["role-text"]).toBe("Producer");
    expect(resolved["name-text"]).toBe("Alex Morga");
  });

  it("uses concise controls for a small text-only template and keeps color editing data-driven", () => {
    const artifact = normalizeTextTemplateArtifact({
      id: "compact-three-line",
      label: "Compact Three Line",
      category: "title-card",
      duration: 3,
      canvas: { width: 1920, height: 1080 },
      nodes: [
        {
          id: "line-one",
          name: "Line One",
          type: "text",
          role: "primary",
          x: 100,
          y: 100,
          width: 800,
          height: 80,
          text: "IS THE",
          style: { fontFamily: "Inter Variable", fontSize: 48, textColor: "#FFFFFF" },
        },
        {
          id: "line-two",
          name: "Line Two",
          type: "text",
          role: "secondary",
          x: 100,
          y: 190,
          width: 800,
          height: 100,
          text: "CROWN OF",
          style: { fontFamily: "Inter Variable", fontSize: 64, textColor: "#FFFFFF" },
        },
        {
          id: "line-three",
          name: "Line Three",
          type: "text",
          role: "accent",
          x: 100,
          y: 300,
          width: 800,
          height: 100,
          text: "THORNS",
          style: { fontFamily: "Inter Variable", fontSize: 72, textColor: "#EF1111" },
        },
      ],
      controls: [
        { id: "line-one-text", label: "Line One", type: "text", defaultValue: "IS THE", target: { nodeId: "line-one", propertyPath: "text" } },
        { id: "line-two-text", label: "Line Two", type: "text", defaultValue: "CROWN OF", target: { nodeId: "line-two", propertyPath: "text" } },
        { id: "line-three-text", label: "Line Three", type: "text", defaultValue: "THORNS", target: { nodeId: "line-three", propertyPath: "text" } },
        { id: "line-three-color", label: "Accent", type: "color", defaultValue: "#EF1111", target: { nodeId: "line-three", propertyPath: "style.textColor" } },
        { id: "reveal-duration", label: "Reveal duration", type: "number", defaultValue: 0.5, constraints: { min: 0.1, max: 2, step: 0.05, unit: "s" }, target: { nodeId: "line-one", propertyPath: "timing.revealDuration" } },
        { id: "line-spacing", label: "Line spacing", type: "number", defaultValue: 0, constraints: { min: -80, max: 200, step: 4, unit: "px" }, target: { nodeId: "line-one", propertyPath: "layout.lineGap" } },
      ],
    });

    const clip: any = instantiateTemplate(artifact as any, {
      trackId: "t1",
      startTime: 0,
      canvasWidth: 1920,
      canvasHeight: 1080,
    });
    const handleUpdateMultiple = vi.fn();
    const { container } = render(
      <TextTemplateOverlay
        textClip={clip}
        templateDef={artifact}
        innerTemplate={artifact}
        onDetach={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    expect(container.querySelector('[data-testid="template-compact-controls"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="template-layer-editor"]')).toBeNull();
    expect(container.querySelectorAll('input[type="text"]')).toHaveLength(3);
    expect(container.querySelectorAll('input[type="color"]')).toHaveLength(1);
    expect(container.querySelector('input[aria-label="Reveal duration"]')).toBeTruthy();
    expect(container.querySelector('input[aria-label="Line spacing"]')).toBeTruthy();

    fireEvent.change(container.querySelector('input[aria-label="Line Three color"]')!, {
      target: { value: "#00ff88" },
    });
    const update = handleUpdateMultiple.mock.calls[0][0];
    expect(update.templateControlValues["line-three-color"]).toBe("#00ff88");

    fireEvent.change(container.querySelector('input[aria-label="Reveal duration"]')!, {
      target: { value: "0.8" },
    });
    const durationUpdate = handleUpdateMultiple.mock.calls[1][0];
    expect(durationUpdate.templateControlValues["reveal-duration"]).toBe(0.8);

    fireEvent.change(container.querySelector('input[aria-label="Line spacing"]')!, {
      target: { value: "24" },
    });
    const spacingUpdate = handleUpdateMultiple.mock.calls[2][0];
    expect(spacingUpdate.templateControlValues["line-spacing"]).toBe(24);
  });

  it("preserves local draft while focused so stale store props do not drop typed characters", () => {
    const artifact = normalizeTextTemplateArtifact({
      id: "lower-third-clean-bar",
      label: "Clean Bar Lower Third",
      category: "lower-third",
      duration: 5,
      canvas: { width: 1920, height: 1080 },
      nodes: [
        {
          id: "name",
          name: "Name",
          role: "primary",
          type: "text",
          x: 130,
          y: 860,
          width: 640,
          height: 50,
          text: "Alex Morgan",
          style: { fontFamily: "Outfit Variable", fontSize: 44, textColor: "#FFFFFF" },
        },
      ],
      controls: [
        {
          id: "name-text",
          label: "Name",
          type: "text",
          defaultValue: "Alex Morgan",
          target: { nodeId: "name", propertyPath: "text" },
        },
      ],
    });

    const clip: any = instantiateTemplate(artifact as any, {
      trackId: "t1",
      startTime: 0,
      canvasWidth: 1920,
      canvasHeight: 1080,
    });

    const handleUpdateMultiple = vi.fn();
    const { container, rerender } = render(
      <TextTemplateOverlay
        textClip={clip}
        templateDef={artifact}
        innerTemplate={artifact}
        onDetach={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    const textarea = container.querySelector("textarea")!;
    fireEvent.focus(textarea);
    fireEvent.change(textarea, { target: { value: "Abdulkabir" } });

    // Simulate a stale store re-render arriving mid-typing with older text ("Abdu")
    const staleClip = {
      ...clip,
      text: "Abdu",
      customization: { primaryText: "Abdu", layerTexts: { name: "Abdu" } },
    };
    rerender(
      <TextTemplateOverlay
        textClip={staleClip}
        templateDef={artifact}
        innerTemplate={artifact}
        onDetach={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    expect((container.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Abdulkabir");
  });

  it("hides controls for text nodes explicitly marked editable: false", () => {
    const artifact = normalizeTextTemplateArtifact({
      id: "badge-with-static-label",
      label: "Badge With Static Label",
      category: "callout",
      duration: 5,
      canvas: { width: 1920, height: 1080 },
      nodes: [
        {
          id: "badge-tag",
          name: "LIVE Badge",
          type: "text",
          editable: false,
          x: 100,
          y: 100,
          width: 120,
          height: 40,
          text: "LIVE",
          style: { fontFamily: "Inter Variable", fontSize: 20, textColor: "#FFFFFF" },
        },
        {
          id: "headline",
          name: "Headline",
          role: "primary",
          type: "text",
          editable: true,
          x: 100,
          y: 160,
          width: 600,
          height: 60,
          text: "Breaking News",
          style: { fontFamily: "Outfit Variable", fontSize: 44, textColor: "#FFFFFF" },
        },
      ],
    });

    const clip: any = instantiateTemplate(artifact as any, {
      trackId: "t1",
      startTime: 0,
      canvasWidth: 1920,
      canvasHeight: 1080,
    });

    const { container } = render(
      <TextTemplateOverlay
        textClip={clip}
        templateDef={artifact}
        innerTemplate={artifact}
        onDetach={vi.fn()}
        handleUpdateMultiple={vi.fn()}
      />,
    );

    const textareas = container.querySelectorAll("textarea");
    expect(textareas).toHaveLength(1);
    expect((textareas[0] as HTMLTextAreaElement).value).toBe("Breaking News");
  });

  it("exposes Fit Policy in UI and updates layerFitPolicies + templateControlValues", () => {
    const artifact = normalizeTextTemplateArtifact({
      id: "fit-policy-test",
      label: "Fit Policy Test",
      category: "lower-third",
      duration: 5,
      canvas: { width: 1920, height: 1080 },
      nodes: [
        {
          id: "headline",
          name: "Headline",
          role: "primary",
          type: "text",
          editable: true,
          fitPolicy: "shrink",
          x: 100,
          y: 160,
          width: 600,
          height: 60,
          text: "Breaking News",
          style: { fontFamily: "Outfit Variable", fontSize: 44, textColor: "#FFFFFF" },
        },
      ],
    });

    const clip: any = instantiateTemplate(artifact as any, {
      trackId: "t1",
      startTime: 0,
      canvasWidth: 1920,
      canvasHeight: 1080,
    });

    const handleUpdateMultiple = vi.fn();
    const { container } = render(
      <TextTemplateOverlay
        textClip={clip}
        templateDef={artifact}
        innerTemplate={artifact}
        onDetach={vi.fn()}
        handleUpdateMultiple={handleUpdateMultiple}
      />,
    );

    const fitSelect = container.querySelector(
      '[role="combobox"][aria-label="properties.template.fitPolicy"]',
    ) as HTMLButtonElement;
    expect(fitSelect).toBeTruthy();
    expect(fitSelect.textContent).toContain("properties.template.fitPolicy.shrink");

    fireEvent.click(fitSelect);
    const wrapOption = Array.from(document.querySelectorAll('[role="option"]')).find(
      (option) => option.textContent?.includes("properties.template.fitPolicy.wrap"),
    ) as HTMLElement;
    expect(wrapOption).toBeTruthy();
    fireEvent.click(wrapOption);
    expect(handleUpdateMultiple).toHaveBeenCalledTimes(1);
    const update = handleUpdateMultiple.mock.calls[0][0];
    expect(update.customization.layerFitPolicies).toEqual({ headline: "wrap" });
    expect(update.templateControlValues["fit-headline"]).toBe("wrap");
  });
});
