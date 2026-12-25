package com.clypra.mobile.prototype.model

/**
 * Unified remote catalog models matching all 9 Clypra Desktop Studio API catalogs:
 * textEffectsApi, captionCatalogStore, animationCatalog, mediaAnimationCatalog,
 * stickersApi, filtersApi, videoEffectsApi, transitionsApi, audioLibraryApi, clipsApi.
 */
enum class CatalogKind(val displayName: String) {
    TEXT_EFFECT("Text Effects"),
    TEXT_TEMPLATE("Text Templates"),
    CAPTION_STYLE("Caption Styles"),
    TEXT_ANIMATION("Text Animations"),
    MEDIA_ANIMATION("Media Animations"),
    STICKER("Stickers"),
    FILTER("Filters & LUTs"),
    VIDEO_EFFECT("Video Effects"),
    TRANSITION("Transitions"),
    AUDIO("Audio Library"),
    STOCK_CLIP("Stock Clips")
}

data class CatalogItem(
    val id: String,
    val kind: CatalogKind,
    val category: String,
    val title: String,
    val revisionId: String,
    val contentHash: String,
    val colorSeedHex: Long,
    val isBuiltIn: Boolean = false,
    val durationSec: Double? = null
)

data class CatalogFetchResult(
    val items: List<CatalogItem>,
    val isFromOfflineCache: Boolean,
    val message: String? = null
)

/**
 * Mock repository mirroring desktop revision-pinned caching (revisionId + contentHash)
 * and offline built-in fallback behavior. Swap implementation in Stage 6 for real HTTP + LRU disk cache.
 */
class CatalogRepository {
    private val cachedIds = mutableSetOf<String>()

    fun isCached(id: String): Boolean = cachedIds.contains(id)

    val cachedCount: Int get() = cachedIds.size

    fun clearCache(): Int {
        val count = cachedIds.size
        cachedIds.clear()
        return count
    }

    fun markCached(item: CatalogItem) {
        cachedIds.add(item.id)
    }

    fun fetch(kind: CatalogKind, isOnline: Boolean): CatalogFetchResult {
        val all = allCatalogItems.filter { it.kind == kind }
        return if (isOnline) {
            all.filter { it.isBuiltIn }.forEach { cachedIds.add(it.id) }
            CatalogFetchResult(items = all, isFromOfflineCache = false)
        } else {
            val available = all.filter { it.isBuiltIn || cachedIds.contains(it.id) }
            CatalogFetchResult(
                items = available,
                isFromOfflineCache = true,
                message = "Offline — showing built-in and cached ${kind.displayName.lowercase()}."
            )
        }
    }

