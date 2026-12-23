import { TemplateDefinition } from "../types";
import { CROWN_OF_THORNS_TEMPLATE } from "./crownOfThorns";
import { EDITORIAL_VERDICT_TEMPLATE } from "./editorialVerdict";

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
];
