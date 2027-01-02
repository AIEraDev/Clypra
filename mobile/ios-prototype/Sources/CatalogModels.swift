import Foundation

enum CatalogKind: String, CaseIterable, Codable {
    case textEffect = "Text Effects"
    case textTemplate = "Text Templates"
    case captionStyle = "Caption Styles"
    case textAnimation = "Text Animations"
    case mediaAnimation = "Media Animations"
    case sticker = "Stickers"
    case filter = "Filters & LUTs"
    case videoEffect = "Video Effects"
    case bodyEffect = "Body Effects"
    case transition = "Transitions"
    case audio = "Audio Library"
    case stockClip = "Stock Clips"
}

/// Resolved visual styling payload fetched from `/text-effects/{cat}/{id}/revisions/{rev}`
/// so canvas overlays render the REAL gradient, outlines, shadows, glow, panel, and skew
/// instead of falling back to a generic category style.
struct TextEffectRenderSpec: Equatable, Codable {
    var sampleText: String = ""
    var fillHex: UInt32 = 0xFFFFFF
    var gradientStartHex: UInt32? = nil
    var gradientEndHex: UInt32? = nil
    var strokeEnabled: Bool = false
    var strokeHex: UInt32 = 0xFFFFFF
    var strokeWidth: Float = 0
    var strokeType: String = "single"
    var shadowEnabled: Bool = false
    var shadowHex: UInt32 = 0x000000
    var shadowOffsetX: Float = 0
    var shadowOffsetY: Float = 0
    var shadowBlur: Float = 0
    var glowEnabled: Bool = false
    var glowHex: UInt32 = 0x7CC4E8
    var glowBlur: Float = 0
    var panelEnabled: Bool = false
    var panelHex: UInt32 = 0x1E1E26
    var panelOpacity: Float = 0.85
    var skewX: Float = 0
    var letterSpacing: Float = 0
    var fontWeight: Int = 800
    /// Exact raw API definition JSON fed straight into desktop's `@clypra-studio/engine` WebView rasterizer.
    var rawJson: String? = nil

    func toJsonString() -> String? {
        guard let data = try? JSONEncoder().encode(self) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func fromJsonString(_ json: String?) -> TextEffectRenderSpec? {
        guard let json, let data = json.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(TextEffectRenderSpec.self, from: data)
    }
}

/// Editable slot declared by a canonical schemaVersion 4 text template artifact.
struct TemplateControlDef: Identifiable, Equatable {
    let id: String
    let label: String
    let type: String // "text" | "color"
    let group: String
    let defaultValue: String
    let maxLength: Int?
}

/// Parsed timing & controls metadata from a live `/text-templates/{cat}/{id}/revisions/{rev}` payload.
struct TextTemplateMeta: Equatable {
    let durationSec: Double
    let fps: Double
    let heroTimeSec: Double
    let durationPolicy: String
    let controls: [TemplateControlDef]
    let rawJson: String

    static func parse(rawJson: String?) -> TextTemplateMeta? {
        guard let rawJson, !rawJson.isEmpty,
              let data = rawJson.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        let timing = obj["timing"] as? [String: Any]
        let dur = max(0.5, (timing?["duration"] as? NSNumber)?.doubleValue ?? 4.0)
        let fps = max(12.0, min(60.0, (timing?["fps"] as? NSNumber)?.doubleValue ?? 30.0))
        let policy = (timing?["durationPolicy"] as? String) ?? "stretch"
        let introEnd = ((timing?["intro"] as? [String: Any])?["end"] as? NSNumber)?.doubleValue
        let outroStart = ((timing?["outro"] as? [String: Any])?["start"] as? NSNumber)?.doubleValue
        let hero: Double
        if let ie = introEnd, ie > 0 {
            hero = min(dur * 0.72, max(0.35, ie + 0.15))
        } else if let os = outroStart, os > 0.4 {
            hero = max(0.35, min(dur * 0.55, os * 0.55))
        } else {
            hero = min(1.2, max(0.35, dur * 0.45))
        }

        var controls: [TemplateControlDef] = []
        if let arr = obj["controls"] as? [[String: Any]] {
            for c in arr {
                guard let id = c["id"] as? String,
                      let type = c["type"] as? String,
                      (type == "text" || type == "color") else { continue }
                let label = (c["label"] as? String) ?? id
                let group = (c["group"] as? String) ?? "Content"
                let defVal = (c["defaultValue"] as? String) ?? (type == "color" ? "#FFFFFF" : "")
                let maxLen = ((c["constraints"] as? [String: Any])?["maxLength"] as? NSNumber)?.intValue
                controls.append(TemplateControlDef(id: id, label: label, type: type, group: group, defaultValue: defVal, maxLength: maxLen))
            }
        }
        return TextTemplateMeta(durationSec: dur, fps: fps, heroTimeSec: hero, durationPolicy: policy, controls: controls, rawJson: rawJson)
    }

    static func encodeControls(_ values: [String: String]) -> String? {
        guard !values.isEmpty,
              let data = try? JSONSerialization.data(withJSONObject: values, options: [.sortedKeys]),
              let s = String(data: data, encoding: .utf8) else { return nil }
        return s
    }

    static func decodeControls(_ json: String?) -> [String: String] {
        guard let json, !json.isEmpty,
              let data = json.data(using: .utf8),
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        var out: [String: String] = [:]
        for (k, v) in dict { out[k] = String(describing: v) }
        return out
    }
}

struct CatalogItem: Identifiable, Equatable, Codable {
    let id: String
    let kind: CatalogKind
    let category: String
    let title: String
    let revisionId: String
    let contentHash: String
    let colorSeedHex: UInt32
    var isBuiltIn: Bool = false
    var isFromApi: Bool = false
    var durationSec: Double? = nil
    var thumbnailUrl: String? = nil
    var renderer: String? = nil
    var rendererVersion: String? = nil
    var easing: String? = nil
    var tags: [String] = []
    var animated: Bool = false
    var params: [String: Double] = [:]

    var paramBadge: String? {
        if let dur = durationSec {
            return String(format: "%.2gs", dur)
        }
        if let r = renderer, !r.isEmpty {
            return r.replacingOccurrences(of: "_", with: " ")
        }
        if let temp = params["temperature"] {
            return temp >= 0 ? String(format: "+%.2f Warm", temp) : String(format: "%.2f Cool", temp)
        }
        if let sep = params["sepia"], sep > 0 {
            return String(format: "Sepia %.0f%%", sep * 100)
        }
        if let c = params["contrast"] {
            return String(format: "Contrast %.2f", c)
        }
        return nil
    }
}

struct CatalogFetchResult {
    let items: [CatalogItem]
    let isFromOfflineCache: Bool
    var isLiveApi: Bool = false
    var hasCachedRemote: Bool = false
    var message: String? = nil
}

enum TemplateRendererCompatibility {
    static let bundledRendererVersion = "1.7.0"

    enum ExportResolution: Equatable {
        case renderTemplate
        case unsupportedPlaceholder(requiredVersion: String, message: String)
    }

    private static func parseSemver(_ version: String?) -> (Int, Int, Int)? {
        guard let raw = version?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        let cleaned = raw.hasPrefix("v") || raw.hasPrefix("V") ? String(raw.dropFirst()) : raw
        let prefix = cleaned.split(separator: "-", maxSplits: 1).first.map(String.init) ?? cleaned
        let core = prefix.split(separator: "+", maxSplits: 1).first.map(String.init) ?? prefix
        let parts = core.split(separator: ".")
        guard parts.count >= 3,
              let maj = Int(parts[0]), let min = Int(parts[1]), let pat = Int(parts[2]) else {
            return nil
        }
        return (maj, min, pat)
    }

    static func isCompatible(
        requiredVersion: String?,
        supportedVersion: String = bundledRendererVersion
    ) -> Bool {
        guard let trimmed = requiredVersion?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return true
        }
        guard let req = parseSemver(trimmed), let sup = parseSemver(supportedVersion) else {
            return false
        }
        if req.0 != sup.0 { return req.0 < sup.0 }
        if req.1 != sup.1 { return req.1 < sup.1 }
        return req.2 <= sup.2
    }

