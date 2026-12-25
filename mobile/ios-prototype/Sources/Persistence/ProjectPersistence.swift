import Foundation

struct PersistedAppState: Codable {
    var version: Int = 1
    var darkTheme: Bool
    var defaultAspect: String
    var defaultFps: Int
    var previewQuality: String
    var proxyEditingEnabled: Bool
    var autoSaveEnabled: Bool
    var projects: [Project]
}

/// Atomic local JSON persistence (`Documents/clypra_state.json`) so imported real media
/// paths, edits, projects, and settings survive app restarts.
enum ProjectPersistence {
    private static var fileURL: URL? {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?
            .appendingPathComponent("clypra_state.json")
    }

    static func save(_ state: PersistedAppState) {
        guard let url = fileURL else { return }
        if let data = try? JSONEncoder().encode(state) {
            try? data.write(to: url, options: .atomic)
        }
    }

    static func load() -> PersistedAppState? {
        guard let url = fileURL, FileManager.default.fileExists(atPath: url.path),
              let data = try? Data(contentsOf: url),
              var decoded = try? JSONDecoder().decode(PersistedAppState.self, from: data) else {
            return nil
        }
        // Flag any real local file paths removed outside the app as missing
        decoded.projects = decoded.projects.map { proj in
            var copy = proj
            copy.clips = proj.clips.map { clip in
                var c = clip
                if let path = clip.mediaAssetId, path.hasPrefix("/"),
                   !FileManager.default.fileExists(atPath: path) {
                    c.isMissing = true
                }
                return c
            }
            return copy
        }
        return decoded
    }
}
