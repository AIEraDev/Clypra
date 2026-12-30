import Foundation
import Combine

/// Exact port of desktop `src/core/fonts/bundledFontAssets.ts` family list (21 local .woff2 fonts, 0ms offline).
enum BundledTextFonts {
    static let families: [String] = [
        "Bangers", "Anton", "Bebas Neue", "Permanent Marker", "Press Start 2P", "Pacifico",
        "Montserrat", "Poppins", "Oswald", "Playfair Display", "Space Grotesk", "Inter",
        "Geist", "Roboto", "Roboto Condensed", "Outfit", "Open Sans", "Raleway",
        "Nunito", "Dancing Script", "Lato"
    ]
}

/// Reusable saved entry (bookmark or custom user preset in "My Styles").
struct SavedTextLibraryEntry: Identifiable, Equatable, Codable {
    let id: String
    let isTemplate: Bool
    let category: String
    var item: CatalogItem
    var rawJson: String? = nil
    var customFontFamily: String? = nil
    var customColorHex: UInt32? = nil
    var savedAt: Double = Date().timeIntervalSince1970
}

/// Persistent mobile library manager mirroring desktop `favoritesStore` + `privateLibraryStore`:
/// - `saved`: bookmarked effects/templates with pinned `rawJson` (works offline forever)
/// - `recent`: MRU list of recently previewed/applied items (max 20)
/// - `offlineIds`: items whose `rawJson` is cached locally on disk
/// - Cache hygiene: reports `text_fx_cache/` disk size and clears stale PNGs safely
final class TextLibraryStore: ObservableObject {
    static let shared = TextLibraryStore()

    @Published private(set) var saved: [SavedTextLibraryEntry] = []
    @Published private(set) var recent: [SavedTextLibraryEntry] = []
    @Published private(set) var offlineIds: Set<String> = []