    static func extractRequiredRendererVersion(rawJson: String?) -> String? {
        guard let rawJson, !rawJson.isEmpty,
              let data = rawJson.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        // Policy: missing or NSNull means legacy unversioned (renderable); a present non-string
        // value (e.g. numeric 1.7 or bool) is malformed and MUST fail closed to placeholder.
        func readVersionField(_ dict: [String: Any], key: String) -> String? {
            guard let raw = dict[key], !(raw is NSNull) else { return nil }
            if let str = raw as? String {
                let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
                return trimmed.isEmpty ? nil : trimmed
            }
            return "__MALFORMED__:\(String(describing: raw))"
        }
        if let rev = obj["revision"] as? [String: Any],
           let rv = readVersionField(rev, key: "rendererVersion") {
            return rv
        }
        if let doc = obj["document"] as? [String: Any],
           let em = readVersionField(doc, key: "engineMinVersion") {
            return em
        }
        if let rv = readVersionField(obj, key: "rendererVersion") {
            return rv
        }
        return nil
    }

    static func placeholderLabel(requiredVersion: String) -> String {
        "Update Clypra — requires renderer v\(requiredVersion) (app supports v\(bundledRendererVersion))"
    }

    static func resolveTemplateExportAction(
        rawJson: String?,
        supportedVersion: String = bundledRendererVersion
    ) -> ExportResolution {
        let req = extractRequiredRendererVersion(rawJson: rawJson)
        if isCompatible(requiredVersion: req, supportedVersion: supportedVersion) {
            return .renderTemplate
        }
        let ver = (req?.isEmpty == false) ? req! : "unknown"
        return .unsupportedPlaceholder(requiredVersion: ver, message: placeholderLabel(requiredVersion: ver))
    }

    static func filterCompatibleTemplates(
        _ items: [CatalogItem],
        supportedVersion: String = bundledRendererVersion
    ) -> [CatalogItem] {
        items.filter { isCompatible(requiredVersion: $0.rendererVersion, supportedVersion: supportedVersion) }
    }
}

/// Real Clypra Cloudflare Worker API client (`https://clypra-worker-api.abdulkabirmusa.com/api/v1`)
/// matching desktop `filtersApi.ts`, `transitionsApi.ts`, `stickersApi.ts`, and `videoEffectsApi.ts`.
/// Persists last successful payload per kind into `Documents/catalog_cache/` for instant offline fallback.
enum RemoteCatalogClient {
    static let baseUrl = "https://clypra-worker-api.abdulkabirmusa.com/api/v1"

