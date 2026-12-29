import Foundation
import Darwin

struct LocalSendPeer: Identifiable, Equatable {
    var id: String { "\(ip):\(port)" }
    let alias: String
    let deviceModel: String?
    let deviceType: String?
    let fingerprint: String
    let ip: String
    let port: Int
}

struct LocalSendFileSpec: Identifiable, Equatable {
    let id: String
    let fileName: String
    let fileURL: URL
    let sizeBytes: Int64
    let mimeType: String
}

enum LocalSendHelpers {
    static let defaultPorts = [53317, 53318, 53319]

    static func mimeTypeForFileName(_ fileName: String) -> String {
        let ext = (fileName as NSString).pathExtension.lowercased()
        switch ext {
        case "mp4", "m4v": return "video/mp4"
        case "mov": return "video/quicktime"
        case "mkv": return "video/x-matroska"
        case "webm": return "video/webm"
        case "jpg", "jpeg": return "image/jpeg"
        case "png": return "image/png"
        case "webp": return "image/webp"
        case "gif": return "image/gif"
        case "mp3": return "audio/mpeg"
        case "m4a", "aac": return "audio/mp4"
        case "wav": return "audio/wav"
        case "pdf": return "application/pdf"
        case "zip": return "application/zip"
        case "json": return "application/json"
        case "srt", "vtt", "txt": return "text/plain"
        default: return "application/octet-stream"
        }
    }

    /// Parses `"192.168.1.25"` or `"192.168.1.25:53318"` (or `"http://127.0.0.1:53317"`).
    /// Returns `(host, port)` strictly for IPv4 / localhost / `.local` hosts; rejects invalid inputs.
    static func parseEndpoint(_ raw: String) -> (host: String, port: Int)? {
        var s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if s.isEmpty { return nil }
        if s.lowercased().hasPrefix("http://") { s = String(s.dropFirst(7)) }
        if let slash = s.firstIndex(of: "/") { s = String(s[..<slash]) }
        let parts = s.split(separator: ":", maxSplits: 1).map(String.init)
        let host = parts[0].trimmingCharacters(in: .whitespacesAndNewlines)
        guard !host.isEmpty, isAllowedLanHost(host) else { return nil }
        if parts.count == 2 {
            guard let port = Int(parts[1]), (1...65535).contains(port) else { return nil }
            return (host, port)
        }
        return (host, defaultPorts[0])
    }

    static func isAllowedLanHost(_ host: String) -> Bool {
        let lower = host.lowercased()
        if lower == "localhost" || lower == "127.0.0.1" || lower.hasSuffix(".local") { return true }
        let octets = lower.split(separator: ".").compactMap { Int($0) }
        guard octets.count == 4, octets.allSatisfy({ (0...255).contains($0) }) else { return false }
        let (a, b) = (octets[0], octets[1])
        return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && (16...31).contains(b))
    }

    static func sanitizeFileName(_ raw: String) -> String {
        let cleaned = raw.replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "\\", with: "_")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? "clypra_file" : cleaned
    }

    static func mimeType(for url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "mp4", "m4v": return "video/mp4"
        case "mov": return "video/quicktime"
        case "mkv": return "video/x-matroska"
        case "m4a", "aac": return "audio/mp4"
        case "mp3": return "audio/mpeg"
        case "wav": return "audio/wav"
        case "jpg", "jpeg": return "image/jpeg"
        case "png": return "image/png"
        case "json": return "application/json"
        default: return "application/octet-stream"
        }
    }

    static func buildPrepareUploadJson(alias: String, fingerprint: String, files: [LocalSendFileSpec]) -> Data? {
        var filesMap: [String: [String: Any]] = [:]
        for f in files {
            filesMap[f.id] = [
                "id": f.id,
                "fileName": sanitizeFileName(f.fileName),
                "size": f.sizeBytes,
                "fileType": f.mimeType,
            ]
        }
        let payload: [String: Any] = [
            "info": [
                "alias": alias,
                "deviceType": "mobile",
                "fingerprint": fingerprint,
            ],
            "files": filesMap,
        ]
        return try? JSONSerialization.data(withJSONObject: payload)
    }

    /// Detects the device's active Wi-Fi IPv4 `/24` prefix (e.g., `"192.168.1"`).
    static func localLanPrefix() -> String? {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let first = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }
        var cur: UnsafeMutablePointer<ifaddrs>? = first
        while let addr = cur {
            let flags = Int32(addr.pointee.ifa_flags)
            if (flags & IFF_UP) != 0 && (flags & IFF_LOOPBACK) == 0,
               let sa = addr.pointee.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) {
                var hostname = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                if getnameinfo(sa, socklen_t(sa.pointee.sa_len), &hostname, socklen_t(hostname.count), nil, 0, NI_NUMERICHOST) == 0 {
                    let ip = String(cString: hostname)
                    let parts = ip.split(separator: ".")
                    if parts.count == 4 && isAllowedLanHost(ip) && !ip.hasPrefix("127.") {
                        return parts.prefix(3).joined(separator: ".")
                    }
                }
            }
            cur = addr.pointee.ifa_next
        }
        return nil
    }
}

