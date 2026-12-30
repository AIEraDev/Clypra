import Foundation
import AVFoundation
import CryptoKit
import Combine

/// Hardware-accelerated iOS Proxy Manager (desktop `qos/proxy_manager.rs` parity).
/// Uses native VideoToolbox `AVAssetExportSession(presetName: AVAssetExportPreset960x540)`
/// to generate lightweight preview proxies under `Documents/proxies/<hash>.mp4`.
///
/// Invariant: Export ALWAYS reads the original source path; proxies are strictly preview-only.
@MainActor
final class ProxyManager: ObservableObject {
    static let shared = ProxyManager()

    private let heavyFileBytes: Int64 = 50 * 1024 * 1024
    private var inFlight: Set<String> = []
    private var failed: Set<String> = []

    @Published private(set) var revision: Int = 0
    @Published private(set) var activeProgress: [String: Int] = [:]

    private init() {}

    nonisolated private static var staticProxyDirectory: URL {
        let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        let dir = caches.appendingPathComponent("proxies", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private var proxyDirectory: URL { Self.staticProxyDirectory }

    nonisolated private static func staticHashKey(for path: String) -> String {
        let size = ((try? FileManager.default.attributesOfItem(atPath: path)[.size]) as? NSNumber)?.int64Value ?? 0
        let digest = SHA256.hash(data: Data("\(path)|\(size)".utf8))
        return digest.prefix(8).map { String(format: "%02x", $0) }.joined()
    }

    private func hashKey(for path: String) -> String { Self.staticHashKey(for: path) }

    func proxyFile(for originalPath: String) -> URL {
        proxyDirectory.appendingPathComponent("\(hashKey(for: originalPath)).mp4")
    }

    func shouldProxy(_ originalPath: String) -> Bool {
        guard originalPath.hasPrefix("/") else { return false }
        let url = URL(fileURLWithPath: originalPath)
        let ext = url.pathExtension.lowercased()
        if ext == "mkv" { return true }
        let size = ((try? FileManager.default.attributesOfItem(atPath: originalPath)[.size]) as? NSNumber)?.int64Value ?? 0
        return size >= heavyFileBytes
    }

    /// Returns ready proxy path if `proxyEnabled` and proxy exists on disk; otherwise `originalPath`.
    nonisolated static func resolvePlaybackPath(_ originalPath: String, proxyEnabled: Bool) -> String {
        guard proxyEnabled, originalPath.hasPrefix("/") else { return originalPath }
        let pf = staticProxyDirectory.appendingPathComponent("\(staticHashKey(for: originalPath)).mp4")
        let size = ((try? FileManager.default.attributesOfItem(atPath: pf.path)[.size]) as? NSNumber)?.int64Value ?? 0
        return size > 8192 ? pf.path : originalPath
    }

    func totalProxyBytes() -> Int64 {
        let urls = (try? FileManager.default.contentsOfDirectory(at: proxyDirectory, includingPropertiesForKeys: [.fileSizeKey])) ?? []
        return urls.reduce(0) { sum, url in
            let s = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            return sum + Int64(s)
        }
    }

    func isProxyActiveForProject(_ project: Project) -> Bool {
        for clip in project.clips where clip.kind == .video {
            guard let path = clip.mediaAssetId, path.hasPrefix("/") else { continue }
            let pf = proxyFile(for: path)
            let size = ((try? FileManager.default.attributesOfItem(atPath: pf.path)[.size]) as? NSNumber)?.int64Value ?? 0
            if size > 8192 { return true }
        }
        return false
    }

    func clearAll() {
        failed.removeAll()
        let urls = (try? FileManager.default.contentsOfDirectory(at: proxyDirectory, includingPropertiesForKeys: nil)) ?? []
        for url in urls { try? FileManager.default.removeItem(at: url) }
        revision += 1
    }

    func ensureProxies(for project: Project, proxyEnabled: Bool) {
        guard proxyEnabled else { return }
        let paths = Set(project.clips.filter { $0.kind == .video }.compactMap { $0.mediaAssetId })
        for p in paths where shouldProxy(p) {
            enqueueProxy(for: p)
        }
    }

    func enqueueProxy(for originalPath: String) {
        guard originalPath.hasPrefix("/"), !failed.contains(originalPath) else { return }
        let dest = proxyFile(for: originalPath)
        let existingSize = ((try? FileManager.default.attributesOfItem(atPath: dest.path)[.size]) as? NSNumber)?.int64Value ?? 0
        if existingSize > 8192 || inFlight.contains(originalPath) { return }

        inFlight.insert(originalPath)
        activeProgress[originalPath] = 0
        let started = Date()
        let srcBytes = ((try? FileManager.default.attributesOfItem(atPath: originalPath)[.size]) as? NSNumber)?.int64Value ?? 0
        let tmp = dest.appendingPathExtension("tmp.mp4")
        try? FileManager.default.removeItem(at: tmp)

        ClypraEngineHost.devLog(
            category: "proxy",
            msg: "proxy_started",
            fieldsJson: String(format: "{\"src_mb\":%.1f}", Double(srcBytes) / 1_048_576.0)
        )

        let asset = AVURLAsset(url: URL(fileURLWithPath: originalPath))
        guard let session = AVAssetExportSession(asset: asset, presetName: AVAssetExportPreset960x540) else {
            failed.insert(originalPath)
            inFlight.remove(originalPath)
            activeProgress.removeValue(forKey: originalPath)
            return
        }
        session.outputURL = tmp
        session.outputFileType = .mp4
        session.shouldOptimizeForNetworkUse = true

        let pollTask = Task {
            while !Task.isCancelled {
                let st = session.status
                if st == .completed || st == .failed || st == .cancelled { break }
                self.activeProgress[originalPath] = Int((session.progress * 99).rounded())
                try? await Task.sleep(nanoseconds: 200_000_000)
            }
        }

        nonisolated(unsafe) let expSession = session
        expSession.exportAsynchronously {
            pollTask.cancel()
            let status = expSession.status
            let errMsg = expSession.error?.localizedDescription ?? ""
            Task { @MainActor in
                if status == .completed {
                    try? FileManager.default.removeItem(at: dest)
                    try? FileManager.default.moveItem(at: tmp, to: dest)
                    let dstBytes = ((try? FileManager.default.attributesOfItem(atPath: dest.path)[.size]) as? NSNumber)?.int64Value ?? 0
                    let ms = Date().timeIntervalSince(started) * 1000.0
                    ClypraEngineHost.devLog(
                        category: "proxy",
                        msg: "proxy_completed",
                        fieldsJson: String(format: "{\"src_mb\":%.1f,\"dst_mb\":%.1f,\"ms\":%.0f}", Double(srcBytes) / 1_048_576.0, Double(dstBytes) / 1_048_576.0, ms)
                    )
                    self.activeProgress.removeValue(forKey: originalPath)
                    self.inFlight.remove(originalPath)
                    self.revision += 1
                } else {
                    try? FileManager.default.removeItem(at: tmp)
                    ClypraEngineHost.devLog(
                        category: "proxy",
                        level: "warn",
                        msg: "proxy_failed",
                        fieldsJson: "{\"reason\":\"\(errMsg.replacingOccurrences(of: "\"", with: "'"))\"}"
                    )
                    self.failed.insert(originalPath)
                    self.activeProgress.removeValue(forKey: originalPath)
                    self.inFlight.remove(originalPath)
                }
            }
        }
    }
}
