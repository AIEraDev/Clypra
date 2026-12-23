import { normalizeTextTemplateArtifact } from "@clypra-studio/engine";
import type { TextTemplateArtifact } from "@clypra-studio/engine";

/**
 * Release 8f: the first cinematic look authored as a real multi-node template.
 *
 * The three title lines are intentionally separate nodes. Their layout and
 * staggered entrance are template data, while the text and accent colour are
 * stable, persisted controls.
 */
const CROWN_OF_THORNS_SOURCE = {
  id: "crown-of-thorns",
  label: "Crown of Thorns",
  category: "title-card",
  description: "A three-line title that reveals from white into a red accent.",
  tags: ["cinematic", "stacked", "kinetic-type", "title-card"],
  duration: 3,
  fps: 30,
  canvasWidth: 1920,
  canvasHeight: 1080,
  timing: {
    duration: 3,
    fps: 30,
    durationPolicy: "stretch",
    revealDuration: 0.5,
    intro: { start: 0, end: 0.5 },
  },
  nodes: [
    {
      id: "crown-top-line",
      name: "Top line",
      type: "text",
      role: "primary",
      editable: true,
      editableProperties: ["text"],
      x: 360,
      y: 270,
      width: 1200,
      height: 150,
      text: "IS THE",
      fitPolicy: "shrink",
      style: {
        fontFamily: "Inter",
        fontSize: 104,
        fontWeight: 700,
        textColor: "#FFFFFF",
        textAlign: "center",
        lineHeight: 1,
        letterSpacing: 1,
      },
      animation: {
        in: "none",
        out: "none",
        inDuration: 0.5,
        outDuration: 0,
        hold: "full",
        propertyKeyframes: {
          opacity: {
            keyframes: [
              { time: 0, value: 1 },
              { time: 0.5, value: 1 },
            ],
          },
          fontSize: {
            keyframes: [
              { time: 0, value: 99.84 },
              { time: 0.5, value: 104, easing: "ease-out" },
            ],
          },
        },
      },
    },
    {
      id: "crown-middle-line",
      name: "Middle line",
      type: "text",
      role: "secondary",
      editable: true,
      editableProperties: ["text"],
      x: 180,
      y: 420,
      width: 1560,
      height: 245,
      text: "CROWN OF",
      fitPolicy: "shrink",
      style: {
        fontFamily: "Inter",
        fontSize: 184,
        fontWeight: 800,
        textColor: "#FFFFFF",
        textAlign: "center",
        lineHeight: 0.95,
        letterSpacing: 0,
      },
      animation: {
        in: "none",
        out: "none",
        inDuration: 0.5,
        outDuration: 0,
        hold: "full",
        propertyKeyframes: {
          opacity: {
            keyframes: [
              { time: 0, value: 0 },
              { time: 0.16, value: 0 },
              { time: 0.24, value: 1, easing: "ease-out" },
              { time: 0.5, value: 1 },
            ],
          },
          fontSize: {
            keyframes: [
              { time: 0, value: 176.64 },
              { time: 0.16, value: 176.64 },
              { time: 0.24, value: 184, easing: "ease-out" },
              { time: 0.5, value: 184 },
            ],
          },
        },
      },
    },
    {
      id: "crown-accent-line",
      name: "Accent line",
      type: "text",
      role: "accent",
      editable: true,
      editableProperties: ["text", "textColor"],
      x: 120,
      y: 665,
      width: 1680,
      height: 270,
      text: "THORNS",
      fitPolicy: "shrink",
      style: {
        fontFamily: "Inter",
        fontSize: 218,
        fontWeight: 900,
        textColor: "#EF1111",
        textAlign: "center",
        lineHeight: 0.9,
        letterSpacing: 0,
      },
      animation: {
        in: "none",
        out: "none",
        inDuration: 0.5,
        outDuration: 0,
        hold: "full",
        propertyKeyframes: {
          opacity: {
            keyframes: [
              { time: 0, value: 0 },
              { time: 0.32, value: 0 },
              { time: 0.4, value: 1, easing: "ease-out" },
              { time: 0.5, value: 1 },
            ],
          },
          fontSize: {
            keyframes: [
              { time: 0, value: 209.28 },
              { time: 0.32, value: 209.28 },
              { time: 0.4, value: 218, easing: "ease-out" },
              { time: 0.5, value: 218 },
            ],
          },
        },
      },
    },
  ],
  controls: [
    {
      id: "crown-top-text",
      label: "Top line",
      type: "text",
      defaultValue: "IS THE",
      group: "Text",
      constraints: { maxLength: 24, multiline: false },
      target: { nodeId: "crown-top-line", propertyPath: "text" },
    },
    {
      id: "crown-middle-text",
      label: "Middle line",
      type: "text",
      defaultValue: "CROWN OF",
      group: "Text",
      constraints: { maxLength: 24, multiline: false },
      target: { nodeId: "crown-middle-line", propertyPath: "text" },
    },
    {
      id: "crown-accent-text",
      label: "Accent line",
      type: "text",
      defaultValue: "THORNS",
      group: "Text",
      constraints: { maxLength: 24, multiline: false },
      target: { nodeId: "crown-accent-line", propertyPath: "text" },
    },
    {
      id: "crown-accent-color",
      label: "Accent color",
      type: "color",
      defaultValue: "#EF1111",
      group: "Appearance",
      target: {
        nodeId: "crown-accent-line",
        propertyPath: "style.textColor",
      },
    },
    {
      id: "crown-reveal-duration",
      label: "Reveal duration",
      type: "number",
      defaultValue: 0.5,
      group: "Animation",
      constraints: { min: 0.1, max: 2, step: 0.05, unit: "s" },
      // The engine requires every control target to identify a node. The
      // shared app adapter interprets this timing path at artifact scope.
      target: { nodeId: "crown-top-line", propertyPath: "timing.revealDuration" },
    },
    {
      id: "crown-line-spacing",
      label: "Line spacing",
      type: "number",
      defaultValue: -64,
      group: "Layout",
      constraints: { min: -240, max: 200, step: 4, unit: "px" },
      target: { nodeId: "crown-top-line", propertyPath: "layout.lineGap" },
    },
  ],
  dependencies: { assets: [], fonts: [], textEffects: [] },
} as const;

export const CROWN_OF_THORNS_TEMPLATE: TextTemplateArtifact =
  normalizeTextTemplateArtifact(CROWN_OF_THORNS_SOURCE);

export { CROWN_OF_THORNS_SOURCE };
