import React, { useState, useMemo, useEffect, useRef } from "react";
import { CustomSelect } from "@/components/ui/primitives/CustomSelect";
import { Type } from "lucide-react";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";
import { resolveTextTemplateArtifact } from "@clypra-studio/engine";
import {
  FONT_PICKER_OPTIONS,
  resolveFontPickerValue,
} from "../../data/fontData";

interface TemplateLayerEditorProps {
  template: any;
  customization: any;
  onChange: (customization: any) => void;
}

interface TemplateLayerItem {
  id: string;
  kind: "text" | "shape";
  role?: string;
  name: string;
  defaultText: string;
  defaultColor: string;
  defaultFontFamily: string;
  defaultFitPolicy: "wrap" | "shrink" | "expand-panel" | "clip";
}

const TemplateLayerTextInput = React.memo<{
  value: string;
  onChange: (value: string) => void;
}>(({ value, onChange }) => {
  const [draft, setDraft] = useState(value);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current || value === draft) {
      setDraft(value);
    }
  }, [value, draft]);

  return (
    <textarea
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onBlur={() => {
        focusedRef.current = false;
        if (draft !== value) onChange(draft);
      }}
      onChange={(e) => {
        const nextValue = e.target.value;
        setDraft(nextValue);
        onChange(nextValue);
      }}
      rows={2}
      className="w-full bg-surface-input border border-border-default rounded-md py-1.5 px-2 text-xs text-text-primary outline-none focus:border-accent-primary resize-none selectable"
    />
  );
});

