package com.clypra.mobile.prototype.model

import org.json.JSONObject
import java.util.Locale
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Single timed caption cue produced by SRT/VTT import, script splitting, or manual authoring. */
data class CaptionWordTiming(
    val word: String,
    val startSec: Double,
    val endSec: Double
)

data class SubtitleCue(
    val id: String,
    val startSec: Double,
    val endSec: Double,
    val text: String,
    val words: List<CaptionWordTiming>? = null
) {
    val durationSec: Double get() = max(0.4, endSec - startSec)
}

data class PlainCaptionStyle(
    val id: String, val name: String, val description: String, val fillColor: String,
    val strokeColor: String?, val strokeWidth: Double, val backgroundColor: String?,
    val fontFamily: String, val fontSize: Double, val fontWeight: Int, val bold: Boolean
) {
    fun toPresetJson(fontFamilyOverride: String? = null, fontSizeOverride: Double? = null): String = JSONObject().apply {
        put("id", id); put("name", name); put("fontFamily", fontFamilyOverride ?: fontFamily)
        put("fontWeight", fontWeight); put("fontStyle", "normal"); put("fontSize", fontSizeOverride ?: fontSize)
        put("lineHeight", 1.26); put("textTransform", "none"); put("textAlign", "center"); put("verticalAlign", "middle")
        put("inactiveColor", fillColor); put("fillColor", fillColor); put("activeColor", fillColor)
        put("activeScale", 1.0); put("activeWordAnim", "none")
        put("strokeEnabled", strokeColor != null); put("strokeColor", strokeColor ?: "#000000"); put("strokeWidth", strokeWidth)
        put("shadowEnabled", true); put("shadowColor", "rgba(0,0,0,0.8)"); put("shadowBlur", 6); put("shadowOffsetY", 2)
        put("backgroundEnabled", backgroundColor != null); put("panelEnabled", backgroundColor != null)
        put("backgroundColor", backgroundColor ?: "rgba(0,0,0,0)"); put("backgroundPaddingX", 14)
        put("backgroundPaddingY", 8); put("backgroundBorderRadius", 10)
    }.toString()
}

/** Canonical built-in caption style preset matching `@clypra-studio/engine/captions`
 *  AND desktop `src/features/subtitles/captionPresets.ts`. */
data class BuiltInCaptionStyle(
    val id: String,
    val name: String,
    val description: String,
    val fontFamily: String,
    val fontWeight: Int,
    val inactiveHex: String,
    val activeHex: String,
    val activeAnim: String, // "pop" | "glow" | "bounce" | "none"
    val strokeEnabled: Boolean,
    val strokeHex: String,
    val strokeWidth: Double,
    val bgEnabled: Boolean,
    val bgColor: String,
    val uppercase: Boolean,
    val glowEnabled: Boolean,
    val previewColorHex: Long,
    val activePreviewHex: Long,
    val hasPill: Boolean,
    val tags: List<String> = emptyList()
) {
    fun toPresetJson(
        fontFamilyOverride: String? = null,
        inactiveHexOverride: String? = null,
        activeHexOverride: String? = null,
        bgEnabledOverride: Boolean? = null,
        uppercaseOverride: Boolean? = null,
        fontSizePx: Double = 54.0
    ): String {
        val up = uppercaseOverride ?: uppercase
        val act = activeHexOverride ?: activeHex
        return JSONObject().apply {
            put("id", id)
            put("name", name)
            put("fontFamily", fontFamilyOverride ?: fontFamily)
            put("fontWeight", fontWeight)
            put("fontStyle", "normal")
            put("fontSize", fontSizePx)
            put("letterSpacing", if (up) 1.2 else 0.4)
            put("lineHeight", 1.26)
            put("textTransform", if (up) "uppercase" else "none")
            put("textAlign", "center")
            put("verticalAlign", "middle")
            put("inactiveColor", inactiveHexOverride ?: inactiveHex)
            put("inactiveOpacity", 0.88)
            put("activeColor", act)
            put("activeScale", if (activeAnim == "pop" || activeAnim == "bounce") 1.05 else 1.02)
            put("activeWordAnim", activeAnim)
            put("strokeEnabled", strokeEnabled)
            put("strokeColor", strokeHex)
            put("strokeWidth", strokeWidth)
            put("shadowEnabled", true)
            put("shadowColor", "rgba(0,0,0,0.8)")
            put("shadowBlur", 6)
            put("shadowOffsetX", 0)
            put("shadowOffsetY", 2)
            put("backgroundEnabled", bgEnabledOverride ?: bgEnabled)
            put("backgroundColor", bgColor)
            put("backgroundPaddingX", 14)
            put("backgroundPaddingY", 8)
            put("backgroundBorderRadius", 10)
            put("glowEnabled", glowEnabled)
            put("glowColor", act)
            put("glowBlur", if (glowEnabled) 16 else 0)
        }.toString()
    }
}

