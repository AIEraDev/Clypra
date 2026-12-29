import {
  resolveTextTemplateArtifact,
  TEXT_TEMPLATE_RENDERER_VERSION,
  type TextTemplateArtifact,
} from "@clypra-studio/engine";
import { checkVersionCompatibility } from "@/lib/app/versionCompatibility";

export interface TemplateRendererCompatibility {
  compatible: boolean;
  requiredVersion?: string;
  currentVersion: string;
  message?: string;
}

export function checkTemplateRendererCompatibility(
  input: unknown,
  currentVersion: string = TEXT_TEMPLATE_RENDERER_VERSION,
): TemplateRendererCompatibility {
  const artifact = resolveTextTemplateArtifact(input);
  const requiredVersion = artifact?.revision?.rendererVersion;
  const result = checkVersionCompatibility(
    requiredVersion ? { minRendererVersion: requiredVersion } : null,
    { currentRendererVersion: currentVersion },
  );
  if (result.compatible) {
    return { compatible: true, requiredVersion, currentVersion };
  }
  return {
    compatible: false,
    requiredVersion,
    currentVersion,
    message: `Template requires renderer ${requiredVersion}, but this editor supports ${currentVersion}. Update Clypra before rendering it.`,
  };
}

export function assertTemplateRendererCompatible(
  artifact: TextTemplateArtifact,
  currentVersion: string = TEXT_TEMPLATE_RENDERER_VERSION,
): void {
  const compatibility = checkTemplateRendererCompatibility(artifact, currentVersion);
  if (!compatibility.compatible) throw new Error(compatibility.message);
}
