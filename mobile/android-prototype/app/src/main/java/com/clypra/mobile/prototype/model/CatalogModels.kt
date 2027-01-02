package com.clypra.mobile.prototype.model

import com.clypra.mobile.app.ClypraEngine
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/**
 * Unified remote catalog models matching all Clypra Desktop Studio API catalogs:
 * filtersApi, transitionsApi, stickersApi, videoEffectsApi, plus built-in presets
 * for text effects, templates, captions, animations, audio, and stock clips.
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
    BODY_EFFECT("Body Effects"),
    TRANSITION("Transitions"),
    AUDIO("Audio Library"),
    STOCK_CLIP("Stock Clips")
}

/**
 * Resolved visual styling payload fetched from `/text-effects/{cat}/{id}/revisions/{rev}`
 * so canvas overlays render the REAL gradient, outlines, shadows, glow, panel, and skew
 * instead of falling back to a generic category style.
 */
data class TextEffectRenderSpec(
    val sampleText: String = "",
    val fillHex: Long = 0xFFFFFFFF,
    val gradientStartHex: Long? = null,
    val gradientEndHex: Long? = null,
    val strokeEnabled: Boolean = false,
    val strokeHex: Long = 0xFFFFFFFF,
    val strokeWidth: Float = 0f,
    val strokeType: String = "single",
    val shadowEnabled: Boolean = false,
    val shadowHex: Long = 0xFF000000,
    val shadowOffsetX: Float = 0f,
    val shadowOffsetY: Float = 0f,
    val shadowBlur: Float = 0f,
    val glowEnabled: Boolean = false,
    val glowHex: Long = 0xFF7CC4E8,
    val glowBlur: Float = 0f,
    val panelEnabled: Boolean = false,
    val panelHex: Long = 0xFF1E1E26,
    val panelOpacity: Float = 0.85f,
    val skewX: Float = 0f,
    val letterSpacing: Float = 0f,
    val fontWeight: Int = 800,
    /** Exact raw API definition JSON fed straight into desktop's `@clypra-studio/engine` WebView rasterizer. */
    val rawJson: String? = null
) {
    fun toJsonString(): String = org.json.JSONObject().apply {
        put("sampleText", sampleText)
        put("fillHex", fillHex)
        gradientStartHex?.let { put("gradientStartHex", it) }
        gradientEndHex?.let { put("gradientEndHex", it) }
        put("strokeEnabled", strokeEnabled)
        put("strokeHex", strokeHex)
        put("strokeWidth", strokeWidth.toDouble())
        put("strokeType", strokeType)
        put("shadowEnabled", shadowEnabled)
        put("shadowHex", shadowHex)
        put("shadowOffsetX", shadowOffsetX.toDouble())
        put("shadowOffsetY", shadowOffsetY.toDouble())
        put("shadowBlur", shadowBlur.toDouble())
        put("glowEnabled", glowEnabled)
        put("glowHex", glowHex)
        put("glowBlur", glowBlur.toDouble())
        put("panelEnabled", panelEnabled)
        put("panelHex", panelHex)
        put("panelOpacity", panelOpacity.toDouble())
        put("skewX", skewX.toDouble())
        put("letterSpacing", letterSpacing.toDouble())
        put("fontWeight", fontWeight)
        rawJson?.let { put("rawJson", it) }
    }.toString()

    companion object {
        fun fromJsonString(json: String?): TextEffectRenderSpec? = runCatching {
            if (json.isNullOrBlank()) return null
            val o = org.json.JSONObject(json)
            TextEffectRenderSpec(
                sampleText = o.optString("sampleText", ""),
                fillHex = o.optLong("fillHex", 0xFFFFFFFF),
                gradientStartHex = if (o.has("gradientStartHex")) o.optLong("gradientStartHex") else null,
                gradientEndHex = if (o.has("gradientEndHex")) o.optLong("gradientEndHex") else null,
                strokeEnabled = o.optBoolean("strokeEnabled", false),
                strokeHex = o.optLong("strokeHex", 0xFFFFFFFF),
                strokeWidth = o.optDouble("strokeWidth", 0.0).toFloat(),
                strokeType = o.optString("strokeType", "single"),
                shadowEnabled = o.optBoolean("shadowEnabled", false),
                shadowHex = o.optLong("shadowHex", 0xFF000000),
                shadowOffsetX = o.optDouble("shadowOffsetX", 0.0).toFloat(),
                shadowOffsetY = o.optDouble("shadowOffsetY", 0.0).toFloat(),
                shadowBlur = o.optDouble("shadowBlur", 0.0).toFloat(),
                glowEnabled = o.optBoolean("glowEnabled", false),
                glowHex = o.optLong("glowHex", 0xFF7CC4E8),
                glowBlur = o.optDouble("glowBlur", 0.0).toFloat(),
                panelEnabled = o.optBoolean("panelEnabled", false),
                panelHex = o.optLong("panelHex", 0xFF1E1E26),
                panelOpacity = o.optDouble("panelOpacity", 0.85).toFloat(),
                skewX = o.optDouble("skewX", 0.0).toFloat(),
                letterSpacing = o.optDouble("letterSpacing", 0.0).toFloat(),
                fontWeight = o.optInt("fontWeight", 800),
                rawJson = if (o.isNull("rawJson")) null else o.optString("rawJson").ifBlank { null }
            )
        }.getOrNull()
    }
}

/** Editable slot declared by a canonical schemaVersion 4 text template artifact. */
data class TemplateControlDef(
    val id: String,
    val label: String,
    val type: String, // "text" | "color"
    val group: String,
    val defaultValue: String,
    val maxLength: Int? = null
)

/** Parsed timing & controls metadata from a live `/text-templates/{cat}/{id}/revisions/{rev}` payload. */
data class TextTemplateMeta(
    val durationSec: Double,
    val fps: Double,
    val heroTimeSec: Double,
    val durationPolicy: String,
    val controls: List<TemplateControlDef>,
    val rawJson: String
) {
    companion object {
        fun parse(rawJson: String?): TextTemplateMeta? {
            if (rawJson.isNullOrBlank()) return null
            val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return null
            if (obj.optJSONObject("document") == null) return null
            val timing = obj.optJSONObject("timing")
            val dur = (timing?.optDouble("duration", 4.0) ?: 4.0).coerceAtLeast(0.5)
            val fps = (timing?.optDouble("fps", 30.0) ?: 30.0).coerceIn(12.0, 60.0)
            val policy = timing?.optString("durationPolicy", "stretch").orEmpty().ifBlank { "stretch" }
            val introEnd = timing?.optJSONObject("intro")?.optDouble("end", Double.NaN)
            val outroStart = timing?.optJSONObject("outro")?.optDouble("start", Double.NaN)
            val hero = when {
                introEnd != null && introEnd.isFinite() && introEnd > 0.0 ->
                    minOf(dur * 0.72, maxOf(0.35, introEnd + 0.15))
                outroStart != null && outroStart.isFinite() && outroStart > 0.4 ->
                    maxOf(0.35, minOf(dur * 0.55, outroStart * 0.55))
                else -> minOf(1.2, maxOf(0.35, dur * 0.45))
            }
            val controls = mutableListOf<TemplateControlDef>()
            obj.optJSONArray("controls")?.let { arr ->
                for (i in 0 until arr.length()) {
                    val c = arr.optJSONObject(i) ?: continue
                    val id = c.optString("id").takeIf { it.isNotBlank() } ?: continue
                    val type = c.optString("type")
                    if (type != "text" && type != "color") continue
                    val label = c.optString("label").ifBlank { id }
                    val group = c.optString("group").ifBlank { "Content" }
                    val defVal = c.optString("defaultValue").ifEmpty { if (type == "color") "#FFFFFF" else "" }
                    val maxLen = c.optJSONObject("constraints")?.let {
                        if (it.has("maxLength")) it.optInt("maxLength") else null
                    }
                    controls.add(TemplateControlDef(id, label, type, group, defVal, maxLen))
                }
            }
            return TextTemplateMeta(dur, fps, hero, policy, controls, rawJson)
        }

        fun encodeControls(values: Map<String, String>): String? {
            if (values.isEmpty()) return null
            val obj = JSONObject()
            values.keys.sorted().forEach { k -> obj.put(k, values[k].orEmpty()) }
            return obj.toString()
        }

        fun decodeControls(json: String?): Map<String, String> {
            if (json.isNullOrBlank()) return emptyMap()
            return runCatching {
                val obj = JSONObject(json)
                val out = linkedMapOf<String, String>()
                obj.keys().forEach { k -> out[k] = obj.optString(k, "") }
                out
            }.getOrDefault(emptyMap())
        }
    }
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
    val isFromApi: Boolean = false,
    val durationSec: Double? = null,
    val thumbnailUrl: String? = null,
    val renderer: String? = null,
    val rendererVersion: String? = null,
    val easing: String? = null,
    val tags: List<String> = emptyList(),
    val animated: Boolean = false,
    val params: Map<String, Double> = emptyMap()
) {
    val paramBadge: String?
        get() {
            durationSec?.let { return String.format(Locale.US, "%.2gs", it) }
            renderer?.takeIf { it.isNotEmpty() }?.let { return it.replace("_", " ") }
            params["temperature"]?.let { temp ->
                return if (temp >= 0) String.format(Locale.US, "+%.2f Warm", temp)
                else String.format(Locale.US, "%.2f Cool", temp)
            }
            params["sepia"]?.takeIf { it > 0.0 }?.let {
                return String.format(Locale.US, "Sepia %.0f%%", it * 100.0)
            }
            params["contrast"]?.let {
                return String.format(Locale.US, "Contrast %.2f", it)
            }
            return null
        }
}

