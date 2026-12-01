import { isTauriRuntime, registerNativeFontBytes } from "@/lib/platform/tauri";
import notoEmojiUrl from "@fontsource/noto-emoji/files/noto-emoji-emoji-400-normal.woff2?url";
import { BUNDLED_FONT_ASSETS } from "./bundledFontAssets";

/** Internal native-only face used for emoji glyphs missing from editor fonts. */
export const NATIVE_EMOJI_FONT_ID = "__clypra_noto_emoji";

// These assets are shared with the worker renderer. Registering a family once
// is sufficient for the native glyph cache; weight/style remain in snapshots.
const BUNDLED_FONTS = BUNDLED_FONT_ASSETS;

const assetByFontId = new Map<string, string>();
for (const font of BUNDLED_FONTS) {
  for (const alias of font.aliases)
    assetByFontId.set(alias.toLowerCase(), font.url);
}

const registrations = new Map<string, Promise<number>>();

function fontIdsKey(fontIds: readonly string[]): string[] {
  return [...new Set(fontIds.map((fontId) => fontId.trim()).filter(Boolean))];
}

async function registerBundledFont(
  fontId: string,
  url: string,
): Promise<number> {
  const existing = registrations.get(fontId.toLowerCase());
  if (existing) return existing;

  const pending = fetch(url)
    .then((response) => {
      if (!response.ok)
        throw new Error(`Unable to load bundled font (${response.status})`);
      return response.arrayBuffer();
    })
    .then((bytes) => registerNativeFontBytes(fontId, bytes));
  registrations.set(fontId.toLowerCase(), pending);
  pending.catch(() => registrations.delete(fontId.toLowerCase()));
  return pending;
}

/**
 * Ensure all known editor fonts referenced by a native frame are available in
 * Rust before the frame is queued. Unknown/custom families intentionally do
 * not get a browser fallback; the native request will report the exact
 * missing-font error.
 */
export async function ensureNativeFontsRegistered(
  fontIds: readonly string[],
): Promise<void> {
  if (!isTauriRuntime()) return;
  const emojiFallback = registerBundledFont(NATIVE_EMOJI_FONT_ID, notoEmojiUrl);
  await Promise.all([
    emojiFallback,
    ...fontIdsKey(fontIds).flatMap((fontId) => {
      const url = assetByFontId.get(fontId.toLowerCase());
      return url ? [registerBundledFont(fontId, url)] : [];
    }),
  ]);
}

export function getBundledNativeFontIds(): string[] {
  return BUNDLED_FONTS.flatMap(({ aliases }) => aliases);
}

/**
 * Low-priority background registration of all remaining bundled fonts with
 * the native Rust rasterizer.
 *
 * Schedules one requestIdleCallback (or setTimeout fallback) that registers
 * every bundled font not already queued. Call this after project startup
 * (or on font-picker focus) so the Rust cache is fully warm before the user
 * browses the font list, without competing with video/audio decode.
 *
 * Safe to call multiple times — already-registered fonts are no-ops due to
 * the `registrations` deduplication map.
 */
export function prewarmNativeFontsOnIdle(): void {
  if (!isTauriRuntime()) return;

  const run = () => {
    // Kick off registration for every bundled font whose promise is not yet in
    // the registrations map. registerBundledFont is idempotent per fontId.
    void Promise.allSettled([
      registerBundledFont(NATIVE_EMOJI_FONT_ID, notoEmojiUrl),
      ...BUNDLED_FONTS.map((font) =>
        registerBundledFont(font.aliases[0], font.url),
      ),
    ]);
  };

  if (typeof requestIdleCallback !== "undefined") {
    requestIdleCallback(() => run(), { timeout: 3000 });
  } else {
    setTimeout(run, 0);
  }
}
