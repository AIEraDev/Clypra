import Foundation

struct RealStorageSnapshot: Equatable {
    let draftsAndMediaBytes: Int64
    let exportsBytes: Int64
    let cacheBytes: Int64
    let cacheFileCount: Int
    let proxyBytes: Int64

    var totalBytes: Int64 {
        draftsAndMediaBytes + exportsBytes + cacheBytes + proxyBytes
    }
}

struct CacheClearResult: Equatable {
    let clearedFiles: Int
    let freedBytes: Int64
}

/// Unified mobile disk cache manager matching Desktop's Two-Pillar discipline:
/// - Real byte accounting across all user & regenerable directories (zero fake multipliers).
/// - Per-namespace LRU eviction (oldest mtime first) with strict byte budgets.
/// - Quarantine cleanup of stale `.tmp` / zero-byte corrupt files.
/// - `clearRegenerableCaches()` wipes every regenerable cache while preserving
///   user media, exports, project JSON state, and thumbnails.
enum UnifiedMobileCache {
    private static let mb: Int64 = 1024 * 1024

    private struct CacheBucket {
        let name: String
        let inCachesDir: Bool
        let budgetBytes: Int64
    }

    private static let regenerableBuckets: [CacheBucket] = [
        CacheBucket(name: "image_rgba_cache", inCachesDir: true, budgetBytes: 128 * mb),
        CacheBucket(name: "text_fx_cache", inCachesDir: true, budgetBytes: 64 * mb),
        CacheBucket(name: "catalog_cache", inCachesDir: false, budgetBytes: 32 * mb),
        CacheBucket(name: "stickers_cache", inCachesDir: false, budgetBytes: 32 * mb),
        CacheBucket(name: "thumb_cache", inCachesDir: true, budgetBytes: 64 * mb)
    ]

    private static var documentsDir: URL? {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    }