data class CatalogFetchResult(
    val items: List<CatalogItem>,
    val isFromOfflineCache: Boolean,
    val isLiveApi: Boolean = false,
    val hasCachedRemote: Boolean = false,
    val message: String? = null
)

/**
 * Real Clypra Cloudflare Worker API client (`https://clypra-worker-api.abdulkabirmusa.com/api/v1`)
 * matching desktop `filtersApi.ts`, `transitionsApi.ts`, `stickersApi.ts`, and `videoEffectsApi.ts`.
 * Persists last successful payload per kind into `filesDir/catalog_cache/` for instant offline fallback.
 */
object RemoteCatalogClient {
    const val BASE_URL = "https://clypra-worker-api.abdulkabirmusa.com/api/v1"

    @Volatile
    private var cacheDir: File? = null

    fun configureCacheDir(filesDir: File) {
        val dir = File(filesDir, "catalog_cache")
        if (!dir.exists()) dir.mkdirs()
        cacheDir = dir
    }

    @Volatile private var downloadedTransitionsCache: List<CatalogItem>? = null

    private fun downloadedTransitionsFile(): File? = cacheDir?.let { File(it, "transitions_downloaded.json") }

    @Synchronized
    fun saveDownloadedTransition(item: CatalogItem) {
        if (item.kind != CatalogKind.TRANSITION) return
        val file = downloadedTransitionsFile() ?: return
        runCatching {
            val current = loadDownloadedTransitions().filter { it.id != item.id }.toMutableList()
            current.add(item.copy(isBuiltIn = false, isFromApi = true))
            val arr = JSONArray()
            current.forEach { t ->
                arr.put(
                    JSONObject()
                        .put("id", t.id)
                        .put("name", t.title)
                        .put("category", t.category)
                        .put("revisionId", t.revisionId)
                        .put("duration", t.durationSec)
                        .put("renderer", t.renderer ?: "")
                        .put("easing", t.easing ?: "")
                )
            }
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(JSONObject().put("transitions", arr).toString())
            if (!tmp.renameTo(file)) tmp.copyTo(file, overwrite = true).also { tmp.delete() }
            downloadedTransitionsCache = current
            android.util.Log.i("ClypraTransitions", "transitions_download_saved id=${item.id} total=${current.size}")
        }
    }

    @Synchronized
    fun loadDownloadedTransitions(): List<CatalogItem> {
        downloadedTransitionsCache?.let { return it }
        val file = downloadedTransitionsFile() ?: return emptyList()
        val parsed = if (!file.exists()) {
            emptyList()
        } else {
            runCatching { parse(CatalogKind.TRANSITION, file.readText()) }.getOrDefault(emptyList())
        }
        downloadedTransitionsCache = parsed
        return parsed
    }

    fun isTransitionDownloaded(id: String): Boolean =
        loadDownloadedTransitions().any { it.id == id }

    fun endpoint(kind: CatalogKind): String? = when (kind) {
        CatalogKind.FILTER -> "$BASE_URL/filters/manifest"
        CatalogKind.TRANSITION -> "$BASE_URL/transitions/manifest"
        CatalogKind.STICKER -> "$BASE_URL/stickers"
        CatalogKind.VIDEO_EFFECT -> "$BASE_URL/video-effects/manifest"
        CatalogKind.BODY_EFFECT -> "$BASE_URL/body-effects/manifest"
        CatalogKind.AUDIO -> "$BASE_URL/audio/music"
        CatalogKind.TEXT_TEMPLATE -> "$BASE_URL/text-templates/lower-third"
        CatalogKind.TEXT_EFFECT -> "$BASE_URL/text-effects/neon"
        CatalogKind.CAPTION_STYLE -> "$BASE_URL/captions"
        CatalogKind.TEXT_ANIMATION -> "$BASE_URL/text-animations?category=in&fields=summary"
        CatalogKind.MEDIA_ANIMATION -> "$BASE_URL/media-animations?category=in&fields=summary"
        else -> null
    }

    val audioCategories: List<String> = listOf(
        "music", "sound-effects", "transitions", "ambient", "ui-interface"
    )

    val textEffectCategories: List<Pair<String, String>> = listOf(
        "neon" to "Neon", "cinematic" to "Cinematic", "outline" to "Outline",
        "retro" to "Retro", "glitch" to "Glitch", "gradient" to "Gradient",
        "minimal" to "Minimal", "3d" to "3D", "metallic" to "Metallic",
        "grunge" to "Grunge", "handwritten" to "Script", "essentials" to "Essentials"
    )

    val textTemplateCategories: List<Pair<String, String>> = listOf(
        "lower-third" to "Lower Third", "title-card" to "Title Card", "cta" to "CTA",
        "callout" to "Callout", "social" to "Social", "quotes" to "Quotes",
        "news" to "News", "minimal" to "Minimal", "countdown" to "Countdown",
        "credits" to "Credits", "sports" to "Sports", "gaming" to "Gaming",
        "kinetic-type" to "Kinetic"
    )

