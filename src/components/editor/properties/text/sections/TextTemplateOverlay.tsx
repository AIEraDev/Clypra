/**
 * TextTemplateOverlay.tsx
 *
 * The template-mode overlay rendered inside TextStyleSection when a text
 * clip has an active templateId. Shows the TemplateLayerEditor and a
 * "Detach Template" escape hatch.
 */

import React from "react";
import { LayoutTemplate, Unlink } from "lucide-react";
import { resolveTextTemplateArtifact } from "@clypra-studio/engine";
import { useI18n } from "@/i18n";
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
  const { t } = useI18n();
  const customization = textClip.customization || {};
  const resolvedArtifact = React.useMemo(
    () => resolveTextTemplateArtifact(innerTemplate),
    [innerTemplate],
  );

  return (
    <div className="space-y-4 pt-1">
      {templateDef ? (
        <>
          <div className="flex items-center gap-2.5 rounded-lg border border-border-default/70 bg-surface-elevated/40 p-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent-primary/15 text-accent-primary">
              <LayoutTemplate className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                {t("properties.template.active")}
              </span>
              <span className="block truncate text-xs font-semibold text-text-primary">
                {templateDef.label || templateDef.name || textClip.templateId}
              </span>
            </div>
            <button
              type="button"
              onClick={onDetach}
              title={t("properties.template.detachHint")}
              aria-label={t("properties.template.detachHint")}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border-default px-2 text-[11px] font-medium text-text-secondary transition-colors hover:border-red-400/50 hover:bg-red-500/10 hover:text-red-300"
            >
              <Unlink className="h-3 w-3" aria-hidden="true" />
              {t("properties.template.detach")}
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
                  if (nodeId === firstNodeId) {
                    nextControlValues.fontFamily = font;
                  }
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