data class CaptionHighlightStyle(
    val id: String,
    val name: String,
    val kind: String,
    val color: String,
    val textColor: String?,
    val fontFamily: String = "Inter Variable",
    val fontWeight: Int = 800
) {
    fun toPresetJson(fontFamily: String? = null, fontSizePx: Double = 54.0): String {
        val treatment = JSONObject().apply {
            put("kind", kind)
            put("color", color)
            textColor?.let { put("textColor", it) }
        }
        return JSONObject().apply {
            put("id", id); put("name", name)
            put("fontFamily", fontFamily ?: this@CaptionHighlightStyle.fontFamily)
            put("fontWeight", this@CaptionHighlightStyle.fontWeight)
            put("fontStyle", "normal"); put("fontSize", fontSizePx); put("lineHeight", 1.28)
            put("letterSpacing", 0); put("textTransform", "none"); put("textAlign", "center")
            put("verticalAlign", "middle"); put("inactiveColor", "#FFFFFF"); put("activeColor", "#FFD166")
            put("activeScale", 1.04); put("inactiveOpacity", 0.88); put("strokeEnabled", true)
            put("strokeColor", "#000000"); put("strokeWidth", 3); put("shadowEnabled", true)
            put("shadowColor", "rgba(0,0,0,0.8)"); put("shadowBlur", 6); put("shadowOffsetX", 0)
            put("shadowOffsetY", 2); put("highlightTreatment", treatment)
        }.toString()
    }
}

/** Exact mobile port of desktop `src/features/subtitles/parser.ts` + word timing + script segmentation. */
object SubtitleTools {
    fun decodePlainStyles(json: String): List<PlainCaptionStyle> {
        val rows = runCatching { org.json.JSONArray(json) }.getOrNull() ?: return emptyList()
        return (0 until rows.length()).mapNotNull { index ->
            val row = rows.optJSONObject(index) ?: return@mapNotNull null
            val id = row.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val name = row.optString("name").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val description = row.optString("description")
            val fill = row.optString("fillColor").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val font = row.optString("fontFamily").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            PlainCaptionStyle(id, name, description, fill, row.optString("strokeColor").takeIf { it.isNotBlank() },
                row.optDouble("strokeWidth", 0.0), row.optString("backgroundColor").takeIf { it.isNotBlank() },
                font, row.optDouble("fontSize", 34.0), row.optInt("fontWeight", 700), row.optBoolean("bold", false))
        }
    }

    fun decodeHighlightStyles(json: String): List<CaptionHighlightStyle> {
        val rows = runCatching { org.json.JSONArray(json) }.getOrNull() ?: return emptyList()
        return (0 until rows.length()).mapNotNull { index ->
            val row = rows.optJSONObject(index) ?: return@mapNotNull null
            val id = row.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val name = row.optString("name").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val kind = row.optString("kind").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            val color = row.optString("color").takeIf { it.isNotBlank() } ?: return@mapNotNull null
            CaptionHighlightStyle(
                id = id,
                name = name,
                kind = kind,
                color = color,
                textColor = row.optString("textColor").takeIf { it.isNotBlank() },
                fontFamily = row.optString("fontFamily").takeIf { it.isNotBlank() } ?: "Inter Variable",
                fontWeight = row.optInt("fontWeight", 800)
            )
        }
    }