    /** Blocking fetch for `/text-effects/{category}` or `/text-templates/{category}` — call on Dispatchers.IO. */
    fun fetchTextCatalogBlocking(isTemplate: Boolean, category: String): List<CatalogItem>? {
        val route = if (isTemplate) "text-templates" else "text-effects"
        val startMs = System.nanoTime()
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$BASE_URL/$route/$category").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                useCaches = false
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
            }
            if (conn.responseCode !in 200..299) return null
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val arr = JSONArray(body)
            val kind = if (isTemplate) CatalogKind.TEXT_TEMPLATE else CatalogKind.TEXT_EFFECT
            val items = buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("id").takeIf { it.isNotEmpty() } ?: continue
                    val name = obj.optString("name").ifEmpty { obj.optString("label", id) }
                    val cat = obj.optString("category", category)
                    val thumb = obj.optString("thumbnail").ifEmpty { null }
                    val rev = obj.optString("revisionId", "live-v1")
                    val hash = obj.optString("contentHash", "api:$id")
                    val tags = mutableListOf<String>()
                    obj.optJSONArray("tags")?.let { tArr ->
                        for (j in 0 until tArr.length()) tags.add(tArr.optString(j))
                    }
                    val reqRendererVersion = obj.optString("rendererVersion").ifBlank {
                        obj.optJSONObject("revision")?.optString("rendererVersion").orEmpty()
                    }.takeIf { it.isNotBlank() && it != "null" }
                    if (isTemplate && !TemplateRendererCompatibility.isCompatible(reqRendererVersion)) {
                        continue
                    }
                    add(
                        CatalogItem(
                            id = id,
                            kind = kind,
                            category = cat.replace("-", " ").split(" ")
                                .joinToString(" ") { w -> w.replaceFirstChar { it.titlecase(Locale.US) } },
                            title = name,
                            revisionId = rev,
                            contentHash = hash,
                            colorSeedHex = colorForTextCategory(cat),
                            isBuiltIn = false,
                            isFromApi = true,
                            thumbnailUrl = thumb,
                            renderer = obj.optString("fontFamily").ifEmpty { null },
                            rendererVersion = reqRendererVersion,
                            tags = tags
                        )
                    )
                }
            }
            if (items.isNotEmpty()) {
                saveTextCache(isTemplate, category, items)
                val ms = (System.nanoTime() - startMs) / 1_000_000.0
                ClypraEngine().devLog(
                    "catalog",
                    "info",
                    "text_api_fetched",
                    String.format(Locale.US, """{"route":"%s","cat":"%s","count":%d,"ms":%.1f}""", route, category, items.size, ms)
                )
            }
            items
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private val effectSpecCache = java.util.concurrent.ConcurrentHashMap<String, TextEffectRenderSpec>()

    private fun safePathToken(raw: String): String =
        java.net.URLEncoder.encode(raw, "UTF-8").replace("+", "%20").replace("..", "_")

    private fun effectSpecDir(): File? = cacheDir?.let { File(it, "effect_specs").apply { mkdirs() } }
    private fun templateSpecDir(): File? = cacheDir?.let { File(it, "template_specs").apply { mkdirs() } }

    private fun parseEffectSpec(body: String): TextEffectRenderSpec? = runCatching {
        val obj = org.json.JSONObject(body)
        val stops = obj.optJSONArray("fillGradientStops")
        val gStart = if (stops != null && stops.length() > 0) parseHexColor(stops.optJSONObject(0)?.optString("color")) else null
        val gEnd = if (stops != null && stops.length() > 0) parseHexColor(stops.optJSONObject(stops.length() - 1)?.optString("color")) else null
        var glowOn = false
        var glowCol = 0xFF7CC4E8L
        var glowB = 0f
        val glows = obj.optJSONArray("glowLayers")
        if (glows != null) {
            for (i in 0 until glows.length()) {
                val g = glows.optJSONObject(i) ?: continue
                if (g.optBoolean("enabled", false)) {
                    glowOn = true
                    glowCol = parseHexColor(g.optString("color")) ?: glowCol
                    glowB = g.optDouble("blur", 14.0).toFloat()
                    break
                }
            }
        }
        TextEffectRenderSpec(
            sampleText = obj.optString("text", ""),
            fillHex = parseHexColor(obj.optString("fillColor")) ?: 0xFFFFFFFFL,
            gradientStartHex = gStart,
            gradientEndHex = gEnd,
            strokeEnabled = obj.optBoolean("strokeEnabled", false),
            strokeHex = parseHexColor(obj.optString("strokeColor")) ?: 0xFFFFFFFFL,
            strokeWidth = obj.optDouble("strokeWidth", 0.0).toFloat(),
            strokeType = obj.optString("strokeType", "single"),
            shadowEnabled = obj.optBoolean("shadowEnabled", false),
            shadowHex = parseHexColor(obj.optString("shadowColor")) ?: 0xFF000000L,
            shadowOffsetX = obj.optDouble("shadowOffsetX", 0.0).toFloat(),
            shadowOffsetY = obj.optDouble("shadowOffsetY", 0.0).toFloat(),
            shadowBlur = obj.optDouble("shadowBlur", 0.0).toFloat(),
            glowEnabled = glowOn,
            glowHex = glowCol,
            glowBlur = glowB,
            panelEnabled = obj.optBoolean("panelEnabled", false),
            panelHex = parseHexColor(obj.optString("panelColor")) ?: 0xFF1E1E26L,
            panelOpacity = (obj.optDouble("panelOpacity", 85.0) / 100.0).toFloat(),
            skewX = obj.optDouble("skewX", 0.0).toFloat(),
            letterSpacing = obj.optDouble("letterSpacing", 0.0).toFloat(),
            fontWeight = obj.optInt("fontWeight", 800),
            rawJson = body
        )
    }.getOrNull()

    private fun parseHexColor(raw: String?): Long? {
        if (raw.isNullOrBlank()) return null
        var clean = raw.trim().removePrefix("#")
        if (clean.length == 3) clean = buildString { clean.forEach { append(it); append(it) } }
        if (clean.length < 6) return null
        return runCatching { (0xFF000000L or clean.take(6).toLong(16)) }.getOrNull()
    }

    /** Blocking fetch for full effect definition (`/text-effects/{cat}/{id}/revisions/{rev}`), persisted to disk for offline reuse. */
    fun fetchTextEffectSpecBlocking(category: String, id: String, revisionId: String?): TextEffectRenderSpec? {
        val revTag = if (!revisionId.isNullOrBlank() && revisionId != "live-v1") revisionId else "latest"
        val key = "$category:$id:$revTag"
        effectSpecCache[key]?.let { return it }
        val diskFile = effectSpecDir()?.let { File(it, "${safePathToken(category)}_${safePathToken(id)}_${safePathToken(revTag)}.json") }
        if (diskFile != null && diskFile.exists()) {
            val cached = runCatching { diskFile.readText() }.getOrNull()?.let { parseEffectSpec(it) }
            if (cached != null) {
                effectSpecCache[key] = cached
                return cached
            } else {
                runCatching { diskFile.delete() }
            }
        }
        val encCat = safePathToken(category)
        val encId = safePathToken(id)
        val candidates = buildList {
            if (revTag != "latest") {
                add("$BASE_URL/text-effects/$encCat/$encId/revisions/${safePathToken(revTag)}" to true)
            }
            add("$BASE_URL/text-effects/$encCat/$encId" to false)
        }
        for ((urlStr, isPinned) in candidates) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                    setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
                }
                if (conn.responseCode !in 200..299) continue
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val spec = parseEffectSpec(body) ?: continue
                // Never cache an unpinned fallback under a pinned revision key.
                val storeTag = if (isPinned) revTag else "latest"
                effectSpecCache["$category:$id:$storeTag"] = spec
                effectSpecDir()?.let { dir ->
                    val dest = File(dir, "${safePathToken(category)}_${safePathToken(id)}_${safePathToken(storeTag)}.json")
                    val tmp = File(dir, "${dest.name}.tmp")
                    runCatching {
                        java.io.FileOutputStream(tmp).use { fos ->
                            fos.write(body.toByteArray(Charsets.UTF_8))
                            fos.fd.sync()
                        }
                        if (!tmp.renameTo(dest)) {
                            tmp.copyTo(dest, overwrite = true)
                            tmp.delete()
                        }
                    }.onFailure { tmp.delete() }
                }
                return spec
            } catch (_: Throwable) {
                continue
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }

    private val templateSpecCache = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** Blocking fetch for canonical schemaVersion 4 text-template JSON (`/text-templates/{cat}/{id}/revisions/{rev}`), persisted to disk for offline reuse. */
    fun fetchTextTemplateSpecBlocking(category: String, id: String, revisionId: String?): String? {
        val revTag = if (!revisionId.isNullOrBlank() && revisionId != "live-v1") revisionId else "latest"
        val key = "$category:$id:$revTag"
        templateSpecCache[key]?.let { return it }
        val diskFile = templateSpecDir()?.let { File(it, "${safePathToken(category)}_${safePathToken(id)}_${safePathToken(revTag)}.json") }
        if (diskFile != null && diskFile.exists()) {
            val cached = runCatching { diskFile.readText() }.getOrNull()?.takeIf { TextTemplateMeta.parse(it) != null }
            if (cached != null) {
                templateSpecCache[key] = cached
                return cached
            } else {
                runCatching { diskFile.delete() }
            }
        }
        val encCat = safePathToken(category)
        val encId = safePathToken(id)
        val candidates = buildList {
            if (revTag != "latest") {
                add("$BASE_URL/text-templates/$encCat/$encId/revisions/${safePathToken(revTag)}" to true)
            }
            add("$BASE_URL/text-templates/$encCat/$encId" to false)
        }
        for ((urlStr, isPinned) in candidates) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                    setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
                }
                if (conn.responseCode !in 200..299) continue
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                if (TextTemplateMeta.parse(body) != null) {
                    val storeTag = if (isPinned) revTag else "latest"
                    templateSpecCache["$category:$id:$storeTag"] = body
                    templateSpecDir()?.let { dir ->
                        val dest = File(dir, "${safePathToken(category)}_${safePathToken(id)}_${safePathToken(storeTag)}.json")
                        val tmp = File(dir, "${dest.name}.tmp")
                        runCatching {
                            java.io.FileOutputStream(tmp).use { fos ->
                                fos.write(body.toByteArray(Charsets.UTF_8))
                                fos.fd.sync()
                            }
                            if (!tmp.renameTo(dest)) {
                                tmp.copyTo(dest, overwrite = true)
                                tmp.delete()
                            }
                        }.onFailure { tmp.delete() }
                    }
                    return body
                }
            } catch (_: Throwable) {
                continue
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }

    private val captionSpecCache = java.util.concurrent.ConcurrentHashMap<String, String>()

    private fun captionSpecFile(id: String, revisionId: String): File? {
        val base = cacheDir ?: return null
        val dir = File(base, "caption_specs").apply { mkdirs() }
        val safe = "${id}_${revisionId}".replace(Regex("[^a-zA-Z0-9._-]"), "_")
        return File(dir, "$safe.json")
    }

    /** Blocking fetch for live Studio caption styles (`/api/v1/captions`) with schema validation
     *  and offline disk caching. Scales automatically as new styles are published. */
    fun fetchCaptionStylesBlocking(): List<CatalogItem>? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$BASE_URL/captions").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                useCaches = false
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
            }
            if (conn.responseCode !in 200..299) return null
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val arr = JSONArray(body)
            val items = buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("id").trim().takeIf { it.isNotEmpty() } ?: continue
                    if (obj.has("published") && !obj.optBoolean("published", true)) continue
                    val name = obj.optString("name", id).trim().takeIf { it.isNotEmpty() } ?: continue
                    val thumb = obj.optString("thumbnail").ifEmpty { null }
                    val rev = obj.optString("revisionId")
                        .ifBlank { obj.optString("latestRevision") }
                        .ifBlank { obj.optJSONObject("revision")?.optString("id").orEmpty() }
                        .ifBlank { "live-v1" }
                    val hash = obj.optString("contentHash", "api:$id")
                    val tags = mutableListOf<String>()
                    obj.optJSONArray("tags")?.let { tArr ->
                        for (j in 0 until tArr.length()) {
                            val t = tArr.optString(j).trim().lowercase(Locale.US)
                            if (t.isNotEmpty()) tags.add(t)
                        }
                    }
                    val font = obj.optString("fontFamily").replace(" Variable", "").ifEmpty { null }
                    add(
                        CatalogItem(
                            id = id, kind = CatalogKind.CAPTION_STYLE, category = "Studio",
                            title = name, revisionId = rev, contentHash = hash,
                            colorSeedHex = 0xFF1E293B, isBuiltIn = false, isFromApi = true,
                            thumbnailUrl = thumb, renderer = font, tags = tags
                        )
                    )
                }
            }
            if (items.isNotEmpty()) saveCache(CatalogKind.CAPTION_STYLE, items)
            items
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    /** Blocking fetch for full caption style revision JSON with memory + atomic disk cache (`caption_specs/`). */
    fun fetchCaptionStyleSpecBlocking(id: String, revisionId: String?): String? {
        val rev = revisionId?.takeIf { it.isNotBlank() } ?: "latest"
        val key = "$id:$rev"
        captionSpecCache[key]?.let { return it }
        captionSpecFile(id, rev)?.takeIf { it.exists() && it.length() > 2L }?.let { f ->
            runCatching { f.readText() }.getOrNull()?.takeIf { it.isNotBlank() }?.let { cached ->
                captionSpecCache[key] = cached
                return cached
            }
        }
        if (rev == "live-v1" || rev == "latest") return null
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$BASE_URL/captions/$id/revisions/$rev").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
            }
            if (conn.responseCode !in 200..299) return null
            conn.inputStream.bufferedReader().use { it.readText() }.takeIf { it.isNotBlank() }?.also { raw ->
                captionSpecCache[key] = raw
                captionSpecFile(id, rev)?.let { f ->
                    runCatching {
                        val tmp = File(f.parentFile, "${f.name}.tmp")
                        tmp.writeText(raw)
                        tmp.renameTo(f)
                    }
                }
            }
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    fun loadTextCache(isTemplate: Boolean, category: String): List<CatalogItem> {
        val file = textCacheFile(isTemplate, category) ?: return emptyList()
        if (!file.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(file.readText())
            val kind = if (isTemplate) CatalogKind.TEXT_TEMPLATE else CatalogKind.TEXT_EFFECT
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    add(
                        CatalogItem(
                            id = obj.getString("id"),
                            kind = kind,
                            category = obj.optString("category", category),
                            title = obj.getString("title"),
                            revisionId = obj.optString("revisionId", "cached"),
                            contentHash = obj.optString("contentHash", ""),
                            colorSeedHex = obj.optLong("colorSeedHex", 0xFF334155),
                            isBuiltIn = false,
                            isFromApi = true,
                            thumbnailUrl = obj.optString("thumbnailUrl").ifEmpty { null },
                            renderer = obj.optString("renderer").ifEmpty { null }
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun saveTextCache(isTemplate: Boolean, category: String, items: List<CatalogItem>) {
        val file = textCacheFile(isTemplate, category) ?: return
        runCatching {
            val arr = JSONArray()
            items.forEach { item ->
                arr.put(JSONObject().apply {
                    put("id", item.id)
                    put("category", item.category)
                    put("title", item.title)
                    put("revisionId", item.revisionId)
                    put("contentHash", item.contentHash)
                    put("colorSeedHex", item.colorSeedHex)
                    item.thumbnailUrl?.let { put("thumbnailUrl", it) }
                    item.renderer?.let { put("renderer", it) }
                })
            }
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(arr.toString())
            if (!tmp.renameTo(file)) {
                file.writeText(arr.toString())
                tmp.delete()
            }
        }
    }

    private fun textCacheFile(isTemplate: Boolean, category: String): File? {
        val dir = cacheDir ?: return null
        val prefix = if (isTemplate) "text_templates" else "text_effects"
        return File(dir, "${prefix}_$category.json")
    }

    private fun colorForTextCategory(cat: String): Long = when (cat.lowercase(Locale.US)) {
        "neon" -> 0xFF0E7490
        "glitch" -> 0xFF6D28D9
        "retro" -> 0xFFB45309
        "gradient" -> 0xFFBE185D
        "cinematic", "title-card" -> 0xFF1E3A5F
        "lower-third", "news" -> 0xFF254E70
        "cta", "social" -> 0xFF9F1239
        "metallic" -> 0xFF78350F
        else -> 0xFF334155
    }

    fun supportsLiveApi(kind: CatalogKind): Boolean = endpoint(kind) != null

    /** Blocking HTTP fetch — call from Dispatchers.IO. Fetches multi-category catalogs in parallel. */
    fun fetchRemoteBlocking(kind: CatalogKind): List<CatalogItem>? {
        val startMs = System.nanoTime()
        when (kind) {
            CatalogKind.TEXT_TEMPLATE, CatalogKind.TEXT_EFFECT -> {
                val isTemplate = kind == CatalogKind.TEXT_TEMPLATE
                val cats = (if (isTemplate) textTemplateCategories else textEffectCategories).map { it.first }
                return fetchBatchedParallel(kind, cats, startMs) { cat ->
                    fetchTextCatalogBlocking(isTemplate, cat)
                }
            }
            CatalogKind.CAPTION_STYLE -> {
                val items = fetchCaptionStylesBlocking() ?: return null
                val elapsedMs = (System.nanoTime() - startMs) / 1_000_000.0
                ClypraEngine().devLog(
                    "catalog",
                    "info",
                    "api_fetched",
                    String.format(Locale.US, """{"kind":"%s","count":%d,"ms":%.1f}""", kind.displayName, items.size, elapsedMs)
                )
                return items
            }
            CatalogKind.TEXT_ANIMATION -> {
                return fetchBatchedParallel(kind, listOf("in", "out", "loop"), startMs) { phase ->
                    fetchAnimationCatalogBlocking(isText = true, category = phase)
                }
            }
            CatalogKind.MEDIA_ANIMATION -> {
                return fetchBatchedParallel(kind, listOf("in", "out", "combo"), startMs) { cat ->
                    fetchAnimationCatalogBlocking(isText = false, category = cat)
                }
            }
            CatalogKind.AUDIO -> {
                return fetchBatchedParallel(kind, audioCategories, startMs) { cat ->
                    fetchAudioCategoryBlocking(cat)
                }
            }
            else -> Unit
        }

        val urlStr = endpoint(kind) ?: return null
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                useCaches = false
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                ClypraEngine().devLog(
                    "catalog",
                    "warn",
                    "api_http_error",
                    """{"kind":"${kind.displayName}","status":$code}"""
                )
                return null
            }
            val body = conn.inputStream.bufferedReader().use { it.readText() }
            val parsed = parse(kind, body)
            val isValidJson = runCatching {
                val trimmed = body.trim()
                if (trimmed.startsWith("[")) JSONArray(trimmed) else JSONObject(trimmed)
                true
            }.getOrDefault(false)
            if (parsed.isNotEmpty() || isValidJson) {
                saveCache(kind, parsed)
            }
            val elapsedMs = (System.nanoTime() - startMs) / 1_000_000.0
            ClypraEngine().devLog(
                "catalog",
                "info",
                "api_fetched",
                String.format(
                    Locale.US,
                    """{"kind":"%s","count":%d,"ms":%.1f}""",
                    kind.displayName,
                    parsed.size,
                    elapsedMs
                )
            )
            parsed
        } catch (t: Throwable) {
            ClypraEngine().devLog(
                "catalog",
                "warn",
                "api_fetch_failed",
                """{"kind":"${kind.displayName}"}"""
            )
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun fetchBatchedParallel(
        kind: CatalogKind,
        categories: List<String>,
        startMs: Long,
        loader: (String) -> List<CatalogItem>?
    ): List<CatalogItem>? {
        val poolSize = categories.size.coerceIn(1, 6)
        val exec = java.util.concurrent.Executors.newFixedThreadPool(poolSize)
        return try {
            val futures = categories.map { cat ->
                exec.submit(java.util.concurrent.Callable { loader(cat) })
            }
            val merged = mutableListOf<CatalogItem>()
            val seen = mutableSetOf<String>()
            var anyOk = false
            futures.forEach { f ->
                val batch = runCatching { f.get() }.getOrNull()
                if (batch != null) {
                    anyOk = true
                    batch.forEach { item ->
                        if (seen.add(item.id)) merged.add(item)
                    }
                }
            }
            if (merged.isNotEmpty()) {
                saveCache(kind, merged)
            }
            val elapsedMs = (System.nanoTime() - startMs) / 1_000_000.0
            ClypraEngine().devLog(
                "catalog",
                "info",
                "api_fetched",
                String.format(Locale.US, """{"kind":"%s","count":%d,"ms":%.1f}""", kind.displayName, merged.size, elapsedMs)
            )
            if (anyOk) merged else null
        } finally {
            exec.shutdownNow()
        }
    }

    private fun fetchAnimationCatalogBlocking(isText: Boolean, category: String): List<CatalogItem>? {
        val route = if (isText) "text-animations" else "media-animations"
        val urls = if (isText) {
            listOf("$BASE_URL/$route?category=$category&fields=summary", "$BASE_URL/$route/$category")
        } else {
            listOf("$BASE_URL/$route?category=$category&fields=summary")
        }
        val kind = if (isText) CatalogKind.TEXT_ANIMATION else CatalogKind.MEDIA_ANIMATION
        for (urlStr in urls) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    useCaches = false
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                    setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
                }
                if (conn.responseCode !in 200..299) continue
                val body = conn.inputStream.bufferedReader().use { it.readText() }.trim()
                val arr = if (body.startsWith("[")) {
                    JSONArray(body)
                } else {
                    JSONObject(body).optJSONArray("items") ?: JSONArray()
                }
                return buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val id = obj.optString("id").trim().takeIf { it.isNotEmpty() } ?: continue
                        if (obj.has("published") && !obj.optBoolean("published", true)) continue
                        val rawCat = obj.optString("category")
                            .ifBlank { obj.optString("phase") }
                            .ifBlank { category }
                        if (!isText && !rawCat.equals(category, ignoreCase = true)) continue
                        val name = obj.optString("name", id).trim().ifEmpty { id }
                        val rev = obj.optString("revisionId")
                            .ifBlank { obj.optString("activeVersion") }
                            .ifBlank { "live-v1" }
                        val hash = obj.optString("contentHash", "api:$id")
                        val thumb = if (obj.isNull("thumbnailUrl")) null else obj.optString("thumbnailUrl").ifBlank { null }
                        val dur = if (obj.has("defaultDuration") && !obj.isNull("defaultDuration")) obj.optDouble("defaultDuration").takeIf { !it.isNaN() } else null
                        val tags = mutableListOf<String>()
                        obj.optJSONArray("tags")?.let { tArr ->
                            for (j in 0 until tArr.length()) tags.add(tArr.optString(j))
                        }
                        val renderer = obj.optString("renderMode")
                            .ifBlank { obj.optString("direction") }
                            .ifBlank { obj.optString("phase") }
                            .ifBlank { null }
                        val color = when (rawCat.lowercase(Locale.US)) {
                            "in" -> 0xFF1E4B6E
                            "out" -> 0xFF4C366B
                            "loop", "combo" -> 0xFF0F5D57
                            else -> 0xFF2B4C6F
                        }
                        add(
                            CatalogItem(
                                id = id,
                                kind = kind,
                                category = rawCat.replaceFirstChar { it.titlecase(Locale.US) },
                                title = name,
                                revisionId = rev,
                                contentHash = hash,
                                colorSeedHex = color,
                                isBuiltIn = false,
                                isFromApi = true,
                                durationSec = dur,
                                thumbnailUrl = thumb,
                                renderer = renderer,
                                tags = tags,
                                animated = true
                            )
                        )
                    }
                }
            } catch (_: Throwable) {
                continue
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }

    private fun fetchAudioCategoryBlocking(category: String): List<CatalogItem>? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$BASE_URL/audio/$category").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                useCaches = false
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Clypra-Client", "clypra-mobile-v1")
                setRequestProperty("User-Agent", "ClypraMobile/0.1 (Android)")
            }
            if (conn.responseCode !in 200..299) return null
            val body = conn.inputStream.bufferedReader().use { it.readText() }.trim()
            val arr = if (body.startsWith("[")) {
                JSONArray(body)
            } else {
                JSONObject(body).optJSONArray("items") ?: JSONArray()
            }
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val id = obj.optString("id").trim().takeIf { it.isNotEmpty() } ?: continue
                    val name = obj.optString("name", id).trim().ifEmpty { id }
                    val rawCat = obj.optString("category", category).ifBlank { category }
                    val dur = if (obj.has("duration") && !obj.isNull("duration")) obj.optDouble("duration").takeIf { !it.isNaN() } else null
                    val author = if (obj.isNull("author")) null else obj.optString("author").ifBlank { null }
                    val cover = (if (obj.isNull("coverArtUrl")) null else obj.optString("coverArtUrl").ifBlank { null })
                        ?: (if (obj.isNull("thumbnailUrl")) null else obj.optString("thumbnailUrl").ifBlank { null })
                    val tags = mutableListOf<String>()
                    obj.optJSONArray("tags")?.let { tArr ->
                        for (j in 0 until tArr.length()) tags.add(tArr.optString(j))
                    }
                    val label = rawCat.replace("-", " ").split(" ")
                        .joinToString(" ") { w -> w.replaceFirstChar { it.titlecase(Locale.US) } }
                    add(
                        CatalogItem(
                            id = id,
                            kind = CatalogKind.AUDIO,
                            category = label,
                            title = name,
                            revisionId = obj.optString("revisionId", "live-v1").ifBlank { "live-v1" },
                            contentHash = obj.optString("contentHash", "api:$id"),
                            colorSeedHex = 0xFF1D4E5F,
                            isBuiltIn = false,
                            isFromApi = true,
                            durationSec = dur,
                            thumbnailUrl = cover,
                            renderer = author,
                            tags = tags
                        )
                    )
                }
            }
        } catch (_: Throwable) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    fun loadCache(kind: CatalogKind): List<CatalogItem> {
        val file = cacheFile(kind) ?: return emptyList()
        if (!file.exists()) return emptyList()
        return try {
            val arr = JSONArray(file.readText())
            val out = mutableListOf<CatalogItem>()
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val kName = obj.optString("kind", kind.name)
                val parsedKind = runCatching { CatalogKind.valueOf(kName) }.getOrDefault(kind)
                val tags = mutableListOf<String>()
                obj.optJSONArray("tags")?.let { tArr ->
                    for (j in 0 until tArr.length()) tags.add(tArr.optString(j))
                }
                val params = mutableMapOf<String, Double>()
                obj.optJSONObject("params")?.let { pObj ->
                    val keys = pObj.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        val v = pObj.optDouble(key, Double.NaN)
                        if (!v.isNaN()) params[key] = v
                    }
                }
                out.add(
                    CatalogItem(
                        id = obj.getString("id"),
                        kind = parsedKind,
                        category = obj.optString("category", "General"),
                        title = obj.getString("title"),
                        revisionId = obj.optString("revisionId", "cached"),
                        contentHash = obj.optString("contentHash", ""),
                        colorSeedHex = obj.optLong("colorSeedHex", 0xFF3A4556),
                        isBuiltIn = obj.optBoolean("isBuiltIn", false),
                        isFromApi = obj.optBoolean("isFromApi", true),
                        durationSec = if (obj.has("durationSec") && !obj.isNull("durationSec")) obj.optDouble("durationSec") else null,
                        thumbnailUrl = if (obj.has("thumbnailUrl") && !obj.isNull("thumbnailUrl")) obj.optString("thumbnailUrl") else null,
                        renderer = if (obj.has("renderer") && !obj.isNull("renderer")) obj.optString("renderer") else null,
                        easing = if (obj.has("easing") && !obj.isNull("easing")) obj.optString("easing") else null,
                        tags = tags,
                        animated = obj.optBoolean("animated", false),
                        params = params
                    )
                )
            }
            out
        } catch (_: Throwable) {
            emptyList()
        }
    }

    private fun saveCache(kind: CatalogKind, items: List<CatalogItem>) {
        val file = cacheFile(kind) ?: return
        try {
            val arr = JSONArray()
            items.forEach { item ->
                val obj = JSONObject()
                obj.put("id", item.id)
                obj.put("kind", item.kind.name)
                obj.put("category", item.category)
                obj.put("title", item.title)
                obj.put("revisionId", item.revisionId)
                obj.put("contentHash", item.contentHash)
                obj.put("colorSeedHex", item.colorSeedHex)
                obj.put("isBuiltIn", item.isBuiltIn)
                obj.put("isFromApi", item.isFromApi)
                item.durationSec?.let { obj.put("durationSec", it) }
                item.thumbnailUrl?.let { obj.put("thumbnailUrl", it) }
                item.renderer?.let { obj.put("renderer", it) }
                item.easing?.let { obj.put("easing", it) }
                obj.put("tags", JSONArray(item.tags))
                obj.put("animated", item.animated)
                val pObj = JSONObject()
                item.params.forEach { (k, v) -> pObj.put(k, v) }
                obj.put("params", pObj)
                arr.put(obj)
            }
            val tmp = File(file.parentFile, "${file.name}.tmp")
            tmp.writeText(arr.toString())
            if (!tmp.renameTo(file)) {
                file.writeText(arr.toString())
                tmp.delete()
            }
        } catch (_: Throwable) {
        }
    }

    fun clearDiskCache() {
        cacheDir?.listFiles()?.forEach { runCatching { it.delete() } }
    }

    private fun cacheFile(kind: CatalogKind): File? {
        val dir = cacheDir ?: return null
        val slug = kind.displayName.lowercase(Locale.US).replace(" ", "_").replace("&", "and")
        return File(dir, "$slug.json")
    }

    private fun parse(kind: CatalogKind, body: String): List<CatalogItem> {
        val trimmed = body.trim()
        val topArr = if (trimmed.startsWith("[")) JSONArray(trimmed) else null
        val root = if (topArr == null) JSONObject(trimmed) else null
        return when (kind) {
            CatalogKind.FILTER -> {
                val arr = topArr ?: root?.optJSONArray("filters") ?: return emptyList()
                buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val id = obj.optString("id").takeIf { it.isNotEmpty() } ?: continue
                        val name = obj.optString("name").takeIf { it.isNotEmpty() } ?: continue
                        val cat = obj.optString("category", "Cinema")
                        val params = extractDoubleMap(obj.optJSONObject("gradingParams"))
                        add(
                            CatalogItem(
                                id = id,
                                kind = CatalogKind.FILTER,
                                category = cat.replaceFirstChar { it.titlecase(Locale.US) },
                                title = name,
                                revisionId = obj.optString("revisionId", "live-v1").ifEmpty { "live-v1" },
                                contentHash = "api:$id",
                                colorSeedHex = colorForFilter(cat, params),
                                isBuiltIn = false,
                                isFromApi = true,
                                params = params
                            )
                        )
                    }
                }
            }
            CatalogKind.TRANSITION -> {
                val arr = topArr ?: root?.optJSONArray("transitions") ?: return emptyList()
                buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val id = obj.optString("id").takeIf { it.isNotEmpty() } ?: continue
                        val name = obj.optString("name").takeIf { it.isNotEmpty() } ?: continue
                        val cat = obj.optString("category", "Motion")
                            .replace("-", " ")
                            .split(" ")
                            .joinToString(" ") { w -> w.replaceFirstChar { it.titlecase(Locale.US) } }
                        val dur = obj.optDouble("duration", 0.5).let { if (it.isNaN()) 0.5 else it }
                        add(
                            CatalogItem(
                                id = id,
                                kind = CatalogKind.TRANSITION,
                                category = cat,
                                title = name,
                                revisionId = obj.optString("revisionId", "live-v1").ifEmpty { "live-v1" },
                                contentHash = "api:$id",
                                colorSeedHex = 0xFF3B5B9A,
                                isBuiltIn = false,
                                isFromApi = true,
                                durationSec = dur,
                                renderer = obj.optString("renderer").ifEmpty { null },
                                easing = obj.optString("easing").ifEmpty { null }
                            )
                        )
                    }
                }
            }
            CatalogKind.VIDEO_EFFECT -> {
                val arr = topArr ?: root?.optJSONArray("video-effects") ?: return emptyList()
                buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val id = obj.optString("id").takeIf { it.isNotEmpty() } ?: continue
                        val name = obj.optString("name").takeIf { it.isNotEmpty() } ?: continue
                        val cat = obj.optString("category", "Stylize")
                        val renderer = obj.optString("renderer").ifEmpty { null }
                        val params = extractDoubleMap(obj.optJSONObject("params"))
                        add(
                            CatalogItem(
                                id = id,
                                kind = CatalogKind.VIDEO_EFFECT,
                                category = cat.replaceFirstChar { it.titlecase(Locale.US) },
                                title = name,
                                revisionId = obj.optString("revisionId", "live-v1").ifEmpty { "live-v1" },
                                contentHash = "api:$id",
                                colorSeedHex = colorForEffect(cat, renderer),
                                isBuiltIn = false,
                                isFromApi = true,
                                renderer = renderer,
                                params = params
                            )
                        )
                    }
                }
            }
            CatalogKind.BODY_EFFECT -> {
                val arr = topArr ?: root?.optJSONArray("body-effects") ?: return emptyList()
                buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val id = obj.optString("id").takeIf { it.isNotEmpty() } ?: continue
                        val name = obj.optString("name").takeIf { it.isNotEmpty() } ?: continue
                        val cat = obj.optString("category", "Glow")
                        val renderer = obj.optString("renderer").ifEmpty { null }
                        val params = extractDoubleMap(obj.optJSONObject("params"))
                        add(
                            CatalogItem(
                                id = id,
                                kind = CatalogKind.BODY_EFFECT,
                                category = cat.replaceFirstChar { it.titlecase(Locale.US) },
                                title = name,
                                revisionId = obj.optString("revisionId", "live-v1").ifEmpty { "live-v1" },
                                contentHash = "api:$id",
                                colorSeedHex = 0xFF0E7490,
                                isBuiltIn = false,
                                isFromApi = true,
                                renderer = renderer,
                                params = params
                            )
                        )
                    }
                }
            }
            CatalogKind.STICKER -> {
                val arr = topArr ?: root?.optJSONArray("stickers") ?: return emptyList()
                buildList {
                    for (i in 0 until arr.length()) {
                        val obj = arr.optJSONObject(i) ?: continue
                        val id = obj.optString("id").takeIf { it.isNotEmpty() } ?: continue
                        val name = obj.optString("name").takeIf { it.isNotEmpty() } ?: continue
                        val cat = obj.optString("category", "General")
                        val animated = obj.optBoolean("animated", false)
                        val tags = mutableListOf<String>()
                        obj.optJSONArray("tags")?.let { tArr ->
                            for (j in 0 until tArr.length()) tags.add(tArr.optString(j))
                        }
                        val rev = obj.optString("revisionId", "v1").ifEmpty { "v1" }
                        add(
                            CatalogItem(
                                id = id,
                                kind = CatalogKind.STICKER,
                                category = cat.replaceFirstChar { it.titlecase(Locale.US) },
                                title = name,
                                revisionId = rev.take(12),
                                contentHash = obj.optString("contentHash", "api:$id"),
                                colorSeedHex = 0xFF3A4556,
                                isBuiltIn = false,
                                isFromApi = true,
                                thumbnailUrl = obj.optString("thumbnailUrl").ifEmpty { null },
                                renderer = if (animated) "Lottie" else "PNG",
                                tags = tags,
                                animated = animated
                            )
                        )
                    }
                }
            }
            else -> emptyList()
        }
    }

    private fun extractDoubleMap(obj: JSONObject?): Map<String, Double> {
        if (obj == null) return emptyMap()
        val out = mutableMapOf<String, Double>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val v = obj.optDouble(k, Double.NaN)
            if (!v.isNaN()) out[k] = v
        }
        return out
    }

    private fun colorForFilter(cat: String, params: Map<String, Double>): Long {
        if ((params["sepia"] ?: 0.0) > 0.2) return 0xFF6B4E2E
        if ((params["temperature"] ?: 0.0) > 0.1) return 0xFF8B4A1E
        if ((params["temperature"] ?: 0.0) < -0.1) return 0xFF1E3A5F
        if (cat.lowercase(Locale.US) == "mono") return 0xFF374151
        return 0xFF2A4E6E
    }

    private fun colorForEffect(cat: String, renderer: String?): Long {
        val key = (renderer ?: cat).lowercase(Locale.US)
        return when {
            key.contains("grain") -> 0xFF4B4237
            key.contains("glow") || key.contains("light") -> 0xFF6A4E23
            key.contains("glitch") || key.contains("rgb") -> 0xFF4C3691
            key.contains("vignette") -> 0xFF252B36
            key.contains("pixel") -> 0xFF2B5F6E
            else -> 0xFF2B6F84
        }
    }
}

