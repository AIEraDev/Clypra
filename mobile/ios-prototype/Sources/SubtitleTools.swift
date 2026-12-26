import Foundation

/// Single timed caption cue produced by SRT/VTT import, script splitting, or manual authoring.
struct SubtitleCue: Identifiable, Equatable {
    let id: String
    var startSec: Double
    var endSec: Double
    var text: String

    var durationSec: Double { max(0.4, endSec - startSec) }
}

/// Canonical built-in caption style preset matching `@clypra-studio/engine/captions`.
struct BuiltInCaptionStyle: Identifiable, Equatable {
    let id: String
    let name: String
    let description: String
    let fontFamily: String
    let fontWeight: Int
    let inactiveHex: String
    let activeHex: String
    let activeAnim: String // "pop" | "glow" | "bounce" | "none"
    let strokeEnabled: Bool
    let strokeHex: String
    let strokeWidth: Double
    let bgEnabled: Bool
    let bgColor: String
    let uppercase: Bool
    let glowEnabled: Bool
    let previewColorHex: UInt32
    let activePreviewHex: UInt32
    let hasPill: Bool

    func toPresetJson(
        fontFamilyOverride: String? = nil,
        inactiveHexOverride: String? = nil,
        activeHexOverride: String? = nil,
        bgEnabledOverride: Bool? = nil,
        uppercaseOverride: Bool? = nil,
        fontSizePx: Double = 54
    ) -> String {
        let dict: [String: Any] = [
            "id": id,
            "name": name,
            "fontFamily": fontFamilyOverride ?? fontFamily,
            "fontWeight": fontWeight,
            "fontStyle": "normal",
            "fontSize": fontSizePx,
            "letterSpacing": uppercaseOverride ?? uppercase ? 1.2 : 0.4,
            "lineHeight": 1.26,
            "textTransform": (uppercaseOverride ?? uppercase) ? "uppercase" : "none",
            "textAlign": "center",
            "verticalAlign": "middle",
            "inactiveColor": inactiveHexOverride ?? inactiveHex,
            "inactiveOpacity": 0.88,
            "activeColor": activeHexOverride ?? activeHex,
            "activeScale": activeAnim == "pop" || activeAnim == "bounce" ? 1.05 : 1.02,
            "activeWordAnim": activeAnim,
            "strokeEnabled": strokeEnabled,
            "strokeColor": strokeHex,
            "strokeWidth": strokeWidth,
            "shadowEnabled": true,
            "shadowColor": "rgba(0,0,0,0.8)",
            "shadowBlur": 6,
            "shadowOffsetX": 0,
            "shadowOffsetY": 2,
            "backgroundEnabled": bgEnabledOverride ?? bgEnabled,
            "backgroundColor": bgColor,
            "backgroundPaddingX": 14,
            "backgroundPaddingY": 8,
            "backgroundBorderRadius": 10,
            "glowEnabled": glowEnabled,
            "glowColor": activeHexOverride ?? activeHex,
            "glowBlur": glowEnabled ? 16 : 0
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: dict, options: [.sortedKeys]),
              let s = String(data: data, encoding: .utf8) else { return "{}" }
        return s
    }
}

