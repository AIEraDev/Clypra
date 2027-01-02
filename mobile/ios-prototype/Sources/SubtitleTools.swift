import Foundation

/// Single timed caption cue produced by SRT/VTT import, script splitting, or manual authoring.
struct CaptionWordTiming: Equatable, Codable {
    var word: String
    var startSec: Double
    var endSec: Double
}

struct SubtitleCue: Identifiable, Equatable {
    let id: String
    var startSec: Double
    var endSec: Double
    var text: String
    var words: [CaptionWordTiming]? = nil

    var durationSec: Double { max(0.4, endSec - startSec) }
}

struct PlainCaptionStyle: Identifiable, Equatable {
    let id: String
    let name: String
    let description: String
    let fillColor: String
    let strokeColor: String?
    let strokeWidth: Double
    let backgroundColor: String?
    let fontFamily: String
    let fontSize: Double
    let fontWeight: Int
    let bold: Bool

    static func decode(_ data: Data) -> [PlainCaptionStyle] {
        guard let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return rows.compactMap { row in
            guard let id = row["id"] as? String, let name = row["name"] as? String,
                  let description = row["description"] as? String, let fill = row["fillColor"] as? String,
                  let font = row["fontFamily"] as? String, let size = row["fontSize"] as? Double,
                  let weight = row["fontWeight"] as? Int else { return nil }
            return PlainCaptionStyle(id: id, name: name, description: description, fillColor: fill,
                strokeColor: row["strokeColor"] as? String, strokeWidth: row["strokeWidth"] as? Double ?? 0,
                backgroundColor: row["backgroundColor"] as? String, fontFamily: font, fontSize: size,
                fontWeight: weight, bold: row["bold"] as? Bool ?? false)
        }
    }

    func toPresetJson(fontFamilyOverride: String? = nil, fontSizeOverride: Double? = nil) -> String {
        let payload: [String: Any] = [
            "id": id, "name": name, "fontFamily": fontFamilyOverride ?? fontFamily,
            "fontWeight": fontWeight, "fontStyle": "normal", "fontSize": fontSizeOverride ?? fontSize,
            "lineHeight": 1.26, "textTransform": "none", "textAlign": "center", "verticalAlign": "middle",
            "inactiveColor": fillColor, "fillColor": fillColor, "activeColor": fillColor,
            "activeScale": 1.0, "activeWordAnim": "none",
            "strokeEnabled": strokeColor != nil, "strokeColor": strokeColor ?? "#000000", "strokeWidth": strokeWidth,
            "shadowEnabled": true, "shadowColor": "rgba(0,0,0,0.8)", "shadowBlur": 6, "shadowOffsetY": 2,
            "backgroundEnabled": backgroundColor != nil, "panelEnabled": backgroundColor != nil,
            "backgroundColor": backgroundColor ?? "rgba(0,0,0,0)", "backgroundPaddingX": 14,
            "backgroundPaddingY": 8, "backgroundBorderRadius": 10
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
              let json = String(data: data, encoding: .utf8) else { return "{}" }
        return json
    }
}

/// Canonical built-in caption style preset matching `@clypra-studio/engine/captions`
/// AND desktop `src/features/subtitles/captionPresets.ts`.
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
    var tags: [String] = []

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

struct CaptionHighlightStyle: Identifiable, Equatable {
    let id: String
    let name: String
    let kind: String
    let color: String
    let textColor: String?
    let fontFamily: String
    let fontWeight: Int

    static func decode(_ data: Data) -> [CaptionHighlightStyle] {
        guard let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return rows.compactMap { row in
            guard let id = row["id"] as? String, let name = row["name"] as? String,
                  let kind = row["kind"] as? String, let color = row["color"] as? String else { return nil }
            return CaptionHighlightStyle(
                id: id, name: name, kind: kind, color: color,
                textColor: row["textColor"] as? String,
                fontFamily: (row["fontFamily"] as? String) ?? "Inter Variable",
                fontWeight: (row["fontWeight"] as? Int) ?? 800
            )
        }
    }

