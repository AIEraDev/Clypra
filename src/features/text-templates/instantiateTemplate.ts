/**
 * Template Instantiation & Application (§1, §2, §3 Architecture Plan)
 *
 * Implements the core template mechanics:
 * 1. Insert Template: Instantiates a TemplateDefinition as a compound clip on the timeline.
 *    Single-element and multi-element templates are represented uniformly as compound clips.
 * 2. Apply Template Style: Applies the primary typography and effect styling of a template
 *    to an existing selected text clip, preserving the user's existing text.
 * 3. Detach on Instantiation: Instantiated clips are independent snapshot copies pinned
 *    at creation time with zero runtime link back to the catalog definition.
 */

import type { Clip, TextClip } from "@/types";
import { generateId } from "@/lib/utils/id";
import { resolveTextEffectDefinition } from "@/lib/text/textClip";
import type {
  TemplateDefinition,
  TemplateCustomization,
  TemplateElement,
} from "./types";
import {
  KINETIC_TICKS_PER_SECOND,
  resolveTextTemplateArtifact,
  solveKineticChoreography,
  type TextTemplateArtifact,
} from "@clypra-studio/engine";
import { calculateOptimalTemplateLayout } from "@/core/render/templateScale";
import { resolveCanonicalFamily } from "@/core/fonts/fontRegistry";
import { computeDefaultKineticDurationSec } from "./kineticV1DevFlag";

export interface InstantiateTemplateOptions {
  /** Target timeline track ID */
  trackId: string;
  /** Start time on the timeline (seconds) */
  startTime: number;
  /** Canvas width (default 1920) */
  canvasWidth?: number;
  /** Canvas height (default 1080) */
  canvasHeight?: number;
  /** Optional user customizations overriding placeholder text/colors */
  customization?: TemplateCustomization;
}

/**
 * Instantiates a template definition into an independent timeline compound clip.
 */
export function instantiateTemplate(
  template: TemplateDefinition,
  options: InstantiateTemplateOptions,
): Clip {
  // Legacy definitions still instantiate through the compatibility adapter;
  // only a canonical artifact gets the first-class clip representation.
  const artifact =
    resolveTextTemplateArtifact(template, { allowLegacy: false }) ??
    resolveTextTemplateArtifact((template as any)?.templateData, {
      allowLegacy: false,
    });
  if (artifact) {
    const rawDoc = ((template as any)?.templateData?.document ??
      (template as any)?.document) as Record<string, any> | undefined;
    if (rawDoc?.choreography && !(artifact.document as any).choreography) {
      (artifact.document as any).choreography = cloneSerializable(rawDoc.choreography);
      if (rawDoc.requiredCapabilities) {
        (artifact.document as any).requiredCapabilities = cloneSerializable(rawDoc.requiredCapabilities);
      }
      if (rawDoc.optionalCapabilities) {
        (artifact.document as any).optionalCapabilities = cloneSerializable(rawDoc.optionalCapabilities);
      }
      if (rawDoc.engineMinVersion) {
        (artifact.document as any).engineMinVersion = rawDoc.engineMinVersion;
      }
      if (rawDoc.matteNeed) {
        (artifact.document as any).matteNeed = rawDoc.matteNeed;
      }
      if (rawDoc.maxBlurFractionOfWidth !== undefined) {
        (artifact.document as any).maxBlurFractionOfWidth = rawDoc.maxBlurFractionOfWidth;
      }
    }
    return instantiateTextTemplateArtifact(artifact, options);
  }
  const compoundId = generateId("compound");
  const duration = template.defaultDuration || template.duration || 4.0;
  const canvasWidth = options.canvasWidth || template.canvasWidth || 1920;
  const canvasHeight = options.canvasHeight || template.canvasHeight || 1080;
  const revision = (template as any).revision;
  const templateRevisionId =
    (template as any).revisionId ?? revision?.revisionId;
  const templateContentHash =
    (template as any).contentHash ?? revision?.contentHash;
  const templateSnapshot = cloneSerializable(template);
  const templateDependencies = Array.isArray((template as any).dependencies)
    ? cloneSerializable((template as any).dependencies)
    : undefined;

  // Build child clips for each template element
  const elements =
    template.elements && template.elements.length > 0
      ? template.elements
      : extractElementsFromLegacyTemplate(template);

  let textIndex = 0;
  const children: Clip[] = elements.map((element, index) => {
    const currentTextIndex = element.kind === "text" ? textIndex++ : 0;
    return instantiateTemplateElement(element, {
      compoundId,
      trackId: options.trackId,
      duration,
      canvasWidth,
      canvasHeight,
      customization: options.customization,
      index,
      textIndex: currentTextIndex,
      templateId: template.id,
      templateVersion: template.version ?? 1,
      templateRevisionId,
      templateContentHash,
      templateSnapshot,
      templateDependencies,
    });
  });

  const compoundClip: Clip = {
    id: compoundId,
    name:
      template.displayName ||
      template.name ||
      template.label ||
      "Text Template",
    kind: "compound",
    trackId: options.trackId,
    startTime: options.startTime,
    duration,
    trimIn: 0,
    trimOut: 0,
    x: 0,
    y: 0,
    width: canvasWidth,
    height: canvasHeight,
    opacity: 1,
    rotation: 0,
    mediaId: `compound-${compoundId}`,
    templateId: template.id,
    templateVersion: template.version ?? 1,
    templateRevisionId,
    templateContentHash,
    templateSnapshot: templateSnapshot as any,
    templateDependencies,
    compoundChildren: children,
    compoundPreview: template.thumbnailUrl || template.thumbnail,
  };

  return compoundClip;
}