    private let fileUrl: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("clypra_text_library.json")
    }()

    private init() {
        load()
    }

    func isSaved(_ id: String) -> Bool {
        saved.contains { $0.id == id }
    }

    func isOffline(_ id: String) -> Bool {
        offlineIds.contains(id) || saved.contains { $0.id == id && !($0.rawJson ?? "").isEmpty }
    }

    func rawJson(for id: String) -> String? {
        saved.first(where: { $0.id == id })?.rawJson
            ?? recent.first(where: { $0.id == id })?.rawJson
    }

    func toggleSaved(item: CatalogItem, isTemplate: Bool, category: String, rawJson: String?, customFont: String? = nil, customColor: UInt32? = nil) {
        if let idx = saved.firstIndex(where: { $0.id == item.id }) {
            saved.remove(at: idx)
        } else {
            let entry = SavedTextLibraryEntry(
                id: item.id,
                isTemplate: isTemplate,
                category: category,
                item: item,
                rawJson: rawJson,
                customFontFamily: customFont,
                customColorHex: customColor
            )
            saved.insert(entry, at: 0)
            if let r = rawJson, !r.isEmpty { offlineIds.insert(item.id) }
        }
        persist()
    }

    func saveCustomPreset(name: String, item: CatalogItem, isTemplate: Bool, category: String, rawJson: String?, fontFamily: String?, colorHex: UInt32?) {
        let id = "custom-\(UUID().uuidString.prefix(8))"
        var customItem = item
        customItem = CatalogItem(
            id: id,
            kind: item.kind,
            category: "My Styles",
            title: name,
            revisionId: item.revisionId,
            contentHash: item.contentHash,
            colorSeedHex: colorHex ?? item.colorSeedHex,
            isBuiltIn: false,
            isFromApi: false,
            thumbnailUrl: item.thumbnailUrl,
            renderer: fontFamily ?? item.renderer,
            tags: item.tags + ["custom", "my styles"]
        )
        let entry = SavedTextLibraryEntry(
            id: id,
            isTemplate: isTemplate,
            category: category,
            item: customItem,
            rawJson: rawJson,
            customFontFamily: fontFamily,
            customColorHex: colorHex
        )
        saved.insert(entry, at: 0)
        if let r = rawJson, !r.isEmpty { offlineIds.insert(id) }
        persist()
    }

    func recordRecent(item: CatalogItem, isTemplate: Bool, category: String, rawJson: String?) {
        recent.removeAll { $0.id == item.id }
        let entry = SavedTextLibraryEntry(
            id: item.id,
            isTemplate: isTemplate,
            category: category,
            item: item,
            rawJson: rawJson
        )
        recent.insert(entry, at: 0)
        if recent.count > 20 { recent = Array(recent.prefix(20)) }
        if let r = rawJson, !r.isEmpty { offlineIds.insert(item.id) }
        persist()
    }

    func markOffline(_ id: String) {
        if offlineIds.insert(id).inserted {
            persist()
        }
    }

    func renderCacheSizeFormatted() -> String {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        let dir = base.appendingPathComponent("text_fx_cache")
        guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.fileSizeKey]) else {
            return "0 KB"
        }
        let total = files.reduce(Int64(0)) { acc, url in
            let sz = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            return acc + Int64(sz)
        }
        if total < 1024 * 1024 {
            return "\(max(0, total / 1024)) KB"
        }
        return String(format: "%.1f MB", Double(total) / (1024.0 * 1024.0))
    }

    func clearRenderCache() {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        let dir = base.appendingPathComponent("text_fx_cache")
        try? FileManager.default.removeItem(at: dir)
    }

    /// Reads the active `fontFamily` from an API effect's raw JSON (checking `scene.text.fontFamily` first).
    static func extractFontFromRawJson(_ rawJson: String?) -> String? {
        guard let rawJson, let data = rawJson.data(using: .utf8),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return nil
        }
        if let scene = obj["scene"] as? [String: Any],
           let txt = scene["text"] as? [String: Any],
           let f = txt["fontFamily"] as? String, !f.isEmpty {
            return f
        }
        if let f = obj["fontFamily"] as? String, !f.isEmpty {
            return f
        }
        return nil
    }

    /// Rewrites `fontFamily` inside an API effect's raw JSON so `@clypra-studio/engine`
    /// renders the selected local bundled font immediately on 0ms.
    static func overrideFontInRawJson(_ rawJson: String, fontFamily: String) -> String {
        guard let data = rawJson.data(using: .utf8),
              var obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return rawJson
        }
        obj["fontFamily"] = fontFamily
        if var scene = obj["scene"] as? [String: Any] {
            var txt = (scene["text"] as? [String: Any]) ?? [:]
            txt["fontFamily"] = fontFamily
            scene["text"] = txt
            obj["scene"] = scene
        }
        guard let out = try? JSONSerialization.data(withJSONObject: obj),
              let str = String(data: out, encoding: .utf8) else {
            return rawJson
        }
        return str
    }

    private struct DiskPayload: Codable {
        var saved: [SavedTextLibraryEntry]
        var recent: [SavedTextLibraryEntry]
        var offlineIds: [String]
    }

    private var backupUrl: URL {
        fileUrl.appendingPathExtension("bak")
    }
    private var recoveredFromBackup = false

    private func persist() {
        let payload = DiskPayload(saved: saved, recent: recent, offlineIds: Array(offlineIds))
        guard let data = try? JSONEncoder().encode(payload) else { return }
        try? ProjectPersistence.writeAtomicWithBackup(
            data,
            to: fileUrl,
            backup: backupUrl,
            preserveBackup: !recoveredFromBackup
        )
        recoveredFromBackup = false
    }

    private func load() {
        if let data = try? Data(contentsOf: fileUrl),
           let payload = try? JSONDecoder().decode(DiskPayload.self, from: data) {
            saved = payload.saved
            recent = payload.recent
            offlineIds = Set(payload.offlineIds)
            return
        }
        // Fallback to .bak if primary JSON is missing/corrupt so user presets aren't wiped.
        if let bakData = try? Data(contentsOf: backupUrl),
           let payload = try? JSONDecoder().decode(DiskPayload.self, from: bakData) {
            saved = payload.saved
            recent = payload.recent
            offlineIds = Set(payload.offlineIds)
            recoveredFromBackup = true
        }
    }
}
