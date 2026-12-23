/**
 * TextTemplateOverlay.tsx
 *
 * The template-mode overlay rendered inside TextStyleSection when a text
 * clip has an active templateId. Shows the TemplateLayerEditor and a
 * "Detach Template" escape hatch.
 */

import React from "react";
import { resolveTextTemplateArtifact } from "@clypra-studio/engine";
import type { TextClip } from "@/types";
import { TemplateLayerEditor } from "./TemplateLayerEditor";

interface TextTemplateOverlayProps {
  textClip: TextClip;
  templateDef: any;
  innerTemplate: any;
  onDetach: () => void;
  handleUpdateMultiple: (fields: Record<string, any>) => void;
}

export const TextTemplateOverlay: React.FC<TextTemplateOverlayProps> = ({
  textClip,
  templateDef,
  innerTemplate,
  onDetach,
  handleUpdateMultiple,
}) => {
  const customization = textClip.customization || {};
  const resolvedArtifact = React.useMemo(
    () => resolveTextTemplateArtifact(innerTemplate),
    [innerTemplate],
  );

  return (
    <div className="space-y-3 pt-1">
      {templateDef ? (
        <>
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-border-default/60">
            <div className="min-w-0">
              <span className="text-[10px] font-semibold text-text-muted uppercase tracking-wider block">
                Active Template
              </span>
              <span className="text-xs font-medium text-text-primary truncate block">
                {templateDef.label || templateDef.name || textClip.templateId}
              </span>
            </div>
            <button
              type="button"
              onClick={onDetach}
              className="shrink-0 px-2 py-1 rounded text-[10px] font-medium text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer"
            >
              Detach Template
            </button>
          </div>
          <TemplateLayerEditor
            template={innerTemplate!}
            customization={customization}
            templateControlValues={textClip.templateControlValues}
            onChange={(nextCust) => {
              const firstNodeId =
                resolvedArtifact?.document?.nodes?.find((n: any) => n.type === "text")?.id ||
                innerTemplate?.layers?.find((l: any) => l.kind === "text")?.id ||
                "";
              const primaryTextVal =
                nextCust.layerTexts?.[firstNodeId] ?? nextCust.primaryText ?? textClip.text;
              const primaryFontVal =
                nextCust.layerFontFamilies?.[firstNodeId] ?? nextCust.primaryFontFamily ?? textClip.fontFamily;
              const primaryColorVal =
                nextCust.layerColors?.[firstNodeId] ?? nextCust.primaryColor ?? textClip.color;

              const existingControlValues = textClip.templateControlValues || {};
              const nextControlValues: Record<string, unknown> = {
                ...existingControlValues,
                ...(nextCust.templateControlValues || {}),
              };
              const artifactControls: any[] = Array.isArray(resolvedArtifact?.controls)
                ? resolvedArtifact.controls
                : [];

              if (nextCust.layerTexts) {
                for (const [nodeId, txt] of Object.entries(nextCust.layerTexts)) {
                  nextControlValues[`text-${nodeId}`] = txt;
                  for (const ctrl of artifactControls) {
                    const targetNodeId = ctrl?.target?.nodeId ?? ctrl?.targetNodeId;
                    const targetProp = ctrl?.target?.propertyPath ?? ctrl?.targetProperty;
                    if (
                      targetNodeId === nodeId &&
                      (ctrl.type === "text" || targetProp === "text")
                    ) {
                      nextControlValues[ctrl.id] = txt;
                    }
                  }
                }
              }
              if (nextCust.layerFontFamilies) {
                for (const [nodeId, font] of Object.entries(nextCust.layerFontFamilies)) {
                  nextControlValues[`font-${nodeId}`] = font;
                  for (const ctrl of artifactControls) {
                    const targetNodeId = ctrl?.target?.nodeId ?? ctrl?.targetNodeId;
                    const targetProp = ctrl?.target?.propertyPath ?? ctrl?.targetProperty;
                    if (
                      targetNodeId === nodeId &&
                      (ctrl.type === "font" || targetProp === "style.fontFamily")
                    ) {
                      nextControlValues[ctrl.id] = font;
                    }
                  }
                }
              }
              if (nextCust.layerColors) {
                for (const [nodeId, col] of Object.entries(nextCust.layerColors)) {
                  nextControlValues[`color-${nodeId}`] = col;
                  for (const ctrl of artifactControls) {
                    const targetNodeId = ctrl?.target?.nodeId ?? ctrl?.targetNodeId;
                    const targetProp = ctrl?.target?.propertyPath ?? ctrl?.targetProperty;
                    if (
                      targetNodeId === nodeId &&
                      (ctrl.type === "color" || targetProp === "style.textColor" || targetProp === "style.fillColor")
                    ) {
                      nextControlValues[ctrl.id] = col;
                    }
                  }
                }
              }
              if (nextCust.layerFitPolicies) {
                for (const [nodeId, fit] of Object.entries(nextCust.layerFitPolicies)) {
                  nextControlValues[`fit-${nodeId}`] = fit;
                }
              }

              handleUpdateMultiple({
                customization: nextCust,
                templateControlValues: nextControlValues,
                text: primaryTextVal,
                fontFamily: primaryFontVal,
                color: primaryColorVal,
              });
            }}
          />
        </>
      ) : (
        <div className="text-center py-4">
          <p className="text-xs text-text-muted mb-2">No template active.</p>
        </div>
      )}
    </div>
  );
};