/**
 * Creates a first-class template instance. The artifact is pinned on the clip
 * and materialized only by the timeline evaluator, so catalog republishing
 * cannot mutate an existing edit.
 */
export function instantiateTextTemplateArtifact(
  artifact: TextTemplateArtifact,
  options: InstantiateTemplateOptions & {
    controlValues?: Record<string, unknown>;
  },
): Clip {
  const controlValues: Record<string, unknown> = {
    ...(options.controlValues || {}),
  };
  const textNodes = artifact.document.nodes.filter(
    (node: any) => node.type === "text",
  ) as any[];
  for (const control of artifact.controls) {
    if (!Object.prototype.hasOwnProperty.call(controlValues, control.id)) {
      controlValues[control.id] = control.defaultValue;
    }
    const node = artifact.document.nodes.find(
      (candidate: any) => candidate.id === control.target.nodeId,
    ) as any;
    const role = node?.role || "";
    const nodeIndex = textNodes.findIndex(
      (candidate) => candidate.id === control.target.nodeId,
    );
    if (control.type === "text") {
      const value =
        options.customization?.layerTexts?.[control.target.nodeId] ??
        (role === "primary"
          ? options.customization?.primaryText
          : role === "secondary"
            ? options.customization?.secondaryText
            : role === "accent"
              ? options.customization?.accentText
              : undefined) ??
        (nodeIndex === 0
          ? options.customization?.primaryText
          : nodeIndex === 1
            ? options.customization?.secondaryText
            : nodeIndex === 2
              ? options.customization?.accentText
              : undefined);
      if (value !== undefined) controlValues[control.id] = value;
    } else if (control.type === "color") {
      const value =
        options.customization?.layerColors?.[control.target.nodeId] ??
        (role === "secondary"
          ? options.customization?.secondaryColor
          : options.customization?.primaryColor);
      if (value !== undefined) controlValues[control.id] = value;
    }
  }
  // The authored duration is the default for every policy. Stretch/trim/loop
  // describe how a later duration change behaves; they do not erase the
  // template's authored starting duration.
  const choreography = (artifact.document as any)?.choreography;
  const speedVal = typeof controlValues.speed === "number" ? controlValues.speed : 1.0;
  const prelimPlan = choreography
    ? solveKineticChoreography(
        choreography,
        {
          text:
            options.customization?.primaryText ||
            (Object.values(controlValues).find(
              (val) => typeof val === "string" && val.trim().length > 0,
            ) as string) ||
            textNodes[0]?.text ||
            "",
          targetDurationTicks: Math.round(artifact.timing.duration * KINETIC_TICKS_PER_SECOND),
          canvasWidth: options.canvasWidth || artifact.document?.canvas?.width || 1920,
          canvasHeight: options.canvasHeight || artifact.document?.canvas?.height || 1080,
          fps: artifact.document?.canvas?.fps ?? 30,
          speed: speedVal,
        },
        {
          templateId: artifact.metadata.id,
          requiredCapabilities: (artifact.document as any)?.requiredCapabilities,
          optionalCapabilities: (artifact.document as any)?.optionalCapabilities,
        },
      )
    : undefined;
  const duration = prelimPlan
    ? computeDefaultKineticDurationSec(prelimPlan.beats.length, speedVal)
    : artifact.timing.duration;

  const primaryText =
    options.customization?.primaryText ||
    (Object.values(controlValues).find(
      (val) => typeof val === "string" && val.trim().length > 0,
    ) as string) ||
    textNodes[0]?.text ||
    "";

  const cleanLabel = artifact.metadata.label
    ? artifact.metadata.label
        .replace(/^text-template-/, "")
        .replace(/[-_]/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase())
    : "Text Template";

  const canvasWidth =
    options.canvasWidth || artifact.document?.canvas?.width || 1920;
  const canvasHeight =
    options.canvasHeight || artifact.document?.canvas?.height || 1080;
  const layout = calculateOptimalTemplateLayout(
    artifact,
    canvasWidth,
    canvasHeight,
    controlValues,
  );

  const resolvedChoreography = choreography
    ? solveKineticChoreography(
        choreography,
        {
          text: primaryText || cleanLabel,
          targetDurationTicks: Math.round(duration * KINETIC_TICKS_PER_SECOND),
          canvasWidth,
          canvasHeight,
          fps: artifact.document?.canvas?.fps ?? 30,
          speed: typeof controlValues.speed === "number" ? controlValues.speed : undefined,
          accentColor:
            typeof controlValues.accentColor === "string"
              ? controlValues.accentColor
              : options.customization?.primaryColor,
          fontFamily:
            typeof controlValues.fontFamily === "string" && controlValues.fontFamily.trim()
              ? resolveCanonicalFamily(controlValues.fontFamily)
              : undefined,
        },
        {
          templateId: artifact.metadata.id,
          requiredCapabilities: (artifact.document as any)?.requiredCapabilities,
          optionalCapabilities: (artifact.document as any)?.optionalCapabilities,
        },
      )
    : undefined;

  return {
    id: generateId("text-template"),
    name: cleanLabel,
    text: primaryText || cleanLabel,
    kind: "text-template",
    trackId: options.trackId,
    startTime: options.startTime,
    duration,
    trimIn: 0,
    trimOut: duration,
    x: layout.contentBounds.x,
    y: layout.contentBounds.y,
    width: layout.contentBounds.width,
    height: layout.contentBounds.height,
    baseWidth: layout.contentBounds.width,
    baseHeight: layout.contentBounds.height,
    opacity: 1,
    rotation: 0,
    mediaId: `text-template-${artifact.metadata.id}`,
    role: "text",
    templateId: artifact.metadata.id,
    templateVersion: artifact.document.templateVersion,
    templateRevisionId: artifact.revision.revisionId,
    templateContentHash: artifact.revision.contentHash,
    templateSnapshot: cloneSerializable(artifact),
    templateControlValues: cloneSerializable(controlValues),
    templateDependencySnapshot: cloneSerializable(artifact.dependencies),
    templateDependencies: artifact.dependencies.textEffects.map(
      (dependency) => ({
        effectId: dependency.effectId,
        revisionId: dependency.revisionId,
        contentHash: dependency.contentHash,
        snapshot: dependency.snapshot as any,
      }),
    ),
    compoundPreview: artifact.previews?.thumbnailUrl,
    ...(resolvedChoreography ? { resolvedChoreography, kineticOverrides: {} } : {}),
  } as Clip;
}

