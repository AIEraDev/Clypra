import Foundation

struct PersistedAppState: Codable {
    var version: Int = 3
    var darkTheme: Bool
    var defaultAspect: String
    var defaultFps: Int
    var previewQuality: String
    var proxyEditingEnabled: Bool
    var autoSaveEnabled: Bool
    var projects: [Project]
    var magneticSnapEnabled: Bool? = true
    var hapticsEnabled: Bool? = true
    var reduceMotion: Bool? = false
    var isOnline: Bool? = true
    var themeTransitionStyle: String? = "random"
}

/// Atomic local JSON persistence (`Documents/clypra_state.json`) so imported real media
/// paths, edits, projects, and settings survive app restarts AND iOS sandbox container UUID rotations.
///
/// iOS rotates the app's sandbox container UUID on reinstalls/updates (and Simulator rebuilds).
/// On save, paths inside `Documents/` are serialized as container-relative `documents://...` URIs.
/// On load, both `documents://...` URIs AND legacy absolute `/.../Documents/...` paths are
/// re-anchored to the live `Documents/` directory automatically.
enum ProjectPersistence {
    private static let documentsScheme = "documents://"

    private static var documentsDir: URL? {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    }

    private static var fileURL: URL? {
        documentsDir?.appendingPathComponent("clypra_state.json")
    }

    private static var backupURL: URL? {
        documentsDir?.appendingPathComponent("clypra_state.json.bak")
    }

    /// Writes `data` atomically to `primary` after saving any existing non-empty `primary` as `backup`.
    /// When `preserveBackup` is false (e.g., immediately after recovering from `.bak`), the existing
    /// backup is left untouched so a corrupt primary never overwrites the last known-good backup.
    static func writeAtomicWithBackup(
        _ data: Data,
        to primary: URL,
        backup: URL,
        preserveBackup: Bool = true
    ) throws {
        let fm = FileManager.default
        if preserveBackup,
           fm.fileExists(atPath: primary.path),
           let existing = try? Data(contentsOf: primary),
           !existing.isEmpty {
            try? existing.write(to: backup, options: .atomic)
        }
        try data.write(to: primary, options: .atomic)
    }

    /// Attempts to decode `primary`; falls back to `backup` if primary is corrupt or unreadable.
    static func readWithBackupFallback<T>(
        from primary: URL,
        backup: URL,
        decode: (Data) -> T?
    ) -> (value: T, recoveredFromBackup: Bool)? {
        let fm = FileManager.default
        if fm.fileExists(atPath: primary.path),
           let data = try? Data(contentsOf: primary),
           !data.isEmpty,
           let value = decode(data) {
            return (value, false)
        }
        if fm.fileExists(atPath: backup.path),
           let data = try? Data(contentsOf: backup),
           !data.isEmpty,
           let value = decode(data) {
            return (value, true)
        }
        return nil
    }

    static func toPortablePath(_ path: String) -> String {
        guard let docsPath = documentsDir?.path else { return path }
        let prefix = docsPath.hasSuffix("/") ? docsPath : docsPath + "/"
        if path.hasPrefix(prefix) {
            return documentsScheme + String(path.dropFirst(prefix.count))
        }
        // Also collapse legacy absolute paths pointing into an older sandbox container's Documents/
        if let range = path.range(of: "/Documents/", options: .backwards) {
            return documentsScheme + String(path[range.upperBound...])
        }
        return path
    }

    static func resolvePortablePath(_ stored: String) -> String {
        guard let docs = documentsDir else { return stored }
        let docsRoot = docs.standardizedFileURL.path
        let docsPrefix = docsRoot.hasSuffix("/") ? docsRoot : docsRoot + "/"
        if stored.hasPrefix(documentsScheme) {
            let rel = String(stored.dropFirst(documentsScheme.count))
            let candidate = docs.appendingPathComponent(rel).standardizedFileURL.path
            guard candidate.hasPrefix(docsPrefix) else { return "" }
            return candidate
        }
        // Auto-heal legacy absolute paths from a rotated iOS sandbox UUID
        if stored.hasPrefix("/"),
           !FileManager.default.fileExists(atPath: stored),
           let range = stored.range(of: "/Documents/", options: .backwards) {
            let rel = String(stored[range.upperBound...])
            let healed = docs.appendingPathComponent(rel).standardizedFileURL.path
            if healed.hasPrefix(docsPrefix), FileManager.default.fileExists(atPath: healed) {
                return healed
            }
        }
        return stored
    }

    static func save(_ state: PersistedAppState, preserveBackup: Bool = true) {
        guard let url = fileURL else { return }
        var portable = state
        portable.projects = portable.projects.map { proj in
            var p = proj
            if let assets = p.mediaAssets {
                p.mediaAssets = assets.map { a in
                    ProjectMediaAsset(
                        id: a.id.isEmpty ? a.id : toPortablePath(a.id),
                        name: a.name,
                        kind: a.kind,
                        durationSec: a.durationSec,
                        aspectLabel: a.aspectLabel,
                        colorSeedHex: a.colorSeedHex,
                        isMissing: a.isMissing,
                        hasAudio: a.hasAudio
                    )
                }
            }
            p.clips = p.clips.map { clip in
                var c = clip
                if let raw = c.mediaAssetId, !raw.isEmpty {
                    c.mediaAssetId = toPortablePath(raw)
                }
                return c
            }
            return p
        }
        if let data = try? JSONEncoder().encode(portable), let backup = backupURL {
            try? writeAtomicWithBackup(data, to: url, backup: backup, preserveBackup: preserveBackup)
        }
    }

