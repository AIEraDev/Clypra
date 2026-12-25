import React from "react";
import { useI18n } from "@/i18n";
import type { Clip, ShapePrimitive, ShapeSpec } from "@/types";
import { DEFAULT_SHAPE_SPEC } from "@/types/motionGraphics";
import { SliderTrack } from "../primitives/SliderTrack";

interface ShapeInspectorSectionProps {
  selectedClip: Clip;
  handleUpdate: (key: string, value: unknown) => void;
}

const PRIMITIVES: ShapePrimitive[] = ["rect", "ellipse", "polygon", "path"];

export const ShapeInspectorSection: React.FC<ShapeInspectorSectionProps> = ({
  selectedClip,
  handleUpdate,
}) => {
  const { t } = useI18n();
  const spec: ShapeSpec = selectedClip.shapeSpec ?? DEFAULT_SHAPE_SPEC;

  const updateSpec = (patch: Partial<ShapeSpec>) => {
    handleUpdate("shapeSpec", { ...spec, ...patch, version: 1 });
  };

  return (
    <div className="p-3 space-y-3 border-b border-border-default">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-text-primary">
          {t("properties.shape.title")}
        </span>
      </div>

      {/* Primitive Selector */}
      <div className="space-y-1">
        <span className="text-[11px] text-text-secondary block">
          {t("properties.shape.primitive")}
        </span>
        <div className="grid grid-cols-4 gap-1">
          {PRIMITIVES.map((primitive) => (
            <button
              key={primitive}
              type="button"
              onClick={() => updateSpec({ primitive })}
              className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                spec.primitive === primitive
                  ? "bg-accent/15 border-accent text-text-primary font-semibold"
                  : "bg-surface-elevated border-border-default text-text-secondary hover:text-text-primary"
              }`}
            >
              {t(`properties.shape.${primitive}`)}
            </button>
          ))}
        </div>
      </div>

      {/* Fill Color */}
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="shape-fill-color"
          className="text-[11px] text-text-secondary"
        >
          {t("properties.shape.fill")}
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id="shape-fill-color"
            type="color"
            value={spec.fill.startsWith("#") ? spec.fill.slice(0, 7) : "#5ab8d4"}
            onChange={(e) => updateSpec({ fill: e.target.value })}
            className="w-7 h-6 rounded border border-border-default bg-transparent cursor-pointer"
          />
          <button
            type="button"
            onClick={() =>
              updateSpec({
                fill: spec.fill === "none" ? DEFAULT_SHAPE_SPEC.fill : "none",
              })
            }
            className="px-1.5 py-0.5 text-[10px] rounded border border-border-default bg-surface-elevated text-text-secondary hover:text-text-primary cursor-pointer"
          >
            {spec.fill === "none"
              ? t("properties.shape.enableFill")
              : t("properties.shape.none")}
          </button>
        </div>
      </div>

      {/* Stroke Color & Width */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="shape-stroke-color"
            className="text-[11px] text-text-secondary"
          >
            {t("properties.shape.stroke")}
          </label>
          <input
            id="shape-stroke-color"
            type="color"
            value={
              spec.stroke.startsWith("#") ? spec.stroke.slice(0, 7) : "#ffffff"
            }
            onChange={(e) => updateSpec({ stroke: e.target.value })}
            className="w-7 h-6 rounded border border-border-default bg-transparent cursor-pointer"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-text-secondary w-20 shrink-0">
            {t("properties.shape.strokeWidth")}
          </span>
          <div className="flex-1 min-w-0">
            <SliderTrack
              value={spec.strokeWidth}
              min={0}
              max={64}
              step={1}
              onChange={(v) => updateSpec({ strokeWidth: Math.round(v) })}
              ariaLabel={t("properties.shape.strokeWidth")}
            />
          </div>
          <span className="text-[11px] text-text-primary w-9 text-right tabular-nums">
            {spec.strokeWidth}px
          </span>
        </div>
      </div>

      {/* Rect Corner Radius */}
      {spec.primitive === "rect" && (
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-text-secondary w-20 shrink-0">
            {t("properties.shape.cornerRadius")}
          </span>
          <div className="flex-1 min-w-0">
            <SliderTrack
              value={spec.cornerRadius ?? 0}
              min={0}
              max={200}
              step={1}
              onChange={(v) => updateSpec({ cornerRadius: Math.round(v) })}
              ariaLabel={t("properties.shape.cornerRadius")}
            />
          </div>
          <span className="text-[11px] text-text-primary w-9 text-right tabular-nums">
            {spec.cornerRadius ?? 0}px
          </span>
        </div>
      )}

      {/* Polygon Sides */}
      {spec.primitive === "polygon" && (
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-text-secondary w-20 shrink-0">
            {t("properties.shape.sides")}
          </span>
          <div className="flex-1 min-w-0">
            <SliderTrack
              value={spec.sides ?? 6}
              min={3}
              max={12}
              step={1}
              onChange={(v) => updateSpec({ sides: Math.round(v) })}
              ariaLabel={t("properties.shape.sides")}
            />
          </div>
          <span className="text-[11px] text-text-primary w-9 text-right tabular-nums">
            {spec.sides ?? 6}
          </span>
        </div>
      )}

      {/* Custom SVG Path Data */}
      {spec.primitive === "path" && (
        <div className="space-y-1">
          <label
            htmlFor="shape-path-data"
            className="text-[11px] text-text-secondary block"
          >
            {t("properties.shape.pathData")}
          </label>
          <input
            id="shape-path-data"
            type="text"
            value={spec.pathData ?? ""}
            placeholder="M 0 0 L 100 0 L 50 100 Z"
            onChange={(e) => updateSpec({ pathData: e.target.value })}
            className="w-full px-2 py-1 text-[11px] font-mono rounded border border-border-default bg-surface-input text-text-primary"
          />
        </div>
      )}
    </div>
  );
};