/**
 * Revision-pinned catalog repository combining live Cloudflare Worker API items,
 * on-disk offline cache, and built-in presets.
 */
class CatalogRepository {
    private val cachedIds = mutableSetOf<String>()
    private val remoteItemsByKind = mutableMapOf<CatalogKind, List<CatalogItem>>()

    fun configureCacheDir(filesDir: File) {
        RemoteCatalogClient.configureCacheDir(filesDir)
    }

    fun isCached(id: String): Boolean = cachedIds.contains(id)

    val cachedCount: Int get() = cachedIds.size

    fun clearCache(): Int {
        val count = cachedIds.size
        cachedIds.clear()
        remoteItemsByKind.clear()
        RemoteCatalogClient.clearDiskCache()
        return count
    }

    fun markCached(item: CatalogItem) {
        cachedIds.add(item.id)
        if (item.kind == CatalogKind.TRANSITION) {
            RemoteCatalogClient.saveDownloadedTransition(item)
        }
    }

    fun markTransitionDownloaded(item: CatalogItem) {
        if (item.kind != CatalogKind.TRANSITION) return
        cachedIds.add(item.id)
        RemoteCatalogClient.saveDownloadedTransition(item)
    }

    fun mergeRemote(kind: CatalogKind, items: List<CatalogItem>) {
        remoteItemsByKind[kind] = items
        if (kind == CatalogKind.TRANSITION) {
            android.util.Log.i("ClypraTransitions", "transitions_api_loaded count=${items.size}")
            // Only transitions explicitly downloaded/applied belong in offline cache.
            RemoteCatalogClient.loadDownloadedTransitions().forEach { cachedIds.add(it.id) }
        } else {
            items.forEach { cachedIds.add(it.id) }
        }
    }