    companion object {
        val allCatalogItems: List<CatalogItem> = listOf(
            // Text Effects & Templates
            CatalogItem("tx-plain", CatalogKind.TEXT_EFFECT, "Basic", "Plain Clean", "rev-1", "sha256:tx01", 0xFF5C3D1E, isBuiltIn = true),
            CatalogItem("tx-neon", CatalogKind.TEXT_EFFECT, "Glow", "Neon Cyan Glow", "rev-3", "sha256:tx02", 0xFF2B6F84, isBuiltIn = false),
            CatalogItem("tx-gold", CatalogKind.TEXT_EFFECT, "Luxury", "Gold Foil", "rev-2", "sha256:tx03", 0xFF8C6B28, isBuiltIn = false),
            CatalogItem("tt-lower", CatalogKind.TEXT_TEMPLATE, "Broadcast", "Lower Third Bar", "rev-4", "sha256:tt01", 0xFF354A6E, isBuiltIn = true),
            CatalogItem("tt-title", CatalogKind.TEXT_TEMPLATE, "Opener", "Bold Launch Title", "rev-2", "sha256:tt02", 0xFF5C3D1E, isBuiltIn = false),

            // Caption Styles
            CatalogItem("cap-box", CatalogKind.CAPTION_STYLE, "Social", "High-Contrast Box", "rev-1", "sha256:cp01", 0xFF4B2E4D, isBuiltIn = true),
            CatalogItem("cap-karaoke", CatalogKind.CAPTION_STYLE, "Dynamic", "Pop Highlight", "rev-5", "sha256:cp02", 0xFF6B3570, isBuiltIn = false),
            CatalogItem("cap-min", CatalogKind.CAPTION_STYLE, "Minimal", "Clean Subtitle", "rev-1", "sha256:cp03", 0xFF3E4A59, isBuiltIn = true),

            // Animations (Text & Media)
            CatalogItem("ta-pop", CatalogKind.TEXT_ANIMATION, "In", "Pop Bounce", "rev-1", "sha256:ta01", 0xFF3B65B0, isBuiltIn = true),
            CatalogItem("ta-type", CatalogKind.TEXT_ANIMATION, "In", "Typewriter", "rev-2", "sha256:ta02", 0xFF4C3691, isBuiltIn = false),
            CatalogItem("ma-zoom", CatalogKind.MEDIA_ANIMATION, "In", "Smooth Zoom In", "rev-1", "sha256:ma01", 0xFF2E6E65, isBuiltIn = true),
            CatalogItem("ma-fade", CatalogKind.MEDIA_ANIMATION, "Out", "Soft Fade Out", "rev-1", "sha256:ma02", 0xFF28477F, isBuiltIn = true),

            // Stickers
            CatalogItem("st-star", CatalogKind.STICKER, "Shapes", "Sparkle Burst", "rev-1", "sha256:st01", 0xFF7A5B2E, isBuiltIn = true),
            CatalogItem("st-sub", CatalogKind.STICKER, "Social", "Subscribe Pill", "rev-3", "sha256:st02", 0xFF8C3636, isBuiltIn = false),
            CatalogItem("st-arrow", CatalogKind.STICKER, "Callouts", "Pointer Arrow", "rev-2", "sha256:st03", 0xFF2A7D99, isBuiltIn = false),

            // Filters & LUTs
            CatalogItem("flt-none", CatalogKind.FILTER, "Core", "None", "rev-1", "sha256:fl00", 0xFF27313B, isBuiltIn = true),
            CatalogItem("flt-cin", CatalogKind.FILTER, "Cinema", "Cinematic", "rev-2", "sha256:fl01", 0xFF1E3A5F, isBuiltIn = true),
            CatalogItem("flt-warm", CatalogKind.FILTER, "Film", "Warm Golden", "rev-1", "sha256:fl02", 0xFF92400E, isBuiltIn = true),
            CatalogItem("flt-cool", CatalogKind.FILTER, "Mood", "Arctic Cool", "rev-1", "sha256:fl03", 0xFF0C4A6E, isBuiltIn = true),
            CatalogItem("flt-bw", CatalogKind.FILTER, "Mono", "B&W Contrast", "rev-1", "sha256:fl04", 0xFF374151, isBuiltIn = true),
            CatalogItem("flt-kodak", CatalogKind.FILTER, "LUTs", "Analog 2383 LUT", "rev-4", "sha256:fl05", 0xFF6B4E2E, isBuiltIn = false),

            // Video Effects
            CatalogItem("fx-none", CatalogKind.VIDEO_EFFECT, "Core", "None", "rev-1", "sha256:fx00", 0xFF27313B, isBuiltIn = true),
            CatalogItem("fx-blur", CatalogKind.VIDEO_EFFECT, "Lens", "Blur", "rev-1", "sha256:fx01", 0xFF35414E, isBuiltIn = true),
            CatalogItem("fx-glow", CatalogKind.VIDEO_EFFECT, "Light", "Glow", "rev-2", "sha256:fx02", 0xFF4C3691, isBuiltIn = true),
            CatalogItem("fx-grain", CatalogKind.VIDEO_EFFECT, "Retro", "Film Grain", "rev-1", "sha256:fx03", 0xFF4B4237, isBuiltIn = true),
            CatalogItem("fx-prism", CatalogKind.VIDEO_EFFECT, "Stylize", "Chromatic Prism", "rev-3", "sha256:fx04", 0xFF2B6F84, isBuiltIn = false),

            // Transitions
            CatalogItem("tr-fade", CatalogKind.TRANSITION, "Basic", "Fade", "rev-1", "sha256:tr01", 0xFF28477F, isBuiltIn = true, durationSec = 0.5),
            CatalogItem("tr-dissolve", CatalogKind.TRANSITION, "Basic", "Dissolve", "rev-1", "sha256:tr02", 0xFF3B65B0, isBuiltIn = true, durationSec = 0.6),
            CatalogItem("tr-slide", CatalogKind.TRANSITION, "Motion", "Slide Left", "rev-2", "sha256:tr03", 0xFF56428A, isBuiltIn = false, durationSec = 0.4),

            // Audio Library
            CatalogItem("aud-lofi", CatalogKind.AUDIO, "Music", "LoFi Warm Beat", "rev-1", "sha256:au01", 0xFF1F6A59, isBuiltIn = true, durationSec = 45.0),
            CatalogItem("aud-synth", CatalogKind.AUDIO, "Music", "Upbeat Synth Intro", "rev-2", "sha256:au02", 0xFF235C4F, isBuiltIn = false, durationSec = 28.0),
            CatalogItem("aud-whoosh", CatalogKind.AUDIO, "SFX", "Whoosh Transition", "rev-1", "sha256:au03", 0xFF194D42, isBuiltIn = true, durationSec = 2.0),

            // Stock Clips
            CatalogItem("sc-city", CatalogKind.STOCK_CLIP, "Urban", "City Skyline Dusk", "rev-1", "sha256:sc01", 0xFF2E6E65, isBuiltIn = false, durationSec = 8.0),
            CatalogItem("sc-ocean", CatalogKind.STOCK_CLIP, "Nature", "Aerial Ocean Waves", "rev-2", "sha256:sc02", 0xFF1E5F74, isBuiltIn = false, durationSec = 10.0)
        )
    }
}
