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
    case transition = "Transitions"
    case audio = "Audio Library"
    case stockClip = "Stock Clips"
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

/// Real Clypra Cloudflare Worker API client (`https://clypra-worker-api.abdulkabirmusa.com/api/v1`)
/// matching desktop `filtersApi.ts`, `transitionsApi.ts`, `stickersApi.ts`, and `videoEffectsApi.ts`.
/// Persists last successful payload per kind into `Documents/catalog_cache/` for instant offline fallback.
enum RemoteCatalogClient {
    static let baseUrl = "https://clypra-worker-api.abdulkabirmusa.com/api/v1"

    private static var cacheDir: URL? {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return nil }
        let dir = docs.appendingPathComponent("catalog_cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    static func endpoint(for kind: CatalogKind) -> String? {
        switch kind {
        case .filter: return "\(baseUrl)/filters/manifest"
        case .transition: return "\(baseUrl)/transitions/manifest"
        case .sticker: return "\(baseUrl)/stickers"
        case .videoEffect: return "\(baseUrl)/video-effects/manifest"
        default: return nil
        }
    }

    static func fetchRemote(kind: CatalogKind) async -> [CatalogItem]? {
        guard let urlStr = endpoint(for: kind), let url = URL(string: urlStr) else { return nil }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("clypra-mobile-v1", forHTTPHeaderField: "X-Clypra-Client")
        req.setValue("ClypraMobile/0.1 (iOS)", forHTTPHeaderField: "User-Agent")

        let start = Date()
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard let http = resp as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                ClypraEngineHost.devLog(category: "catalog", level: "warn", msg: "api_http_error", fieldsJson: "{\"kind\":\"\(kind.rawValue)\"}")
                return nil
            }
            let parsed = parse(kind: kind, data: data)
            if !parsed.isEmpty {
                saveCache(kind: kind, items: parsed)
                let ms = Date().timeIntervalSince(start) * 1000.0
                ClypraEngineHost.devLog(
                    category: "catalog",
                    msg: "api_fetched",
                    fieldsJson: String(format: "{\"kind\":\"%@\",\"count\":%d,\"ms\":%.1f}", kind.rawValue, parsed.count, ms)
                )
                return parsed
            }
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

    static func loadCache(kind: CatalogKind) -> [CatalogItem] {
        guard let url = cacheFile(kind: kind),
              let data = try? Data(contentsOf: url),
              let items = try? JSONDecoder().decode([CatalogItem].self, from: data) else {
            return []
        }
        return items
    }