/**
 * Instantiates a single TemplateElement into a timeline child clip.
 */
export function instantiateTemplateElement(
  element: TemplateElement,
  context: {
    compoundId: string;
    trackId: string;
    duration: number;
    canvasWidth: number;
    canvasHeight: number;
    customization?: TemplateCustomization;
    index: number;
    textIndex?: number;
    templateId: string;
    templateVersion: number;
    templateRevisionId?: string;
    templateContentHash?: string;
    templateSnapshot?: TemplateDefinition;
    templateDependencies?: any[];
  },
): Clip {
  const {
    trackId,
    duration,
    customization,
    index,
    textIndex = 0,
    templateId,
    templateVersion,
    templateRevisionId,
    templateContentHash,
    templateSnapshot,
    templateDependencies,
  } = context;

  if (element.kind === "text") {
    const textProps = element.textProperties || {
      text: "Title",
      fontFamily: "Inter Variable",
      fontSize: 48,
      color: "#FFFFFF",
    };
    const pinnedStyleDefinition = resolveTextEffectDefinition(
      textProps.styleId ?? textProps.styleRef?.effectId,
      textProps.styleDefinition,
    );

    // Apply any customized text overrides
    let finalText = textProps.text;
    if (customization?.layerTexts?.[element.id]) {
      finalText = customization.layerTexts[element.id];
    } else if (textIndex === 0 && customization?.primaryText) {
      finalText = customization.primaryText;
    } else if (textIndex === 1 && customization?.secondaryText) {
      finalText = customization.secondaryText;
    } else if (textIndex === 2 && customization?.accentText) {
      finalText = customization.accentText;
    }

    const textClip: TextClip = {
      id: generateId("text"),
      name: finalText || "Text",
      kind: "text",
      trackId,
      startTime: 0, // relative to compound parent
      duration,
      trimIn: 0,
      trimOut: duration,
      mediaId: `text-${generateId("media")}`,
      text: finalText || "Text",
      fontFamily: textProps.fontFamily || "Inter Variable",
      fontSize: textProps.fontSize || 48,
      color: textProps.color || "#FFFFFF",
      align: textProps.align || "center",
      valign: textProps.verticalAlign || "middle",
      paddingX: 0,
      paddingY: 0,
      fontWeight: textProps.fontWeight ?? 400,
      fontStyle: textProps.fontStyle || "normal",
      letterSpacing: textProps.letterSpacing ?? 0,
      lineHeight: textProps.lineHeight ?? 1.2,
      fontId: textProps.fontId,
      maxWidth: textProps.maxWidth,
      stroke: textProps.stroke,
      shadow: textProps.shadow,
      background: textProps.background,
      backgroundColor: textProps.backgroundColor,
      entranceAnimation: textProps.animation
        ? {
            type: textProps.animation.preset as any,
            duration: textProps.animation.duration,
            easing: "ease-out",
          }
        : undefined,
      styleId: textProps.styleId ?? textProps.styleRef?.effectId,
      styleVersion:
        textProps.styleVersion ?? (Number(pinnedStyleDefinition?.version) || 1),
      parameterOverrides: textProps.parameterOverrides
        ? cloneSerializable(textProps.parameterOverrides)
        : textProps.styleRef?.parameterOverrides
          ? cloneSerializable(textProps.styleRef.parameterOverrides)
          : undefined,
      styleDefinition: pinnedStyleDefinition
        ? cloneSerializable(pinnedStyleDefinition)
        : undefined,
      styleRevisionId:
        textProps.styleRef?.revisionId ?? (textProps as any).styleRevisionId,
      styleContentHash:
        textProps.styleRef?.contentHash ?? (textProps as any).styleContentHash,
      styleSnapshot:
        textProps.styleRef?.snapshot ?? (textProps as any).styleSnapshot,
      templateId,
      templateVersion,
      templateRevisionId,
      templateContentHash,
      templateSnapshot: templateSnapshot as any,
      templateDependencies,
      x: element.relativePosition.x,
      y: element.relativePosition.y,
      width: element.width,
      height: element.height,
      rotation: 0,
      opacity: 1,
      zIndex: element.zIndex ?? index + 1,
      textRole: textProps.textRole || "title",
    };

    return textClip as Clip;
  }

  if (element.kind === "solid") {
    const solidProps = element.solidProperties || {
      color: "#000000",
      opacity: 0.8,
    };

    const solidClip: Clip = {
      id: generateId("solid"),
      name: "Background Solid",
      kind: "image",
      trackId,
      startTime: 0,
      duration,
      trimIn: 0,
      trimOut: duration,
      mediaId: `solid-${generateId("media")}`,
      templateId,
      templateVersion,
      opacity: solidProps.opacity ?? 1,
      x: element.relativePosition.x,
      y: element.relativePosition.y,
      width: element.width,
      height: element.height,
      rotation: 0,
      zIndex: element.zIndex ?? index,
    };

    return solidClip;
  }

  // Image kind fallback
  const imageClip: Clip = {
    id: generateId("image"),
    name: "Template Image",
    kind: "image",
    trackId,
    startTime: 0,
    duration,
    trimIn: 0,
    trimOut: duration,
    mediaId: element.imageProperties?.assetId || `image-${generateId("media")}`,
    mediaUrl: element.imageProperties?.url,
    templateId,
    templateVersion,
    x: element.relativePosition.x,
    y: element.relativePosition.y,
    width: element.width,
    height: element.height,
    rotation: 0,
    opacity: element.imageProperties?.opacity ?? 1,
    zIndex: element.zIndex ?? index,
  };

  return imageClip;
}

