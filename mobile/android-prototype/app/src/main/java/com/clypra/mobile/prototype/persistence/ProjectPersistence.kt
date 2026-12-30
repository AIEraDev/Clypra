package com.clypra.mobile.prototype.persistence

import android.content.Context
import com.clypra.mobile.prototype.model.Clip
import com.clypra.mobile.prototype.model.ClipKind
import com.clypra.mobile.prototype.model.Keyframe
import com.clypra.mobile.prototype.model.Project
import com.clypra.mobile.prototype.model.Track
import com.clypra.mobile.prototype.model.TrackType
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class PersistedAppState(
    val darkTheme: Boolean,
    val defaultAspect: String,
    val defaultFps: Int,
    val previewQuality: String,
    val proxyEditingEnabled: Boolean,
    val autoSaveEnabled: Boolean,
    val projects: List<Project>,
    val magneticSnapEnabled: Boolean = true,
    val hapticsEnabled: Boolean = true,
    val reduceMotion: Boolean = false,
    val isOnline: Boolean = true,
    val themeTransitionStyle: String = "RANDOM"
)

/**
 * Atomic local JSON persistence (`filesDir/clypra_state.json`) using Android's built-in
 * `org.json` so real imported media paths, edits, projects, and settings survive restarts.
 */
object ProjectPersistence {
    private const val FILE_NAME = "clypra_state.json"

    /**
     * Pure atomic writer that preserves the previous non-empty file as `<name>.bak`.
     * When `preserveBackup` is false (e.g., saving right after backup recovery), `<name>.bak`
     * is left untouched so a corrupt primary never overwrites the last known-good backup.
     */
    fun writeAtomicWithBackup(
        dest: File,
        payload: String,
        backup: File = File(dest.parentFile, "${dest.name}.bak"),
        preserveBackup: Boolean = true
    ) {
        dest.parentFile?.mkdirs()
        val tmp = File(dest.parentFile, "${dest.name}.tmp")
        java.io.FileOutputStream(tmp).use { fos ->
            fos.write(payload.toByteArray(Charsets.UTF_8))
            fos.flush()
            runCatching { fos.fd.sync() }
        }
        if (preserveBackup && dest.exists() && dest.length() > 0L) {
            runCatching {
                val bakTmp = File(dest.parentFile, "${backup.name}.tmp")
                dest.copyTo(bakTmp, overwrite = true)
                if (!bakTmp.renameTo(backup)) {
                    bakTmp.copyTo(backup, overwrite = true)
                    bakTmp.delete()
                }
            }
        }
        if (!tmp.renameTo(dest)) {
            java.io.FileOutputStream(dest).use { fos ->
                fos.write(payload.toByteArray(Charsets.UTF_8))
                fos.flush()
                runCatching { fos.fd.sync() }
            }
            tmp.delete()
        }
    }

    /** Pure loader that tries primary first, then falls back cleanly to `<name>.bak` if primary fails parsing. */
    fun <T> readWithBackupFallback(
        primary: File,
        backup: File = File(primary.parentFile, "${primary.name}.bak"),
        decode: (String) -> T
    ): Pair<T, Boolean>? {
        if (primary.exists() && primary.length() > 0L) {
            val fromPrimary = runCatching { decode(primary.readText()) }.getOrNull()
            if (fromPrimary != null) return fromPrimary to false
        }
        if (backup.exists() && backup.length() > 0L) {
            val fromBackup = runCatching { decode(backup.readText()) }.getOrNull()
            if (fromBackup != null) return fromBackup to true
        }
        return null
    }

    fun save(context: Context, state: PersistedAppState, preserveBackup: Boolean = true) {
        runCatching {
            val root = JSONObject().apply {
                put("version", 3)
                put("darkTheme", state.darkTheme)
                put("defaultAspect", state.defaultAspect)
                put("defaultFps", state.defaultFps)
                put("previewQuality", state.previewQuality)
                put("proxyEditingEnabled", state.proxyEditingEnabled)
                put("autoSaveEnabled", state.autoSaveEnabled)
                put("magneticSnapEnabled", state.magneticSnapEnabled)
                put("hapticsEnabled", state.hapticsEnabled)
                put("reduceMotion", state.reduceMotion)
                put("isOnline", state.isOnline)
                put("themeTransitionStyle", state.themeTransitionStyle)
                put("projects", JSONArray().apply {
                    state.projects.forEach { put(encodeProject(it)) }
                })
            }
            val dest = File(context.filesDir, FILE_NAME)
            writeAtomicWithBackup(dest, root.toString(), preserveBackup = preserveBackup)
        }
    }

