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
      'select[aria-label="properties.template.fitPolicy"]',
    ) as HTMLSelectElement;
    expect(fitSelect).toBeTruthy();
    expect(fitSelect.value).toBe("shrink");

    fireEvent.change(fitSelect, { target: { value: "wrap" } });
    expect(handleUpdateMultiple).toHaveBeenCalledTimes(1);
    const update = handleUpdateMultiple.mock.calls[0][0];
    expect(update.customization.layerFitPolicies).toEqual({ headline: "wrap" });
    expect(update.templateControlValues["fit-headline"]).toBe("wrap");
  });
});