enum LocalSendPhase: Equatable {
    case idle
    case scanning
    case waitingApproval
    case uploading(progress: Double, fileName: String)
    case complete(fileCount: Int)
    case failed(String)
}

/// Real LocalSend v2 HTTP client matching desktop `src-tauri/src/transfer/server/routes.rs`.
@MainActor
final class LocalSendClient: ObservableObject {
    @Published var peers: [LocalSendPeer] = []
    @Published var phase: LocalSendPhase = .idle

    let fingerprint: String = {
        let key = "clypra.localsend.fingerprint"
        if let saved = UserDefaults.standard.string(forKey: key), !saved.isEmpty { return saved }
        let fresh = UUID().uuidString.lowercased()
        UserDefaults.standard.set(fresh, forKey: key)
        return fresh
    }()

    private var activeSessionId: String?
    private var activePeer: LocalSendPeer?
    private var cancelled = false

    var deviceAlias: String { "Clypra iOS" }

    func reset() {
        cancelled = false
        phase = .idle
    }

    func cancel() {
        cancelled = true
        if let sid = activeSessionId, let peer = activePeer {
            activeSessionId = nil
            Task.detached {
                var comps = URLComponents()
                comps.scheme = "http"
                comps.host = peer.ip
                comps.port = peer.port
                comps.path = "/api/localsend/v2/cancel"
                comps.queryItems = [URLQueryItem(name: "sessionId", value: sid)]
                guard let url = comps.url else { return }
                var req = URLRequest(url: url)
                req.httpMethod = "POST"
                req.timeoutInterval = 3
                _ = try? await URLSession.shared.data(for: req)
            }
        }
        phase = .idle
    }

    func discoverPeers() async {
        cancelled = false
        phase = .scanning
        peers = []
        var found: [LocalSendPeer] = []

        // Always probe loopback first (useful for Simulator + local Mac testing), then LAN /24.
        let loopbackHosts = ["127.0.0.1"]
        for port in LocalSendHelpers.defaultPorts {
            if let peer = await Self.probe(ip: loopbackHosts[0], port: port, timeout: 0.35) {
                if !found.contains(where: { $0.id == peer.id }) { found.append(peer) }
            }
        }

        if let prefix = LocalSendHelpers.localLanPrefix() {
            let candidates = (1...254).map { "\(prefix).\($0)" }
            await withTaskGroup(of: LocalSendPeer?.self) { group in
                let batchSize = 32
                var idx = 0
                while idx < candidates.count && !cancelled {
                    let end = min(candidates.count, idx + batchSize)
                    for ip in candidates[idx..<end] {
                        group.addTask {
                            await Self.probe(ip: ip, port: LocalSendHelpers.defaultPorts[0], timeout: 0.45)
                        }
                    }
                    idx = end
                    for await p in group {
                        if let p, !found.contains(where: { $0.fingerprint == p.fingerprint }) {
                            found.append(p)
                            peers = found
                        }
                    }
                }
            }
        }

        peers = found
        if !cancelled { phase = .idle }
    }

    func connectManual(_ input: String) async -> Bool {
        guard let (host, port) = LocalSendHelpers.parseEndpoint(input) else {
            phase = .failed("Enter a valid LAN IP (e.g. 192.168.1.25:53317).")
            return false
        }
        phase = .scanning
        guard let peer = await Self.probe(ip: host, port: port, timeout: 1.8) else {
            phase = .failed("No Clypra Desktop found at \(host):\(port).")
            return false
        }
        if !peers.contains(where: { $0.id == peer.id }) {
            peers.insert(peer, at: 0)
        }
        phase = .idle
        return true
    }

