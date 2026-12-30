package com.clypra.mobile.prototype.model

import org.json.JSONObject

/**
 * Pure Kotlin semver gate mirroring iOS `TemplateRendererCompatibility` and desktop
 * `src/features/text-templates/templateCompatibility.ts`. Keeps mobile's frozen
 * 1.6.0 WebView bundle from throwing or silently falling back to styled text when
 * encountering newer template revisions (e.g. 1.7.0+).
 */
object TemplateRendererCompatibility {
    const val BUNDLED_RENDERER_VERSION: String = "1.7.0"

    sealed class ExportResolution {
        data object RenderTemplate : ExportResolution()
        data class UnsupportedPlaceholder(val requiredVersion: String, val message: String) : ExportResolution()
    }

    private val semverRegex = Regex("^v?(\\d+)\\.(\\d+)\\.(\\d+)")

    private fun parseSemver(version: String?): Triple<Int, Int, Int>? {
        val raw = version?.trim().orEmpty()
        val match = semverRegex.find(raw) ?: return null
        val major = match.groupValues[1].toIntOrNull() ?: return null
        val minor = match.groupValues[2].toIntOrNull() ?: return null
        val patch = match.groupValues[3].toIntOrNull() ?: return null
        return Triple(major, minor, patch)
    }

    /** Returns true iff `requiredVersion` is null/blank (legacy unversioned) or valid semver <= `supportedVersion`. */
    fun isCompatible(
        requiredVersion: String?,
        supportedVersion: String = BUNDLED_RENDERER_VERSION
    ): Boolean {
        val trimmed = requiredVersion?.trim().orEmpty()
        if (trimmed.isEmpty()) return true
        val req = parseSemver(trimmed) ?: return false
        val sup = parseSemver(supportedVersion) ?: return false
        if (req.first != sup.first) return req.first < sup.first
        if (req.second != sup.second) return req.second < sup.second
        return req.third <= sup.third
    }

    /** Extracts required renderer version from a template JSON document (`revision.rendererVersion`, top-level `rendererVersion`, or `document.engineMinVersion`).
     *  Missing / null / blank string means legacy unversioned (renderable); non-string values fail closed as malformed. */
    fun extractRequiredRendererVersion(rawJson: String?): String? {
        if (rawJson.isNullOrBlank()) return null
        val obj = runCatching { JSONObject(rawJson) }.getOrNull() ?: return null
        fun readField(parent: JSONObject, key: String): String? {
            if (!parent.has(key) || parent.isNull(key)) return null
            val raw = parent.opt(key) ?: return null
            if (raw is String) {
                val trimmed = raw.trim()
                return trimmed.ifEmpty { null }
            }
            return "__MALFORMED__:$raw"
        }
        obj.optJSONObject("revision")?.let { rev ->
            readField(rev, "rendererVersion")?.let { return it }
        }
        obj.optJSONObject("document")?.let { doc ->
            readField(doc, "engineMinVersion")?.let { return it }
        }
        readField(obj, "rendererVersion")?.let { return it }
        return null
    }

    fun placeholderLabel(requiredVersion: String): String =
        "Update Clypra — requires renderer v$requiredVersion (app supports v$BUNDLED_RENDERER_VERSION)"

    fun resolveTemplateExportAction(
        rawJson: String?,
        supportedVersion: String = BUNDLED_RENDERER_VERSION
    ): ExportResolution {
        val req = extractRequiredRendererVersion(rawJson)
        return if (isCompatible(req, supportedVersion)) {
            ExportResolution.RenderTemplate
        } else {
            val labelVersion = req?.takeIf { it.isNotBlank() } ?: "unknown"
            ExportResolution.UnsupportedPlaceholder(labelVersion, placeholderLabel(labelVersion))
        }
    }

    fun <T> filterCompatibleTemplates(
        items: List<T>,
        supportedVersion: String = BUNDLED_RENDERER_VERSION,
        versionOf: (T) -> String?
    ): List<T> = items.filter { isCompatible(versionOf(it), supportedVersion) }
}