export const TemplateLayerEditor: React.FC<TemplateLayerEditorProps> = ({
  template,
  customization = {},
  onChange,
}) => {
  const { t } = useI18n();
  const [expandedLayerId, setExpandedLayerId] = useState<string | null>(null);

  // Extract layers from either modern TextTemplateArtifact (document.nodes) or legacy template.layers
  const layers: TemplateLayerItem[] = useMemo(() => {
    const artifact = resolveTextTemplateArtifact(template);
    if (artifact?.document?.nodes) {
      const textNodes = artifact.document.nodes.filter(
        (n: any) => n.type === "text" && n.editable !== false,
      );
      if (textNodes.length > 0) {
        return textNodes.map((n: any) => ({
          id: n.id,
          kind: "text" as const,
          role: n.role,
          name: n.name || n.id.replace(/-layer|-node/g, " ").replace(/-/g, " "),
          defaultText: n.text || "",
          defaultColor: n.style?.textColor || "#ffffff",
          defaultFontFamily: n.style?.fontFamily || "Inter Variable",
          defaultFitPolicy: n.fitPolicy || n.style?.overflow || "shrink",
        }));
      }
    }

    // Fallback to legacy template.layers
    const rawLayers = (template as any)?.layers || [];
    if (Array.isArray(rawLayers) && rawLayers.length > 0) {
      return rawLayers.map((l: any) => ({
        id: l.id,
        kind: (l.kind || (l.content !== undefined ? "text" : "shape")) as
          | "text"
          | "shape",
        role: l.role,
        name: l.name || l.id.replace(/-layer|-fill/g, " ").replace(/-/g, " "),
        defaultText: l.content || "",
        defaultColor: l.color || l.fill || "#ffffff",
        defaultFontFamily: l.fontFamily || "Inter Variable",
        defaultFitPolicy: l.fitPolicy || l.overflow || "shrink",
      }));
    }

    return [];
  }, [template]);

  // Automatically expand the first layer when loaded
  useEffect(() => {
    if (layers.length > 0 && expandedLayerId === null) {
      setExpandedLayerId(layers[0].id);
    }
  }, [layers, expandedLayerId]);

  const handleLayerTextChange = (
    layerId: string,
    text: string,
    role?: string,
  ) => {
    const nextCustomization = { ...customization };

    if (role === "primary" || layerId === layers[0]?.id) {
      nextCustomization.primaryText = text;
    } else if (role === "secondary") {
      nextCustomization.secondaryText = text;
    } else if (role === "accent") {
      nextCustomization.accentText = text;
    }

    nextCustomization.layerTexts = {
      ...(nextCustomization.layerTexts || {}),
      [layerId]: text,
    };

    onChange(nextCustomization);
  };

  const handleLayerFontChange = (
    layerId: string,
    font: string,
    role?: string,
  ) => {
    const nextCustomization = { ...customization };

    if (role === "primary" || layerId === layers[0]?.id) {
      nextCustomization.primaryFontFamily = font;
    } else if (role === "secondary") {
      nextCustomization.secondaryFontFamily = font;
    }

    nextCustomization.layerFontFamilies = {
      ...(nextCustomization.layerFontFamilies || {}),
      [layerId]: font,
    };

    onChange(nextCustomization);
  };

  const handleLayerColorChange = (
    layerId: string,
    color: string,
    role?: string,
  ) => {
    const nextCustomization = { ...customization };

    if (role === "primary" || layerId === layers[0]?.id) {
      nextCustomization.primaryColor = color;
    } else if (role === "secondary") {
      nextCustomization.secondaryColor = color;
    }

    nextCustomization.layerColors = {
      ...(nextCustomization.layerColors || {}),
      [layerId]: color,
    };

    onChange(nextCustomization);
  };

  const handleLayerFitPolicyChange = (
    layerId: string,
    fitPolicy: "wrap" | "shrink" | "expand-panel" | "clip",
  ) => {
    const nextCustomization = {
      ...customization,
      layerFitPolicies: {
        ...(customization.layerFitPolicies || {}),
        [layerId]: fitPolicy,
      },
    };
    onChange(nextCustomization);
  };

  const toggleExpand = (layerId: string) => {
    setExpandedLayerId(expandedLayerId === layerId ? null : layerId);
  };

  if (layers.length === 0) {
    return (
      <div className="text-center py-2 text-xs text-text-muted select-none">
        {t("properties.template.noEditableLayers")}
      </div>
    );
  }

  return (
    <div className="space-y-2 select-none">
      <div className="text-[10px] font-semibold text-text-secondary uppercase tracking-wider mb-2">
        {t("properties.template.layers")}
      </div>

      {layers.map((layer) => {
        const isExpanded = expandedLayerId === layer.id;
        const iconClass = "w-3.5 h-3.5 shrink-0";

        // Retrieve current values with fallback hierarchy
        const roleTextFallback =
          layer.role === "primary" || layer.id === layers[0]?.id
            ? customization.primaryText
            : layer.role === "secondary"
              ? customization.secondaryText
              : layer.role === "accent"
                ? customization.accentText
                : undefined;

        const currentText =
          customization.layerTexts?.[layer.id] !== undefined
            ? customization.layerTexts[layer.id]
            : roleTextFallback
              ? roleTextFallback
              : layer.defaultText;

        const currentFontFamily =
          customization.layerFontFamilies?.[layer.id] !== undefined
            ? customization.layerFontFamilies[layer.id]
            : ((layer.role === "primary" || layer.id === layers[0]?.id
                ? customization.primaryFontFamily
                : layer.role === "secondary"
                  ? customization.secondaryFontFamily
                  : null) ?? layer.defaultFontFamily);

        const currentColor =
          customization.layerColors?.[layer.id] !== undefined
            ? customization.layerColors[layer.id]
            : ((layer.role === "primary" || layer.id === layers[0]?.id
                ? customization.primaryColor
                : layer.role === "secondary"
                  ? customization.secondaryColor
                  : null) ?? layer.defaultColor);

        const currentFitPolicy =
          customization.layerFitPolicies?.[layer.id] ?? layer.defaultFitPolicy;

        return (
          <div
            key={layer.id}
            className="border border-border-default/70 rounded-lg overflow-hidden bg-surface-elevated/40"
          >
            {/* Header */}
            <button
              type="button"
              onClick={() => toggleExpand(layer.id)}
              className="w-full flex items-center justify-between px-2.5 py-2 cursor-pointer hover:bg-surface-hover/50 transition-colors text-left"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Type
                  className={cn(iconClass, "text-accent-primary shrink-0")}
                />
                <span className="text-xs font-medium text-text-primary capitalize truncate">
                  {layer.name}
                </span>
              </div>

              {isExpanded ? (
                <ChevronUpIcon className="w-3.5 h-3.5 text-text-muted shrink-0" />
              ) : (
                <ChevronDownIcon className="w-3.5 h-3.5 text-text-muted shrink-0" />
              )}
            </button>

            {/* Content body */}
            {isExpanded && layer.kind === "text" && (
              <div className="px-2.5 py-2.5 border-t border-border-default/60 space-y-2.5 bg-surface-panel/30">
                {/* Text Content */}
                <div className="space-y-1">
                  <label className="text-[11px] text-text-secondary block font-medium">
                    {t("properties.template.textContent")}
                  </label>
                  <TemplateLayerTextInput
                    value={currentText}
                    onChange={(nextVal) =>
                      handleLayerTextChange(layer.id, nextVal, layer.role)
                    }
                  />
                </div>

                {/* Font Family */}
                <div className="space-y-1">
                  <label className="text-[11px] text-text-secondary block font-medium">
                    {t("properties.template.fontFamily")}
                  </label>
                  <CustomSelect
                    aria-label={t("properties.template.fontFamily")}
                    value={resolveFontPickerValue(currentFontFamily)}
                    options={FONT_PICKER_OPTIONS.map((font) => ({
                      value: font.value,
                      label: font.label,
                      style: { fontFamily: font.value },
                    }))}
                    onChange={(val) =>
                      handleLayerFontChange(layer.id, val, layer.role)
                    }
                  />
                </div>

                {/* Fit Policy */}
                <div className="space-y-1">
                  <label className="text-[11px] text-text-secondary block font-medium">
                    {t("properties.template.fitPolicy")}
                  </label>
                  <CustomSelect
                    aria-label={t("properties.template.fitPolicy")}
                    value={currentFitPolicy}
                    options={[
                      {
                        value: "shrink",
                        label: t("properties.template.fitPolicy.shrink"),
                      },
                      {
                        value: "wrap",
                        label: t("properties.template.fitPolicy.wrap"),
                      },
                      {
                        value: "expand-panel",
                        label: t("properties.template.fitPolicy.expandPanel"),
                      },
                      {
                        value: "clip",
                        label: t("properties.template.fitPolicy.clip"),
                      },
                    ]}
                    onChange={(val) =>
                      handleLayerFitPolicyChange(
                        layer.id,
                        val as "wrap" | "shrink" | "expand-panel" | "clip",
                      )
                    }
                  />
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