    fun hasRemote(kind: CatalogKind): Boolean = !remoteItemsByKind[kind].isNullOrEmpty()

    fun hasAttemptedRemote(kind: CatalogKind): Boolean = remoteItemsByKind.containsKey(kind)

    /**
     * Returns true when a clip references a filter/effect/transition missing from both built-in
     * presets and the loaded/cached remote catalog (e.g. after v1 items are unpublished or an empty
     * catalog response clears stale items). Ignores `"None"`, empty values, and custom `.cube` LUT paths.
     */
    fun isAppliedPresetUnavailable(kind: CatalogKind, nameOrId: String?): Boolean {
        val raw = nameOrId?.trim().orEmpty()
        if (raw.isEmpty() || raw == "None") return false
        if (kind == CatalogKind.FILTER && (raw.startsWith("/") || raw.endsWith(".cube", ignoreCase = true))) {
            return false
        }
        if (allCatalogItems.any { it.kind == kind && it.isBuiltIn && (it.title == raw || it.id == raw) }) {
            return false
        }
        val remote = remoteItemsByKind[kind] ?: RemoteCatalogClient.loadCache(kind)
        if (remote.any { it.title == raw || it.id == raw }) {
            return false
        }
        return hasAttemptedRemote(kind) || remote.isNotEmpty()
    }