    func sendFiles(_ files: [LocalSendFileSpec], to peer: LocalSendPeer) async {
        guard !files.isEmpty else {
            phase = .failed("No files ready to send.")
            return
        }
        cancelled = false
        activePeer = peer
        phase = .waitingApproval

        // 1. Register peer (best-effort)
        let regBody: [String: Any] = [
            "alias": deviceAlias,
            "version": "2.0",
            "deviceType": "mobile",
            "fingerprint": fingerprint,
            "port": LocalSendHelpers.defaultPorts[0],
            "protocol": "http",
        ]
        if let url = URL(string: "http://\(peer.ip):\(peer.port)/api/localsend/v2/register"),
           let data = try? JSONSerialization.data(withJSONObject: regBody) {
            var r = URLRequest(url: url)
            r.httpMethod = "POST"
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = data
            r.timeoutInterval = 4
            _ = try? await URLSession.shared.data(for: r)
        }
        if cancelled { return }

        // 2. prepare-upload (desktop prompts user consent, up to 60s)
        guard let prepUrl = URL(string: "http://\(peer.ip):\(peer.port)/api/localsend/v2/prepare-upload"),
              let prepBody = LocalSendHelpers.buildPrepareUploadJson(alias: deviceAlias, fingerprint: fingerprint, files: files) else {
            phase = .failed("Could not prepare transfer request.")
            return
        }
        var prepReq = URLRequest(url: prepUrl)
        prepReq.httpMethod = "POST"
        prepReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
        prepReq.httpBody = prepBody
        prepReq.timeoutInterval = 65

        let sessionId: String
        let tokenMap: [String: String]
        do {
            let (respData, resp) = try await URLSession.shared.data(for: prepReq)
            if cancelled { return }
            let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
            if status == 403 {
                phase = .failed("Declined on Clypra Desktop.")
                return
            }
            if status == 429 {
                phase = .failed("Desktop has too many pending requests.")
                return
            }
            guard (200...299).contains(status),
                  let obj = try? JSONSerialization.jsonObject(with: respData) as? [String: Any],
                  let sid = obj["sessionId"] as? String,
                  let map = obj["files"] as? [String: String] else {
                phase = .failed("Desktop rejected transfer (HTTP \(status)).")
                return
            }
            sessionId = sid
            tokenMap = map
        } catch {
            if !cancelled {
                phase = .failed("Could not reach \(peer.alias): \(error.localizedDescription)")
            }
            return
        }

        activeSessionId = sessionId

        // 3. Upload each file sequentially with byte progress
        let totalBytes = max(1, files.reduce(Int64(0)) { $0 + $1.sizeBytes })
        var sentBytes: Int64 = 0
        for file in files {
            if cancelled { return }
            guard let token = tokenMap[file.id] else { continue }
            guard let upUrl = URL(string: "http://\(peer.ip):\(peer.port)/api/localsend/v2/upload?sessionId=\(sessionId)&fileId=\(file.id)&token=\(token)&offset=0") else {
                phase = .failed("Invalid upload URL.")
                return
            }
            phase = .uploading(progress: Double(sentBytes) / Double(totalBytes), fileName: file.fileName)
            var upReq = URLRequest(url: upUrl)
            upReq.httpMethod = "POST"
            upReq.setValue(file.mimeType, forHTTPHeaderField: "Content-Type")
            upReq.timeoutInterval = 300
            do {
                let (_, resp) = try await URLSession.shared.upload(for: upReq, fromFile: file.fileURL)
                let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard (200...299).contains(status) else {
                    phase = .failed("Upload failed for \(file.fileName) (HTTP \(status)).")
                    return
                }
                sentBytes += file.sizeBytes
                phase = .uploading(progress: min(1.0, Double(sentBytes) / Double(totalBytes)), fileName: file.fileName)
            } catch {
                if !cancelled {
                    phase = .failed("Upload error: \(error.localizedDescription)")
                }
                return
            }
        }

        activeSessionId = nil
        phase = .complete(fileCount: files.count)
    }

