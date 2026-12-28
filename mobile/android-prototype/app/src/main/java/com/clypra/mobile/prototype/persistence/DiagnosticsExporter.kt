package com.clypra.mobile.prototype.persistence

/**
 * Local-only, privacy-scrubbed diagnostics snapshot builder (zero tracking, zero network).
 * Users explicitly choose when to copy or share this output when reporting bugs.
 */
object DiagnosticsExporter {
    private val pathRegex = Regex("""(/[^\s"'(),;:]+|[A-Za-z]:\\[^\s"'(),;:]+)""")
    private val emailRegex = Regex("""[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}""")
    private val tokenRegex = Regex("""(?i)(bearer\s+|token["']?\s*[:=]\s*["']?)[A-Za-z0-9._-]{12,}""")

    fun scrub(raw: String): String {
        return raw
            .replace(pathRegex, "<path>")
            .replace(emailRegex, "<email>")
            .replace(tokenRegex, "$1<redacted>")
    }

    fun buildReport(
        appVersion: String,
        platformLabel: String,
        deviceLabel: String,
        projectCount: Int,
        storageTotalLabel: String,
        cacheLabel: String,
        proxiesLabel: String,
        exportsLabel: String,
        magneticSnap: Boolean,
        proxyEditing: Boolean,
        autoSave: Boolean,
        isOnline: Boolean,
        notes: String = ""
    ): String {
        return buildString {
            appendLine("Clypra Mobile Diagnostics (local, redacted)")
            appendLine("Version: $appVersion")
            appendLine("Platform: ${scrub(platformLabel)}")
            appendLine("Device: ${scrub(deviceLabel)}")
            appendLine("Projects: $projectCount")
            appendLine("Storage: total=$storageTotalLabel · cache=$cacheLabel · proxies=$proxiesLabel · exports=$exportsLabel")
            appendLine("Flags: snap=$magneticSnap · proxies=$proxyEditing · autoSave=$autoSave · online=$isOnline")
            if (notes.isNotBlank()) {
                appendLine("Notes: ${scrub(notes)}")
            }
        }.trimEnd()
    }
}
