import { describe, it, expect } from "vitest";
import {
  applyStackedTextLineGap,
  resolveTemplateControlValues,
  resolveTemplateRenderInputs,
} from "../templateControls";
import type { TextTemplateArtifact } from "@clypra-studio/engine";

describe("resolveTemplateControlValues", () => {
  const mockArtifact: TextTemplateArtifact = {
    id: "tpl-test",
    version: 1,
    timing: { duration: 3, fps: 30 },
    document: {
      canvas: { width: 1920, height: 1080 },
      nodes: [
        { id: "node-primary", type: "text", role: "primary" },
        { id: "node-sub", type: "text", role: "secondary" },
        { id: "node-accent", type: "text", role: "accent" },
        { id: "node-other", type: "text" },
      ],
    },
    controls: [
      {
        id: "ctrl-title",
        label: "Title",
        type: "text",
        target: { nodeId: "node-primary", property: "text" },
        defaultValue: "Default Title",
      },
      {
        id: "ctrl-subtitle",
        label: "Subtitle",
        type: "text",
        target: { nodeId: "node-sub", property: "text" },
        defaultValue: "Default Sub",
      },
      {
        id: "ctrl-accent",
        label: "Accent Text",
        type: "text",
        target: { nodeId: "node-accent", property: "text" },
        defaultValue: "Default Accent",
      },
      {
        id: "ctrl-primary-color",
        label: "Primary Color",
        type: "color",
        target: { nodeId: "node-primary", property: "color" },
        defaultValue: "#ffffff",
      },
      {
        id: "ctrl-secondary-color",
        label: "Secondary Color",
        type: "color",
        target: { nodeId: "node-sub", property: "color" },
        defaultValue: "#ff0000",
      },
    ],
  } as any;

  it("returns default values when customization is empty", () => {
    const values = resolveTemplateControlValues(mockArtifact, {});
    expect(values["ctrl-title"]).toBe("Default Title");
    expect(values["ctrl-subtitle"]).toBe("Default Sub");
    expect(values["ctrl-accent"]).toBe("Default Accent");
    expect(values["ctrl-primary-color"]).toBe("#ffffff");
    expect(values["ctrl-secondary-color"]).toBe("#ff0000");
  });

  it("resolves role-based text and color customization", () => {
    const values = resolveTemplateControlValues(mockArtifact, {
      primaryText: "Hello World",
      secondaryText: "Sub World",
      accentText: "Accent World",
      primaryColor: "#00ff00",
      secondaryColor: "#0000ff",
    });
    expect(values["ctrl-title"]).toBe("Hello World");
    expect(values["ctrl-subtitle"]).toBe("Sub World");
    expect(values["ctrl-accent"]).toBe("Accent World");
    expect(values["ctrl-primary-color"]).toBe("#00ff00");
    expect(values["ctrl-secondary-color"]).toBe("#0000ff");
  });

  it("prioritizes explicit layerTexts and layerColors over role defaults", () => {
    const values = resolveTemplateControlValues(mockArtifact, {
      primaryText: "Role Primary",
      layerTexts: {
        "node-primary": "Explicit Primary Overwrite",
      },
      primaryColor: "#ffffff",
      layerColors: {
        "node-primary": "#123456",
      },
    });
    expect(values["ctrl-title"]).toBe("Explicit Primary Overwrite");
    expect(values["ctrl-primary-color"]).toBe("#123456");
  });

  it("falls back to fallbackText for the first text node when role text is missing", () => {
    const values = resolveTemplateControlValues(mockArtifact, {
      customization: {} as any,
      fallbackText: "Fallback Text For Clip",
    });
    expect(values["ctrl-title"]).toBe("Fallback Text For Clip");
    expect(values["ctrl-subtitle"]).toBe("Default Sub");
  });

  it("preserves explicit templateControlValues overrides", () => {
    const values = resolveTemplateControlValues(mockArtifact, {
      templateControlValues: {
        "ctrl-title": "Preserved Control Override",
      },
    });
    expect(values["ctrl-title"]).toBe("Preserved Control Override");
  });

  it("resolves role-based and explicit layer font families", () => {
    const values = resolveTemplateControlValues(mockArtifact, {
      primaryFontFamily: "Montserrat",
      secondaryFontFamily: "Roboto",
      layerFontFamilies: {
        "node-accent": "Space Grotesk",
      },
    });
    expect(values["font-node-primary"]).toBe("Montserrat");
    expect(values["font-node-sub"]).toBe("Roboto");
    expect(values["font-node-accent"]).toBe("Space Grotesk");
  });

  it("populates direct node control keys for text, font, and color", () => {
    const values = resolveTemplateControlValues(mockArtifact, {
      layerTexts: { "node-other": "Direct Text" },
      layerFontFamilies: { "node-other": "Outfit" },
      layerColors: { "node-other": "#abcdef" },
    });
    expect(values["text-node-other"]).toBe("Direct Text");
    expect(values["font-node-other"]).toBe("Outfit");
    expect(values["color-node-other"]).toBe("#abcdef");
  });

  it("scales a declared reveal window without mutating the source artifact", () => {
    const artifact = {
      ...mockArtifact,
      timing: { duration: 3, fps: 30, revealDuration: 0.5 },
      controls: [
        {
          id: "reveal-duration",
          label: "Reveal duration",
          type: "number",
          defaultValue: 0.5,
          constraints: { min: 0.1, max: 2, step: 0.05 },
          target: { nodeId: "animated", propertyPath: "timing.revealDuration" },
        },
      ],
      document: {
        ...mockArtifact.document,
        nodes: [
          {
            id: "animated",
            type: "text",
            animation: {
              inDuration: 0.5,
              propertyKeyframes: {
                opacity: {
                  keyframes: [
                    { time: 0, value: 0 },
                    { time: 0.25, value: 1 },
                    { time: 1, value: 1 },
                  ],
                },
              },
            },
          },
        ],
      },
    } as any;

    const result = resolveTemplateRenderInputs(artifact, {
      templateControlValues: { "reveal-duration": 1 },
    });

    expect(result.controlValues["reveal-duration"]).toBe(1);
    expect(result.artifact).not.toBe(artifact);
    expect((result.artifact.timing as any).revealDuration).toBe(1);
    expect((result.artifact.document.nodes[0] as any).animation.inDuration).toBe(1);
    expect(
      (result.artifact.document.nodes[0] as any).animation.propertyKeyframes.opacity.keyframes,
    ).toEqual([
      { time: 0, value: 0 },
      { time: 0.5, value: 1 },
      { time: 1, value: 1 },
    ]);
    expect((artifact.document.nodes[0] as any).animation.inDuration).toBe(0.5);
  });

  it("applies a declared line gap to stacked text nodes without mutating the source", () => {
    const artifact = {
      ...mockArtifact,
      controls: [
        {
          id: "line-gap",
          label: "Line spacing",
          type: "number",
          defaultValue: 0,
          constraints: { min: -80, max: 200, step: 4 },
          target: { nodeId: "node-primary", propertyPath: "layout.lineGap" },
        },
      ],
      document: {
        ...mockArtifact.document,
        nodes: [
          { id: "one", type: "text", x: 10, y: 20 },
          { id: "two", type: "text", x: 10, y: 80 },
          { id: "shape", type: "shape", x: 0, y: 0 },
          { id: "three", type: "text", x: 10, y: 140 },
        ],
      },
    } as any;

    const result = resolveTemplateRenderInputs(artifact, {
      templateControlValues: { "line-gap": 12 },
    });

    expect((result.artifact.document.nodes[0] as any).y).toBe(20);
    expect((result.artifact.document.nodes[1] as any).y).toBe(92);
    expect((result.artifact.document.nodes[3] as any).y).toBe(164);
    expect((artifact.document.nodes[1] as any).y).toBe(80);
  });

  it("keeps relative entrance presets attached to the resolved layout position", () => {
    const artifact = {
      ...mockArtifact,
      controls: [
        {
          id: "line-gap",
          label: "Line spacing",
          type: "number",
          defaultValue: -24,
          constraints: { min: -160, max: 200, step: 4 },
          target: { nodeId: "node-primary", propertyPath: "layout.lineGap" },
        },
      ],
      document: {
        ...mockArtifact.document,
        nodes: [
          { id: "one", type: "text", x: 10, y: 100 },
          {
            id: "two",
            type: "text",
            x: 10,
            y: 300,
            animation: { in: "slide-down", inDuration: 0.5 },
          },
          { id: "three", type: "text", x: 10, y: 500 },
        ],
      },
    } as any;

    const result = resolveTemplateRenderInputs(artifact, {
      templateControlValues: { "line-gap": -24 },
    });
    const resolvedMiddle = result.artifact.document.nodes[1] as any;

    expect(resolvedMiddle.y).toBe(276);
    expect(resolvedMiddle.animation).toMatchObject({
      in: "slide-down",
      inDuration: 0.5,
    });
    expect(applyStackedTextLineGap(artifact, 0)).toBe(artifact);
  });
});