    private static func probe(ip: String, port: Int, timeout: TimeInterval) async -> LocalSendPeer? {
        guard let url = URL(string: "http://\(ip):\(port)/api/localsend/v2/info") else { return nil }
        var req = URLRequest(url: url)
        req.timeoutInterval = timeout
        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            guard (resp as? HTTPURLResponse)?.statusCode == 200,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let alias = obj["alias"] as? String,
                  let fp = obj["fingerprint"] as? String else { return nil }
            let advertPort = (obj["port"] as? Int) ?? port
            return LocalSendPeer(
                alias: alias,
                deviceModel: obj["deviceModel"] as? String,
                deviceType: obj["deviceType"] as? String,
                fingerprint: fp,
                ip: ip,
                port: advertPort
            )
        } catch {
            return nil
        }
    }

    /// Collects real project media files + a portable JSON manifest for Desktop handoff.
    static func collectProjectFiles(project: Project) -> [LocalSendFileSpec] {
        var specs: [LocalSendFileSpec] = []
        var seen: Set<String> = []
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

        for clip in project.clips {
            guard let raw = clip.mediaAssetId, !raw.isEmpty else { continue }
            let path = raw.hasPrefix("documents://")
                ? docs.appendingPathComponent(String(raw.dropFirst("documents://".count))).path
                : raw
            guard !seen.contains(path), FileManager.default.fileExists(atPath: path) else { continue }
            seen.insert(path)
            let url = URL(fileURLWithPath: path)
            let size = (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? Int64) ?? 0
            if size > 0 {
                specs.append(LocalSendFileSpec(
                    id: "f-\(specs.count + 1)",
                    fileName: LocalSendHelpers.sanitizeFileName(url.lastPathComponent),
                    fileURL: url,
                    sizeBytes: size,
                    mimeType: LocalSendHelpers.mimeType(for: url)
                ))
            }
        }

        // Write a lightweight portable project manifest alongside media.
        let safeProjName = LocalSendHelpers.sanitizeFileName(project.name.replacingOccurrences(of: " ", with: "_"))
        let manifestURL = FileManager.default.temporaryDirectory.appendingPathComponent("\(safeProjName).clypra.json")
        let manifest: [String: Any] = [
            "format": "clypra-mobile-handoff",
            "version": 1,
            "name": project.name,
            "width": project.width,
            "height": project.height,
            "fps": project.fps,
            "aspectRatio": project.aspectRatio,
            "clips": project.clips.map { c in
                [
                    "id": c.id,
                    "kind": c.kind.rawValue,
                    "name": c.name,
                    "startTimeSec": c.startTimeSec,
                    "durationSec": c.durationSec,
                    "trimStartSec": c.trimStartSec,
                    "scale": c.scale,
                    "offsetX": c.offsetX,
                    "offsetY": c.offsetY,
                    "rotationDeg": c.rotationDeg,
                    "opacity": c.opacity,
                    "blendMode": c.blendMode,
                    "textContent": c.textContent,
                    "mediaFile": c.mediaAssetId.map { URL(fileURLWithPath: $0).lastPathComponent } ?? "",
                ]
            },
        ]
        if let json = try? JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted]) {
            try? json.write(to: manifestURL, options: .atomic)
            specs.insert(LocalSendFileSpec(
                id: "manifest",
                fileName: manifestURL.lastPathComponent,
                fileURL: manifestURL,
                sizeBytes: Int64(json.count),
                mimeType: "application/json"
            ), at: 0)
        }
        return specs
    }

    static func latestExportFile() -> LocalSendFileSpec? {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("exports", isDirectory: true)
        guard let urls = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey, .fileSizeKey]) else {
            return nil
        }
        let mp4s = urls.filter { $0.pathExtension.lowercased() == "mp4" && !$0.lastPathComponent.hasPrefix(".") }
            .sorted {
                let d1 = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                let d2 = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
                return d1 > d2
            }
        guard let best = mp4s.first,
              let size = (try? best.resourceValues(forKeys: [.fileSizeKey]).fileSize).map(Int64.init), size > 0 else {
            return nil
        }
        return LocalSendFileSpec(
            id: "export-mp4",
            fileName: best.lastPathComponent,
            fileURL: best,
            sizeBytes: size,
            mimeType: "video/mp4"
        )
    }
}