    func toPresetJson(fontFamily overrideFont: String? = nil, fontSizePx: Double = 54) -> String {
        var treatment: [String: String] = ["kind": kind, "color": color]
        if let textColor { treatment["textColor"] = textColor }
        let payload: [String: Any] = [
            "id": id, "name": name, "fontFamily": overrideFont ?? fontFamily, "fontWeight": fontWeight, "fontStyle": "normal",
            "fontSize": fontSizePx, "lineHeight": 1.28, "letterSpacing": 0, "textTransform": "none",
            "textAlign": "center", "verticalAlign": "middle", "inactiveColor": "#FFFFFF", "activeColor": "#FFD166",
            "activeScale": 1.04, "inactiveOpacity": 0.88, "strokeEnabled": true, "strokeColor": "#000000",
            "strokeWidth": 3, "shadowEnabled": true, "shadowColor": "rgba(0,0,0,0.8)", "shadowBlur": 6,
            "shadowOffsetX": 0, "shadowOffsetY": 2, "highlightTreatment": treatment
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
              let string = String(data: data, encoding: .utf8) else { return "{}" }
        return string
    }
}

/// Exact mobile port of desktop `src/features/subtitles/parser.ts` + word timing + script segmentation.
enum SubtitleTools {
    static let builtInStyles: [BuiltInCaptionStyle] = [
        // --- 6 @clypra-studio/engine/captions presets ---
        BuiltInCaptionStyle(
            id: "karaoke-pop", name: "Karaoke Pop", description: "Active word pops with warm yellow highlight.",
            fontFamily: "Outfit", fontWeight: 800, inactiveHex: "#FFFFFF", activeHex: "#FACC15",
            activeAnim: "pop", strokeEnabled: true, strokeHex: "#000000", strokeWidth: 4,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.68)", uppercase: true, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0xFACC15, hasPill: false,
            tags: ["karaoke", "creator", "reels", "bold"]
        ),
        BuiltInCaptionStyle(
            id: "bold-punch", name: "Bold Punch", description: "Creator reels style with thick outline and lime pop.",
            fontFamily: "Montserrat", fontWeight: 900, inactiveHex: "#FFFFFF", activeHex: "#A3E635",
            activeAnim: "bounce", strokeEnabled: true, strokeHex: "#000000", strokeWidth: 5,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.72)", uppercase: true, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0xA3E635, hasPill: false,
            tags: ["bold", "creator", "kinetic", "shorts"]
        ),
        BuiltInCaptionStyle(
            id: "classic-subtitle", name: "Classic Subtitle", description: "Clean broadcast white with subtle dark stroke.",
            fontFamily: "Inter", fontWeight: 700, inactiveHex: "#F8FAFC", activeHex: "#7CC4E8",
            activeAnim: "none", strokeEnabled: true, strokeHex: "#000000", strokeWidth: 3,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.72)", uppercase: false, glowEnabled: false,
            previewColorHex: 0xF8FAFC, activePreviewHex: 0x7CC4E8, hasPill: false,
            tags: ["clean", "broadcast", "subtitle"]
        ),
        BuiltInCaptionStyle(
            id: "clean-minimal", name: "Dark Pill", description: "White text in a sleek translucent dark box.",
            fontFamily: "Inter", fontWeight: 600, inactiveHex: "#FFFFFF", activeHex: "#7CC4E8",
            activeAnim: "none", strokeEnabled: false, strokeHex: "#000000", strokeWidth: 0,
            bgEnabled: true, bgColor: "rgba(10,14,20,0.78)", uppercase: false, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0x7CC4E8, hasPill: true,
            tags: ["minimal", "clean", "box"]
        ),
        BuiltInCaptionStyle(
            id: "cinematic-gold", name: "Cinematic Gold", description: "Warm gold active highlight for storytelling.",
            fontFamily: "Outfit", fontWeight: 700, inactiveHex: "#FEF3C7", activeHex: "#FBBF24",
            activeAnim: "glow", strokeEnabled: true, strokeHex: "#1C1917", strokeWidth: 3,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.65)", uppercase: true, glowEnabled: false,
            previewColorHex: 0xFEF3C7, activePreviewHex: 0xFBBF24, hasPill: false,
            tags: ["cinematic", "warm", "vlog"]
        ),
        BuiltInCaptionStyle(
            id: "neon-glow", name: "Neon Glow", description: "Electric cyan glow ideal for gaming and music.",
            fontFamily: "Montserrat", fontWeight: 800, inactiveHex: "#ECFEFF", activeHex: "#22D3EE",
            activeAnim: "glow", strokeEnabled: true, strokeHex: "#083344", strokeWidth: 3,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.68)", uppercase: true, glowEnabled: true,
            previewColorHex: 0xECFEFF, activePreviewHex: 0x22D3EE, hasPill: false,
            tags: ["neon", "gaming", "night", "cool"]
        ),
        // --- 6 desktop CAPTION_STYLE_PRESETS (100% parity with src/features/subtitles/captionPresets.ts) ---
        BuiltInCaptionStyle(
            id: "classic-yellow", name: "Classic Yellow", description: "High-contrast yellow text with bold black outline.",
            fontFamily: "Outfit", fontWeight: 800, inactiveHex: "#FFE600", activeHex: "#FFFFFF",
            activeAnim: "pop", strokeEnabled: true, strokeHex: "#000000", strokeWidth: 4,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.72)", uppercase: true, glowEnabled: false,
            previewColorHex: 0xFFE600, activePreviewHex: 0xFFFFFF, hasPill: false,
            tags: ["creator", "bold", "reels", "warm"]
        ),
        BuiltInCaptionStyle(
            id: "outline-white", name: "Outline White", description: "Broadcast-standard white text with a clean dark outline.",
            fontFamily: "Inter", fontWeight: 600, inactiveHex: "#FFFFFF", activeHex: "#FACC15",
            activeAnim: "none", strokeEnabled: true, strokeHex: "#1A1A1A", strokeWidth: 3,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.72)", uppercase: false, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0xFACC15, hasPill: false,
            tags: ["clean", "broadcast", "minimal"]
        ),
        BuiltInCaptionStyle(
            id: "neon-pop", name: "Neon Pop", description: "Electric cyan with a vivid blue glow for high-energy content.",
            fontFamily: "Outfit", fontWeight: 800, inactiveHex: "#00FFFF", activeHex: "#FFFFFF",
            activeAnim: "glow", strokeEnabled: true, strokeHex: "#0044EE", strokeWidth: 3,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.72)", uppercase: true, glowEnabled: true,
            previewColorHex: 0x00FFFF, activePreviewHex: 0xFFFFFF, hasPill: false,
            tags: ["neon", "kinetic", "gaming", "cool"]
        ),
        BuiltInCaptionStyle(
            id: "minimal-clean", name: "Minimal Clean", description: "Understated white text with a soft shadow.",
            fontFamily: "Inter", fontWeight: 500, inactiveHex: "#FFFFFF", activeHex: "#7CC4E8",
            activeAnim: "none", strokeEnabled: true, strokeHex: "rgba(0,0,0,0.35)", strokeWidth: 1.5,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.65)", uppercase: false, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0x7CC4E8, hasPill: false,
            tags: ["minimal", "clean", "editorial"]
        ),
        BuiltInCaptionStyle(
            id: "fire-orange", name: "Fire Orange", description: "Bold warm orange with a dark outline for action content.",
            fontFamily: "Outfit", fontWeight: 900, inactiveHex: "#FF6B1A", activeHex: "#FFE600",
            activeAnim: "pop", strokeEnabled: true, strokeHex: "#1A0800", strokeWidth: 4,
            bgEnabled: false, bgColor: "rgba(0,0,0,0.72)", uppercase: true, glowEnabled: false,
            previewColorHex: 0xFF6B1A, activePreviewHex: 0xFFE600, hasPill: false,
            tags: ["bold", "warm", "creator", "shorts"]
        ),
        BuiltInCaptionStyle(
            id: "frosted-glass", name: "Frosted Glass", description: "Modern translucent glass pill for lifestyle and brand content.",
            fontFamily: "Inter", fontWeight: 600, inactiveHex: "#FFFFFF", activeHex: "#7CC4E8",
            activeAnim: "none", strokeEnabled: true, strokeHex: "rgba(255,255,255,0.3)", strokeWidth: 1,
            bgEnabled: true, bgColor: "rgba(255,255,255,0.16)", uppercase: false, glowEnabled: false,
            previewColorHex: 0xFFFFFF, activePreviewHex: 0x7CC4E8, hasPill: true,
            tags: ["minimal", "modern", "box", "vlog"]
        )
    ]

    /// Desktop alias resolver so `dark-pill` maps cleanly onto `clean-minimal`.
    static func builtInStyle(id: String) -> BuiltInCaptionStyle? {
        let normalized = id == "dark-pill" ? "clean-minimal" : id
        return builtInStyles.first { $0.id == normalized }
    }

    /// Scalable frequency-sorted category/tag list derived from both built-in and live API styles.
    static func deriveFilterTags(builtIns: [BuiltInCaptionStyle], apiItems: [CatalogItem], limit: Int = 10) -> [String] {
        let skip: Set<String> = ["caption", "captions", "subtitle", "subtitles"]
        var counts: [String: Int] = [:]
        for b in builtIns {
            for t in b.tags {
                let k = t.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                if !k.isEmpty && !skip.contains(k) { counts[k, default: 0] += 1 }
            }
        }
        for item in apiItems {
            for t in item.tags {
                let k = t.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                if !k.isEmpty && !skip.contains(k) { counts[k, default: 0] += 1 }
            }
        }
        return counts
            .sorted { a, b in a.value != b.value ? a.value > b.value : a.key < b.key }
            .prefix(limit)
            .map { $0.key }
    }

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

    /// Converts plain script text into cleanly paced creator cues, honoring sentence/clause
    /// punctuation boundaries and avoiding trailing 1-word orphans.
    static func splitScriptIntoCues(
        _ script: String,
        startSec: Double,
        wordsPerCue: Int = 5,
        wordsPerSecond: Double = 2.6,
        maxCharsPerCue: Int = 34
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
        let chunkLimit = max(2, min(10, wordsPerCue))
        var groups: [[String]] = []
        var cur: [String] = []
        var curChars = 0

        for w in words {
            let projected = cur.isEmpty ? w.count : (curChars + 1 + w.count)
            let hitPunct = cur.count >= 2 && (cur.last?.hasSuffix(".") == true || cur.last?.hasSuffix("?") == true || cur.last?.hasSuffix("!") == true || cur.last?.hasSuffix(",") == true)
            if !cur.isEmpty && (cur.count >= chunkLimit || projected > maxCharsPerCue || hitPunct) {
                groups.append(cur)
                cur = [w]
                curChars = w.count
            } else {
                cur.append(w)
                curChars = projected
            }
        }
        if !cur.isEmpty {
            // Avoid a lonely 1-word orphan cue if merging stays concise.
            if cur.count == 1, let last = groups.last, last.count < chunkLimit + 1,
               (last.joined(separator: " ").count + 1 + cur[0].count) <= maxCharsPerCue + 8 {
                groups[groups.count - 1].append(cur[0])
            } else {
                groups.append(cur)
            }
        }

        var out: [SubtitleCue] = []
        var cursor = max(0, startSec)
        for (idx, slice) in groups.enumerated() {
            let dur = max(1.1, Double(slice.count) / max(1.2, wordsPerSecond))
            out.append(SubtitleCue(id: "script-\(idx + 1)", startSec: cursor, endSec: cursor + dur, text: slice.joined(separator: " ")))
            cursor += dur
        }
        return out
    }

    /// Exact proportional word-timing highlight index matching `entry.js` `buildAutoWords()`.
    static func encodeWordTimings(_ words: [CaptionWordTiming]?) -> String? {
        guard let words, !words.isEmpty,
              let data = try? JSONEncoder().encode(words),
              let str = String(data: data, encoding: .utf8) else { return nil }
        return str
    }

    static func decodeWordTimings(_ json: String?) -> [CaptionWordTiming]? {
        guard let json, !json.isEmpty, let data = json.data(using: .utf8),
              let decoded = try? JSONDecoder().decode([CaptionWordTiming].self, from: data),
              !decoded.isEmpty else { return nil }
        return decoded
    }

    static func resolveActiveWordIndex(
        text: String,
        localSec: Double,
        durationSec: Double,
        wordTimings: [CaptionWordTiming]? = nil
    ) -> Int {
        if let timings = wordTimings, !timings.isEmpty {
            let t = max(0.0, localSec)
            var active = 0
            for (idx, w) in timings.enumerated() {
                if t + 0.02 >= w.startSec {
                    active = idx
                } else {
                    break
                }
            }
            return min(active, timings.count - 1)
        }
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