/// Exact mobile port of desktop `src/features/subtitles/parser.ts` + word timing + script segmentation.
enum SubtitleTools {
    static let builtInStyles: [BuiltInCaptionStyle] = [
        BuiltInCaptionStyle(
            id: "karaoke-pop", name: "Karaoke Pop", description: "Active word pops with warm yellow highlight.",
            fontFamily: "Outfit", fontWeight: 800, inactiveHex: "#FFFFFF", activeHex: "#FACC15",
            activeAnim: "pop", strokeEnabled: true, strokeHex: "#000000", strokeWidth: 4,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.68)", uppercase: true, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0xFACC15, hasPill: false
        ),
        BuiltInCaptionStyle(
            id: "bold-punch", name: "Bold Punch", description: "Creator reels style with thick outline and lime pop.",
            fontFamily: "Montserrat", fontWeight: 900, inactiveHex: "#FFFFFF", activeHex: "#A3E635",
            activeAnim: "bounce", strokeEnabled: true, strokeHex: "#000000", strokeWidth: 5,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.72)", uppercase: true, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0xA3E635, hasPill: false
        ),
        BuiltInCaptionStyle(
            id: "classic-subtitle", name: "Classic Subtitle", description: "Clean broadcast white with subtle dark stroke.",
            fontFamily: "Inter", fontWeight: 700, inactiveHex: "#F8FAFC", activeHex: "#7CC4E8",
            activeAnim: "none", strokeEnabled: true, strokeHex: "#000000", strokeWidth: 3,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.72)", uppercase: false, glowEnabled: false,
            previewColorHex: 0xF8FAFC, activePreviewHex: 0x7CC4E8, hasPill: false
        ),
        BuiltInCaptionStyle(
            id: "clean-minimal", name: "Dark Pill", description: "White text in a sleek translucent dark box.",
            fontFamily: "Inter", fontWeight: 600, inactiveHex: "#FFFFFF", activeHex: "#7CC4E8",
            activeAnim: "none", strokeEnabled: false, strokeHex: "#000000", strokeWidth: 0,
            bgEnabled: true, bgColor: "rgba(10,14,20,0.78)", uppercase: false, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0x7CC4E8, hasPill: true
        ),
        BuiltInCaptionStyle(
            id: "cinematic-gold", name: "Cinematic Gold", description: "Warm gold active highlight for storytelling.",
            fontFamily: "Outfit", fontWeight: 700, inactiveHex: "#FEF3C7", activeHex: "#FBBF24",
            activeAnim: "glow", strokeEnabled: true, strokeHex: "#1C1917", strokeWidth: 3,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.65)", uppercase: true, glowEnabled: false,
            previewColorHex: 0xFEF3C7, activePreviewHex: 0xFBBF24, hasPill: false
        ),
        BuiltInCaptionStyle(
            id: "neon-glow", name: "Neon Glow", description: "Electric cyan glow ideal for gaming and music.",
            fontFamily: "Montserrat", fontWeight: 800, inactiveHex: "#ECFEFF", activeHex: "#22D3EE",
            activeAnim: "glow", strokeEnabled: true, strokeHex: "#083344", strokeWidth: 3,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.68)", uppercase: true, glowEnabled: true,
            previewColorHex: 0xECFEFF, activePreviewHex: 0x22D3EE, hasPill: false
        )
    ]

    static func parseTime(_ raw: String) -> Double {
        let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: ",", with: ".")
        let parts = cleaned.split(separator: ":").map { Double($0) ?? 0 }
        if parts.count == 3 {
            return max(0, parts[0] * 3600 + parts[1] * 60 + parts[2])
        } else if parts.count == 2 {
            return max(0, parts[0] * 60 + parts[1])
        }
        return 0
    }

    static func formatTime(_ sec: Double, vtt: Bool = false) -> String {
        let s = max(0, sec)
        let hrs = Int(s / 3600)
        let mins = Int(s.truncatingRemainder(dividingBy: 3600) / 60)
        let secs = Int(s.truncatingRemainder(dividingBy: 60))
        let ms = Int(((s - floor(s)) * 1000).rounded())
        let sep = vtt ? "." : ","
        return String(format: "%02d:%02d:%02d%@%03d", hrs, mins, secs, sep, min(999, ms))
    }

    static func formatShortTime(_ sec: Double) -> String {
        let s = max(0, sec)
        let mins = Int(s / 60)
        let rem = s.truncatingRemainder(dividingBy: 60)
        return String(format: "%02d:%04.1f", mins, rem)
    }

    /// Parses SRT or WebVTT content into timed `SubtitleCue` items.
    static func parseSubtitles(_ content: String) -> [SubtitleCue] {
        let normalized = content.replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty else { return [] }

        let blocks = normalized.components(separatedBy: "\n\n")
        var cues: [SubtitleCue] = []
        var seq = 1

        for rawBlock in blocks {
            let lines = rawBlock.split(separator: "\n", omittingEmptySubsequences: false)
                .map { String($0).trimmingCharacters(in: .whitespaces) }
                .filter { !$0.isEmpty }
            guard lines.count >= 2 else { continue }
            if lines[0].hasPrefix("WEBVTT") || lines[0].hasPrefix("STYLE") || lines[0].hasPrefix("NOTE") {
                continue
            }
            var timeIdx = 0
            if !lines[0].contains("-->") { timeIdx = 1 }
            guard timeIdx < lines.count, lines[timeIdx].contains("-->") else { continue }
            let pair = lines[timeIdx].components(separatedBy: "-->")
            guard pair.count >= 2 else { continue }
            let start = parseTime(pair[0])
            let endToken = pair[1].trimmingCharacters(in: .whitespaces).split(separator: " ").first.map(String.init) ?? ""
            let end = max(start + 0.4, parseTime(endToken))
            let joined = lines.dropFirst(timeIdx + 1).joined(separator: " ")
                .replacingOccurrences(of: "<[^>]*>", with: "", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !joined.isEmpty {
                cues.append(SubtitleCue(id: "cue-\(seq)", startSec: start, endSec: end, text: joined))
                seq += 1
            }
        }
        return cues
    }

    /// Serializes caption clips into standard SRT or WebVTT format.
    static func serialize(clips: [Clip], vtt: Bool = false) -> String {
        let sorted = clips.filter { $0.kind == .caption }.sorted { $0.startTimeSec < $1.startTimeSec }
        var lines: [String] = vtt ? ["WEBVTT\n"] : []
        for (idx, c) in sorted.enumerated() {
            if !vtt { lines.append("\(idx + 1)") }
            lines.append("\(formatTime(c.startTimeSec, vtt: vtt)) --> \(formatTime(c.startTimeSec + c.durationSec, vtt: vtt))")
            lines.append("\(c.textContent)\n")
        }
        return lines.joined(separator: "\n")
    }

    /// Converts plain script text into cleanly paced creator cues (~5 words per cue).
    static func splitScriptIntoCues(
        _ script: String,
        startSec: Double,
        wordsPerCue: Int = 5,
        wordsPerSecond: Double = 2.6
    ) -> [SubtitleCue] {
        let trimmed = script.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        // Auto-detect SRT/VTT timestamps first!
        if trimmed.contains("-->") {
            let parsed = parseSubtitles(trimmed)
            if !parsed.isEmpty { return parsed }
        }
        let words = trimmed.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }
        guard !words.isEmpty else { return [] }
        let chunk = max(2, min(10, wordsPerCue))
        var out: [SubtitleCue] = []
        var cursor = max(0, startSec)
        var i = 0
        var seq = 1
        while i < words.count {
            let endIdx = min(words.count, i + chunk)
            let slice = Array(words[i..<endIdx])
            let dur = max(1.1, Double(slice.count) / max(1.2, wordsPerSecond))
            out.append(SubtitleCue(id: "script-\(seq)", startSec: cursor, endSec: cursor + dur, text: slice.joined(separator: " ")))
            cursor += dur
            i = endIdx
            seq += 1
        }
        return out
    }

    /// Exact proportional word-timing highlight index matching `entry.js` `buildAutoWords()`.
    static func resolveActiveWordIndex(text: String, localSec: Double, durationSec: Double) -> Int {
        let tokens = text.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }
        guard !tokens.isEmpty else { return -1 }
        let totalWeight = tokens.reduce(0.0) { $0 + Double(max(2, $1.count)) }
        let dur = max(0.3, durationSec)
        let t = max(0.0, min(dur, localSec))
        var cursor = 0.0
        for (idx, w) in tokens.enumerated() {
            let share = (Double(max(2, w.count)) / max(1.0, totalWeight)) * dur
            let end = idx == tokens.count - 1 ? dur : cursor + share
            if t <= end + 0.001 { return idx }
            cursor = end
        }
        return tokens.count - 1
    }

    /// Applies user overrides (font, active color, base color, bg, uppercase) onto any style JSON.
    static func applyOverrides(
        baseJson: String?,
        fontFamily: String? = nil,
        inactiveHex: String? = nil,
        activeHex: String? = nil,
        bgEnabled: Bool? = nil,
        uppercase: Bool? = nil,
        fontSizePx: Double? = nil
    ) -> String {
        var dict: [String: Any]
        if let baseJson, let data = baseJson.data(using: .utf8),
           let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            dict = parsed
        } else {
            return builtInStyles[0].toPresetJson(
                fontFamilyOverride: fontFamily,
                inactiveHexOverride: inactiveHex,
                activeHexOverride: activeHex,
                bgEnabledOverride: bgEnabled,
                uppercaseOverride: uppercase,
                fontSizePx: fontSizePx ?? 54
            )
        }
        if let f = fontFamily, !f.isEmpty { dict["fontFamily"] = f }
        if let inc = inactiveHex, !inc.isEmpty {
            dict["inactiveColor"] = inc
            dict["fillColor"] = inc
        }
        if let act = activeHex, !act.isEmpty {
            dict["activeColor"] = act
            dict["captionActiveColor"] = act
        }
        if let bg = bgEnabled {
            dict["backgroundEnabled"] = bg
            dict["panelEnabled"] = bg
            if bg && dict["backgroundColor"] == nil && dict["panelColor"] == nil {
                dict["backgroundColor"] = "rgba(10,14,20,0.78)"
            }
        }
        if let up = uppercase {
            dict["textTransform"] = up ? "uppercase" : "none"
        }
        if let fs = fontSizePx {
            dict["fontSize"] = fs
        }
        guard let out = try? JSONSerialization.data(withJSONObject: dict, options: [.sortedKeys]),
              let s = String(data: out, encoding: .utf8) else { return baseJson ?? "{}" }
        return s
    }
}