    fun load(context: Context): PersistedAppState? {
        val file = File(context.filesDir, FILE_NAME)
        val backup = File(context.filesDir, "$FILE_NAME.bak")
        if (!file.exists() && !backup.exists()) return null
        val fileModMs = (if (file.exists()) file.lastModified() else backup.lastModified()).takeIf { it > 0L }
        val thumbsDir = File(context.filesDir, "project_thumbs")
        fun thumbnailModMs(projectId: String): Long? {
            val safe = projectId.replace(Regex("[^a-zA-Z0-9._-]+"), "_")
            for (name in listOf("$safe.v2.jpg", "$safe.jpg")) {
                val f = File(thumbsDir, name)
                if (f.exists()) {
                    val ms = f.lastModified()
                    if (ms > 0L) return ms
                }
            }
            return null
        }
        val decoded = readWithBackupFallback(file, backup) { rawText ->
            val root = JSONObject(rawText)
            val needsPerProjectTimestampMigration = root.optInt("version", 1) < 2
            val projArr = root.optJSONArray("projects") ?: JSONArray()
            val projects = buildList {
                val seenIds = mutableSetOf<String>()
                for (i in 0 until projArr.length()) {
                    val obj = projArr.getJSONObject(i)
                    val id = obj.optString("id", "")
                    val thumbMs = thumbnailModMs(id)
                    val p = decodeProject(
                        obj,
                        legacyFallbackEpochMs = thumbMs ?: fileModMs,
                        preferFallbackMs = needsPerProjectTimestampMigration && thumbMs != null
                    )
                    if (seenIds.add(p.id)) {
                        add(p)
                    } else {
                        add(p.copy(id = "proj-${java.util.UUID.randomUUID().toString().take(8)}"))
                    }
                }
            }
            val state = PersistedAppState(
                darkTheme = root.optBoolean("darkTheme", true),
                defaultAspect = root.optString("defaultAspect", "9:16"),
                defaultFps = root.optInt("defaultFps", 30),
                previewQuality = root.optString("previewQuality", "High"),
                proxyEditingEnabled = root.optBoolean("proxyEditingEnabled", false),
                autoSaveEnabled = root.optBoolean("autoSaveEnabled", true),
                projects = projects,
                magneticSnapEnabled = root.optBoolean("magneticSnapEnabled", true),
                hapticsEnabled = root.optBoolean("hapticsEnabled", true),
                reduceMotion = root.optBoolean("reduceMotion", false),
                isOnline = root.optBoolean("isOnline", true),
                themeTransitionStyle = root.optString("themeTransitionStyle", "RANDOM")
            )
            state to (root.optInt("version", 1) < 3)
        } ?: return null

        val (loaded, needsUpgrade) = decoded.first
        val recoveredFromBackup = decoded.second
        if (needsUpgrade || recoveredFromBackup) {
            save(context, loaded, preserveBackup = !recoveredFromBackup)
        }
        return loaded
    }

    private fun encodeProject(p: Project) = JSONObject().apply {
        put("id", p.id)
        put("name", p.name)
        put("aspectRatio", p.aspectRatio)
        put("width", p.width)
        put("height", p.height)
        put("fps", p.fps)
        put("updatedAtLabel", p.updatedAtLabel)
        p.updatedAtEpochMs?.takeIf { it > 0L }?.let { put("updatedAtEpochMs", it) }
        put("hasCrashDraft", p.hasCrashDraft)
        put("tracks", JSONArray().apply { p.tracks.forEach { put(encodeTrack(it)) } })
        put("clips", JSONArray().apply { p.clips.forEach { put(encodeClip(it)) } })
        put("mediaAssets", JSONArray().apply {
            p.mediaAssets.forEach { a ->
                put(JSONObject().apply {
                    put("id", a.id)
                    put("name", a.name)
                    put("kind", a.kind.name)
                    put("durationSec", a.durationSec)
                    put("aspectLabel", a.aspectLabel)
                    put("colorSeedHex", a.colorSeedHex)
                    put("isMissing", a.isMissing)
                })
            }
        })
    }

