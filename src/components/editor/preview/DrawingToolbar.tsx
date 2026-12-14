import React from "react";
import { Pencil, Eraser, Undo2, Redo2, Check } from "lucide-react";
import { useI18n } from "@/i18n";
import { useHistoryStore } from "@/store/historyStore";
import {
  DEFAULT_DRAWING_COLORS,
  type DrawingToolMode,
} from "@/types/drawing";

interface DrawingToolbarProps {
  tool: DrawingToolMode;
  onToolChange: (tool: DrawingToolMode) => void;
  color: string;
  onColorChange: (color: string) => void;
  sizeRatio: number;
  onSizeRatioChange: (sizeRatio: number) => void;
  onDone: () => void;
}

export const DrawingToolbar: React.FC<DrawingToolbarProps> = ({
  tool,
  onToolChange,
  color,
  onColorChange,
  sizeRatio,
  onSizeRatioChange,
  onDone,
}) => {
  const { t } = useI18n();
  const canUndo = useHistoryStore((s) => s.state.canUndo);
  const canRedo = useHistoryStore((s) => s.state.canRedo);
  const undo = useHistoryStore((s) => s.undo);
  const redo = useHistoryStore((s) => s.redo);

  return (
    <div
      data-testid="drawing-toolbar"
      onPointerDown={(e) => e.stopPropagation()}
      className="pointer-events-auto absolute top-3 left-1/2 -translate-x-1/2 z-40 flex flex-wrap items-center gap-2 rounded-xl border border-border-default bg-surface-panel/95 px-3 py-1.5 shadow-xl backdrop-blur-md"
    >
      {/* Pencil / Eraser */}
      <div className="flex items-center gap-1 rounded-lg bg-surface-elevated p-0.5 border border-border-subtle">
        <button
          type="button"
          onClick={() => onToolChange("pencil")}
          aria-pressed={tool === "pencil"}
          aria-label={t("drawing.tool.pencil")}
          title={t("drawing.tool.pencil")}
          className={`p-1.5 rounded-md transition-colors cursor-pointer ${
            tool === "pencil"
              ? "bg-accent-primary text-white shadow-xs"
              : "text-text-secondary hover:text-text-primary hover:bg-surface-hover"
          }`}
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onToolChange("eraser")}
          aria-pressed={tool === "eraser"}
          aria-label={t("drawing.tool.eraser")}
          title={t("drawing.tool.eraser")}
          className={`p-1.5 rounded-md transition-colors cursor-pointer ${
            tool === "eraser"
              ? "bg-accent-primary text-white shadow-xs"
              : "text-text-secondary hover:text-text-primary hover:bg-surface-hover"
          }`}
        >
          <Eraser className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Color Swatches + Custom Color Picker */}
      <div className="flex items-center gap-1">
        {DEFAULT_DRAWING_COLORS.map((swatch) => {
          const isSelected = color.toLowerCase() === swatch.toLowerCase();
          return (
            <button
              key={swatch}
              type="button"
              onClick={() => {
                onColorChange(swatch);
                if (tool === "eraser") onToolChange("pencil");
              }}
              aria-label={swatch}
              title={swatch}
              className={`w-4 h-4 rounded-full border transition-transform cursor-pointer ${
                isSelected
                  ? "scale-115 border-white ring-2 ring-accent-primary"
                  : "border-white/30 hover:scale-110"
              }`}
              style={{ backgroundColor: swatch }}
            />
          );
        })}
        <label
          className="relative w-5 h-5 rounded-full border border-border-default overflow-hidden cursor-pointer flex items-center justify-center bg-surface-elevated ml-0.5"
          title={t("drawing.tool.colorPicker")}
        >
          <input
            type="color"
            value={color}
            aria-label={t("drawing.tool.colorPicker")}
            onChange={(e) => {
              onColorChange(e.target.value);
              if (tool === "eraser") onToolChange("pencil");
            }}
            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
          />
          <span
            className="w-3 h-3 rounded-full border border-white/40"
            style={{ backgroundColor: color }}
          />
        </label>
      </div>

      {/* Brush Size */}
      <div className="flex items-center gap-1.5 pl-1 border-l border-border-subtle">
        <span className="text-[10px] text-text-muted">
          {t("drawing.tool.size")}
        </span>
        <input
          type="range"
          min={0.003}
          max={0.03}
          step={0.001}
          value={sizeRatio}
          aria-label={t("drawing.tool.size")}
          onChange={(e) => onSizeRatioChange(Number(e.target.value))}
          className="w-16 accent-accent-primary cursor-pointer"
        />
      </div>

      {/* Undo / Redo */}
      <div className="flex items-center gap-0.5 pl-1 border-l border-border-subtle">
        <button
          type="button"
          onClick={() => undo()}
          disabled={!canUndo}
          aria-label={t("common.actions.undo")}
          title={t("common.actions.undo")}
          className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-surface-hover disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => redo()}
          disabled={!canRedo}
          aria-label={t("common.actions.redo")}
          title={t("common.actions.redo")}
          className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-surface-hover disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <Redo2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Done */}
      <button
        type="button"
        onClick={onDone}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-accent-primary hover:bg-accent-hover text-xs font-semibold text-white transition-colors cursor-pointer"
      >
        <Check className="w-3.5 h-3.5" />
        <span>{t("drawing.tool.done")}</span>
      </button>
    </div>
  );
};