function cloneSerializable<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Applies the primary typography and text effects of a template to an existing clip,
 * preserving the clip's existing text content (§1).
 */
export function applyTemplateStyle(
  targetClip: TextClip,
  template: TemplateDefinition,
): TextClip {
  const elements =
    template.elements && template.elements.length > 0
      ? template.elements
      : extractElementsFromLegacyTemplate(template);

  const primaryTextElement =
    elements.find((e) => e.kind === "text") || elements[0];
  if (!primaryTextElement || primaryTextElement.kind !== "text") {
    return targetClip;
  }

  const textProps = primaryTextElement.textProperties || {
    text: "Title",
    fontFamily: "Inter Variable",
    fontSize: 48,
    color: "#FFFFFF",
  };
  const pinnedStyleDefinition = resolveTextEffectDefinition(
    textProps.styleId ?? textProps.styleRef?.effectId,
    textProps.styleDefinition,
  );

  return {
    ...targetClip,
    // Preserve existing text content:
    text: targetClip.text,
    fontFamily: textProps.fontFamily || targetClip.fontFamily,
    fontSize: textProps.fontSize || targetClip.fontSize,
    color: textProps.color || targetClip.color,
    align: textProps.align || targetClip.align,
    valign: textProps.verticalAlign ?? targetClip.valign,
    fontWeight: textProps.fontWeight ?? targetClip.fontWeight,
    fontStyle: textProps.fontStyle || targetClip.fontStyle,
    letterSpacing: textProps.letterSpacing ?? targetClip.letterSpacing,
    lineHeight: textProps.lineHeight ?? targetClip.lineHeight,
    fontId: textProps.fontId ?? targetClip.fontId,
    maxWidth: textProps.maxWidth ?? targetClip.maxWidth,
    stroke: textProps.stroke ?? targetClip.stroke,
    shadow: textProps.shadow ?? targetClip.shadow,
    background: textProps.background ?? targetClip.background,
    backgroundColor: textProps.backgroundColor ?? targetClip.backgroundColor,
    styleId: textProps.styleId ?? textProps.styleRef?.effectId,
    styleVersion:
      textProps.styleVersion ?? (Number(pinnedStyleDefinition?.version) || 1),
    parameterOverrides: textProps.parameterOverrides
      ? cloneSerializable(textProps.parameterOverrides)
      : textProps.styleRef?.parameterOverrides
        ? cloneSerializable(textProps.styleRef.parameterOverrides)
        : undefined,
    styleDefinition: pinnedStyleDefinition
      ? cloneSerializable(pinnedStyleDefinition)
      : undefined,
    styleRevisionId:
      textProps.styleRef?.revisionId ?? (textProps as any).styleRevisionId,
    styleContentHash:
      textProps.styleRef?.contentHash ?? (textProps as any).styleContentHash,
    styleSnapshot:
      textProps.styleRef?.snapshot ?? (textProps as any).styleSnapshot,
  };
}

