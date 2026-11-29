import {
  resolveTextTemplateArtifact,
  TEXT_TEMPLATE_RENDERER_VERSION,
  type TextTemplateArtifact,
} from "@clypra-studio/engine";

export interface TemplateRendererCompatibility {
  compatible: boolean;
  requiredVersion?: string;
  currentVersion: string;
  message?: string;
}

function versionParts(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10)).map((part) => Number.isFinite(part) ? part : 0);
}

function isNewerVersion(required: string, current: string): boolean {
  const requiredParts = versionParts(required);
  const currentParts = versionParts(current);
  for (let index = 0; index < Math.max(requiredParts.length, currentParts.length); index += 1) {
    const requiredPart = requiredParts[index] ?? 0;
    const currentPart = currentParts[index] ?? 0;
    if (requiredPart !== currentPart) return requiredPart > currentPart;
  }
  return false;
}

export function checkTemplateRendererCompatibility(
  input: unknown,
  currentVersion: string = TEXT_TEMPLATE_RENDERER_VERSION,
): TemplateRendererCompatibility {
  const artifact = resolveTextTemplateArtifact(input);
  const requiredVersion = artifact?.revision?.rendererVersion;
  if (!requiredVersion || !isNewerVersion(requiredVersion, currentVersion)) {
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