    private fun decodeProject(
        o: JSONObject,
        legacyFallbackEpochMs: Long? = null,
        preferFallbackMs: Boolean = false
    ): Project {
        val tracksArr = o.optJSONArray("tracks") ?: JSONArray()
        val clipsArr = o.optJSONArray("clips") ?: JSONArray()
        val assetsArr = o.optJSONArray("mediaAssets") ?: JSONArray()
        val assets = (0 until assetsArr.length()).map { i ->
            val a = assetsArr.getJSONObject(i)
            val id = a.getString("id")
            val missing = if (id.startsWith("/")) !File(id).exists() else a.optBoolean("isMissing", false)
            com.clypra.mobile.prototype.model.ProjectMediaAsset(
                id = id,
                name = a.optString("name", "Media"),
                kind = runCatching { com.clypra.mobile.prototype.model.MediaKind.valueOf(a.optString("kind")) }
                    .getOrDefault(com.clypra.mobile.prototype.model.MediaKind.VIDEO),
                durationSec = a.optDouble("durationSec", 3.0),
                aspectLabel = a.optString("aspectLabel", "9:16"),
                colorSeedHex = a.optLong("colorSeedHex", 0xFF28477F),
                isMissing = missing
            )
        }
        val rawLabel = o.optString("updatedAtLabel", "Saved")
        val rawEpoch = if (o.has("updatedAtEpochMs") && !o.isNull("updatedAtEpochMs")) {
            o.optLong("updatedAtEpochMs", 0L).takeIf { it > 0L }
        } else null
        val resolvedEpoch = when {
            preferFallbackMs && legacyFallbackEpochMs != null -> legacyFallbackEpochMs
            rawEpoch != null -> rawEpoch
            rawLabel == "Just now" -> legacyFallbackEpochMs
            else -> null
        }
        return Project(
            id = o.getString("id"),
            name = o.getString("name"),
            aspectRatio = o.optString("aspectRatio", "9:16"),
            width = o.optInt("width", 1080),
            height = o.optInt("height", 1920),
            fps = o.optInt("fps", 30),
            tracks = (0 until tracksArr.length()).map { decodeTrack(tracksArr.getJSONObject(it)) },
            clips = (0 until clipsArr.length()).map { decodeClip(clipsArr.getJSONObject(it)) },
            updatedAtLabel = rawLabel,
            updatedAtEpochMs = resolvedEpoch,
            hasCrashDraft = o.optBoolean("hasCrashDraft", false),
            mediaAssets = assets
        )
    }

    private fun encodeTrack(t: Track) = JSONObject().apply {
        put("id", t.id)
        put("type", t.type.name)
        put("name", t.name)
        put("index", t.index)
        put("muted", t.muted)
        put("locked", t.locked)
        put("hidden", t.hidden)
    }

    private fun decodeTrack(o: JSONObject) = Track(
        id = o.getString("id"),
        type = runCatching { TrackType.valueOf(o.getString("type")) }.getOrDefault(TrackType.VIDEO),
        name = o.optString("name", "Track"),
        index = o.optInt("index", 0),
        muted = o.optBoolean("muted", false),
        locked = o.optBoolean("locked", false),
        hidden = o.optBoolean("hidden", false)
    )

