package com.clypra.mobile.prototype.state

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.clypra.mobile.prototype.model.CatalogItem
import com.clypra.mobile.prototype.model.CatalogKind
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.UUID

/**
 * Exact port of desktop `src/core/fonts/bundledFontAssets.ts` family list (21 local .woff2 fonts, 0ms offline).
 */
object BundledTextFonts {
    val families: List<String> = listOf(
        "Bangers", "Anton", "Bebas Neue", "Permanent Marker", "Press Start 2P", "Pacifico",
        "Montserrat", "Poppins", "Oswald", "Playfair Display", "Space Grotesk", "Inter",
        "Geist", "Roboto", "Roboto Condensed", "Outfit", "Open Sans", "Raleway",
        "Nunito", "Dancing Script", "Lato"
    )
}

data class SavedTextLibraryEntry(
    val id: String,
    val isTemplate: Boolean,
    val category: String,
    val item: CatalogItem,
    val rawJson: String? = null,
    val customFontFamily: String? = null,
    val customColorHex: Long? = null,
    val savedAt: Long = System.currentTimeMillis()
)

/**
 * Persistent mobile library manager mirroring desktop `favoritesStore` + `privateLibraryStore`:
 * - `saved`: bookmarked effects/templates & custom "My Styles" presets with pinned `rawJson` (offline forever)
 * - `recent`: MRU list of recently previewed/applied items (max 20)
 * - `offlineIds`: items whose `rawJson` is cached locally on disk
 * - Cache hygiene: reports `text_fx_cache/` disk size and clears stale PNGs safely
 */
object TextLibraryStore {
    private const val FILE_NAME = "clypra_text_library.json"

    var saved by mutableStateOf<List<SavedTextLibraryEntry>>(emptyList())
        private set
    var recent by mutableStateOf<List<SavedTextLibraryEntry>>(emptyList())
        private set
    var offlineIds by mutableStateOf<Set<String>>(emptySet())
        private set

    private var loaded = false
    private var recoveredFromBackup = false

    fun ensureLoaded(context: Context) {
        if (loaded) return
        loaded = true
        val f = File(context.filesDir, FILE_NAME)
        val bak = File(context.filesDir, "$FILE_NAME.bak")
        val parsed = runCatching {
            if (f.exists()) JSONObject(f.readText()) else null
        }.getOrNull() ?: runCatching {
            if (bak.exists()) {
                recoveredFromBackup = true
                JSONObject(bak.readText())
            } else null
        }.getOrNull() ?: return
        runCatching {
            saved = decodeList(parsed.optJSONArray("saved"))
            recent = decodeList(parsed.optJSONArray("recent"))
            val offArr = parsed.optJSONArray("offlineIds") ?: JSONArray()
            offlineIds = buildSet {
                for (i in 0 until offArr.length()) add(offArr.getString(i))
            }
        }
    }

    fun isSaved(id: String): Boolean = saved.any { it.id == id }

    fun isOffline(id: String): Boolean =
        id in offlineIds || saved.any { it.id == id && !it.rawJson.isNullOrBlank() }

    fun rawJsonFor(id: String): String? =
        saved.firstOrNull { it.id == id }?.rawJson
            ?: recent.firstOrNull { it.id == id }?.rawJson

    fun toggleSaved(
        context: Context,
        item: CatalogItem,
        isTemplate: Boolean,
        category: String,
        rawJson: String?,
        customFont: String? = null,
        customColor: Long? = null
    ) {
        ensureLoaded(context)
        saved = if (saved.any { it.id == item.id }) {
            saved.filterNot { it.id == item.id }
        } else {
            if (!rawJson.isNullOrBlank()) offlineIds = offlineIds + item.id
            listOf(
                SavedTextLibraryEntry(
                    id = item.id,
                    isTemplate = isTemplate,
                    category = category,
                    item = item,
                    rawJson = rawJson,
                    customFontFamily = customFont,
                    customColorHex = customColor
                )
            ) + saved
        }
        persist(context)
    }

    fun saveCustomPreset(
        context: Context,
        name: String,
        item: CatalogItem,
        isTemplate: Boolean,
        category: String,
        rawJson: String?,
        fontFamily: String?,
        colorHex: Long?
    ) {
        ensureLoaded(context)
        val id = "custom-${UUID.randomUUID().toString().take(8)}"
        val customItem = item.copy(
            id = id,
            category = "My Styles",
            title = name,
            colorSeedHex = colorHex ?: item.colorSeedHex,
            isBuiltIn = false,
            isFromApi = false,
            renderer = fontFamily ?: item.renderer,
            tags = item.tags + listOf("custom", "my styles")
        )
        if (!rawJson.isNullOrBlank()) offlineIds = offlineIds + id
        saved = listOf(
            SavedTextLibraryEntry(
                id = id,
                isTemplate = isTemplate,
                category = category,
                item = customItem,
                rawJson = rawJson,
                customFontFamily = fontFamily,
                customColorHex = colorHex
            )
        ) + saved
        persist(context)
    }

    fun recordRecent(context: Context, item: CatalogItem, isTemplate: Boolean, category: String, rawJson: String?) {
        ensureLoaded(context)
        val entry = SavedTextLibraryEntry(item.id, isTemplate, category, item, rawJson)
        recent = (listOf(entry) + recent.filterNot { it.id == item.id }).take(20)
        if (!rawJson.isNullOrBlank()) offlineIds = offlineIds + item.id
        persist(context)
    }