    static func load() -> PersistedAppState? {
        guard let url = fileURL, let backup = backupURL else { return nil }
        guard let loadedPair = readWithBackupFallback(from: url, backup: backup, decode: { data in
            try? JSONDecoder().decode(PersistedAppState.self, from: data)
        }) else {
            return nil
        }
        var decoded = loadedPair.value
        let recoveredFromBackup = loadedPair.recoveredFromBackup
        let fileModMs: Int64? = {
            guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
                  let modDate = attrs[.modificationDate] as? Date else { return nil }
            let ms = Int64(modDate.timeIntervalSince1970 * 1000.0)
            return ms > 0 ? ms : nil
        }()
        let needsPerProjectTimestampMigration = decoded.version < 2
        let thumbsDir = documentsDir?.appendingPathComponent("project_thumbs", isDirectory: true)
        func thumbnailModMs(for projectId: String) -> Int64? {
            guard let thumbsDir else { return nil }
            let safe = projectId.replacingOccurrences(of: "[^a-zA-Z0-9._-]+", with: "_", options: .regularExpression)
            for name in ["\(safe).v2.jpg", "\(safe).jpg"] {
                let path = thumbsDir.appendingPathComponent(name).path
                if let attrs = try? FileManager.default.attributesOfItem(atPath: path),
                   let modDate = attrs[.modificationDate] as? Date {
                    let ms = Int64(modDate.timeIntervalSince1970 * 1000.0)
                    if ms > 0 { return ms }
                }
            }
            return nil
        }
        // Re-anchor sandbox paths, refresh `isMissing` against live disk, migrate legacy timestamps per project, & deduplicate legacy IDs
        var seenIds = Set<String>()
        var healedCount = 0
        decoded.projects = decoded.projects.map { proj in
            var copy = proj
            if !seenIds.insert(copy.id).inserted {
                let newId = "proj-\(UUID().uuidString.prefix(8).lowercased())"
                copy = Project(
                    id: newId, name: copy.name, aspectRatio: copy.aspectRatio,
                    width: copy.width, height: copy.height, fps: copy.fps,
                    tracks: copy.tracks, clips: copy.clips,
                    updatedAtLabel: copy.updatedAtLabel,
                    updatedAtEpochMs: copy.updatedAtEpochMs,
                    hasCrashDraft: copy.hasCrashDraft,
                    mediaAssets: copy.mediaAssets
                )
            }
            if needsPerProjectTimestampMigration || (copy.updatedAtEpochMs ?? 0) <= 0 {
                if let thumbMs = thumbnailModMs(for: copy.id) {
                    copy.updatedAtEpochMs = thumbMs
                } else if (copy.updatedAtEpochMs ?? 0) <= 0, copy.updatedAtLabel == "Just now", let modMs = fileModMs {
                    copy.updatedAtEpochMs = modMs
                }
            }
            copy.clips = copy.clips.map { clip in
                var c = clip
                if let raw = clip.mediaAssetId, !raw.isEmpty {
                    let resolved = resolvePortablePath(raw)
                    if resolved != raw {
                        healedCount += 1
                    }
                    c.mediaAssetId = resolved
                    if resolved.hasPrefix("/") {
                        c.isMissing = !FileManager.default.fileExists(atPath: resolved)
                    }
                }
                return c
            }
            if let assets = copy.mediaAssets {
                copy.mediaAssets = assets.map { asset in
                    let resolved = resolvePortablePath(asset.id)
                    let missing = resolved.hasPrefix("/") ? !FileManager.default.fileExists(atPath: resolved) : asset.isMissing
                    return ProjectMediaAsset(
                        id: resolved,
                        name: asset.name,
                        kind: asset.kind,
                        durationSec: asset.durationSec,
                        aspectLabel: asset.aspectLabel,
                        colorSeedHex: asset.colorSeedHex,
                        isMissing: missing,
                        hasAudio: asset.hasAudio
                    )
                }
            }
            return copy
        }
        if healedCount > 0 {
            ClypraEngineHost.devLog(
                category: "persistence",
                msg: "media_paths_reanchored",
                fieldsJson: "{\"count\":\(healedCount)}"
            )
        }
        let needsSchemaUpgrade = decoded.version < 3
        decoded.version = 3
        if needsPerProjectTimestampMigration || needsSchemaUpgrade || recoveredFromBackup {
            if recoveredFromBackup {
                ClypraEngineHost.devLog(
                    category: "persistence",
                    level: "warn",
                    msg: "recovered_state_from_backup",
                    fieldsJson: "{}"
                )
            }
            save(decoded, preserveBackup: !recoveredFromBackup)
        }
        return decoded
    }
}