    fun unavailableAppliedItems(project: Project): List<String> {
        val out = linkedSetOf<String>()
        for (clip in project.clips) {
            if (isAppliedPresetUnavailable(CatalogKind.FILTER, clip.filterPreset)) {
                out.add("Filter: ${clip.filterPreset}")
            }
            if (isAppliedPresetUnavailable(CatalogKind.VIDEO_EFFECT, clip.effectKind)) {
                out.add("Effect: ${clip.effectKind}")
            }
            val bfx = clip.bodyEffectKind
            if (!bfx.isNullOrBlank() && isAppliedPresetUnavailable(CatalogKind.BODY_EFFECT, bfx)) {
                out.add("Body FX: $bfx")
            }
            val tr = clip.transitionAfter
            if (!tr.isNullOrBlank() && isAppliedPresetUnavailable(CatalogKind.TRANSITION, tr)) {
                out.add("Transition: $tr")
            }
            val tplId = clip.textTemplateId
            if (!tplId.isNullOrBlank() && clip.textTemplateSpecJson.isNullOrBlank() &&
                isAppliedPresetUnavailable(CatalogKind.TEXT_TEMPLATE, tplId)
            ) {
                out.add("Template: $tplId")
            }
            if (clip.kind == ClipKind.CAPTION && !clip.captionStyleJson.isNullOrBlank()) {
                // Embedded caption style JSON is self-contained offline.
            } else if (clip.kind == ClipKind.CAPTION && clip.textEffectStyle.isNotBlank() && clip.textEffectStyle != "none") {
                if (isAppliedPresetUnavailable(CatalogKind.CAPTION_STYLE, clip.textEffectStyle)) {
                    out.add("Caption: ${clip.textEffectStyle}")
                }
            }
            val animKind = if (clip.kind == ClipKind.TEXT || clip.kind == ClipKind.CAPTION) {
                CatalogKind.TEXT_ANIMATION
            } else {
                CatalogKind.MEDIA_ANIMATION
            }
            listOf(clip.animInId, clip.animOutId, clip.animLoopId).forEach { animId ->
                if (!animId.isNullOrBlank() && animId != "none" && isAppliedPresetUnavailable(animKind, animId)) {
                    out.add("Animation: $animId")
                }
            }
        }
        return out.toList()
    }