/**
 * Fallback converter for legacy template formats with `layers` array.
 */
function extractElementsFromLegacyTemplate(template: any): TemplateElement[] {
  const legacyLayers = template.layers || template.templateData?.layers || [];
  if (!Array.isArray(legacyLayers) || legacyLayers.length === 0) {
    return [
      {
        id: "default-title",
        kind: "text",
        relativePosition: { x: 960, y: 540 },
        width: 800,
        height: 120,
        zIndex: 1,
        textProperties: {
          text: template.name || template.label || "Title",
          fontFamily: "Inter Variable",
          fontSize: 48,
          color: "#FFFFFF",
          align: "center",
        },
      },
    ];
  }

  return legacyLayers.map((layer: any, idx: number): TemplateElement => {
    if (layer.kind === "shape") {
      return {
        id: layer.id || `shape-${idx}`,
        kind: "solid",
        relativePosition: { x: layer.x || 0, y: layer.y || 0 },
        width: layer.width || 400,
        height: layer.height || 100,
        zIndex: idx,
        solidProperties: {
          color: layer.fill || "#000000",
        },
      };
    }

    if (layer.kind === "image") {
      return {
        id: layer.id || `image-${idx}`,
        kind: "image",
        relativePosition: { x: layer.x || 0, y: layer.y || 0 },
        width: layer.width || 200,
        height: layer.height || 200,
        zIndex: idx,
        imageProperties: {
          url: layer.url,
        },
      };
    }

    return {
      id: layer.id || `text-${idx}`,
      kind: "text",
      relativePosition: { x: layer.x || 0, y: layer.y || 0 },
      width: layer.width || 600,
      height: layer.height || 100,
      zIndex: idx,
      textProperties: {
        text: layer.content || "Text",
        fontFamily: layer.fontFamily || "Inter Variable",
        fontSize: typeof layer.fontSize === "number" ? layer.fontSize : 36,
        color: typeof layer.color === "string" ? layer.color : "#FFFFFF",
        align: layer.align || "left",
        verticalAlign: layer.verticalAlign || "middle",
        fontWeight:
          typeof layer.fontWeight === "number" ? layer.fontWeight : 400,
        fontStyle: layer.fontStyle || "normal",
        letterSpacing:
          typeof layer.letterSpacing === "number" ? layer.letterSpacing : 0,
        lineHeight:
          typeof layer.lineHeight === "number" ? layer.lineHeight : 1.2,
        styleId: layer.styleId ?? layer.styleRef?.effectId,
        styleRef: layer.styleRef,
        styleDefinition: layer.styleDefinition,
        styleVersion: layer.styleVersion ?? (layer.styleRef ? 1 : undefined),
        parameterOverrides:
          layer.parameterOverrides ?? layer.styleRef?.parameterOverrides,
        stroke: layer.stroke
          ? {
              color:
                typeof layer.stroke.color === "string"
                  ? layer.stroke.color
                  : "#000000",
              width:
                typeof layer.stroke.width === "number" ? layer.stroke.width : 1,
            }
          : undefined,
        shadow: layer.shadow
          ? {
              color:
                typeof layer.shadow.color === "string"
                  ? layer.shadow.color
                  : "#000000",
              blur:
                typeof layer.shadow.blur === "number" ? layer.shadow.blur : 0,
              offsetX:
                typeof layer.shadow.offsetX === "number"
                  ? layer.shadow.offsetX
                  : 0,
              offsetY:
                typeof layer.shadow.offsetY === "number"
                  ? layer.shadow.offsetY
                  : 0,
            }
          : undefined,
        background: layer.backgroundColor
          ? {
              color:
                typeof layer.backgroundColor === "string"
                  ? layer.backgroundColor
                  : "#000000",
              padding: typeof layer.padding === "number" ? layer.padding : 0,
              borderRadius:
                typeof layer.backgroundRadius === "number"
                  ? layer.backgroundRadius
                  : 0,
            }
          : undefined,
        backgroundColor:
          typeof layer.backgroundColor === "string"
            ? layer.backgroundColor
            : undefined,
        fontId: layer.fontId,
        maxWidth:
          typeof layer.maxWidth === "number" ? layer.maxWidth : undefined,
        textRole:
          layer.role === "primary" || layer.role === "secondary"
            ? "title"
            : undefined,
        animation: layer.animation
          ? {
              preset: layer.animation.in || "none",
              duration: layer.animation.inDuration || 0.5,
            }
          : undefined,
      },
    };
  });
}
