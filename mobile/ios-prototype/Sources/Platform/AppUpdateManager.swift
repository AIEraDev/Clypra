import Foundation
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct MobileUpdateInfo: Equatable {
    let version: String
    let notes: String
    let storeUrl: URL
}

enum MobileUpdateStatus: Equatable {
    case idle
    case checking
    case upToDate
    case available
    case error(String)
}

/// iOS update checker. Apple prohibits self-installing arbitrary binaries outside
/// App Store / TestFlight / MDM, so when a newer iOS release is published this
/// surfaces a compact button that opens the verified HTTPS release / store URL.
/// Desktop-only manifests (missing `platforms.ios`) are strictly ignored.
@MainActor
final class AppUpdateManager: ObservableObject {
    static let shared = AppUpdateManager()

    private static let primaryURL = "https://github.com/AIEraDev/clypra/releases/latest/download/mobile-latest.json"
    private static let fallbackURL = "https://github.com/AIEraDev/clypra/releases/latest/download/latest.json"

    @Published private(set) var status: MobileUpdateStatus = .idle
    @Published private(set) var updateInfo: MobileUpdateInfo? = nil

    private var checkRunning = false
    private var startupChecked = false

    nonisolated static var currentVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0"
    }

    nonisolated static var currentBuild: String {
        Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
    }

    /// Compares dotted semantic versions (e.g. "0.2.0" vs "0.1.9"). Returns >0 if remote is newer.
    nonisolated static func compareSemver(_ remote: String, _ local: String) -> Int {
        func parts(_ s: String) -> [Int] {
            var clean = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if clean.hasPrefix("v") || clean.hasPrefix("V") { clean.removeFirst() }
            if let dash = clean.firstIndex(of: "-") { clean = String(clean[..<dash]) }
            return clean.split(separator: ".").map { Int($0) ?? 0 }
        }
        let rParts = parts(remote)
        let lParts = parts(local)
        let count = max(rParts.count, lParts.count, 3)
        for i in 0..<count {
            let r = i < rParts.count ? rParts[i] : 0
            let l = i < lParts.count ? lParts[i] : 0
            if r != l { return r < l ? -1 : 1 }
        }
        return 0
    }

    /// Parses a mobile update manifest JSON strictly for the requested platform.
    nonisolated static func parseManifest(
        data: Data,
        platform: String = "ios",
        localVersion: String = "0.1.0"
    ) -> MobileUpdateInfo? {
        guard let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            return nil
        }
        let platforms = root["platforms"] as? [String: Any]
        let platformObj = platforms?[platform] as? [String: Any]

        // Never treat a desktop-only latest.json (missing platform entry) as a mobile update.
        let source: [String: Any]
        if let p = platformObj {
            source = p
        } else if let flatPlat = root["platform"] as? String, flatPlat.caseInsensitiveCompare(platform) == .orderedSame {
            source = root
        } else {
            return nil
        }

        let rawVer = ((source["version"] as? String) ?? (root["version"] as? String) ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !rawVer.isEmpty, compareSemver(rawVer, localVersion) > 0 else {
            return nil
        }

        let rawUrl = ((source["storeUrl"] as? String)
            ?? (source["url"] as? String)
            ?? (root["storeUrl"] as? String)
            ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: rawUrl),
              url.scheme?.lowercased() == "https",
              let host = url.host,
              !host.isEmpty else {
            return nil
        }

        let cleanVer = (rawVer.hasPrefix("v") || rawVer.hasPrefix("V")) ? String(rawVer.dropFirst()) : rawVer
        let notes = ((source["notes"] as? String)
            ?? (source["releaseNotes"] as? String)
            ?? (root["notes"] as? String)
            ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return MobileUpdateInfo(version: cleanVer, notes: notes, storeUrl: url)
    }

    func checkOnStartup() {
        guard !startupChecked else { return }
        startupChecked = true
        check(silent: true)
    }

    func check(silent: Bool = false) {
        guard !checkRunning else { return }
        checkRunning = true
        if !silent {
            status = .checking
        }

        Task {
            defer { self.checkRunning = false }
            let ver = Self.currentVersion
            var data = await Self.fetchIfOk(urlString: Self.primaryURL)
            if data == nil {
                data = await Self.fetchIfOk(urlString: Self.fallbackURL)
            }

            guard let data else {
                if !silent {
                    self.updateInfo = nil
                    self.status = .error("Could not check for updates — check your connection.")
                }
                return
            }

            if let info = Self.parseManifest(data: data, platform: "ios", localVersion: ver) {
                self.updateInfo = info
                self.status = .available
            } else {
                self.updateInfo = nil
                self.status = .upToDate
            }
        }
    }

    func openUpdate() {
        guard let info = updateInfo else { return }
        #if canImport(UIKit)
        UIApplication.shared.open(info.storeUrl)
        #endif
    }

    private nonisolated static func fetchIfOk(urlString: String) async -> Data? {
        guard let url = URL(string: urlString) else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 8)
        req.setValue("clypra-ios", forHTTPHeaderField: "X-Clypra-Client")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await URLSession.shared.data(for: req)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                return nil
            }
            return data
        } catch {
            return nil
        }
    }
}
