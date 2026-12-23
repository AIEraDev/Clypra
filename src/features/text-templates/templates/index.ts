import { TemplateDefinition } from "../types";
import { CROWN_OF_THORNS_TEMPLATE } from "./crownOfThorns";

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
];
