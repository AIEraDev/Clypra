import Foundation

/// Local-only, privacy-scrubbed diagnostics snapshot builder (zero tracking, zero network).
/// Users explicitly choose when to copy or share this output when reporting bugs.
enum DiagnosticsExporter {
    static func scrub(_ raw: String) -> String {
        var out = raw
        // Scrub quoted paths (preserving spaces) before unquoted paths.
        out = out.replacingOccurrences(
            of: #"(["'])(?:/[^"'\n]+|[A-Za-z]:[\\/][^"'\n]+)\1"#,
            with: "$1<path>$1",
            options: .regularExpression
        )
        out = out.replacingOccurrences(
            of: #"((?:content|file)://[^\s"'(),;:]+|/[^\s"'(),;:]+|[A-Za-z]:[\\/][^\s"'(),;:]+)"#,
            with: "<path>",
            options: .regularExpression
        )
        out = out.replacingOccurrences(
            of: #"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"#,
            with: "<email>",
            options: .regularExpression
        )
        out = out.replacingOccurrences(
            of: #"(?i)((?:bearer\s+)|(?:(?:api[_-]?key|token|secret|password|authorization|x-api-key|sig)["']?\s*[:=]\s*["']?))[A-Za-z0-9._~+/=-]{6,}"#,
            with: "$1<redacted>",
            options: .regularExpression
        )
        out = out.replacingOccurrences(
            of: #"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])"#,
            with: "<ip>",
            options: .regularExpression
        )
        return out
    }

    static func buildReport(
        appVersion: String,
        platformLabel: String,
        deviceLabel: String,
        projectCount: Int,
        storageTotalLabel: String,
        cacheLabel: String,
        proxiesLabel: String,
        exportsLabel: String,
        magneticSnap: Bool,
        proxyEditing: Bool,
        autoSave: Bool,
        isOnline: Bool,
        notes: String = ""
    ) -> String {
        var lines = [
            "Clypra Mobile Diagnostics (local, redacted)",
            "Version: \(appVersion)",
            "Platform: \(scrub(platformLabel))",
            "Device: \(scrub(deviceLabel))",
            "Projects: \(projectCount)",
            "Storage: total=\(storageTotalLabel) · cache=\(cacheLabel) · proxies=\(proxiesLabel) · exports=\(exportsLabel)",
            "Flags: snap=\(magneticSnap) · proxies=\(proxyEditing) · autoSave=\(autoSave) · online=\(isOnline)"
        ]
        if !notes.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            lines.append("Notes: \(scrub(notes))")
        }
        return lines.joined(separator: "\n")
    }
}