    fun renderCacheSizeFormatted(context: Context): String {
        val dir = File(context.filesDir, "text_fx_cache")
        if (!dir.exists()) return "0 KB"
        val total = dir.listFiles()?.sumOf { it.length() } ?: 0L
        return if (total < 1024L * 1024L) {
            "${(total / 1024L).coerceAtLeast(0L)} KB"
        } else {
            String.format(Locale.US, "%.1f MB", total.toDouble() / (1024.0 * 1024.0))
        }
    }

    fun clearRenderCache(context: Context) {
        val dir = File(context.filesDir, "text_fx_cache")
        runCatching { dir.deleteRecursively() }
    }

    /** Reads the active `fontFamily` from an API effect's raw JSON (`scene.text.fontFamily` first). */
    fun extractFontFromRawJson(rawJson: String?): String? {
        if (rawJson.isNullOrBlank()) return null
        return runCatching {
            val obj = JSONObject(rawJson)
            obj.optJSONObject("scene")?.optJSONObject("text")?.optString("fontFamily")?.takeIf { it.isNotBlank() }
                ?: obj.optString("fontFamily").takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    /** Rewrites `fontFamily` inside an API effect's raw JSON so `@clypra-studio/engine` renders it in 0ms. */
    fun overrideFontInRawJson(rawJson: String, fontFamily: String): String = runCatching {
        val obj = JSONObject(rawJson)
        obj.put("fontFamily", fontFamily)
        obj.optJSONObject("scene")?.let { scene ->
            val txt = scene.optJSONObject("text") ?: JSONObject()
            txt.put("fontFamily", fontFamily)
            scene.put("text", txt)
            obj.put("scene", scene)
        }
        obj.toString()
    }.getOrDefault(rawJson)

    private fun persist(context: Context) {
        runCatching {
            val root = JSONObject().apply {
                put("saved", encodeList(saved))
                put("recent", encodeList(recent))
                put("offlineIds", JSONArray().apply { offlineIds.forEach { put(it) } })
            }
            val dest = File(context.filesDir, FILE_NAME)
            val bak = File(context.filesDir, "$FILE_NAME.bak")
            val tmp = File(context.filesDir, "$FILE_NAME.tmp")
            val bytes = root.toString().toByteArray(Charsets.UTF_8)
            java.io.FileOutputStream(tmp).use { fos ->
                fos.write(bytes)
                fos.fd.sync()
            }
            if (!recoveredFromBackup && dest.exists() && dest.length() > 0L) {
                runCatching { dest.copyTo(bak, overwrite = true) }
            }
            if (!tmp.renameTo(dest)) {
                java.io.FileOutputStream(dest).use { fos ->
                    fos.write(bytes)
                    fos.fd.sync()
                }
                tmp.delete()
            }
            recoveredFromBackup = false
        }
    }

    private fun encodeList(list: List<SavedTextLibraryEntry>) = JSONArray().apply {
        list.forEach { e ->
            put(JSONObject().apply {
                put("id", e.id)
                put("isTemplate", e.isTemplate)
                put("category", e.category)
                put("rawJson", e.rawJson ?: JSONObject.NULL)
                put("customFontFamily", e.customFontFamily ?: JSONObject.NULL)
                e.customColorHex?.let { put("customColorHex", it) }
                put("savedAt", e.savedAt)
                put("item", JSONObject().apply {
                    put("id", e.item.id)
                    put("kind", e.item.kind.name)
                    put("category", e.item.category)
                    put("title", e.item.title)
                    put("revisionId", e.item.revisionId)
                    put("contentHash", e.item.contentHash)
                    put("colorSeedHex", e.item.colorSeedHex)
                    put("isBuiltIn", e.item.isBuiltIn)
                    put("isFromApi", e.item.isFromApi)
                    put("thumbnailUrl", e.item.thumbnailUrl ?: JSONObject.NULL)
                    put("renderer", e.item.renderer ?: JSONObject.NULL)
                    put("tags", JSONArray().apply { e.item.tags.forEach { put(it) } })
                })
            })
        }
    }

    private fun decodeList(arr: JSONArray?): List<SavedTextLibraryEntry> {
        if (arr == null) return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val io = o.optJSONObject("item") ?: continue
                val tagsArr = io.optJSONArray("tags") ?: JSONArray()
                val tags = buildList { for (j in 0 until tagsArr.length()) add(tagsArr.optString(j)) }
                val item = CatalogItem(
                    id = io.getString("id"),
                    kind = runCatching { CatalogKind.valueOf(io.optString("kind")) }.getOrDefault(CatalogKind.TEXT_EFFECT),
                    category = io.optString("category", "General"),
                    title = io.optString("title", "Style"),
                    revisionId = io.optString("revisionId", "live-v1"),
                    contentHash = io.optString("contentHash", ""),
                    colorSeedHex = io.optLong("colorSeedHex", 0xFF7CC4E8),
                    isBuiltIn = io.optBoolean("isBuiltIn", false),
                    isFromApi = io.optBoolean("isFromApi", false),
                    thumbnailUrl = if (io.isNull("thumbnailUrl")) null else io.optString("thumbnailUrl"),
                    renderer = if (io.isNull("renderer")) null else io.optString("renderer"),
                    tags = tags
                )
                add(
                    SavedTextLibraryEntry(
                        id = o.getString("id"),
                        isTemplate = o.optBoolean("isTemplate", false),
                        category = o.optString("category", "outline"),
                        item = item,
                        rawJson = if (o.isNull("rawJson")) null else o.optString("rawJson"),
                        customFontFamily = if (o.isNull("customFontFamily")) null else o.optString("customFontFamily"),
                        customColorHex = if (o.has("customColorHex")) o.optLong("customColorHex") else null,
                        savedAt = o.optDouble("savedAt", 0.0).toLong()
                    )
                )
            }
        }
    }
}
