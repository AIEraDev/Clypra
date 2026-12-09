import pixelDissolveManifest from "../../../packs/pixel-dissolve/manifest.json";
import pixelDissolveWgsl from "../../../packs/pixel-dissolve/shader.wgsl?raw";
import pixelDissolveThumb from "../../../packs/pixel-dissolve/thumbnail.png";
import {
  clampPackParams,
  isPackSupported,
  type EffectPackManifestV1,
} from "./effectPack";

export interface BuiltinEffectPack {
  manifest: EffectPackManifestV1;
  wgsl: string;
  thumbnailUrl: string;
}

export const BUILTIN_EFFECT_PACKS: BuiltinEffectPack[] = [
  {
    manifest: pixelDissolveManifest as EffectPackManifestV1,
    wgsl: pixelDissolveWgsl,
    thumbnailUrl: pixelDissolveThumb,
  },
];

export function getBuiltinPacksForCategory(category: string): Array<{
  id: string;
  name: string;
  category: string;
  defaultParams: Record<string, number | boolean | string>;
  packManifest: EffectPackManifestV1;
  wgsl: string;
  previewUrl: string;
}> {
  return BUILTIN_EFFECT_PACKS.filter(
    (p) =>
      p.manifest.category === category && isPackSupported(p.manifest),
  ).map((p) => ({
    id: p.manifest.id,
    name: p.manifest.name,
    category: p.manifest.category,
    defaultParams: clampPackParams(p.manifest),
    packManifest: p.manifest,
    wgsl: p.wgsl,
    previewUrl: p.thumbnailUrl,
  }));
}
