import Foundation

enum CatalogKind: String, CaseIterable {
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

struct CatalogItem: Identifiable, Equatable {
    let id: String
    let kind: CatalogKind
    let category: String
    let title: String
    let revisionId: String
    let contentHash: String
    let colorSeedHex: UInt32
    var isBuiltIn: Bool = false
    var durationSec: Double? = nil
}

struct CatalogFetchResult {
    let items: [CatalogItem]
    let isFromOfflineCache: Bool
    var message: String? = nil
}

final class CatalogRepository {
    private var cachedIds: Set<String> = []

    func isCached(_ id: String) -> Bool { cachedIds.contains(id) }
    var cachedCount: Int { cachedIds.count }
    func clearCache() -> Int {
        let count = cachedIds.count
        cachedIds.removeAll()
        return count
    }
    func markCached(_ item: CatalogItem) { cachedIds.insert(item.id) }

    func fetch(_ kind: CatalogKind, isOnline: Bool) -> CatalogFetchResult {
        let all = Self.allCatalogItems.filter { $0.kind == kind }
        if isOnline {
            all.filter { $0.isBuiltIn }.forEach { cachedIds.insert($0.id) }
            return CatalogFetchResult(items: all, isFromOfflineCache: false)
        } else {
            let available = all.filter { $0.isBuiltIn || cachedIds.contains($0.id) }
            return CatalogFetchResult(
                items: available,
                isFromOfflineCache: true,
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
        CatalogItem(id: "flt-cin", kind: .filter, category: "Cinema", title: "Cinematic", revisionId: "rev-2", contentHash: "sha256:fl01", colorSeedHex: 0x1E3A5F, isBuiltIn: true),
        CatalogItem(id: "flt-warm", kind: .filter, category: "Film", title: "Warm Golden", revisionId: "rev-1", contentHash: "sha256:fl02", colorSeedHex: 0x92400E, isBuiltIn: true),
        CatalogItem(id: "flt-cool", kind: .filter, category: "Mood", title: "Arctic Cool", revisionId: "rev-1", contentHash: "sha256:fl03", colorSeedHex: 0x0C4A6E, isBuiltIn: true),
        CatalogItem(id: "flt-bw", kind: .filter, category: "Mono", title: "B&W Contrast", revisionId: "rev-1", contentHash: "sha256:fl04", colorSeedHex: 0x374151, isBuiltIn: true),
        CatalogItem(id: "flt-kodak", kind: .filter, category: "LUTs", title: "Analog 2383 LUT", revisionId: "rev-4", contentHash: "sha256:fl05", colorSeedHex: 0x6B4E2E),
        CatalogItem(id: "fx-none", kind: .videoEffect, category: "Core", title: "None", revisionId: "rev-1", contentHash: "sha256:fx00", colorSeedHex: 0x27313B, isBuiltIn: true),
        CatalogItem(id: "fx-blur", kind: .videoEffect, category: "Lens", title: "Blur", revisionId: "rev-1", contentHash: "sha256:fx01", colorSeedHex: 0x35414E, isBuiltIn: true),
        CatalogItem(id: "fx-glow", kind: .videoEffect, category: "Light", title: "Glow", revisionId: "rev-2", contentHash: "sha256:fx02", colorSeedHex: 0x4C3691, isBuiltIn: true),
        CatalogItem(id: "fx-grain", kind: .videoEffect, category: "Retro", title: "Film Grain", revisionId: "rev-1", contentHash: "sha256:fx03", colorSeedHex: 0x4B4237, isBuiltIn: true),
        CatalogItem(id: "tr-fade", kind: .transition, category: "Basic", title: "Fade", revisionId: "rev-1", contentHash: "sha256:tr01", colorSeedHex: 0x28477F, isBuiltIn: true, durationSec: 0.5),
        CatalogItem(id: "tr-dissolve", kind: .transition, category: "Basic", title: "Dissolve", revisionId: "rev-1", contentHash: "sha256:tr02", colorSeedHex: 0x3B65B0, isBuiltIn: true, durationSec: 0.6),
        CatalogItem(id: "tr-slide", kind: .transition, category: "Motion", title: "Slide Left", revisionId: "rev-2", contentHash: "sha256:tr03", colorSeedHex: 0x56428A, durationSec: 0.4),
        CatalogItem(id: "aud-lofi", kind: .audio, category: "Music", title: "LoFi Warm Beat", revisionId: "rev-1", contentHash: "sha256:au01", colorSeedHex: 0x1F6A59, isBuiltIn: true, durationSec: 45.0),
        CatalogItem(id: "aud-synth", kind: .audio, category: "Music", title: "Upbeat Synth Intro", revisionId: "rev-2", contentHash: "sha256:au02", colorSeedHex: 0x235C4F, durationSec: 28.0),
        CatalogItem(id: "sc-city", kind: .stockClip, category: "Urban", title: "City Skyline Dusk", revisionId: "rev-1", contentHash: "sha256:sc01", colorSeedHex: 0x2E6E65, durationSec: 8.0)
    ]
}