    private fun encodeClip(c: Clip) = JSONObject().apply {
        put("id", c.id)
        put("trackId", c.trackId)
        put("mediaAssetId", c.mediaAssetId ?: JSONObject.NULL)
        put("kind", c.kind.name)
        put("name", c.name)
        put("startTimeSec", c.startTimeSec)
        put("durationSec", c.durationSec)
        put("trimStartSec", c.trimStartSec)
        put("mediaDurationSec", c.mediaDurationSec)
        put("speed", c.speed.toDouble())
        put("volume", c.volume.toDouble())
        put("opacity", c.opacity.toDouble())
        put("scale", c.scale.toDouble())
        put("offsetX", c.offsetX.toDouble())
        put("offsetY", c.offsetY.toDouble())
        put("rotationDeg", c.rotationDeg.toDouble())
        put("flipX", c.flipX)
        put("flipY", c.flipY)
        put("blendMode", c.blendMode)
        put("fitMode", c.fitMode)
        put("colorSeedHex", c.colorSeedHex)
        put("aspectLabel", c.aspectLabel)
        put("textContent", c.textContent)
        put("textStyle", c.textStyle)
        put("textColorHex", c.textColorHex)
        put("textBgEnabled", c.textBgEnabled)
        put("textFontSize", c.textFontSize.toDouble())
        put("textAlign", c.textAlign)
        put("textEffectStyle", c.textEffectStyle)
        put("textSubtitle", c.textSubtitle)
        put("textTemplateId", c.textTemplateId ?: JSONObject.NULL)
        put("textTemplateSpecJson", c.textTemplateSpecJson ?: JSONObject.NULL)
        put("textTemplateControlsJson", c.textTemplateControlsJson ?: JSONObject.NULL)
        put("textEffectSpecJson", c.textEffectSpecJson ?: JSONObject.NULL)
        put("captionStyleJson", c.captionStyleJson ?: JSONObject.NULL)
        put("textValign", c.textValign)
        put("textLetterSpacing", c.textLetterSpacing.toDouble())
        put("textStrokeWidth", c.textStrokeWidth.toDouble())
        put("textStrokeColorHex", c.textStrokeColorHex)
        put("textBgOpacity", c.textBgOpacity.toDouble())
        put("textBgRadius", c.textBgRadius.toDouble())
        put("animInId", c.animInId ?: JSONObject.NULL)
        put("animInDuration", c.animInDuration?.toDouble() ?: JSONObject.NULL)
        put("animOutId", c.animOutId ?: JSONObject.NULL)
        put("animOutDuration", c.animOutDuration?.toDouble() ?: JSONObject.NULL)
        put("animLoopId", c.animLoopId ?: JSONObject.NULL)
        put("animLoopSpeed", c.animLoopSpeed?.toDouble() ?: JSONObject.NULL)
        put("fadeInSec", c.fadeInSec.toDouble())
        put("fadeOutSec", c.fadeOutSec.toDouble())
        put("pan", c.pan.toDouble())
        put("filterPreset", c.filterPreset)
        put("filterIntensity", c.filterIntensity.toDouble())
        put("exposure", c.exposure.toDouble())
        put("contrast", c.contrast.toDouble())
        put("saturation", c.saturation.toDouble())
        put("temperature", c.temperature.toDouble())
        put("tint", c.tint.toDouble())
        put("brightness", c.brightness.toDouble())
        put("vignette", c.vignette.toDouble())
        put("grainIntensity", c.grainIntensity.toDouble())
        put("effectKind", c.effectKind)
        put("bodyEffectKind", c.bodyEffectKind ?: JSONObject.NULL)
        put("transitionAfter", c.transitionAfter ?: JSONObject.NULL)
        put("catalogRevisionId", c.catalogRevisionId ?: JSONObject.NULL)
        put("catalogContentHash", c.catalogContentHash ?: JSONObject.NULL)
        put("isMissing", c.isMissing)
        put("keyframes", JSONArray().apply {
            c.keyframes.forEach { kf ->
                put(JSONObject().apply {
                    put("id", kf.id)
                    put("timeOffsetSec", kf.timeOffsetSec)
                    put("property", kf.property)
                    put("value", kf.value.toDouble())
                })
            }
        })
        c.extraFieldsJson?.takeIf { it.isNotBlank() }?.let { rawExtras ->
            runCatching { JSONObject(rawExtras) }.getOrNull()?.let { extras ->
                val keys = extras.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    if (!has(k)) put(k, extras.get(k))
                }
            }
        }
    }

    /** `org.json.JSONObject.optString` returns literal `"null"` when a key exists with value `JSONObject.NULL`. */
    private fun JSONObject.optStringSafe(key: String, fallback: String): String =
        if (isNull(key)) fallback else optString(key, fallback)

    private fun decodeClip(o: JSONObject): Clip {
        val kfArr = o.optJSONArray("keyframes") ?: JSONArray()
        val rawAssetId = if (o.isNull("mediaAssetId")) null else o.optString("mediaAssetId", "")
        val isRealMissing = rawAssetId?.startsWith("/") == true && !File(rawAssetId).exists()
        return Clip(
            id = o.getString("id"),
            trackId = o.getString("trackId"),
            mediaAssetId = rawAssetId?.ifBlank { null },
            kind = runCatching { ClipKind.valueOf(o.getString("kind")) }.getOrDefault(ClipKind.VIDEO),
            name = o.optStringSafe("name", "Clip"),
            startTimeSec = o.optDouble("startTimeSec", 0.0),
            durationSec = o.optDouble("durationSec", 3.0),
            trimStartSec = o.optDouble("trimStartSec", 0.0),
            mediaDurationSec = o.optDouble("mediaDurationSec", 3.0),
            speed = o.optDouble("speed", 1.0).toFloat(),
            volume = o.optDouble("volume", 1.0).toFloat(),
            opacity = o.optDouble("opacity", 1.0).toFloat(),
            scale = o.optDouble("scale", 1.0).toFloat(),
            offsetX = o.optDouble("offsetX", 0.0).toFloat(),
            offsetY = o.optDouble("offsetY", 0.0).toFloat(),
            rotationDeg = o.optDouble("rotationDeg", 0.0).toFloat(),
            flipX = o.optBoolean("flipX", false),
            flipY = o.optBoolean("flipY", false),
            blendMode = o.optStringSafe("blendMode", "Normal"),
            fitMode = o.optStringSafe("fitMode", "Fit"),
            colorSeedHex = o.optLong("colorSeedHex", 0xFF28477F),
            aspectLabel = o.optStringSafe("aspectLabel", "9:16"),
            textContent = o.optStringSafe("textContent", ""),
            textStyle = o.optStringSafe("textStyle", "Plain"),
            textColorHex = o.optLong("textColorHex", 0xFFFFFFFF),
            textBgEnabled = o.optBoolean("textBgEnabled", false),
            textFontSize = o.optDouble("textFontSize", 22.0).toFloat(),
            textAlign = o.optStringSafe("textAlign", "center"),
            textEffectStyle = o.optStringSafe("textEffectStyle", "none"),
            textSubtitle = o.optStringSafe("textSubtitle", ""),
            textTemplateId = if (o.isNull("textTemplateId")) null else o.optString("textTemplateId").ifBlank { null },
            textTemplateSpecJson = if (o.isNull("textTemplateSpecJson")) null else o.optString("textTemplateSpecJson").ifBlank { null },
            textTemplateControlsJson = if (o.isNull("textTemplateControlsJson")) null else o.optString("textTemplateControlsJson").ifBlank { null },
            textEffectSpecJson = if (o.isNull("textEffectSpecJson")) null else o.optString("textEffectSpecJson").ifBlank { null },
            captionStyleJson = if (o.isNull("captionStyleJson")) null else o.optString("captionStyleJson").ifBlank { null },
            textValign = o.optStringSafe("textValign", "center"),
            textLetterSpacing = o.optDouble("textLetterSpacing", 0.0).toFloat(),
            textStrokeWidth = o.optDouble("textStrokeWidth", 0.0).toFloat(),
            textStrokeColorHex = o.optLong("textStrokeColorHex", 0xFF000000),
            textBgOpacity = o.optDouble("textBgOpacity", 0.78).toFloat().coerceIn(0f, 1f),
            textBgRadius = o.optDouble("textBgRadius", 8.0).toFloat().coerceIn(0f, 24f),
            animInId = if (o.isNull("animInId")) null else o.optString("animInId").ifBlank { null },
            animInDuration = if (o.isNull("animInDuration")) null else o.optDouble("animInDuration", 0.55).toFloat(),
            animOutId = if (o.isNull("animOutId")) null else o.optString("animOutId").ifBlank { null },
            animOutDuration = if (o.isNull("animOutDuration")) null else o.optDouble("animOutDuration", 0.5).toFloat(),
            animLoopId = if (o.isNull("animLoopId")) null else o.optString("animLoopId").ifBlank { null },
            animLoopSpeed = if (o.isNull("animLoopSpeed")) null else o.optDouble("animLoopSpeed", 1.0).toFloat(),
            fadeInSec = o.optDouble("fadeInSec", 0.0).toFloat().coerceAtLeast(0f),
            fadeOutSec = o.optDouble("fadeOutSec", 0.0).toFloat().coerceAtLeast(0f),
            pan = o.optDouble("pan", 0.0).toFloat().coerceIn(-1f, 1f),
            filterPreset = o.optStringSafe("filterPreset", "None"),
            filterIntensity = o.optDouble("filterIntensity", 1.0).toFloat().coerceIn(0f, 1f),
            exposure = o.optDouble("exposure", 0.0).toFloat(),
            contrast = o.optDouble("contrast", 1.0).toFloat(),
            saturation = o.optDouble("saturation", 1.0).toFloat(),
            temperature = o.optDouble("temperature", 0.0).toFloat().coerceIn(-1f, 1f),
            tint = o.optDouble("tint", 0.0).toFloat().coerceIn(-1f, 1f),
            brightness = o.optDouble("brightness", 0.0).toFloat().coerceIn(-1f, 1f),
            vignette = o.optDouble("vignette", 0.0).toFloat().coerceIn(0f, 1f),
            grainIntensity = o.optDouble("grainIntensity", 0.0).toFloat().coerceIn(0f, 1f),
            effectKind = o.optStringSafe("effectKind", "None"),
            bodyEffectKind = if (o.isNull("bodyEffectKind")) null else o.optString("bodyEffectKind"),
            transitionAfter = if (o.isNull("transitionAfter")) null else o.optString("transitionAfter"),
            catalogRevisionId = if (o.isNull("catalogRevisionId")) null else o.optString("catalogRevisionId"),
            catalogContentHash = if (o.isNull("catalogContentHash")) null else o.optString("catalogContentHash"),
            keyframes = (0 until kfArr.length()).map { i ->
                val k = kfArr.getJSONObject(i)
                Keyframe(
                    id = k.getString("id"),
                    timeOffsetSec = k.optDouble("timeOffsetSec", 0.0),
                    property = k.optString("property", "scale"),
                    value = k.optDouble("value", 1.0).toFloat()
                )
            },
            isMissing = o.optBoolean("isMissing", false) || isRealMissing,
            extraFieldsJson = extractExtraClipFieldsJson(o)
        )
    }

    private val KNOWN_CLIP_KEYS = setOf(
        "id", "trackId", "mediaAssetId", "kind", "name", "startTimeSec", "durationSec", "trimStartSec",
        "mediaDurationSec", "speed", "volume", "opacity", "scale", "offsetX", "offsetY", "rotationDeg",
        "flipX", "flipY", "blendMode", "fitMode", "colorSeedHex", "aspectLabel", "textContent", "textStyle",
        "textColorHex", "textBgEnabled", "textFontSize", "textAlign", "textEffectStyle", "textSubtitle",
        "textTemplateId", "textTemplateSpecJson", "textTemplateControlsJson", "textEffectSpecJson",
        "captionStyleJson", "textValign", "textLetterSpacing", "textStrokeWidth", "textStrokeColorHex",
        "textBgOpacity", "textBgRadius", "animInId", "animInDuration", "animOutId", "animOutDuration",
        "animLoopId", "animLoopSpeed", "fadeInSec", "fadeOutSec", "pan", "filterPreset", "filterIntensity",
        "exposure", "contrast", "saturation", "temperature", "tint", "brightness", "vignette", "grainIntensity",
        "effectKind", "bodyEffectKind", "transitionAfter", "catalogRevisionId", "catalogContentHash",
        "keyframes", "isMissing"
    )

    private fun extractExtraClipFieldsJson(o: JSONObject): String? {
        val extras = JSONObject()
        val keys = o.keys()
        var count = 0
        while (keys.hasNext()) {
            val k = keys.next()
            if (k !in KNOWN_CLIP_KEYS) {
                extras.put(k, o.get(k))
                count++
            }
        }
        return if (count > 0) extras.toString() else null
    }
}
