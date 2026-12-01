import type { CaptionCue } from "@/types/captions";
import type { CaptionPacingPreset } from "@/features/subtitles/segmentation";
import type { TemplateDefinition } from "@/features/text-templates/types";

// ─── Shared union types ───────────────────────────────────────────────────────

export type CaptionStylingTier = "templates" | "plain";

// ─── Typography style state shape ────────────────────────────────────────────

export interface TypographyState {
  fontFamily: string;
  fontSize: number;
  fontWeight: string | number;
  uppercase: boolean;
  fillColor: string;
  hasStroke: boolean;
  strokeColor: string;
  strokeWidth: number;
  hasShadow: boolean;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetY: number;
  hasBackground: boolean;
  backgroundColor: string;
  backgroundPadding: number;
  backgroundRadius: number;
  verticalPosition: "bottom" | "center" | "top";
  align: "center" | "left" | "right";
}

// ─── Sub-component prop interfaces ───────────────────────────────────────────

export interface CaptionStylePickerProps {
  templates: TemplateDefinition[];
  catalogStatus: string;
  catalogError: string | null;
  selectedTemplateId: string | null;
  isApplyingTemplate: boolean;
  onApplyTemplate: (template: TemplateDefinition) => Promise<void>;
  onRefresh: (force?: boolean) => Promise<void>;
}

export interface CaptionGeneratePanelProps {
  selectedModel: string;
  captionLanguage: string;
  isModelDownloaded: boolean;
  modelProgressBytes: number;
  modelTotalBytes: number;
  hasSelectedTemplate: boolean;
  hasSelectedMediaClips: boolean;
  pacingPreset: CaptionPacingPreset;
  /**
   * The panel calls this to run the full generation pipeline.
   * It receives its own local progress and job-ID setters so the hook can
   * drive the panel's visual states from inside the async function.
   */
  onGenerate: (
    progressSetter: (v: string | null) => void,
    activeJobIdSetter: (v: string | null) => void,
  ) => Promise<void>;
  onDownloadModel: () => Promise<void>;
  onPacingChange: (preset: CaptionPacingPreset) => void;
  onOpenSettings: () => void;
}

export interface CaptionTypographyProps extends TypographyState {
  onStyleChange: (patch: Partial<TypographyState>) => void;
  onReset: () => void;
}

export interface CaptionToolbarProps {
  canImport: boolean;
  canExport: boolean;
  errorMsg: string | null;
  onExportSrt: () => void;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onAddCue: () => void;
}

export interface CaptionCueCardProps {
  cue: CaptionCue;
  index: number;
  canvasWidth: number;
  canvasHeight: number;
  onTextChange: (cue: CaptionCue, text: string) => void;
  onDelete: (cueId: string) => void;
  onSeek: (seconds: number) => void;
}

export interface CaptionCueListProps {
  cues: CaptionCue[];
  canvasWidth: number;
  canvasHeight: number;
  onCueTextChange: (cue: CaptionCue, text: string) => void;
  onCueDelete: (cueId: string) => void;
  onSeek: (seconds: number) => void;
}