    private static var cacheDir: URL? {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
        var dir = docs.appendingPathComponent("catalog_cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        return dir
    }

    private static var downloadedTransitionsCache: [CatalogItem]? = nil

    private static var downloadedTransitionsFile: URL? {
        cacheDir?.appendingPathComponent("transitions_downloaded.json")
    }

    static func saveDownloadedTransition(_ item: CatalogItem) {
        guard item.kind == .transition, let file = downloadedTransitionsFile else { return }
        var current = loadDownloadedTransitions().filter { $0.id != item.id }
        var saved = item
        saved.isBuiltIn = false
        saved.isFromApi = true
        current.append(saved)
        let arr: [[String: Any]] = current.map { t in
            [
                "id": t.id,
                "name": t.title,
                "category": t.category,
                "revisionId": t.revisionId,
                "duration": t.durationSec ?? 0.5,
                "renderer": t.renderer ?? "",
                "easing": t.easing ?? ""
            ]
        }
        if let data = try? JSONSerialization.data(withJSONObject: ["transitions": arr]) {
            try? data.write(to: file, options: .atomic)
            downloadedTransitionsCache = current
        }
    }

    static func loadDownloadedTransitions() -> [CatalogItem] {
        if let cached = downloadedTransitionsCache { return cached }
        guard let file = downloadedTransitionsFile,
              let data = try? Data(contentsOf: file) else {
            downloadedTransitionsCache = []
            return []
        }
        let parsed = parse(kind: .transition, data: data)
        downloadedTransitionsCache = parsed
        return parsed
    }

    static func endpoint(for kind: CatalogKind) -> String? {
        switch kind {
        case .filter: return "\(baseUrl)/filters/manifest"
        case .transition: return "\(baseUrl)/transitions/manifest"
        case .sticker: return "\(baseUrl)/stickers"
        case .videoEffect: return "\(baseUrl)/video-effects/manifest"
        case .bodyEffect: return "\(baseUrl)/body-effects/manifest"
        case .audio: return "\(baseUrl)/audio/music"
        case .textTemplate: return "\(baseUrl)/text-templates/lower-third"
        case .textEffect: return "\(baseUrl)/text-effects/neon"
        case .captionStyle: return "\(baseUrl)/captions"
        case .textAnimation: return "\(baseUrl)/text-animations?category=in&fields=summary"
        case .mediaAnimation: return "\(baseUrl)/media-animations?category=in&fields=summary"
        default: return nil
        }
    }

    static let audioCategories: [String] = [
        "music", "sound-effects", "transitions", "ambient", "ui-interface"
    ]

    static func fetchRemote(kind: CatalogKind) async -> [CatalogItem]? {
        let start = Date()
        switch kind {
        case .textTemplate, .textEffect:
            let isTemplate = kind == .textTemplate
            let cats = (isTemplate ? textTemplateCategories : textEffectCategories).map { $0.id }
            let batches = await withTaskGroup(of: (Int, [CatalogItem]?).self) { group in
                for (idx, cat) in cats.enumerated() {
                    group.addTask {
                        (idx, await fetchTextCatalog(isTemplate: isTemplate, category: cat))
                    }
                }
                var out: [(Int, [CatalogItem]?)] = []
                for await pair in group { out.append(pair) }
                return out.sorted { $0.0 < $1.0 }
            }
            var merged: [CatalogItem] = []
            var seen = Set<String>()
            var anyOk = false
            for (_, batch) in batches {
                guard let batch else { continue }
                anyOk = true
                for item in batch where seen.insert(item.id).inserted {
                    merged.append(item)
                }
            }
            if !merged.isEmpty {
                saveCache(kind: kind, items: merged)
                let ms = Date().timeIntervalSince(start) * 1000.0
                ClypraEngineHost.devLog(
                    category: "catalog",
                    msg: "api_fetched",
                    fieldsJson: String(format: "{\"kind\":\"%@\",\"count\":%d,\"ms\":%.1f}", kind.rawValue, merged.count, ms)
                )
            }
            return anyOk ? merged : nil

        case .captionStyle:
            if let items = await fetchCaptionStyles() {
                let ms = Date().timeIntervalSince(start) * 1000.0
                ClypraEngineHost.devLog(
                    category: "catalog",
                    msg: "api_fetched",
                    fieldsJson: String(format: "{\"kind\":\"%@\",\"count\":%d,\"ms\":%.1f}", kind.rawValue, items.count, ms)
                )
                return items
            }
            return nil

        case .textAnimation:
            let phases = ["in", "out", "loop"]
            let batches = await withTaskGroup(of: (Int, [CatalogItem]?).self) { group in
                for (idx, phase) in phases.enumerated() {
                    group.addTask {
                        (idx, await fetchAnimationCatalog(isText: true, category: phase))
                    }
                }
                var out: [(Int, [CatalogItem]?)] = []
                for await pair in group { out.append(pair) }
                return out.sorted { $0.0 < $1.0 }
            }
            return finalizeBatchedFetch(kind: kind, batches: batches, start: start)

        case .mediaAnimation:
            let cats = ["in", "out", "combo"]
            let batches = await withTaskGroup(of: (Int, [CatalogItem]?).self) { group in
                for (idx, cat) in cats.enumerated() {
                    group.addTask {
                        (idx, await fetchAnimationCatalog(isText: false, category: cat))
                    }
                }
                var out: [(Int, [CatalogItem]?)] = []
                for await pair in group { out.append(pair) }
                return out.sorted { $0.0 < $1.0 }
            }
            return finalizeBatchedFetch(kind: kind, batches: batches, start: start)

        case .audio:
            let batches = await withTaskGroup(of: (Int, [CatalogItem]?).self) { group in
                for (idx, cat) in audioCategories.enumerated() {
                    group.addTask {
                        (idx, await fetchAudioCategory(cat))
                    }
                }
                var out: [(Int, [CatalogItem]?)] = []
                for await pair in group { out.append(pair) }
                return out.sorted { $0.0 < $1.0 }
            }
            return finalizeBatchedFetch(kind: kind, batches: batches, start: start)

        default:
            break
        }

        guard let urlStr = endpoint(for: kind), let url = URL(string: urlStr) else { return nil }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                ClypraEngineHost.devLog(category: "catalog", level: "warn", msg: "api_http_error", fieldsJson: "{\"kind\":\"\(kind.rawValue)\"}")
                return nil
            }
            let parsed = parse(kind: kind, data: data)
            if !parsed.isEmpty || (try? JSONSerialization.jsonObject(with: data)) != nil {
                saveCache(kind: kind, items: parsed)
            }
            let ms = Date().timeIntervalSince(start) * 1000.0
            ClypraEngineHost.devLog(
                category: "catalog",
                msg: "api_fetched",
                fieldsJson: String(format: "{\"kind\":\"%@\",\"count\":%d,\"ms\":%.1f}", kind.rawValue, parsed.count, ms)
            )
            return parsed
        } catch {
            ClypraEngineHost.devLog(
                category: "catalog",
                level: "warn",
                msg: "api_fetch_failed",
                fieldsJson: "{\"kind\":\"\(kind.rawValue)\"}"
            )
        }
        return nil
    }

    private static func finalizeBatchedFetch(kind: CatalogKind, batches: [(Int, [CatalogItem]?)], start: Date) -> [CatalogItem]? {
        var merged: [CatalogItem] = []
        var seen = Set<String>()
        var anyOk = false
        for (_, batch) in batches {
            guard let batch else { continue }
            anyOk = true
            for item in batch where seen.insert(item.id).inserted {
                merged.append(item)
            }
        }
        if !merged.isEmpty {
            saveCache(kind: kind, items: merged)
        }
        let ms = Date().timeIntervalSince(start) * 1000.0
        ClypraEngineHost.devLog(
            category: "catalog",
            msg: "api_fetched",
            fieldsJson: String(format: "{\"kind\":\"%@\",\"count\":%d,\"ms\":%.1f}", kind.rawValue, merged.count, ms)
        )
        return anyOk ? merged : nil
    }

    private static func fetchAnimationCatalog(isText: Bool, category: String) async -> [CatalogItem]? {
        let route = isText ? "text-animations" : "media-animations"
        let urls: [String] = isText
            ? ["\(baseUrl)/\(route)?category=\(category)&fields=summary", "\(baseUrl)/\(route)/\(category)"]
            : ["\(baseUrl)/\(route)?category=\(category)&fields=summary"]

        for urlStr in urls {
            guard let url = URL(string: urlStr) else { continue }
            var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
            req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
            guard let (data, resp) = try? await URLSession.shared.data(for: req),
                  let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let rawJson = try? JSONSerialization.jsonObject(with: data) else {
                continue
            }
            let arr: [[String: Any]]
            if let list = rawJson as? [[String: Any]] {
                arr = list
            } else if let dict = rawJson as? [String: Any], let list = dict["items"] as? [[String: Any]] {
                arr = list
            } else {
                arr = []
            }
            let kind: CatalogKind = isText ? .textAnimation : .mediaAnimation
            let items: [CatalogItem] = arr.compactMap { obj in
                guard let id = (obj["id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else { return nil }
                if let published = obj["published"] as? Bool, !published { return nil }
                let rawCat = (obj["category"] as? String) ?? (obj["phase"] as? String) ?? category
                if !isText, rawCat.lowercased() != category.lowercased() { return nil }
                let name = (obj["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? id
                let rev = (obj["revisionId"] as? String)
                    ?? (obj["activeVersion"] as? String)
                    ?? "live-v1"
                let hash = (obj["contentHash"] as? String) ?? "api:\(id)"
                let thumb = obj["thumbnailUrl"] as? String
                let dur = (obj["defaultDuration"] as? NSNumber)?.doubleValue
                let tags = (obj["tags"] as? [String]) ?? []
                let renderer = (obj["renderMode"] as? String)
                    ?? (obj["direction"] as? String)
                    ?? (obj["phase"] as? String)
                let color: UInt32
                switch rawCat.lowercased() {
                case "in": color = 0x1E4B6E
                case "out": color = 0x4C366B
                case "loop", "combo": color = 0x0F5D57
                default: color = 0x2B4C6F
                }
                return CatalogItem(
                    id: id, kind: kind, category: rawCat.capitalized,
                    title: name, revisionId: rev, contentHash: hash,
                    colorSeedHex: color, isBuiltIn: false, isFromApi: true,
                    durationSec: dur, thumbnailUrl: thumb, renderer: renderer,
                    tags: tags, animated: true
                )
            }
            return items
        }
        return nil
    }

    private static func fetchAudioCategory(_ category: String) async -> [CatalogItem]? {
        guard let url = URL(string: "\(baseUrl)/audio/\(category)") else { return nil }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let rawJson = try? JSONSerialization.jsonObject(with: data) else {
                return nil
            }
            let arr: [[String: Any]]
            if let list = rawJson as? [[String: Any]] {
                arr = list
            } else if let dict = rawJson as? [String: Any], let list = dict["items"] as? [[String: Any]] {
                arr = list
            } else {
                arr = []
            }
            return arr.compactMap { obj in
                guard let id = (obj["id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else { return nil }
                let name = (obj["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? id
                let rawCat = (obj["category"] as? String) ?? category
                let dur = (obj["duration"] as? NSNumber)?.doubleValue
                let author = obj["author"] as? String
                let cover = (obj["coverArtUrl"] as? String) ?? (obj["thumbnailUrl"] as? String)
                let tags = (obj["tags"] as? [String]) ?? []
                let rev = (obj["revisionId"] as? String) ?? "live-v1"
                let hash = (obj["contentHash"] as? String) ?? "api:\(id)"
                let label = rawCat.replacingOccurrences(of: "-", with: " ").capitalized
                return CatalogItem(
                    id: id, kind: .audio, category: label,
                    title: name, revisionId: rev, contentHash: hash,
                    colorSeedHex: 0x1D4E5F, isBuiltIn: false, isFromApi: true,
                    durationSec: dur, thumbnailUrl: cover, renderer: author,
                    tags: tags
                )
            }
        } catch {
            return nil
        }
    }

    static func loadCache(kind: CatalogKind) -> [CatalogItem] {
        if let url = cacheFile(kind: kind),
           let data = try? Data(contentsOf: url),
           let items = try? JSONDecoder().decode([CatalogItem].self, from: data),
           !items.isEmpty {
            return items
        }
        // Fallback: aggregate per-category text effect/template caches so Library Hub &
        // CatalogBrowserSheetView see offline-cached items even if the merged file was never written.
        if kind == .textEffect || kind == .textTemplate {
            let cats = kind == .textTemplate ? textTemplateCategories : textEffectCategories
            var seen = Set<String>()
            var out: [CatalogItem] = []
            for (catId, _) in cats {
                for item in loadTextCache(isTemplate: kind == .textTemplate, category: catId) {
                    if seen.insert(item.id).inserted { out.append(item) }
                }
            }
            return out
        }
        return []
    }

    static let textEffectCategories: [(id: String, label: String)] = [
        ("neon", "Neon"), ("cinematic", "Cinematic"), ("outline", "Outline"),
        ("retro", "Retro"), ("glitch", "Glitch"), ("gradient", "Gradient"),
        ("minimal", "Minimal"), ("3d", "3D"), ("metallic", "Metallic"),
        ("grunge", "Grunge"), ("handwritten", "Script"), ("essentials", "Essentials")
    ]

    static let textTemplateCategories: [(id: String, label: String)] = [
        ("lower-third", "Lower Third"), ("title-card", "Title Card"), ("cta", "CTA"),
        ("callout", "Callout"), ("social", "Social"), ("quotes", "Quotes"),
        ("news", "News"), ("minimal", "Minimal"), ("countdown", "Countdown"),
        ("credits", "Credits"), ("sports", "Sports"), ("gaming", "Gaming"),
        ("kinetic-type", "Kinetic")
    ]

    /// Fetches real live Studio Text Effects (`/text-effects/{category}`) or Text Templates (`/text-templates/{category}`)
    /// with atomic disk caching for instant offline fallback.
    static func fetchTextCatalog(isTemplate: Bool, category: String) async -> [CatalogItem]? {
        let route = isTemplate ? "text-templates" : "text-effects"
        guard let url = URL(string: "\(baseUrl)/\(route)/\(category)") else { return nil }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
        let start = Date()
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else {
                return nil
            }
            let kind: CatalogKind = isTemplate ? .textTemplate : .textEffect
            let items: [CatalogItem] = arr.compactMap { obj in
                guard let id = obj["id"] as? String else { return nil }
                let name = (obj["name"] as? String) ?? (obj["label"] as? String) ?? id
                let cat = (obj["category"] as? String) ?? category
                let thumb = obj["thumbnail"] as? String
                let rev = (obj["revisionId"] as? String) ?? "live-v1"
                let hash = (obj["contentHash"] as? String) ?? "api:\(id)"
                let tags = (obj["tags"] as? [String]) ?? []
                let hex = colorForTextCategory(cat)
                let reqRendererVersion = (obj["rendererVersion"] as? String)
                    ?? ((obj["revision"] as? [String: Any])?["rendererVersion"] as? String)
                if isTemplate && !TemplateRendererCompatibility.isCompatible(requiredVersion: reqRendererVersion) {
                    return nil
                }
                return CatalogItem(
                    id: id, kind: kind, category: cat.replacingOccurrences(of: "-", with: " ").capitalized,
                    title: name, revisionId: rev, contentHash: hash,
                    colorSeedHex: hex, isBuiltIn: false, isFromApi: true,
                    thumbnailUrl: thumb, renderer: obj["fontFamily"] as? String,
                    rendererVersion: reqRendererVersion, tags: tags
                )
            }
            if !items.isEmpty {
                saveTextCache(isTemplate: isTemplate, category: category, items: items)
                let ms = Date().timeIntervalSince(start) * 1000.0
                ClypraEngineHost.devLog(
                    category: "catalog",
                    msg: "text_api_fetched",
                    fieldsJson: String(format: "{\"route\":\"%@\",\"cat\":\"%@\",\"count\":%d,\"ms\":%.1f}", route, category, items.count, ms)
                )
            }
            return items
        } catch {
            return nil
        }
    }

    private static let specCacheLock = NSLock()
    private static var effectSpecCache: [String: TextEffectRenderSpec] = [:]

    private static func safePathToken(_ raw: String) -> String {
        let encoded = raw.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._")))
        return (encoded ?? raw).replacingOccurrences(of: "..", with: "_")
    }

    private static var effectSpecDir: URL? {
        guard let dir = cacheDir?.appendingPathComponent("effect_specs", isDirectory: true) else { return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static var templateSpecDir: URL? {
        guard let dir = cacheDir?.appendingPathComponent("template_specs", isDirectory: true) else { return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static func parseEffectSpec(from data: Data) -> TextEffectRenderSpec? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        var spec = TextEffectRenderSpec()
        spec.sampleText = (obj["text"] as? String) ?? ""
        spec.fillHex = parseHexColor(obj["fillColor"] as? String) ?? 0xFFFFFF
        if let stops = obj["fillGradientStops"] as? [[String: Any]], !stops.isEmpty {
            spec.gradientStartHex = parseHexColor(stops.first?["color"] as? String)
            spec.gradientEndHex = parseHexColor(stops.last?["color"] as? String)
        }
        spec.strokeEnabled = (obj["strokeEnabled"] as? Bool) ?? false
        spec.strokeHex = parseHexColor(obj["strokeColor"] as? String) ?? 0xFFFFFF
        spec.strokeWidth = Float((obj["strokeWidth"] as? NSNumber)?.doubleValue ?? 0)
        spec.strokeType = (obj["strokeType"] as? String) ?? "single"
        spec.shadowEnabled = (obj["shadowEnabled"] as? Bool) ?? false
        spec.shadowHex = parseHexColor(obj["shadowColor"] as? String) ?? 0x000000
        spec.shadowOffsetX = Float((obj["shadowOffsetX"] as? NSNumber)?.doubleValue ?? 0)
        spec.shadowOffsetY = Float((obj["shadowOffsetY"] as? NSNumber)?.doubleValue ?? 0)
        spec.shadowBlur = Float((obj["shadowBlur"] as? NSNumber)?.doubleValue ?? 0)
        if let glows = obj["glowLayers"] as? [[String: Any]],
           let firstGlow = glows.first(where: { ($0["enabled"] as? Bool) == true }) {
            spec.glowEnabled = true
            spec.glowHex = parseHexColor(firstGlow["color"] as? String) ?? 0x7CC4E8
            spec.glowBlur = Float((firstGlow["blur"] as? NSNumber)?.doubleValue ?? 14)
        }
        spec.panelEnabled = (obj["panelEnabled"] as? Bool) ?? false
        spec.panelHex = parseHexColor(obj["panelColor"] as? String) ?? 0x1E1E26
        spec.panelOpacity = Float(((obj["panelOpacity"] as? NSNumber)?.doubleValue ?? 85) / 100.0)
        spec.skewX = Float((obj["skewX"] as? NSNumber)?.doubleValue ?? 0)
        spec.letterSpacing = Float((obj["letterSpacing"] as? NSNumber)?.doubleValue ?? 0)
        spec.fontWeight = (obj["fontWeight"] as? NSNumber)?.intValue ?? 800
        spec.rawJson = String(data: data, encoding: .utf8)
        return spec
    }

    private static func parseHexColor(_ raw: String?) -> UInt32? {
        guard let raw else { return nil }
        var clean = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if clean.hasPrefix("#") { clean.removeFirst() }
        if clean.count == 3 {
            clean = clean.map { "\($0)\($0)" }.joined()
        }
        guard clean.count >= 6 else { return nil }
        return UInt32(String(clean.prefix(6)), radix: 16)
    }

    /// Fetches the real full effect definition from `/text-effects/{cat}/{id}/revisions/{rev}`
    /// (mirrors desktop `TextEffectsApi.getFullEffect`), persisted to disk for offline reuse.
    static func fetchTextEffectSpec(category: String, id: String, revisionId: String?) async -> TextEffectRenderSpec? {
        let revTag = (revisionId?.isEmpty == false && revisionId != "live-v1") ? revisionId! : "latest"
        let key = "\(category):\(id):\(revTag)"
        if let hit = specCacheLock.withLock({ effectSpecCache[key] }) { return hit }
        let diskFile = effectSpecDir?.appendingPathComponent("\(safePathToken(category))_\(safePathToken(id))_\(safePathToken(revTag)).json")
        if let diskFile, let data = try? Data(contentsOf: diskFile), let parsed = parseEffectSpec(from: data) {
            specCacheLock.withLock { effectSpecCache[key] = parsed }
            return parsed
        }
        let encCat = safePathToken(category)
        let encId = safePathToken(id)
        let candidates: [(url: String, isPinned: Bool)] = {
            var list: [(String, Bool)] = []
            if let rev = revisionId, !rev.isEmpty, rev != "live-v1" {
                list.append(("\(baseUrl)/text-effects/\(encCat)/\(encId)/revisions/\(safePathToken(rev))", true))
            }
            list.append(("\(baseUrl)/text-effects/\(encCat)/\(encId)", false))
            return list
        }()

        for (urlStr, isPinned) in candidates {
            guard let url = URL(string: urlStr) else { continue }
            var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
            req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
            guard let (data, resp) = try? await URLSession.shared.data(for: req),
                  let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let spec = parseEffectSpec(from: data) else { continue }
            // Never cache an unpinned fallback under a pinned revision key.
            let storeTag = isPinned ? revTag : "latest"
            let storeKey = "\(category):\(id):\(storeTag)"
            specCacheLock.withLock { effectSpecCache[storeKey] = spec }
            if let storeFile = effectSpecDir?.appendingPathComponent("\(safePathToken(category))_\(safePathToken(id))_\(safePathToken(storeTag)).json") {
                try? data.write(to: storeFile, options: .atomic)
            }
            return spec
        }
        return nil
    }

    private static var templateSpecCache: [String: String] = [:]

    /// Fetches the canonical schemaVersion 4 text-template artifact JSON from
    /// `/text-templates/{category}/{id}/revisions/{rev}` (fallback `/text-templates/{category}/{id}`),
    /// persisted to disk for offline reuse.
    static func fetchTextTemplateSpec(category: String, id: String, revisionId: String?) async -> String? {
        let revTag = (revisionId?.isEmpty == false && revisionId != "live-v1") ? revisionId! : "latest"
        let key = "\(category):\(id):\(revTag)"
        if let hit = specCacheLock.withLock({ templateSpecCache[key] }) { return hit }
        let diskFile = templateSpecDir?.appendingPathComponent("\(safePathToken(category))_\(safePathToken(id))_\(safePathToken(revTag)).json")
        if let diskFile, let data = try? Data(contentsOf: diskFile), let jsonStr = String(data: data, encoding: .utf8),
           TextTemplateMeta.parse(rawJson: jsonStr) != nil {
            specCacheLock.withLock { templateSpecCache[key] = jsonStr }
            return jsonStr
        }
        let encCat = safePathToken(category)
        let encId = safePathToken(id)
        let candidates: [(url: String, isPinned: Bool)] = {
            var list: [(String, Bool)] = []
            if let rev = revisionId, !rev.isEmpty, rev != "live-v1" {
                list.append(("\(baseUrl)/text-templates/\(encCat)/\(encId)/revisions/\(safePathToken(rev))", true))
            }
            list.append(("\(baseUrl)/text-templates/\(encCat)/\(encId)", false))
            return list
        }()

        for (urlStr, isPinned) in candidates {
            guard let url = URL(string: urlStr) else { continue }
            var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
            req.setValue("application/json", forHTTPHeaderField: "Accept")
            req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
            req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
            guard let (data, resp) = try? await URLSession.shared.data(for: req),
                  let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let jsonStr = String(data: data, encoding: .utf8),
                  TextTemplateMeta.parse(rawJson: jsonStr) != nil else { continue }
            // Never cache an unpinned fallback under a pinned revision key.
            let storeTag = isPinned ? revTag : "latest"
            let storeKey = "\(category):\(id):\(storeTag)"
            specCacheLock.withLock { templateSpecCache[storeKey] = jsonStr }
            if let storeFile = templateSpecDir?.appendingPathComponent("\(safePathToken(category))_\(safePathToken(id))_\(safePathToken(storeTag)).json") {
                try? data.write(to: storeFile, options: .atomic)
            }
            return jsonStr
        }
        return nil
    }

    private static var captionSpecCache: [String: String] = [:]

    private static var captionSpecDir: URL? {
        guard let dir = cacheDir?.appendingPathComponent("caption_specs", isDirectory: true) else { return nil }
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static func captionSpecFile(id: String, revisionId: String) -> URL? {
        let safe = "\(id)_\(revisionId)".replacingOccurrences(of: "[^a-zA-Z0-9._-]", with: "_", options: .regularExpression)
        return captionSpecDir?.appendingPathComponent("\(safe).json")
    }

    /// Fetches live Studio caption styles from `/api/v1/captions` with schema validation
    /// and offline disk caching. Scales automatically as new styles are published.
    static func fetchCaptionStyles() async -> [CatalogItem]? {
        guard let url = URL(string: "\(baseUrl)/captions") else { return nil }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return nil }
            let items: [CatalogItem] = arr.compactMap { obj in
                guard let id = (obj["id"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else { return nil }
                if let published = obj["published"] as? Bool, !published { return nil }
                let name = (obj["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? id
                guard !name.isEmpty else { return nil }
                let thumb = obj["thumbnail"] as? String
                let rev = (obj["revisionId"] as? String)
                    ?? (obj["latestRevision"] as? String)
                    ?? ((obj["revision"] as? [String: Any])?["id"] as? String)
                    ?? "live-v1"
                let hash = (obj["contentHash"] as? String) ?? "api:\(id)"
                let tags = ((obj["tags"] as? [String]) ?? []).map { $0.lowercased() }
                let font = (obj["fontFamily"] as? String)?.replacingOccurrences(of: " Variable", with: "")
                return CatalogItem(
                    id: id, kind: .captionStyle, category: "Studio",
                    title: name, revisionId: rev, contentHash: hash,
                    colorSeedHex: 0x1E293B, isBuiltIn: false, isFromApi: true,
                    thumbnailUrl: thumb, renderer: font, tags: tags
                )
            }
            if !items.isEmpty { saveCache(kind: .captionStyle, items: items) }
            return items
        } catch {
            return nil
        }
    }

    /// Fetches full caption style definition JSON with memory + atomic disk cache (`caption_specs/`).
    static func fetchCaptionStyleSpec(id: String, revisionId: String?) async -> String? {
        let rev = (revisionId?.isEmpty == false) ? revisionId! : "latest"
        let key = "\(id):\(rev)"
        if let hit = specCacheLock.withLock({ captionSpecCache[key] }) { return hit }
        if let disk = captionSpecFile(id: id, revisionId: rev),
           let cached = try? String(contentsOf: disk, encoding: .utf8), !cached.isEmpty {
            specCacheLock.withLock { captionSpecCache[key] = cached }
            return cached
        }
        guard rev != "live-v1", rev != "latest",
              let url = URL(string: "\(baseUrl)/captions/\(id)/revisions/\(rev)") else { return nil }
        var req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 8.0)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              let jsonStr = String(data: data, encoding: .utf8), !jsonStr.isEmpty else { return nil }
        specCacheLock.withLock { captionSpecCache[key] = jsonStr }
        if let disk = captionSpecFile(id: id, revisionId: rev) {
            try? jsonStr.write(to: disk, atomically: true, encoding: .utf8)
        }
        return jsonStr
    }

    static func loadTextCache(isTemplate: Bool, category: String) -> [CatalogItem] {
        guard let url = textCacheFile(isTemplate: isTemplate, category: category),
              let data = try? Data(contentsOf: url),
              let items = try? JSONDecoder().decode([CatalogItem].self, from: data) else {
            return []
        }
        return items
    }

    private static func saveTextCache(isTemplate: Bool, category: String, items: [CatalogItem]) {
        guard let url = textCacheFile(isTemplate: isTemplate, category: category),
              let data = try? JSONEncoder().encode(items) else { return }
        try? data.write(to: url, options: .atomic)
    }

    private static func textCacheFile(isTemplate: Bool, category: String) -> URL? {
        let prefix = isTemplate ? "text_templates" : "text_effects"
        return cacheDir?.appendingPathComponent("\(prefix)_\(category).json")
    }

    private static func colorForTextCategory(_ cat: String) -> UInt32 {
        switch cat.lowercased() {
        case "neon": return 0x0E7490
        case "glitch": return 0x6D28D9
        case "retro": return 0xB45309
        case "gradient": return 0xBE185D
        case "cinematic", "title-card": return 0x1E3A5F
        case "lower-third", "news": return 0x254E70
        case "cta", "social": return 0x9F1239
        case "metallic": return 0x78350F
        default: return 0x334155
        }
    }

    static func supportsLiveApi(kind: CatalogKind) -> Bool {
        endpoint(for: kind) != nil
    }

    static func clearDiskCache() {
        guard let dir = cacheDir,
              let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else { return }
        for f in files { try? FileManager.default.removeItem(at: f) }
    }

    private static func saveCache(kind: CatalogKind, items: [CatalogItem]) {
        guard let url = cacheFile(kind: kind),
              let data = try? JSONEncoder().encode(items) else { return }
        try? data.write(to: url, options: .atomic)
    }

    private static func cacheFile(kind: CatalogKind) -> URL? {
        let slug = kind.rawValue.lowercased().replacingOccurrences(of: " ", with: "_").replacingOccurrences(of: "&", with: "and")
        return cacheDir?.appendingPathComponent("\(slug).json")
    }

    static func parse(kind: CatalogKind, data: Data) -> [CatalogItem] {
        guard let parsed = try? JSONSerialization.jsonObject(with: data) else { return [] }
        let topArray = parsed as? [[String: Any]]
        let json = parsed as? [String: Any]
        switch kind {
        case .filter:
            let arr = topArray ?? (json?["filters"] as? [[String: Any]]) ?? []
            return arr.compactMap { obj in
                guard let id = obj["id"] as? String, let name = obj["name"] as? String else { return nil }
                let cat = (obj["category"] as? String) ?? "Cinema"
                let rawParams = (obj["gradingParams"] as? [String: Any]) ?? [:]
                let params = rawParams.compactMapValues { ($0 as? NSNumber)?.doubleValue }
                let hex = colorForFilter(cat: cat, params: params)
                return CatalogItem(
                    id: id, kind: .filter, category: cat.capitalized, title: name,
                    revisionId: (obj["revisionId"] as? String) ?? "live-v1",
                    contentHash: "api:\(id)",
                    colorSeedHex: hex, isBuiltIn: false, isFromApi: true, params: params
                )
            }
        case .transition:
            let arr = topArray ?? (json?["transitions"] as? [[String: Any]]) ?? []
            return arr.compactMap { obj in
                guard let id = obj["id"] as? String, let name = obj["name"] as? String else { return nil }
                let cat = ((obj["category"] as? String) ?? "Motion").replacingOccurrences(of: "-", with: " ").capitalized
                let dur = (obj["duration"] as? NSNumber)?.doubleValue ?? 0.5
                let renderer = obj["renderer"] as? String
                let easing = obj["easing"] as? String
                return CatalogItem(
                    id: id, kind: .transition, category: cat, title: name,
                    revisionId: (obj["revisionId"] as? String) ?? "live-v1",
                    contentHash: "api:\(id)",
                    colorSeedHex: 0x3B5B9A, isBuiltIn: false, isFromApi: true,
                    durationSec: dur, renderer: renderer, easing: easing
                )
            }
        case .videoEffect:
            let arr = topArray ?? (json?["video-effects"] as? [[String: Any]]) ?? []
            return arr.compactMap { obj in
                guard let id = obj["id"] as? String, let name = obj["name"] as? String else { return nil }
                let cat = (obj["category"] as? String) ?? "Stylize"
                let renderer = obj["renderer"] as? String
                let rawParams = (obj["params"] as? [String: Any]) ?? [:]
                let params = rawParams.compactMapValues { ($0 as? NSNumber)?.doubleValue }
                let hex = colorForEffect(cat: cat, renderer: renderer)
                return CatalogItem(
                    id: id, kind: .videoEffect, category: cat.capitalized, title: name,
                    revisionId: (obj["revisionId"] as? String) ?? "live-v1",
                    contentHash: "api:\(id)",
                    colorSeedHex: hex, isBuiltIn: false, isFromApi: true,
                    renderer: renderer, params: params
                )
            }
        case .bodyEffect:
            let arr = topArray ?? (json?["body-effects"] as? [[String: Any]]) ?? []
            return arr.compactMap { obj in
                guard let id = obj["id"] as? String, let name = obj["name"] as? String else { return nil }
                let cat = (obj["category"] as? String) ?? "Glow"
                let renderer = obj["renderer"] as? String
                let rawParams = (obj["params"] as? [String: Any]) ?? [:]
                let params = rawParams.compactMapValues { ($0 as? NSNumber)?.doubleValue }
                return CatalogItem(
                    id: id, kind: .bodyEffect, category: cat.capitalized, title: name,
                    revisionId: (obj["revisionId"] as? String) ?? "live-v1",
                    contentHash: "api:\(id)",
                    colorSeedHex: 0x0E7490, isBuiltIn: false, isFromApi: true,
                    renderer: renderer, params: params
                )
            }
        case .sticker:
            let arr = topArray ?? (json?["stickers"] as? [[String: Any]]) ?? []
            return arr.compactMap { obj in
                guard let id = obj["id"] as? String, let name = obj["name"] as? String else { return nil }
                let cat = (obj["category"] as? String) ?? "General"
                let tags = (obj["tags"] as? [String]) ?? []
                let animated = (obj["animated"] as? Bool) ?? false
                let thumb = obj["thumbnailUrl"] as? String
                let rev = (obj["revisionId"] as? String) ?? "v1"
                let hash = (obj["contentHash"] as? String) ?? "api:\(id)"
                return CatalogItem(
                    id: id, kind: .sticker, category: cat.capitalized, title: name,
                    revisionId: String(rev.prefix(12)), contentHash: hash,
                    colorSeedHex: 0x3A4556, isBuiltIn: false, isFromApi: true,
                    thumbnailUrl: thumb, renderer: animated ? "Lottie" : "PNG",
                    tags: tags, animated: animated
                )
            }
        default:
            return []
        }
    }

    private static func colorForFilter(cat: String, params: [String: Double]) -> UInt32 {
        if (params["sepia"] ?? 0) > 0.2 { return 0x6B4E2E }
        if (params["temperature"] ?? 0) > 0.1 { return 0x8B4A1E }
        if (params["temperature"] ?? 0) < -0.1 { return 0x1E3A5F }
        if cat.lowercased() == "mono" { return 0x374151 }
        return 0x2A4E6E
    }

    private static func colorForEffect(cat: String, renderer: String?) -> UInt32 {
        switch (renderer ?? cat).lowercased() {
        case let s where s.contains("grain"): return 0x4B4237
        case let s where s.contains("glow") || s.contains("light"): return 0x6A4E23
        case let s where s.contains("glitch") || s.contains("rgb"): return 0x4C3691
        case let s where s.contains("vignette"): return 0x252B36
        case let s where s.contains("pixel"): return 0x2B5F6E
        default: return 0x2B6F84
        }
    }
}

final class CatalogRepository {
    private var cachedIds: Set<String> = []
    private var remoteItemsByKind: [CatalogKind: [CatalogItem]] = [:]

    func isCached(_ id: String) -> Bool { cachedIds.contains(id) }
    var cachedCount: Int { cachedIds.count }
    func clearCache() -> Int {
        let count = cachedIds.count
        cachedIds.removeAll()
        remoteItemsByKind.removeAll()
        RemoteCatalogClient.clearDiskCache()
        return count
    }
    func markCached(_ item: CatalogItem) { cachedIds.insert(item.id) }

    func mergeRemote(_ kind: CatalogKind, items: [CatalogItem]) {
        remoteItemsByKind[kind] = items
        if kind == .transition {
            RemoteCatalogClient.loadDownloadedTransitions().forEach { cachedIds.insert($0.id) }
        } else {
            items.forEach { cachedIds.insert($0.id) }
        }
    }

    func hasRemote(_ kind: CatalogKind) -> Bool {
        !(remoteItemsByKind[kind] ?? []).isEmpty
    }

    func hasAttemptedRemote(_ kind: CatalogKind) -> Bool {
        remoteItemsByKind[kind] != nil
    }

    /// Returns true when a clip references a filter/effect/transition missing from both built-in
    /// presets and the loaded/cached remote catalog (e.g. after v1 items are unpublished or an empty
    /// catalog response clears stale items). Ignores `"None"`, empty values, and custom `.cube` LUT paths.
    func isAppliedPresetUnavailable(kind: CatalogKind, nameOrId: String?) -> Bool {
        guard let raw = nameOrId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty, raw != "None" else {
            return false
        }
        if kind == .filter && (raw.hasPrefix("/") || raw.lowercased().hasSuffix(".cube")) {
            return false
        }
        if Self.allCatalogItems.contains(where: { $0.kind == kind && $0.isBuiltIn && ($0.title == raw || $0.id == raw) }) {
            return false
        }
        let remote = remoteItemsByKind[kind] ?? RemoteCatalogClient.loadCache(kind: kind)
        if remote.contains(where: { $0.title == raw || $0.id == raw }) {
            return false
        }
        return hasAttemptedRemote(kind) || !remote.isEmpty
    }

    func unavailableAppliedItems(for project: Project) -> [String] {
        var seen = Set<String>()
        var out: [String] = []
        for clip in project.clips {
            if isAppliedPresetUnavailable(kind: .filter, nameOrId: clip.filterPreset) {
                let label = "Filter: \(clip.filterPreset)"
                if seen.insert(label).inserted { out.append(label) }
            }
            if isAppliedPresetUnavailable(kind: .videoEffect, nameOrId: clip.effectKind) {
                let label = "Effect: \(clip.effectKind)"
                if seen.insert(label).inserted { out.append(label) }
            }
            if let bfx = clip.bodyEffectKind, !bfx.isEmpty, isAppliedPresetUnavailable(kind: .bodyEffect, nameOrId: bfx) {
                let label = "Body FX: \(bfx)"
                if seen.insert(label).inserted { out.append(label) }
            }
            if let tr = clip.transitionAfter, isAppliedPresetUnavailable(kind: .transition, nameOrId: tr) {
                let label = "Transition: \(tr)"
                if seen.insert(label).inserted { out.append(label) }
            }
            if let tplId = clip.textTemplateId, !tplId.isEmpty,
               (clip.textTemplateSpecJson?.isEmpty ?? true),
               isAppliedPresetUnavailable(kind: .textTemplate, nameOrId: tplId) {
                let label = "Template: \(tplId)"
                if seen.insert(label).inserted { out.append(label) }
            }
            if clip.kind == .caption,
               (clip.captionStyleJson?.isEmpty ?? true),
               let style = clip.textEffectStyle, !style.isEmpty, style != "none",
               isAppliedPresetUnavailable(kind: .captionStyle, nameOrId: style) {
                let label = "Caption: \(style)"
                if seen.insert(label).inserted { out.append(label) }
            }
            let animKind: CatalogKind = (clip.kind == .text || clip.kind == .caption) ? .textAnimation : .mediaAnimation
            for animId in [clip.animInId, clip.animOutId, clip.animLoopId].compactMap({ $0 }) {
                if !animId.isEmpty && animId != "none" && isAppliedPresetUnavailable(kind: animKind, nameOrId: animId) {
                    let label = "Animation: \(animId)"
                    if seen.insert(label).inserted { out.append(label) }
                }
            }
        }
        return out
    }

    /// Returns all unique API-sourced items currently loaded in memory or disk cache (zero static dummy items).
    func allCachedApiItems() -> [CatalogItem] {
        var out: [CatalogItem] = []
        var seen = Set<String>()
        for kind in CatalogKind.allCases {
            let items = remoteItemsByKind[kind] ?? RemoteCatalogClient.loadCache(kind: kind)
            for item in items where item.isFromApi && seen.insert(item.id).inserted {
                out.append(item)
            }
        }
        return out
    }

    func resolveParams(kind: CatalogKind, nameOrId: String) -> [String: Double]? {
        guard !nameOrId.isEmpty, nameOrId != "None" else { return nil }
        let remote = remoteItemsByKind[kind] ?? RemoteCatalogClient.loadCache(kind: kind)
        let match = remote.first(where: { $0.title == nameOrId || $0.id == nameOrId })
            ?? Self.allCatalogItems.first(where: { $0.kind == kind && ($0.title == nameOrId || $0.id == nameOrId) })
        guard let params = match?.params, !params.isEmpty else { return nil }
        return params
    }

    func fetch(_ kind: CatalogKind, isOnline: Bool, includeBuiltIn: Bool = true) -> CatalogFetchResult {
        if kind == .transition {
            let localPack: [CatalogItem] = [
                // Slide all sides
                CatalogItem(id: "slide-left", kind: .transition, category: "Slide", title: "Slide Left", revisionId: "local-v1", contentHash: "local:slide-left", colorSeedHex: 0x2563EB, isBuiltIn: true, durationSec: 0.6, renderer: "slide-left", easing: "ease-in-out"),
                CatalogItem(id: "slide-right", kind: .transition, category: "Slide", title: "Slide Right", revisionId: "local-v1", contentHash: "local:slide-right", colorSeedHex: 0x2563EB, isBuiltIn: true, durationSec: 0.6, renderer: "slide-right", easing: "ease-in-out"),
                CatalogItem(id: "slide-up", kind: .transition, category: "Slide", title: "Slide Up", revisionId: "local-v1", contentHash: "local:slide-up", colorSeedHex: 0x2563EB, isBuiltIn: true, durationSec: 0.6, renderer: "slide-up", easing: "ease-in-out"),
                CatalogItem(id: "slide-down", kind: .transition, category: "Slide", title: "Slide Down", revisionId: "local-v1", contentHash: "local:slide-down", colorSeedHex: 0x2563EB, isBuiltIn: true, durationSec: 0.6, renderer: "slide-down", easing: "ease-in-out"),
                // Fade & Wipe all sides
                CatalogItem(id: "wipe-left", kind: .transition, category: "Wipe", title: "Wipe Left", revisionId: "local-v1", contentHash: "local:wipe-left", colorSeedHex: 0x0E7490, isBuiltIn: true, durationSec: 0.6, renderer: "wipe-left", easing: "ease-in-out"),
                CatalogItem(id: "wipe-right", kind: .transition, category: "Wipe", title: "Wipe Right", revisionId: "local-v1", contentHash: "local:wipe-right", colorSeedHex: 0x0E7490, isBuiltIn: true, durationSec: 0.6, renderer: "wipe-right", easing: "ease-in-out"),
                CatalogItem(id: "wipe-up", kind: .transition, category: "Wipe", title: "Wipe Up", revisionId: "local-v1", contentHash: "local:wipe-up", colorSeedHex: 0x0E7490, isBuiltIn: true, durationSec: 0.6, renderer: "wipe-up", easing: "ease-in-out"),
                CatalogItem(id: "wipe-down", kind: .transition, category: "Wipe", title: "Wipe Down", revisionId: "local-v1", contentHash: "local:wipe-down", colorSeedHex: 0x0E7490, isBuiltIn: true, durationSec: 0.6, renderer: "wipe-down", easing: "ease-in-out"),
                CatalogItem(id: "wipe-diagonal", kind: .transition, category: "Wipe", title: "Wipe Diagonal", revisionId: "local-v1", contentHash: "local:wipe-diagonal", colorSeedHex: 0x0E7490, isBuiltIn: true, durationSec: 0.6, renderer: "wipe-diagonal", easing: "ease-in-out"),
                CatalogItem(id: "dip-to-black", kind: .transition, category: "Fade", title: "Fade Black", revisionId: "local-v1", contentHash: "local:dip-to-black", colorSeedHex: 0x334155, isBuiltIn: true, durationSec: 0.7, renderer: "dip-to-black", easing: "ease-in-out"),
                CatalogItem(id: "dip-to-white", kind: .transition, category: "Fade", title: "Fade White", revisionId: "local-v1", contentHash: "local:dip-to-white", colorSeedHex: 0x475569, isBuiltIn: true, durationSec: 0.7, renderer: "dip-to-white", easing: "ease-in-out"),
                CatalogItem(id: "blur-fade", kind: .transition, category: "Fade", title: "Blur Fade", revisionId: "local-v1", contentHash: "local:blur-fade", colorSeedHex: 0x3B5B9A, isBuiltIn: true, durationSec: 0.6, renderer: "blur-fade", easing: "ease-in-out"),
                // Broken / stylized
                CatalogItem(id: "glitch", kind: .transition, category: "Broken", title: "Glitch", revisionId: "local-v1", contentHash: "local:glitch", colorSeedHex: 0x7C3AED, isBuiltIn: true, durationSec: 0.45, renderer: "glitch", easing: "linear"),
                CatalogItem(id: "rgb-split", kind: .transition, category: "Broken", title: "RGB Split", revisionId: "local-v1", contentHash: "local:rgb-split", colorSeedHex: 0x9333EA, isBuiltIn: true, durationSec: 0.5, renderer: "rgb-split", easing: "ease-in-out"),
                CatalogItem(id: "film-burn", kind: .transition, category: "Broken", title: "Film Burn", revisionId: "local-v1", contentHash: "local:film-burn", colorSeedHex: 0xB45309, isBuiltIn: true, durationSec: 0.6, renderer: "film-burn", easing: "ease-in-out"),
                CatalogItem(id: "light-leak", kind: .transition, category: "Broken", title: "Light Leak", revisionId: "local-v1", contentHash: "local:light-leak", colorSeedHex: 0xD97706, isBuiltIn: true, durationSec: 0.6, renderer: "light-leak", easing: "ease-in-out"),
                CatalogItem(id: "whip-pan", kind: .transition, category: "Broken", title: "Whip Pan", revisionId: "local-v1", contentHash: "local:whip-pan", colorSeedHex: 0x0F766E, isBuiltIn: true, durationSec: 0.35, renderer: "whip-pan", easing: "ease-out"),
                CatalogItem(id: "zoom-blur", kind: .transition, category: "Broken", title: "Zoom Blur", revisionId: "local-v1", contentHash: "local:zoom-blur", colorSeedHex: 0x4F46E5, isBuiltIn: true, durationSec: 0.5, renderer: "zoom-blur", easing: "ease-in-out"),
                CatalogItem(id: "circle-wipe", kind: .transition, category: "Shape", title: "Circle Wipe", revisionId: "local-v1", contentHash: "local:circle-wipe", colorSeedHex: 0x0284C7, isBuiltIn: true, durationSec: 0.6, renderer: "circle-wipe", easing: "ease-in-out"),
                CatalogItem(id: "diamond-wipe", kind: .transition, category: "Shape", title: "Diamond Wipe", revisionId: "local-v1", contentHash: "local:diamond-wipe", colorSeedHex: 0x0284C7, isBuiltIn: true, durationSec: 0.6, renderer: "diamond-wipe", easing: "ease-in-out"),
                CatalogItem(id: "wipe-clockwise", kind: .transition, category: "Shape", title: "Clock Wipe", revisionId: "local-v1", contentHash: "local:wipe-clockwise", colorSeedHex: 0x0284C7, isBuiltIn: true, durationSec: 0.6, renderer: "wipe-clockwise", easing: "ease-in-out"),
                CatalogItem(id: "zoom-in", kind: .transition, category: "Zoom", title: "Zoom In", revisionId: "local-v1", contentHash: "local:zoom-in", colorSeedHex: 0x4338CA, isBuiltIn: true, durationSec: 0.5, renderer: "zoom-in", easing: "ease-in-out"),
                CatalogItem(id: "zoom-out", kind: .transition, category: "Zoom", title: "Zoom Out", revisionId: "local-v1", contentHash: "local:zoom-out", colorSeedHex: 0x4338CA, isBuiltIn: true, durationSec: 0.5, renderer: "zoom-out", easing: "ease-in-out")
            ]
            let localIds = Set(localPack.map { $0.id })
            let downloaded = RemoteCatalogClient.loadDownloadedTransitions()
            downloaded.forEach { cachedIds.insert($0.id) }
            if isOnline {
                let inMemory = remoteItemsByKind[kind]
                let remote = inMemory ?? RemoteCatalogClient.loadCache(kind: kind)
                let isLive = inMemory != nil && !remote.isEmpty
                let merged = localPack + remote.filter { !localIds.contains($0.id) }
                return CatalogFetchResult(
                    items: merged,
                    isFromOfflineCache: false,
                    isLiveApi: isLive,
                    hasCachedRemote: !merged.isEmpty
                )
            } else {
                let offline = localPack + downloaded.filter { !localIds.contains($0.id) }
                return CatalogFetchResult(
                    items: offline,
                    isFromOfflineCache: true,
                    isLiveApi: false,
                    hasCachedRemote: !offline.isEmpty,
                    message: "Offline — showing \(offline.count) available transitions."
                )
            }
        }
        let builtIn = includeBuiltIn ? Self.allCatalogItems.filter { $0.kind == kind } : []
        let inMemory = remoteItemsByKind[kind]
        let remote = inMemory ?? RemoteCatalogClient.loadCache(kind: kind)
        let mergedIds = Set(remote.map { $0.id })
        let merged = includeBuiltIn ? (remote + builtIn.filter { !mergedIds.contains($0.id) }) : remote.filter { $0.isFromApi }
        let isLive = inMemory != nil && isOnline && !remote.isEmpty
        let hasCachedRemote = !remote.isEmpty

        if isOnline {
            builtIn.filter { $0.isBuiltIn }.forEach { cachedIds.insert($0.id) }
            return CatalogFetchResult(
                items: merged,
                isFromOfflineCache: false,
                isLiveApi: isLive,
                hasCachedRemote: hasCachedRemote
            )
        } else {
            let available = merged.filter { $0.isBuiltIn || cachedIds.contains($0.id) || $0.isFromApi }
            return CatalogFetchResult(
                items: available,
                isFromOfflineCache: true,
                isLiveApi: false,
                hasCachedRemote: hasCachedRemote,
                message: includeBuiltIn
                    ? "Offline — showing built-in and cached \(kind.rawValue.lowercased())."
                    : "Offline — showing saved \(kind.rawValue.lowercased())."
            )
        }
    }

    static let allCatalogItems: [CatalogItem] = [
        CatalogItem(id: "tx-plain", kind: .textEffect, category: "Basic", title: "Plain Clean", revisionId: "rev-1", contentHash: "sha256:tx01", colorSeedHex: 0x5C3D1E, isBuiltIn: true),
        CatalogItem(id: "tx-neon", kind: .textEffect, category: "Glow", title: "Neon Cyan Glow", revisionId: "rev-3", contentHash: "sha256:tx02", colorSeedHex: 0x2B6F84),
        CatalogItem(id: "cap-box", kind: .captionStyle, category: "Social", title: "High-Contrast Box", revisionId: "rev-1", contentHash: "sha256:cp01", colorSeedHex: 0x4B2E4D, isBuiltIn: true),
        CatalogItem(id: "cap-karaoke", kind: .captionStyle, category: "Dynamic", title: "Pop Highlight", revisionId: "rev-5", contentHash: "sha256:cp02", colorSeedHex: 0x6B3570),
        CatalogItem(id: "ta-pop", kind: .textAnimation, category: "In", title: "Pop Bounce", revisionId: "rev-1", contentHash: "sha256:ta01", colorSeedHex: 0x3B65B0, isBuiltIn: true),
        CatalogItem(id: "ma-zoom", kind: .mediaAnimation, category: "In", title: "Smooth Zoom In", revisionId: "rev-1", contentHash: "sha256:ma01", colorSeedHex: 0x2E6E65, isBuiltIn: true),
        CatalogItem(id: "st-star", kind: .sticker, category: "Shapes", title: "Sparkle Burst", revisionId: "rev-1", contentHash: "sha256:st01", colorSeedHex: 0x7A5B2E, isBuiltIn: true),
        CatalogItem(id: "st-sub", kind: .sticker, category: "Social", title: "Subscribe Pill", revisionId: "rev-3", contentHash: "sha256:st02", colorSeedHex: 0x8C3636),
        CatalogItem(id: "flt-none", kind: .filter, category: "Core", title: "None", revisionId: "rev-1", contentHash: "sha256:fl00", colorSeedHex: 0x27313B, isBuiltIn: true),
        CatalogItem(id: "flt-cin", kind: .filter, category: "Cinema", title: "Cinematic", revisionId: "rev-2", contentHash: "sha256:fl01", colorSeedHex: 0x1E3A5F, isBuiltIn: true, params: ["contrast": 1.12, "saturation": 0.88, "temperature": -0.08, "vignette": 0.35]),
        CatalogItem(id: "flt-warm", kind: .filter, category: "Film", title: "Warm", revisionId: "rev-1", contentHash: "sha256:fl02", colorSeedHex: 0x92400E, isBuiltIn: true, params: ["temperature": 0.28, "saturation": 1.08, "sepia": 0.14]),
        CatalogItem(id: "flt-cool", kind: .filter, category: "Mood", title: "Cool", revisionId: "rev-1", contentHash: "sha256:fl03", colorSeedHex: 0x0C4A6E, isBuiltIn: true, params: ["temperature": -0.28, "saturation": 0.94]),
        CatalogItem(id: "flt-bw", kind: .filter, category: "Mono", title: "B&W", revisionId: "rev-1", contentHash: "sha256:fl04", colorSeedHex: 0x374151, isBuiltIn: true, params: ["grayscale": 1.0, "contrast": 1.1]),
        CatalogItem(id: "fx-none", kind: .videoEffect, category: "Core", title: "None", revisionId: "rev-1", contentHash: "sha256:fx00", colorSeedHex: 0x27313B, isBuiltIn: true),
        CatalogItem(id: "fx-blur", kind: .videoEffect, category: "Lens", title: "Blur", revisionId: "rev-1", contentHash: "sha256:fx01", colorSeedHex: 0x35414E, isBuiltIn: true, params: ["blur_strength": 1.0, "blur_radius": 10.0]),
        CatalogItem(id: "fx-glow", kind: .videoEffect, category: "Light", title: "Glow", revisionId: "rev-2", contentHash: "sha256:fx02", colorSeedHex: 0x4C3691, isBuiltIn: true, params: ["glowIntensity": 0.55]),
        CatalogItem(id: "fx-grain", kind: .videoEffect, category: "Retro", title: "Grain", revisionId: "rev-1", contentHash: "sha256:fx03", colorSeedHex: 0x4B4237, isBuiltIn: true, params: ["grain_intensity": 0.22])
        // Transitions are loaded strictly from the API and persisted locally when downloaded.
    ]
}