    private static var cachesDir: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
    }

    private static func url(for bucket: CacheBucket) -> URL? {
        let base = bucket.inCachesDir ? cachesDir : documentsDir
        return base?.appendingPathComponent(bucket.name, isDirectory: true)
    }

    static func scan() -> RealStorageSnapshot {
        let docs = documentsDir
        let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
        let draftsAndMediaBytes =
            fileSize(docs?.appendingPathComponent("clypra_state.json")) +
            fileSize(appSupport?.appendingPathComponent("clypra_text_library.json")) +
            dirStats(docs?.appendingPathComponent("media", isDirectory: true)).bytes +
            dirStats(docs?.appendingPathComponent("project_thumbs", isDirectory: true)).bytes
        let exportsBytes = dirStats(docs?.appendingPathComponent("exports", isDirectory: true)).bytes
        let proxyBytes = dirStats(cachesDir?.appendingPathComponent("proxies", isDirectory: true)).bytes

        var cacheBytes: Int64 = 0
        var cacheFiles = 0
        for bucket in regenerableBuckets {
            let s = dirStats(url(for: bucket))
            cacheBytes += s.bytes
            cacheFiles += s.count
        }
        return RealStorageSnapshot(
            draftsAndMediaBytes: draftsAndMediaBytes,
            exportsBytes: exportsBytes,
            cacheBytes: cacheBytes,
            cacheFileCount: cacheFiles,
            proxyBytes: proxyBytes
        )
    }

    /// Runs non-blocking LRU eviction & orphan `.tmp`/0-byte quarantine on app startup.
    static func enforceBudgetsAsync() {
        let cutoff = Date().addingTimeInterval(-3600)
        DispatchQueue.global(qos: .utility).async {
            for bucket in regenerableBuckets {
                if let dir = url(for: bucket) {
                    _ = evictDirectoryLru(at: dir, budgetBytes: bucket.budgetBytes, staleTempCutoff: cutoff)
                }
            }
        }
    }

    /// Pure, unit-testable LRU eviction: removes zero-byte / stale `.tmp` files first,
    /// then deletes oldest-modified files until total size <= `budgetBytes`.
    @discardableResult
    static func evictDirectoryLru(at dir: URL, budgetBytes: Int64, staleTempCutoff: Date) -> Int {
        let fm = FileManager.default
        guard fm.fileExists(atPath: dir.path),
              let enumerator = fm.enumerator(
                at: dir,
                includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey],
                options: [.skipsHiddenFiles]
              ) else {
            return 0
        }

        struct Entry { let url: URL; let size: Int64; let mtime: Date }
        var removed = 0
        var kept: [Entry] = []

        for case let fileUrl as URL in enumerator {
            guard let vals = try? fileUrl.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey]),
                  vals.isRegularFile == true else { continue }
            let size = Int64(vals.fileSize ?? 0)
            let mtime = vals.contentModificationDate ?? .distantPast
            let isStaleTmp = fileUrl.pathExtension == "tmp" && mtime < staleTempCutoff
            if size == 0 || isStaleTmp {
                if (try? fm.removeItem(at: fileUrl)) != nil { removed += 1 }
            } else {
                kept.append(Entry(url: fileUrl, size: size, mtime: mtime))
            }
        }

        var total = kept.reduce(Int64(0)) { $0 + $1.size }
        if total <= budgetBytes { return removed }

        kept.sort { $0.mtime < $1.mtime }
        for e in kept {
            if total <= budgetBytes { break }
            if (try? fm.removeItem(at: e.url)) != nil {
                total -= e.size
                removed += 1
            }
        }
        return removed
    }

    /// Wipes all regenerable cache buckets (and proxies when requested), preserving user data.
    static func clearRegenerableCaches(includeProxies: Bool = true) -> CacheClearResult {
        let fm = FileManager.default
        var cleared = 0
        var freed: Int64 = 0

        func wipe(_ dir: URL?) {
            guard let dir, fm.fileExists(atPath: dir.path),
                  let en = fm.enumerator(at: dir, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey]) else { return }
            for case let fileUrl as URL in en {
                guard let vals = try? fileUrl.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
                      vals.isRegularFile == true else { continue }
                let size = Int64(vals.fileSize ?? 0)
                if (try? fm.removeItem(at: fileUrl)) != nil {
                    cleared += 1
                    freed += size
                }
            }
        }

        for bucket in regenerableBuckets {
            wipe(url(for: bucket))
        }
        if includeProxies {
            wipe(cachesDir?.appendingPathComponent("proxies", isDirectory: true))
        }
        return CacheClearResult(clearedFiles: cleared, freedBytes: freed)
    }

    /// Wipes only generated proxy files (preserving caches, media, and exports).
    static func clearProxies() -> CacheClearResult {
        wipeSingle(cachesDir?.appendingPathComponent("proxies", isDirectory: true))
    }

    /// Wipes only internal app export copies (videos already saved to Photos › Clypra stay untouched).
    static func clearExports() -> CacheClearResult {
        wipeSingle(documentsDir?.appendingPathComponent("exports", isDirectory: true))
    }

    private static func wipeSingle(_ dir: URL?) -> CacheClearResult {
        let fm = FileManager.default
        var cleared = 0
        var freed: Int64 = 0
        guard let dir, fm.fileExists(atPath: dir.path),
              let en = fm.enumerator(at: dir, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey]) else {
            return CacheClearResult(clearedFiles: 0, freedBytes: 0)
        }
        for case let fileUrl as URL in en {
            guard let vals = try? fileUrl.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
                  vals.isRegularFile == true else { continue }
            let size = Int64(vals.fileSize ?? 0)
            if (try? fm.removeItem(at: fileUrl)) != nil {
                cleared += 1
                freed += size
            }
        }
        return CacheClearResult(clearedFiles: cleared, freedBytes: freed)
    }

    private static func fileSize(_ url: URL?) -> Int64 {
        guard let url, let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = attrs[.size] as? Int64 else { return 0 }
        return size
    }

    private static func dirStats(_ dir: URL?) -> (bytes: Int64, count: Int) {
        let fm = FileManager.default
        guard let dir, fm.fileExists(atPath: dir.path),
              let en = fm.enumerator(at: dir, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey]) else {
            return (0, 0)
        }
        var bytes: Int64 = 0
        var count = 0
        for case let fileUrl as URL in en {
            guard let vals = try? fileUrl.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
                  vals.isRegularFile == true else { continue }
            bytes += Int64(vals.fileSize ?? 0)
            count += 1
        }
        return (bytes, count)
    }
}