    static let textEffectCategories: [(id: String, label: String)] = [
        ("cinematic", "Cinematic"), ("neon", "Neon"), ("outline", "Outline"),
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
                return CatalogItem(
                    id: id, kind: kind, category: cat.replacingOccurrences(of: "-", with: " ").capitalized,
                    title: name, revisionId: String(rev.prefix(12)), contentHash: hash,
                    colorSeedHex: hex, isBuiltIn: false, isFromApi: true,
                    thumbnailUrl: thumb, renderer: obj["fontFamily"] as? String, tags: tags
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

    private static func parse(kind: CatalogKind, data: Data) -> [CatalogItem] {
        guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [] }
        switch kind {
        case .filter:
            let arr = (json["filters"] as? [[String: Any]]) ?? []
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
            let arr = (json["transitions"] as? [[String: Any]]) ?? []
            return arr.compactMap { obj in
                guard let id = obj["id"] as? String, let name = obj["name"] as? String else { return nil }
                let cat = (obj["category"] as? String) ?? "Motion"
                let dur = (obj["duration"] as? NSNumber)?.doubleValue ?? 0.5
                let renderer = obj["renderer"] as? String
                let easing = obj["easing"] as? String
                return CatalogItem(
                    id: id, kind: .transition, category: cat.capitalized, title: name,
                    revisionId: (obj["revisionId"] as? String) ?? "live-v1",
                    contentHash: "api:\(id)",
                    colorSeedHex: 0x3B5B9A, isBuiltIn: false, isFromApi: true,
                    durationSec: dur, renderer: renderer, easing: easing
                )
            }
        case .videoEffect:
            let arr = (json["video-effects"] as? [[String: Any]]) ?? []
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
        case .sticker:
            let arr = (json["stickers"] as? [[String: Any]]) ?? []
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
        items.forEach { cachedIds.insert($0.id) }
    }

    func hasRemote(_ kind: CatalogKind) -> Bool {
        !(remoteItemsByKind[kind] ?? []).isEmpty
    }

    func resolveParams(kind: CatalogKind, nameOrId: String) -> [String: Double]? {
        guard !nameOrId.isEmpty, nameOrId != "None" else { return nil }
        let remote = remoteItemsByKind[kind] ?? RemoteCatalogClient.loadCache(kind: kind)
        let match = remote.first(where: { $0.title == nameOrId || $0.id == nameOrId })
            ?? Self.allCatalogItems.first(where: { $0.kind == kind && ($0.title == nameOrId || $0.id == nameOrId) })
        guard let params = match?.params, !params.isEmpty else { return nil }
        return params
    }

    func fetch(_ kind: CatalogKind, isOnline: Bool) -> CatalogFetchResult {
        let builtIn = Self.allCatalogItems.filter { $0.kind == kind }
        let inMemory = remoteItemsByKind[kind]
        let remote = inMemory ?? RemoteCatalogClient.loadCache(kind: kind)
        let mergedIds = Set(remote.map { $0.id })
        let merged = remote + builtIn.filter { !mergedIds.contains($0.id) }
        let isLive = !(inMemory ?? []).isEmpty && isOnline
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
                message: "Offline — showing built-in and cached \(kind.rawValue.lowercased())."
            )
        }
    }

    static let allCatalogItems: [CatalogItem] = [
        CatalogItem(id: "tx-plain", kind: .textEffect, category: "Basic", title: "Plain Clean", revisionId: "rev-1", contentHash: "sha256:tx01", colorSeedHex: 0x5C3D1E, isBuiltIn: true),
        CatalogItem(id: "tx-neon", kind: .textEffect, category: "Glow", title: "Neon Cyan Glow", revisionId: "rev-3", contentHash: "sha256:tx02", colorSeedHex: 0x2B6F84),
        CatalogItem(id: "tt-lower", kind: .textTemplate, category: "Broadcast", title: "Lower Third Bar", revisionId: "rev-4", contentHash: "sha256:tt01", colorSeedHex: 0x354A6E, isBuiltIn: true),
        CatalogItem(id: "tt-title", kind: .textTemplate, category: "Opener", title: "Bold Launch Title", revisionId: "rev-2", contentHash: "sha256:tt02", colorSeedHex: 0x5C3D1E),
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
        CatalogItem(id: "fx-grain", kind: .videoEffect, category: "Retro", title: "Grain", revisionId: "rev-1", contentHash: "sha256:fx03", colorSeedHex: 0x4B4237, isBuiltIn: true, params: ["grain_intensity": 0.22]),
        CatalogItem(id: "tr-fade", kind: .transition, category: "Basic", title: "Fade", revisionId: "rev-1", contentHash: "sha256:tr01", colorSeedHex: 0x28477F, isBuiltIn: true, durationSec: 0.5, easing: "ease-in-out"),
        CatalogItem(id: "tr-dissolve", kind: .transition, category: "Basic", title: "Dissolve", revisionId: "rev-1", contentHash: "sha256:tr02", colorSeedHex: 0x3B65B0, isBuiltIn: true, durationSec: 0.6, easing: "ease-in-out"),
        CatalogItem(id: "aud-lofi", kind: .audio, category: "Music", title: "LoFi Warm Beat", revisionId: "rev-1", contentHash: "sha256:au01", colorSeedHex: 0x1F6A59, isBuiltIn: true, durationSec: 45.0),
        CatalogItem(id: "sc-city", kind: .stockClip, category: "Urban", title: "City Skyline Dusk", revisionId: "rev-1", contentHash: "sha256:sc01", colorSeedHex: 0x2E6E65, durationSec: 8.0)
    ]
}