    /** Returns all unique API-sourced items currently loaded in memory or disk cache (zero static dummy items). */
    fun allCachedApiItems(): List<CatalogItem> {
        val out = mutableListOf<CatalogItem>()
        val seen = mutableSetOf<String>()
        for (kind in CatalogKind.entries) {
            val items = remoteItemsByKind[kind] ?: RemoteCatalogClient.loadCache(kind)
            for (item in items) {
                if (item.isFromApi && seen.add(item.id)) out.add(item)
            }
        }
        return out
    }

    /** Look up live or cached grading/effect params by display title or ID. */
    fun resolveParams(kind: CatalogKind, nameOrId: String): Map<String, Double>? {
        if (nameOrId.isEmpty() || nameOrId == "None") return null
        val remote = remoteItemsByKind[kind] ?: RemoteCatalogClient.loadCache(kind)
        val match = remote.firstOrNull { it.title == nameOrId || it.id == nameOrId }
            ?: allCatalogItems.firstOrNull { it.kind == kind && (it.title == nameOrId || it.id == nameOrId) }
        return match?.params?.takeIf { it.isNotEmpty() }
    }

    private var lastOfflineTransitionLogCount: Int = -1

    fun fetch(kind: CatalogKind, isOnline: Boolean, includeBuiltIn: Boolean = true): CatalogFetchResult {
        if (kind == CatalogKind.TRANSITION) {
            val localPack = listOf(
                // Slide all sides
                CatalogItem("slide-left", CatalogKind.TRANSITION, "Slide", "Slide Left", "local-v1", "local:slide-left", 0xFF2563EB, isBuiltIn = true, durationSec = 0.6, renderer = "slide-left", easing = "ease-in-out"),
                CatalogItem("slide-right", CatalogKind.TRANSITION, "Slide", "Slide Right", "local-v1", "local:slide-right", 0xFF2563EB, isBuiltIn = true, durationSec = 0.6, renderer = "slide-right", easing = "ease-in-out"),
                CatalogItem("slide-up", CatalogKind.TRANSITION, "Slide", "Slide Up", "local-v1", "local:slide-up", 0xFF2563EB, isBuiltIn = true, durationSec = 0.6, renderer = "slide-up", easing = "ease-in-out"),
                CatalogItem("slide-down", CatalogKind.TRANSITION, "Slide", "Slide Down", "local-v1", "local:slide-down", 0xFF2563EB, isBuiltIn = true, durationSec = 0.6, renderer = "slide-down", easing = "ease-in-out"),
                // Fade & Wipe all sides
                CatalogItem("wipe-left", CatalogKind.TRANSITION, "Wipe", "Wipe Left", "local-v1", "local:wipe-left", 0xFF0E7490, isBuiltIn = true, durationSec = 0.6, renderer = "wipe-left", easing = "ease-in-out"),
                CatalogItem("wipe-right", CatalogKind.TRANSITION, "Wipe", "Wipe Right", "local-v1", "local:wipe-right", 0xFF0E7490, isBuiltIn = true, durationSec = 0.6, renderer = "wipe-right", easing = "ease-in-out"),
                CatalogItem("wipe-up", CatalogKind.TRANSITION, "Wipe", "Wipe Up", "local-v1", "local:wipe-up", 0xFF0E7490, isBuiltIn = true, durationSec = 0.6, renderer = "wipe-up", easing = "ease-in-out"),
                CatalogItem("wipe-down", CatalogKind.TRANSITION, "Wipe", "Wipe Down", "local-v1", "local:wipe-down", 0xFF0E7490, isBuiltIn = true, durationSec = 0.6, renderer = "wipe-down", easing = "ease-in-out"),
                CatalogItem("wipe-diagonal", CatalogKind.TRANSITION, "Wipe", "Wipe Diagonal", "local-v1", "local:wipe-diagonal", 0xFF0E7490, isBuiltIn = true, durationSec = 0.6, renderer = "wipe-diagonal", easing = "ease-in-out"),
                CatalogItem("dip-to-black", CatalogKind.TRANSITION, "Fade", "Fade Black", "local-v1", "local:dip-to-black", 0xFF334155, isBuiltIn = true, durationSec = 0.7, renderer = "dip-to-black", easing = "ease-in-out"),
                CatalogItem("dip-to-white", CatalogKind.TRANSITION, "Fade", "Fade White", "local-v1", "local:dip-to-white", 0xFF475569, isBuiltIn = true, durationSec = 0.7, renderer = "dip-to-white", easing = "ease-in-out"),
                CatalogItem("blur-fade", CatalogKind.TRANSITION, "Fade", "Blur Fade", "local-v1", "local:blur-fade", 0xFF3B5B9A, isBuiltIn = true, durationSec = 0.6, renderer = "blur-fade", easing = "ease-in-out"),
                // Broken / stylized
                CatalogItem("glitch", CatalogKind.TRANSITION, "Broken", "Glitch", "local-v1", "local:glitch", 0xFF7C3AED, isBuiltIn = true, durationSec = 0.45, renderer = "glitch", easing = "linear"),
                CatalogItem("rgb-split", CatalogKind.TRANSITION, "Broken", "RGB Split", "local-v1", "local:rgb-split", 0xFF9333EA, isBuiltIn = true, durationSec = 0.5, renderer = "rgb-split", easing = "ease-in-out"),
                CatalogItem("film-burn", CatalogKind.TRANSITION, "Broken", "Film Burn", "local-v1", "local:film-burn", 0xFFB45309, isBuiltIn = true, durationSec = 0.6, renderer = "film-burn", easing = "ease-in-out"),
                CatalogItem("light-leak", CatalogKind.TRANSITION, "Broken", "Light Leak", "local-v1", "local:light-leak", 0xFFD97706, isBuiltIn = true, durationSec = 0.6, renderer = "light-leak", easing = "ease-in-out"),
                CatalogItem("whip-pan", CatalogKind.TRANSITION, "Broken", "Whip Pan", "local-v1", "local:whip-pan", 0xFF0F766E, isBuiltIn = true, durationSec = 0.35, renderer = "whip-pan", easing = "ease-out"),
                CatalogItem("zoom-blur", CatalogKind.TRANSITION, "Broken", "Zoom Blur", "local-v1", "local:zoom-blur", 0xFF4F46E5, isBuiltIn = true, durationSec = 0.5, renderer = "zoom-blur", easing = "ease-in-out"),
                CatalogItem("circle-wipe", CatalogKind.TRANSITION, "Shape", "Circle Wipe", "local-v1", "local:circle-wipe", 0xFF0284C7, isBuiltIn = true, durationSec = 0.6, renderer = "circle-wipe", easing = "ease-in-out"),
                CatalogItem("diamond-wipe", CatalogKind.TRANSITION, "Shape", "Diamond Wipe", "local-v1", "local:diamond-wipe", 0xFF0284C7, isBuiltIn = true, durationSec = 0.6, renderer = "diamond-wipe", easing = "ease-in-out"),
                CatalogItem("wipe-clockwise", CatalogKind.TRANSITION, "Shape", "Clock Wipe", "local-v1", "local:wipe-clockwise", 0xFF0284C7, isBuiltIn = true, durationSec = 0.6, renderer = "wipe-clockwise", easing = "ease-in-out"),
                CatalogItem("zoom-in", CatalogKind.TRANSITION, "Zoom", "Zoom In", "local-v1", "local:zoom-in", 0xFF4338CA, isBuiltIn = true, durationSec = 0.5, renderer = "zoom-in", easing = "ease-in-out"),
                CatalogItem("zoom-out", CatalogKind.TRANSITION, "Zoom", "Zoom Out", "local-v1", "local:zoom-out", 0xFF4338CA, isBuiltIn = true, durationSec = 0.5, renderer = "zoom-out", easing = "ease-in-out")
            )
            val downloaded = RemoteCatalogClient.loadDownloadedTransitions()
            downloaded.forEach { cachedIds.add(it.id) }
            if (isOnline) {
                val inMemory = remoteItemsByKind[kind]
                val remote = inMemory ?: RemoteCatalogClient.loadCache(kind).also {
                    remoteItemsByKind[kind] = it
                }
                val isLive = inMemory != null && remote.isNotEmpty()
                val remoteIds = remote.map { it.id }.toSet()
                val merged = localPack + remote.filter { it.id !in localPack.map { l -> l.id }.toSet() }
                if (remoteIds.isNotEmpty()) {
                    android.util.Log.i("ClypraTransitions", "transitions_fetch_online count=${merged.size} downloaded=${downloaded.size} live=$isLive")
                }
                return CatalogFetchResult(
                    items = merged,
                    isFromOfflineCache = false,
                    isLiveApi = isLive,
                    hasCachedRemote = merged.isNotEmpty()
                )
            } else {
                val localIds = localPack.map { it.id }.toSet()
                val offline = localPack + downloaded.filter { it.id !in localIds }
                if (offline.size != lastOfflineTransitionLogCount) {
                    lastOfflineTransitionLogCount = offline.size
                    android.util.Log.i("ClypraTransitions", "transitions_fetch_offline count=${offline.size}")
                }
                return CatalogFetchResult(
                    items = offline,
                    isFromOfflineCache = true,
                    isLiveApi = false,
                    hasCachedRemote = offline.isNotEmpty(),
                    message = "Offline — showing ${offline.size} available transitions."
                )
            }
        }
        val builtIn = if (includeBuiltIn) allCatalogItems.filter { it.kind == kind } else emptyList()
        val inMemory = remoteItemsByKind[kind]
        val remote = inMemory ?: RemoteCatalogClient.loadCache(kind).also {
            // Memoize once so frame evaluation (e.g. SceneJsonBuilder transitions) never parses JSON per frame.
            remoteItemsByKind[kind] = it
        }
        val mergedIds = remote.map { it.id }.toSet()
        val merged = if (includeBuiltIn) remote + builtIn.filter { it.id !in mergedIds } else remote.filter { it.isFromApi }
        val isLive = inMemory != null && isOnline && remote.isNotEmpty()
        val hasCachedRemote = remote.isNotEmpty()

        return if (isOnline) {
            builtIn.filter { it.isBuiltIn }.forEach { cachedIds.add(it.id) }
            CatalogFetchResult(
                items = merged,
                isFromOfflineCache = false,
                isLiveApi = isLive,
                hasCachedRemote = hasCachedRemote
            )
        } else {
            val available = merged.filter { it.isBuiltIn || cachedIds.contains(it.id) || it.isFromApi }
            CatalogFetchResult(
                items = available,
                isFromOfflineCache = true,
                isLiveApi = false,
                hasCachedRemote = hasCachedRemote,
                message = if (includeBuiltIn) {
                    "Offline — showing built-in and cached ${kind.displayName.lowercase(Locale.US)}."
                } else {
                    "Offline — showing saved ${kind.displayName.lowercase(Locale.US)}."
                }
            )
        }
    }

