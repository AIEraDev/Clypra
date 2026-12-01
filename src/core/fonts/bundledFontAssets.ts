/**
 * Bundled font assets shared by browser-worker and native registration.
 *
 * Keep family aliases here with the asset URL. Metadata such as weights and
 * categories remains in fontRegistry.ts; this file is the single asset map
 * used by every renderer that must load the actual bytes.
 */

import interUrl from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import montserratUrl from "@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2?url";
import geistUrl from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import spaceGroteskUrl from "@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2?url";
import robotoUrl from "@fontsource-variable/roboto/files/roboto-latin-wght-normal.woff2?url";
import outfitUrl from "@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2?url";
import robotoCondensedUrl from "@fontsource-variable/roboto-condensed/files/roboto-condensed-latin-wght-normal.woff2?url";
import openSansUrl from "@fontsource-variable/open-sans/files/open-sans-latin-wght-normal.woff2?url";
import ralewayUrl from "@fontsource-variable/raleway/files/raleway-latin-wght-normal.woff2?url";
import oswaldUrl from "@fontsource-variable/oswald/files/oswald-latin-wght-normal.woff2?url";
import playfairDisplayUrl from "@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2?url";
import nunitoUrl from "@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2?url";
import dancingScriptUrl from "@fontsource-variable/dancing-script/files/dancing-script-latin-wght-normal.woff2?url";
import latoUrl from "@fontsource/lato/files/lato-latin-400-normal.woff2?url";
import antonUrl from "@fontsource/anton/files/anton-latin-400-normal.woff2?url";
import bebasNeueUrl from "@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff2?url";
import poppinsUrl from "@fontsource/poppins/files/poppins-latin-400-normal.woff2?url";
import permanentMarkerUrl from "@fontsource/permanent-marker/files/permanent-marker-latin-400-normal.woff2?url";
import bangersUrl from "@fontsource/bangers/files/bangers-latin-400-normal.woff2?url";
import pressStartUrl from "@fontsource/press-start-2p/files/press-start-2p-latin-400-normal.woff2?url";
import pacificoUrl from "@fontsource/pacifico/files/pacifico-latin-400-normal.woff2?url";

export interface BundledFontAsset {
  readonly url: string;
  readonly aliases: readonly string[];
}

export const BUNDLED_FONT_ASSETS: readonly BundledFontAsset[] = [
  { url: interUrl, aliases: ["Inter", "Inter Variable"] },
  { url: montserratUrl, aliases: ["Montserrat", "Montserrat Variable"] },
  { url: geistUrl, aliases: ["Geist", "Geist Variable"] },
  { url: spaceGroteskUrl, aliases: ["Space Grotesk", "Space Grotesk Variable"] },
  { url: robotoUrl, aliases: ["Roboto", "Roboto Variable"] },
  { url: outfitUrl, aliases: ["Outfit", "Outfit Variable"] },
  { url: robotoCondensedUrl, aliases: ["Roboto Condensed", "Roboto Condensed Variable"] },
  { url: openSansUrl, aliases: ["Open Sans", "Open Sans Variable"] },
  { url: ralewayUrl, aliases: ["Raleway", "Raleway Variable"] },
  { url: oswaldUrl, aliases: ["Oswald", "Oswald Variable"] },
  { url: playfairDisplayUrl, aliases: ["Playfair Display", "Playfair Display Variable"] },
  { url: nunitoUrl, aliases: ["Nunito", "Nunito Variable"] },
  { url: dancingScriptUrl, aliases: ["Dancing Script", "Dancing Script Variable"] },
  { url: latoUrl, aliases: ["Lato"] },
  { url: antonUrl, aliases: ["Anton"] },
  { url: bebasNeueUrl, aliases: ["Bebas Neue"] },
  { url: poppinsUrl, aliases: ["Poppins"] },
  { url: permanentMarkerUrl, aliases: ["Permanent Marker"] },
  { url: bangersUrl, aliases: ["Bangers"] },
  { url: pressStartUrl, aliases: ["Press Start 2P"] },
  { url: pacificoUrl, aliases: ["Pacifico"] },
];

/** Family names safe for caption and text controls, derived from the shared
 * asset map used by every renderer. */
export const BUNDLED_FONT_FAMILIES: readonly string[] = [
  ...new Set(BUNDLED_FONT_ASSETS.flatMap(({ aliases }) => aliases)),
];
