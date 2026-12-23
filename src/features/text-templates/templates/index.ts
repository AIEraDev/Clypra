import { TemplateDefinition } from "../types";
import { CROWN_OF_THORNS_TEMPLATE } from "./crownOfThorns";
import { EDITORIAL_FOCUS_TEMPLATE } from "./editorialFocus";
import { EDITORIAL_VERDICT_TEMPLATE } from "./editorialVerdict";
import { INTERVIEW_PULL_QUOTE_TEMPLATE } from "./interviewPullQuote";
import { STACKED_STORY_TEMPLATE } from "./stackedStory";

// ============================================================================
// ALL TEMPLATES - NOW FETCHED DYNAMICALLY FROM API
// ============================================================================

/**
 * @deprecated Templates are now fetched dynamically from the API.
 * Use templateStore to load templates instead.
 */
export const ALL_TEMPLATES: TemplateDefinition[] = [
  {
    id: CROWN_OF_THORNS_TEMPLATE.metadata.id,
    name: CROWN_OF_THORNS_TEMPLATE.metadata.label,
    label: CROWN_OF_THORNS_TEMPLATE.metadata.label,
    category: CROWN_OF_THORNS_TEMPLATE.metadata.category as TemplateDefinition["category"],
    description: CROWN_OF_THORNS_TEMPLATE.metadata.description,
    tags: [...CROWN_OF_THORNS_TEMPLATE.metadata.tags],
    duration: CROWN_OF_THORNS_TEMPLATE.timing.duration,
    canvasWidth: CROWN_OF_THORNS_TEMPLATE.document.canvas.width,
    canvasHeight: CROWN_OF_THORNS_TEMPLATE.document.canvas.height,
    templateData: CROWN_OF_THORNS_TEMPLATE,
    lottieData: CROWN_OF_THORNS_TEMPLATE,
  },
  {
    id: EDITORIAL_FOCUS_TEMPLATE.metadata.id,
    name: EDITORIAL_FOCUS_TEMPLATE.metadata.label,
    label: EDITORIAL_FOCUS_TEMPLATE.metadata.label,
    category: EDITORIAL_FOCUS_TEMPLATE.metadata.category as TemplateDefinition["category"],
    description: EDITORIAL_FOCUS_TEMPLATE.metadata.description,
    tags: [...EDITORIAL_FOCUS_TEMPLATE.metadata.tags],
    duration: EDITORIAL_FOCUS_TEMPLATE.timing.duration,
    canvasWidth: EDITORIAL_FOCUS_TEMPLATE.document.canvas.width,
    canvasHeight: EDITORIAL_FOCUS_TEMPLATE.document.canvas.height,
    templateData: EDITORIAL_FOCUS_TEMPLATE,
    lottieData: EDITORIAL_FOCUS_TEMPLATE,
  },
  {
    id: EDITORIAL_VERDICT_TEMPLATE.metadata.id,
    name: EDITORIAL_VERDICT_TEMPLATE.metadata.label,
    label: EDITORIAL_VERDICT_TEMPLATE.metadata.label,
    category: EDITORIAL_VERDICT_TEMPLATE.metadata.category as TemplateDefinition["category"],
    description: EDITORIAL_VERDICT_TEMPLATE.metadata.description,
    tags: [...EDITORIAL_VERDICT_TEMPLATE.metadata.tags],
    duration: EDITORIAL_VERDICT_TEMPLATE.timing.duration,
    canvasWidth: EDITORIAL_VERDICT_TEMPLATE.document.canvas.width,
    canvasHeight: EDITORIAL_VERDICT_TEMPLATE.document.canvas.height,
    templateData: EDITORIAL_VERDICT_TEMPLATE,
    lottieData: EDITORIAL_VERDICT_TEMPLATE,
  },
  {
    id: INTERVIEW_PULL_QUOTE_TEMPLATE.metadata.id,
    name: INTERVIEW_PULL_QUOTE_TEMPLATE.metadata.label,
    label: INTERVIEW_PULL_QUOTE_TEMPLATE.metadata.label,
    category: INTERVIEW_PULL_QUOTE_TEMPLATE.metadata.category as TemplateDefinition["category"],
    description: INTERVIEW_PULL_QUOTE_TEMPLATE.metadata.description,
    tags: [...INTERVIEW_PULL_QUOTE_TEMPLATE.metadata.tags],
    duration: INTERVIEW_PULL_QUOTE_TEMPLATE.timing.duration,
    canvasWidth: INTERVIEW_PULL_QUOTE_TEMPLATE.document.canvas.width,
    canvasHeight: INTERVIEW_PULL_QUOTE_TEMPLATE.document.canvas.height,
    templateData: INTERVIEW_PULL_QUOTE_TEMPLATE,
    lottieData: INTERVIEW_PULL_QUOTE_TEMPLATE,
  },
  {
    id: STACKED_STORY_TEMPLATE.metadata.id,
    name: STACKED_STORY_TEMPLATE.metadata.label,
    label: STACKED_STORY_TEMPLATE.metadata.label,
    category: STACKED_STORY_TEMPLATE.metadata.category as TemplateDefinition["category"],
    description: STACKED_STORY_TEMPLATE.metadata.description,
    tags: [...STACKED_STORY_TEMPLATE.metadata.tags],
    duration: STACKED_STORY_TEMPLATE.timing.duration,
    canvasWidth: STACKED_STORY_TEMPLATE.document.canvas.width,
    canvasHeight: STACKED_STORY_TEMPLATE.document.canvas.height,
    templateData: STACKED_STORY_TEMPLATE,
    lottieData: STACKED_STORY_TEMPLATE,
  },
];