    companion object {
        val allCatalogItems: List<CatalogItem> = listOf(
            // Text Effects & Templates
            CatalogItem("tx-plain", CatalogKind.TEXT_EFFECT, "Basic", "Plain Clean", "rev-1", "sha256:tx01", 0xFF5C3D1E, isBuiltIn = true),
            CatalogItem("tx-neon", CatalogKind.TEXT_EFFECT, "Glow", "Neon Cyan Glow", "rev-3", "sha256:tx02", 0xFF2B6F84),
            CatalogItem("tx-gold", CatalogKind.TEXT_EFFECT, "Luxury", "Gold Foil", "rev-2", "sha256:tx03", 0xFF8C6B28),

            // Caption Styles
            CatalogItem("cap-box", CatalogKind.CAPTION_STYLE, "Social", "High-Contrast Box", "rev-1", "sha256:cp01", 0xFF4B2E4D, isBuiltIn = true),
            CatalogItem("cap-karaoke", CatalogKind.CAPTION_STYLE, "Dynamic", "Pop Highlight", "rev-5", "sha256:cp02", 0xFF6B3570),
            CatalogItem("cap-min", CatalogKind.CAPTION_STYLE, "Minimal", "Clean Subtitle", "rev-1", "sha256:cp03", 0xFF3E4A59, isBuiltIn = true),

            // Animations (Text & Media)
            CatalogItem("ta-pop", CatalogKind.TEXT_ANIMATION, "In", "Pop Bounce", "rev-1", "sha256:ta01", 0xFF3B65B0, isBuiltIn = true),
            CatalogItem("ta-type", CatalogKind.TEXT_ANIMATION, "In", "Typewriter", "rev-2", "sha256:ta02", 0xFF4C3691),
            CatalogItem("ma-zoom", CatalogKind.MEDIA_ANIMATION, "In", "Smooth Zoom In", "rev-1", "sha256:ma01", 0xFF2E6E65, isBuiltIn = true),
            CatalogItem("ma-fade", CatalogKind.MEDIA_ANIMATION, "Out", "Soft Fade Out", "rev-1", "sha256:ma02", 0xFF28477F, isBuiltIn = true),

            // Stickers (built-in fallbacks; live API returns 20 stickers with PNG thumbnails)
            CatalogItem("st-star", CatalogKind.STICKER, "Shapes", "Sparkle Burst", "rev-1", "sha256:st01", 0xFF7A5B2E, isBuiltIn = true),
            CatalogItem("st-sub", CatalogKind.STICKER, "Social", "Subscribe Pill", "rev-3", "sha256:st02", 0xFF8C3636),

            // Filters & LUTs (built-in presets with live GPU params)
            CatalogItem("flt-none", CatalogKind.FILTER, "Core", "None", "rev-1", "sha256:fl00", 0xFF27313B, isBuiltIn = true),
            CatalogItem("flt-cin", CatalogKind.FILTER, "Cinema", "Cinematic", "rev-2", "sha256:fl01", 0xFF1E3A5F, isBuiltIn = true, params = mapOf("contrast" to 1.12, "saturation" to 0.88, "temperature" to -0.08, "vignette" to 0.35)),
            CatalogItem("flt-warm", CatalogKind.FILTER, "Film", "Warm", "rev-1", "sha256:fl02", 0xFF92400E, isBuiltIn = true, params = mapOf("temperature" to 0.28, "saturation" to 1.08, "sepia" to 0.14)),
            CatalogItem("flt-cool", CatalogKind.FILTER, "Mood", "Cool", "rev-1", "sha256:fl03", 0xFF0C4A6E, isBuiltIn = true, params = mapOf("temperature" to -0.28, "saturation" to 0.94)),
            CatalogItem("flt-bw", CatalogKind.FILTER, "Mono", "B&W", "rev-1", "sha256:fl04", 0xFF374151, isBuiltIn = true, params = mapOf("grayscale" to 1.0, "contrast" to 1.1)),

            // Video Effects (built-in presets with live GPU params)
            CatalogItem("fx-none", CatalogKind.VIDEO_EFFECT, "Core", "None", "rev-1", "sha256:fx00", 0xFF27313B, isBuiltIn = true),
            CatalogItem("fx-blur", CatalogKind.VIDEO_EFFECT, "Lens", "Blur", "rev-1", "sha256:fx01", 0xFF35414E, isBuiltIn = true, params = mapOf("blur_strength" to 1.0, "blur_radius" to 10.0)),
            CatalogItem("fx-glow", CatalogKind.VIDEO_EFFECT, "Light", "Glow", "rev-2", "sha256:fx02", 0xFF4C3691, isBuiltIn = true, params = mapOf("glowIntensity" to 0.55)),
            CatalogItem("fx-grain", CatalogKind.VIDEO_EFFECT, "Retro", "Grain", "rev-1", "sha256:fx03", 0xFF4B4237, isBuiltIn = true, params = mapOf("grain_intensity" to 0.22)),

            // Transitions are loaded strictly from the API and persisted locally when downloaded.
        )
    }
}
