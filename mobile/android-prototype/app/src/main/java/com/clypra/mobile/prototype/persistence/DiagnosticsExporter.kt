package com.clypra.mobile.prototype.persistence

/**
 * Local-only, privacy-scrubbed diagnostics snapshot builder (zero tracking, zero network).
 * Users explicitly choose when to copy or share this output when reporting bugs.
 */
object DiagnosticsExporter {
    private val quotedPathRegex = Regex("""(["'])(?:/[^"'\n]+|[A-Za-z]:[\\/][^"'\n]+)\1""")
    private val pathRegex = Regex("""((?:content|file)://[^\s"'(),;:]+|/[^\s"'(),;:]+|[A-Za-z]:[\\/][^\s"'(),;:]+)""")
    private val emailRegex = Regex("""[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}""")
    private val tokenRegex = Regex("""(?i)((?:bearer\s+)|(?:(?:api[_-]?key|token|secret|password|authorization|x-api-key|sig)["']?\s*[:=]\s*["']?))[A-Za-z0-9._~+/=-]{6,}""")
    private val ipv4Regex = Regex("""(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])""")

    fun scrub(raw: String): String {
        return raw
            .replace(quotedPathRegex, "$1<path>$1")
            .replace(pathRegex, "<path>")
            .replace(emailRegex, "<email>")
            .replace(tokenRegex, "$1<redacted>")
            .replace(ipv4Regex, "<ip>")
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
