import type { CaptionCue } from "@/types/captions";
import type { CaptionPacingPreset } from "@/features/subtitles/segmentation";
import type { TemplateDefinition } from "@/features/text-templates/types";
import type { CaptionTypographyStyle } from "@/features/subtitles/customCaptionStyles";

// ─── Shared union types ───────────────────────────────────────────────────────

export type CaptionStylingTier = "templates" | "plain";

// ─── Typography style state shape ────────────────────────────────────────────

export type TypographyState = CaptionTypographyStyle;

// ─── Sub-component prop interfaces ───────────────────────────────────────────

export interface CaptionStylePickerProps {
  collection: "catalog" | "kinetic";
  templates: TemplateDefinition[];
  catalogStatus: string;
  catalogError: string | null;
  selectedTemplateId: string | null;
  selectedKineticId: string | null;
  reduceKineticMotion: boolean;
  onReduceKineticMotionChange: (value: boolean) => void;
  isApplyingTemplate: boolean;
  onApplyTemplate: (template: TemplateDefinition | null) => Promise<void>;
  onKineticStyleApplied: (styleId: string | null) => void;
}

export interface CaptionGeneratePanelProps {
  mode: "standard" | "kinetic";
  selectedModel: string | null;
  captionLanguage: string;
  isModelDownloaded: boolean;
  hasSelectedTemplate: boolean;
  hasSelectedMediaClips: boolean;
  pacingPreset: CaptionPacingPreset;
  pacingOptions?: CaptionPacingPreset[];
  /**
   * The panel calls this to run the full generation pipeline.
   * It receives its own local progress and job-ID setters so the hook can
   * drive the panel's visual states from inside the async function.
   */
  onGenerate: (
    progressSetter: (v: string | null) => void,
    activeJobIdSetter: (v: string | null) => void,
  ) => Promise<void>;
  onPacingChange: (preset: CaptionPacingPreset) => void;
  onOpenSettings: () => void;
}

export interface CaptionTypographyProps extends TypographyState {
  previewText?: string;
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