    val builtInStyles: List<BuiltInCaptionStyle> = listOf(
        // --- 6 @clypra-studio/engine/captions presets ---
        BuiltInCaptionStyle(
            id = "karaoke-pop", name = "Karaoke Pop", description = "Active word pops with warm yellow highlight.",
            fontFamily = "Outfit", fontWeight = 800, inactiveHex = "#FFFFFF", activeHex = "#FACC15",
            activeAnim = "pop", strokeEnabled = true, strokeHex = "#000000", strokeWidth = 4.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.68)", uppercase = true, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFFFACC15L, hasPill = false,
            tags = listOf("karaoke", "creator", "reels", "bold")
        ),
        BuiltInCaptionStyle(
            id = "bold-punch", name = "Bold Punch", description = "Creator reels style with thick outline and lime pop.",
            fontFamily = "Montserrat", fontWeight = 900, inactiveHex = "#FFFFFF", activeHex = "#A3E635",
            activeAnim = "bounce", strokeEnabled = true, strokeHex = "#000000", strokeWidth = 5.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.72)", uppercase = true, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFFA3E635L, hasPill = false,
            tags = listOf("bold", "creator", "kinetic", "shorts")
        ),
        BuiltInCaptionStyle(
            id = "classic-subtitle", name = "Classic Subtitle", description = "Clean broadcast white with subtle dark stroke.",
            fontFamily = "Inter", fontWeight = 700, inactiveHex = "#F8FAFC", activeHex = "#7CC4E8",
            activeAnim = "none", strokeEnabled = true, strokeHex = "#000000", strokeWidth = 3.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.72)", uppercase = false, glowEnabled = false,
            previewColorHex = 0xFFF8FAFCL, activePreviewHex = 0xFF7CC4E8L, hasPill = false,
            tags = listOf("clean", "broadcast", "subtitle")
        ),
        BuiltInCaptionStyle(
            id = "clean-minimal", name = "Dark Pill", description = "White text in a sleek translucent dark box.",
            fontFamily = "Inter", fontWeight = 600, inactiveHex = "#FFFFFF", activeHex = "#7CC4E8",
            activeAnim = "none", strokeEnabled = false, strokeHex = "#000000", strokeWidth = 0.0,
            bgEnabled = true, bgColor = "rgba(10,14,20,0.78)", uppercase = false, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFF7CC4E8L, hasPill = true,
            tags = listOf("minimal", "clean", "box")
        ),
        BuiltInCaptionStyle(
            id = "cinematic-gold", name = "Cinematic Gold", description = "Warm gold active highlight for storytelling.",
            fontFamily = "Outfit", fontWeight = 700, inactiveHex = "#FEF3C7", activeHex = "#FBBF24",
            activeAnim = "glow", strokeEnabled = true, strokeHex = "#1C1917", strokeWidth = 3.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.65)", uppercase = true, glowEnabled = false,
            previewColorHex = 0xFFFEF3C7L, activePreviewHex = 0xFFFBBF24L, hasPill = false,
            tags = listOf("cinematic", "warm", "vlog")
        ),
        BuiltInCaptionStyle(
            id = "neon-glow", name = "Neon Glow", description = "Electric cyan glow ideal for gaming and music.",
            fontFamily = "Montserrat", fontWeight = 800, inactiveHex = "#ECFEFF", activeHex = "#22D3EE",
            activeAnim = "glow", strokeEnabled = true, strokeHex = "#083344", strokeWidth = 3.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.68)", uppercase = true, glowEnabled = true,
            previewColorHex = 0xFFECFEFFL, activePreviewHex = 0xFF22D3EEL, hasPill = false,
            tags = listOf("neon", "gaming", "night", "cool")
        ),
        // --- 6 desktop CAPTION_STYLE_PRESETS (100% parity with src/features/subtitles/captionPresets.ts) ---
        BuiltInCaptionStyle(
            id = "classic-yellow", name = "Classic Yellow", description = "High-contrast yellow text with bold black outline.",
            fontFamily = "Outfit", fontWeight = 800, inactiveHex = "#FFE600", activeHex = "#FFFFFF",
            activeAnim = "pop", strokeEnabled = true, strokeHex = "#000000", strokeWidth = 4.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.72)", uppercase = true, glowEnabled = false,
            previewColorHex = 0xFFFFE600L, activePreviewHex = 0xFFFFFFFFL, hasPill = false,
            tags = listOf("creator", "bold", "reels", "warm")
        ),
        BuiltInCaptionStyle(
            id = "outline-white", name = "Outline White", description = "Broadcast-standard white text with a clean dark outline.",
            fontFamily = "Inter", fontWeight = 600, inactiveHex = "#FFFFFF", activeHex = "#FACC15",
            activeAnim = "none", strokeEnabled = true, strokeHex = "#1A1A1A", strokeWidth = 3.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.72)", uppercase = false, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFFFACC15L, hasPill = false,
            tags = listOf("clean", "broadcast", "minimal")
        ),
        BuiltInCaptionStyle(
            id = "neon-pop", name = "Neon Pop", description = "Electric cyan with a vivid blue glow for high-energy content.",
            fontFamily = "Outfit", fontWeight = 800, inactiveHex = "#00FFFF", activeHex = "#FFFFFF",
            activeAnim = "glow", strokeEnabled = true, strokeHex = "#0044EE", strokeWidth = 3.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.72)", uppercase = true, glowEnabled = true,
            previewColorHex = 0xFF00FFFFL, activePreviewHex = 0xFFFFFFFFL, hasPill = false,
            tags = listOf("neon", "kinetic", "gaming", "cool")
        ),
        BuiltInCaptionStyle(
            id = "minimal-clean", name = "Minimal Clean", description = "Understated white text with a soft shadow.",
            fontFamily = "Inter", fontWeight = 500, inactiveHex = "#FFFFFF", activeHex = "#7CC4E8",
            activeAnim = "none", strokeEnabled = true, strokeHex = "rgba(0,0,0,0.35)", strokeWidth = 1.5,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.65)", uppercase = false, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFF7CC4E8L, hasPill = false,
            tags = listOf("minimal", "clean", "editorial")
        ),
        BuiltInCaptionStyle(
            id = "fire-orange", name = "Fire Orange", description = "Bold warm orange with a dark outline for action content.",
            fontFamily = "Outfit", fontWeight = 900, inactiveHex = "#FF6B1A", activeHex = "#FFE600",
            activeAnim = "pop", strokeEnabled = true, strokeHex = "#1A0800", strokeWidth = 4.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.72)", uppercase = true, glowEnabled = false,
            previewColorHex = 0xFFFF6B1AL, activePreviewHex = 0xFFFFE600L, hasPill = false,
            tags = listOf("bold", "warm", "creator", "shorts")
        ),
        BuiltInCaptionStyle(
            id = "frosted-glass", name = "Frosted Glass", description = "Modern translucent glass pill for lifestyle and brand content.",
            fontFamily = "Inter", fontWeight = 600, inactiveHex = "#FFFFFF", activeHex = "#7CC4E8",
            activeAnim = "none", strokeEnabled = true, strokeHex = "rgba(255,255,255,0.3)", strokeWidth = 1.0,
            bgEnabled = true, bgColor = "rgba(255,255,255,0.16)", uppercase = false, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFF7CC4E8L, hasPill = true,
            tags = listOf("minimal", "modern", "box", "vlog")
        )
    )

    fun builtInStyle(id: String): BuiltInCaptionStyle? {
        val normalized = if (id == "dark-pill") "clean-minimal" else id
        return builtInStyles.firstOrNull { it.id == normalized }
    }

    /** Scalable frequency-sorted category/tag list derived from both built-in and live API styles. */
    fun deriveFilterTags(builtIns: List<BuiltInCaptionStyle>, apiItems: List<CatalogItem>, limit: Int = 10): List<String> {
        val skip = setOf("caption", "captions", "subtitle", "subtitles")
        val counts = mutableMapOf<String, Int>()
        for (b in builtIns) {
            for (t in b.tags) {
                val k = t.trim().lowercase(Locale.US)
                if (k.isNotEmpty() && k !in skip) counts[k] = (counts[k] ?: 0) + 1
            }
        }
        for (item in apiItems) {
            for (t in item.tags) {
                val k = t.trim().lowercase(Locale.US)
                if (k.isNotEmpty() && k !in skip) counts[k] = (counts[k] ?: 0) + 1
            }
        }
        return counts.entries
            .sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key })
            .take(limit)
            .map { it.key }
    }

    fun parseTime(raw: String): Double {
        val parts = raw.trim().replace(",", ".").split(":").map { it.toDoubleOrNull() ?: 0.0 }
        return when (parts.size) {
            3 -> max(0.0, parts[0] * 3600 + parts[1] * 60 + parts[2])
            2 -> max(0.0, parts[0] * 60 + parts[1])
            else -> 0.0
        }
    }

    fun formatTime(sec: Double, vtt: Boolean = false): String {
        val s = max(0.0, sec)
        val hrs = (s / 3600).toInt()
        val mins = ((s % 3600) / 60).toInt()
        val secs = (s % 60).toInt()
        val ms = min(999, ((s - floor(s)) * 1000).roundToInt())
        val sep = if (vtt) "." else ","
        return String.format(Locale.US, "%02d:%02d:%02d%s%03d", hrs, mins, secs, sep, ms)
    }

    fun formatShortTime(sec: Double): String {
        val s = max(0.0, sec)
        val mins = (s / 60).toInt()
        val rem = s % 60
        return String.format(Locale.US, "%02d:%04.1f", mins, rem)
    }

    /** Parses SRT or WebVTT content into timed [SubtitleCue] items. */
    fun parseSubtitles(content: String): List<SubtitleCue> {
        val normalized = content.replace("\r\n", "\n").replace("\r", "\n").trim()
        if (normalized.isEmpty()) return emptyList()
        val blocks = normalized.split(Regex("\n\n+"))
        val cues = mutableListOf<SubtitleCue>()
        var seq = 1
        val tagRegex = Regex("<[^>]*>")
        for (block in blocks) {
            val lines = block.split("\n").map { it.trim() }.filter { it.isNotEmpty() }
            if (lines.size < 2) continue
            if (lines[0].startsWith("WEBVTT") || lines[0].startsWith("STYLE") || lines[0].startsWith("NOTE")) continue
            val timeIdx = if (lines[0].contains("-->")) 0 else 1
            if (timeIdx >= lines.size || !lines[timeIdx].contains("-->")) continue
            val pair = lines[timeIdx].split("-->")
            if (pair.size < 2) continue
            val start = parseTime(pair[0])
            val endToken = pair[1].trim().split(" ").firstOrNull().orEmpty()
            val end = max(start + 0.4, parseTime(endToken))
            val text = lines.drop(timeIdx + 1).joinToString(" ").replace(tagRegex, "").trim()
            if (text.isNotEmpty()) {
                cues.add(SubtitleCue("cue-${seq++}", start, end, text))
            }
        }
        return cues
    }

    /** Serializes caption clips into standard SRT or WebVTT format. */
    fun serialize(clips: List<Clip>, vtt: Boolean = false): String {
        val sorted = clips.filter { it.kind == ClipKind.CAPTION }.sortedBy { it.startTimeSec }
        val sb = StringBuilder()
        if (vtt) sb.append("WEBVTT\n\n")
        sorted.forEachIndexed { idx, c ->
            if (!vtt) sb.append("${idx + 1}\n")
            sb.append("${formatTime(c.startTimeSec, vtt)} --> ${formatTime(c.startTimeSec + c.durationSec, vtt)}\n")
            sb.append("${c.textContent}\n\n")
        }
        return sb.toString().trimEnd()
    }

    /** Converts plain script text into cleanly paced creator cues, honoring sentence/clause
     *  punctuation boundaries and avoiding trailing 1-word orphans. */
    fun splitScriptIntoCues(
        script: String,
        startSec: Double,
        wordsPerCue: Int = 5,
        wordsPerSecond: Double = 2.6,
        maxCharsPerCue: Int = 34
    ): List<SubtitleCue> {
        val trimmed = script.trim()
        if (trimmed.isEmpty()) return emptyList()
        if (trimmed.contains("-->")) {
            val parsed = parseSubtitles(trimmed)
            if (parsed.isNotEmpty()) return parsed
        }
        val words = trimmed.split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return emptyList()
        val chunkLimit = wordsPerCue.coerceIn(2, 10)
        val groups = mutableListOf<MutableList<String>>()
        var cur = mutableListOf<String>()
        var curChars = 0

        for (w in words) {
            val projected = if (cur.isEmpty()) w.length else (curChars + 1 + w.length)
            val prev = cur.lastOrNull()
            val hitPunct = cur.size >= 2 && prev != null && (
                prev.endsWith(".") || prev.endsWith("?") || prev.endsWith("!") || prev.endsWith(",")
            )
            if (cur.isNotEmpty() && (cur.size >= chunkLimit || projected > maxCharsPerCue || hitPunct)) {
                groups.add(cur)
                cur = mutableListOf(w)
                curChars = w.length
            } else {
                cur.add(w)
                curChars = projected
            }
        }
        if (cur.isNotEmpty()) {
            val last = groups.lastOrNull()
            if (cur.size == 1 && last != null && last.size < chunkLimit + 1 &&
                (last.joinToString(" ").length + 1 + cur[0].length) <= maxCharsPerCue + 8
            ) {
                last.add(cur[0])
            } else {
                groups.add(cur)
            }
        }

        val out = mutableListOf<SubtitleCue>()
        var cursor = max(0.0, startSec)
        groups.forEachIndexed { idx, slice ->
            val dur = max(1.1, slice.size / max(1.2, wordsPerSecond))
            out.add(SubtitleCue("script-${idx + 1}", cursor, cursor + dur, slice.joinToString(" ")))
            cursor += dur
        }
        return out
    }

    /** Exact proportional word-timing highlight index matching `entry.js` `buildAutoWords()`. */
    fun encodeWordTimings(words: List<CaptionWordTiming>?): String? {
        if (words.isNullOrEmpty()) return null
        val arr = org.json.JSONArray()
        words.forEach { w ->
            arr.put(
                org.json.JSONObject()
                    .put("word", w.word)
                    .put("startSec", w.startSec)
                    .put("endSec", w.endSec)
            )
        }
        return arr.toString()
    }

    fun decodeWordTimings(json: String?): List<CaptionWordTiming>? {
        if (json.isNullOrBlank()) return null
        return runCatching {
            val arr = org.json.JSONArray(json)
            buildList {
                for (i in 0 until arr.length()) {
                    val obj = arr.optJSONObject(i) ?: continue
                    val word = obj.optString("word").trim()
                    if (word.isNotEmpty()) {
                        add(CaptionWordTiming(word, obj.optDouble("startSec", 0.0), obj.optDouble("endSec", 0.0)))
                    }
                }
            }.takeIf { it.isNotEmpty() }
        }.getOrNull()
    }

    fun resolveActiveWordIndex(
        text: String,
        localSec: Double,
        durationSec: Double,
        wordTimings: List<CaptionWordTiming>? = null
    ): Int {
        if (!wordTimings.isNullOrEmpty()) {
            val t = localSec.coerceAtLeast(0.0)
            var active = 0
            for ((idx, w) in wordTimings.withIndex()) {
                if (t + 0.02 >= w.startSec) {
                    active = idx
                } else {
                    break
                }
            }
            return active.coerceAtMost(wordTimings.lastIndex)
        }
        val tokens = text.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (tokens.isEmpty()) return -1
        val totalWeight = tokens.sumOf { max(2, it.length) }.toDouble().coerceAtLeast(1.0)
        val dur = max(0.3, durationSec)
        val t = localSec.coerceIn(0.0, dur)
        var cursor = 0.0
        tokens.forEachIndexed { idx, w ->
            val share = (max(2, w.length).toDouble() / totalWeight) * dur
            val end = if (idx == tokens.lastIndex) dur else cursor + share
            if (t <= end + 0.001) return idx
            cursor = end
        }
        return tokens.lastIndex
    }

    /** Applies user overrides onto any caption style JSON (built-in or live API). */
    fun applyOverrides(
        baseJson: String?,
        fontFamily: String? = null,
        inactiveHex: String? = null,
        activeHex: String? = null,
        bgEnabled: Boolean? = null,
        uppercase: Boolean? = null,
        fontSizePx: Double? = null
    ): String {
        val obj = runCatching { if (!baseJson.isNullOrBlank()) JSONObject(baseJson) else null }.getOrNull()
            ?: return builtInStyles[0].toPresetJson(fontFamily, inactiveHex, activeHex, bgEnabled, uppercase, fontSizePx ?: 54.0)
        if (!fontFamily.isNullOrBlank()) obj.put("fontFamily", fontFamily)
        if (!inactiveHex.isNullOrBlank()) {
            obj.put("inactiveColor", inactiveHex)
            obj.put("fillColor", inactiveHex)
        }
        if (!activeHex.isNullOrBlank()) {
            obj.put("activeColor", activeHex)
            obj.put("captionActiveColor", activeHex)
        }
        if (bgEnabled != null) {
            obj.put("backgroundEnabled", bgEnabled)
            obj.put("panelEnabled", bgEnabled)
            if (bgEnabled && !obj.has("backgroundColor") && !obj.has("panelColor")) {
                obj.put("backgroundColor", "rgba(10,14,20,0.78)")
            }
        }
        if (uppercase != null) obj.put("textTransform", if (uppercase) "uppercase" else "none")
        if (fontSizePx != null) obj.put("fontSize", fontSizePx)
        return obj.toString()
    }
}
