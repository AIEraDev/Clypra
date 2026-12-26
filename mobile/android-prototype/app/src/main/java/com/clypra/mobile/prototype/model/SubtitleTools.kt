package com.clypra.mobile.prototype.model

import org.json.JSONObject
import java.util.Locale
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Single timed caption cue produced by SRT/VTT import, script splitting, or manual authoring. */
data class SubtitleCue(
    val id: String,
    val startSec: Double,
    val endSec: Double,
    val text: String
) {
    val durationSec: Double get() = max(0.4, endSec - startSec)
}

/** Canonical built-in caption style preset matching `@clypra-studio/engine/captions`. */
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
    val hasPill: Boolean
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
            put("letterSpacing", if (up) 0.8 else 0.0)
            put("lineHeight", 1.24)
            put("textTransform", if (up) "uppercase" else "none")
            put("textAlign", "center")
            put("verticalAlign", "middle")
            put("inactiveColor", inactiveHexOverride ?: inactiveHex)
            put("inactiveOpacity", 0.88)
            put("activeColor", act)
            put("activeScale", if (activeAnim == "pop" || activeAnim == "bounce") 1.12 else 1.05)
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

/** Exact mobile port of desktop `src/features/subtitles/parser.ts` + word timing + script segmentation. */
object SubtitleTools {
    val builtInStyles: List<BuiltInCaptionStyle> = listOf(
        BuiltInCaptionStyle(
            id = "karaoke-pop", name = "Karaoke Pop", description = "Active word pops with warm yellow highlight.",
            fontFamily = "Outfit", fontWeight = 800, inactiveHex = "#FFFFFF", activeHex = "#FACC15",
            activeAnim = "pop", strokeEnabled = true, strokeHex = "#000000", strokeWidth = 4.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.68)", uppercase = true, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFFFACC15L, hasPill = false
        ),
        BuiltInCaptionStyle(
            id = "bold-punch", name = "Bold Punch", description = "Creator reels style with thick outline and lime pop.",
            fontFamily = "Montserrat", fontWeight = 900, inactiveHex = "#FFFFFF", activeHex = "#A3E635",
            activeAnim = "bounce", strokeEnabled = true, strokeHex = "#000000", strokeWidth = 5.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.72)", uppercase = true, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFFA3E635L, hasPill = false
        ),
        BuiltInCaptionStyle(
            id = "classic-subtitle", name = "Classic Subtitle", description = "Clean broadcast white with subtle dark stroke.",
            fontFamily = "Inter", fontWeight = 700, inactiveHex = "#F8FAFC", activeHex = "#7CC4E8",
            activeAnim = "none", strokeEnabled = true, strokeHex = "#000000", strokeWidth = 3.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.72)", uppercase = false, glowEnabled = false,
            previewColorHex = 0xFFF8FAFCL, activePreviewHex = 0xFF7CC4E8L, hasPill = false
        ),
        BuiltInCaptionStyle(
            id = "clean-minimal", name = "Dark Pill", description = "White text in a sleek translucent dark box.",
            fontFamily = "Inter", fontWeight = 600, inactiveHex = "#FFFFFF", activeHex = "#7CC4E8",
            activeAnim = "none", strokeEnabled = false, strokeHex = "#000000", strokeWidth = 0.0,
            bgEnabled = true, bgColor = "rgba(10,14,20,0.78)", uppercase = false, glowEnabled = false,
            previewColorHex = 0xFFFFFFFFL, activePreviewHex = 0xFF7CC4E8L, hasPill = true
        ),
        BuiltInCaptionStyle(
            id = "cinematic-gold", name = "Cinematic Gold", description = "Warm gold active highlight for storytelling.",
            fontFamily = "Outfit", fontWeight = 700, inactiveHex = "#FEF3C7", activeHex = "#FBBF24",
            activeAnim = "glow", strokeEnabled = true, strokeHex = "#1C1917", strokeWidth = 3.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.65)", uppercase = true, glowEnabled = false,
            previewColorHex = 0xFFFEF3C7L, activePreviewHex = 0xFFFBBF24L, hasPill = false
        ),
        BuiltInCaptionStyle(
            id = "neon-glow", name = "Neon Glow", description = "Electric cyan glow ideal for gaming and music.",
            fontFamily = "Montserrat", fontWeight = 800, inactiveHex = "#ECFEFF", activeHex = "#22D3EE",
            activeAnim = "glow", strokeEnabled = true, strokeHex = "#083344", strokeWidth = 3.0,
            bgEnabled = false, bgColor = "rgba(0,0,0,0.68)", uppercase = true, glowEnabled = true,
            previewColorHex = 0xFFECFEFFL, activePreviewHex = 0xFF22D3EEL, hasPill = false
        )
    )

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

    /** Converts plain script text into cleanly paced creator cues (~5 words per cue). */
    fun splitScriptIntoCues(
        script: String,
        startSec: Double,
        wordsPerCue: Int = 5,
        wordsPerSecond: Double = 2.6
    ): List<SubtitleCue> {
        val trimmed = script.trim()
        if (trimmed.isEmpty()) return emptyList()
        if (trimmed.contains("-->")) {
            val parsed = parseSubtitles(trimmed)
            if (parsed.isNotEmpty()) return parsed
        }
        val words = trimmed.split(Regex("\\s+")).filter { it.isNotEmpty() }
        if (words.isEmpty()) return emptyList()
        val chunk = wordsPerCue.coerceIn(2, 10)
        val out = mutableListOf<SubtitleCue>()
        var cursor = max(0.0, startSec)
        var i = 0
        var seq = 1
        while (i < words.size) {
            val endIdx = min(words.size, i + chunk)
            val slice = words.subList(i, endIdx)
            val dur = max(1.1, slice.size / max(1.2, wordsPerSecond))
            out.add(SubtitleCue("script-${seq++}", cursor, cursor + dur, slice.joinToString(" ")))
            cursor += dur
            i = endIdx
        }
        return out
    }

    /** Exact proportional word-timing highlight index matching `entry.js` `buildAutoWords()`. */
    fun resolveActiveWordIndex(text: String, localSec: Double, durationSec: Double): Int {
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
