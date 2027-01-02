import Foundation
import CryptoKit

struct WhisperModelSpec: Identifiable, Equatable {
    let id: String // "tiny" or "base"
    let fileName: String
    let label: String
    let subtitle: String
    let approxMB: Int
    let url: String
    let sha256: String
}

enum WhisperModelCatalog {
    static let models: [WhisperModelSpec] = [
        WhisperModelSpec(
            id: "tiny",
            fileName: "ggml-tiny.bin",
            label: "Tiny (Fast)",
            subtitle: "Best for mobile speed · ~75 MB",
            approxMB: 75,
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin",
            sha256: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21"
        ),
        WhisperModelSpec(
            id: "base",
            fileName: "ggml-base.bin",
            label: "Base (Accurate)",
            subtitle: "Better punctuation · ~142 MB",
            approxMB: 142,
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
            sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe"
        ),
    ]

    static func spec(for id: String) -> WhisperModelSpec? {
        models.first { $0.id == id }
    }

    static func parseSegmentsJson(_ json: String, timelineOffsetSec: Double) -> [SubtitleCue] {
        struct RawWord: Decodable {
            let word: String
            let startSec: Double
            let endSec: Double
        }
        struct RawSeg: Decodable {
            let startSec: Double
            let endSec: Double
            let text: String
            let words: [RawWord]?
        }
        guard let data = json.data(using: .utf8),
              let rows = try? JSONDecoder().decode([RawSeg].self, from: data) else {
            return []
        }
        return rows.enumerated().compactMap { idx, row in
            let txt = row.text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !txt.isEmpty else { return nil }
            let s = max(0.0, timelineOffsetSec + row.startSec)
            let e = max(s + 0.08, timelineOffsetSec + row.endSec)
            let relWords: [CaptionWordTiming]? = row.words?.compactMap { w in
                let wt = w.word.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !wt.isEmpty else { return nil }
                let ws = max(0.0, w.startSec - row.startSec)
                let we = max(ws + 0.04, w.endSec - row.startSec)
                return CaptionWordTiming(word: wt, startSec: ws, endSec: we)
            }
            return SubtitleCue(
                id: "wh-\(idx)",
                startSec: s,
                endSec: e,
                text: txt,
                words: (relWords?.isEmpty == false) ? relWords : nil
            )
        }
    }
}

@MainActor
final class WhisperModelManager: NSObject, ObservableObject, URLSessionDownloadDelegate {
    static let shared = WhisperModelManager()

    private static let selectedModelDefaultsKey = "clypra.whisper.selectedModelId"

    @Published var selectedModelId: String = UserDefaults.standard.string(forKey: "clypra.whisper.selectedModelId") ?? "tiny" {
        didSet {
            UserDefaults.standard.set(selectedModelId, forKey: Self.selectedModelDefaultsKey)
        }
    }
    @Published var isDownloading: Bool = false
    @Published var downloadProgress: Double = 0
    @Published var downloadStatus: String = ""
    @Published var isTranscribing: Bool = false
    @Published var lastError: String? = nil
    @Published private(set) var installedIds: Set<String> = []

    private var downloadTask: URLSessionDownloadTask?
    private var downloadingSpec: WhisperModelSpec?
    private lazy var session: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 30
        cfg.timeoutIntervalForResource = 600
        return URLSession(configuration: cfg, delegate: self, delegateQueue: nil)
    }()

    override init() {
        super.init()
        refreshInstalled()
    }

    var modelsDir: URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        var dir = docs.appendingPathComponent("models/whisper", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        return dir
    }

    func modelURL(for spec: WhisperModelSpec) -> URL {
        modelsDir.appendingPathComponent(spec.fileName)
    }

    func refreshInstalled() {
        var found: Set<String> = []
        for spec in WhisperModelCatalog.models {
            let url = modelURL(for: spec)
            if let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
               let size = attrs[.size] as? Int64, size > 10 * 1024 * 1024 {
                found.insert(spec.id)
            }
        }
        installedIds = found
        if !found.isEmpty && !found.contains(selectedModelId) {
            selectedModelId = found.contains("base") ? "base" : (found.first ?? selectedModelId)
        }
    }

    func isInstalled(_ id: String) -> Bool {
        installedIds.contains(id)
    }

    func installedBytesLabel(for id: String) -> String? {
        guard let spec = WhisperModelCatalog.spec(for: id),
              let attrs = try? FileManager.default.attributesOfItem(atPath: modelURL(for: spec).path),
              let size = attrs[.size] as? Int64, size > 0 else { return nil }
        return String(format: "%.0f MB", Double(size) / 1_048_576.0)
    }

    func startDownload(modelId: String) {
        guard !isDownloading, let spec = WhisperModelCatalog.spec(for: modelId),
              let url = URL(string: spec.url) else { return }
        lastError = nil
        isDownloading = true
        downloadProgress = 0
        downloadStatus = "Connecting…"
        downloadingSpec = spec
        let task = session.downloadTask(with: url)
        downloadTask = task
        task.resume()
    }

    func cancelDownload() {
        downloadTask?.cancel()
        downloadTask = nil
        downloadingSpec = nil
        isDownloading = false
        downloadProgress = 0
        downloadStatus = ""
    }

    func deleteModel(id: String) {
        guard let spec = WhisperModelCatalog.spec(for: id) else { return }
        try? FileManager.default.removeItem(at: modelURL(for: spec))
        refreshInstalled()
    }

    func cancelTranscription() {
        ClypraEngineHost.cancelTranscribe()
    }

    func transcribe(clip: Clip, language: String? = nil) async -> Result<[SubtitleCue], ClypraBridgeError> {
        guard let spec = WhisperModelCatalog.spec(for: selectedModelId),
              isInstalled(spec.id) else {
            return .failure(.message("Download the Whisper model first."))
        }
        guard let rawPath = clip.mediaAssetId, !rawPath.isEmpty else {
            return .failure(.message("Selected clip has no media file."))
        }
        let resolvedPath: String
        if rawPath.hasPrefix("documents://") {
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            resolvedPath = docs.appendingPathComponent(String(rawPath.dropFirst("documents://".count))).path
        } else {
            resolvedPath = rawPath
        }
        let modelPath = modelURL(for: spec).path
        let startSec = clip.trimStartSec
        let durSec = max(0.5, clip.durationSec)
        let tlOffset = clip.startTimeSec
        isTranscribing = true
        lastError = nil
        defer { isTranscribing = false }

        let result: Result<String, ClypraBridgeError> = await withCheckedContinuation { cont in
            DispatchQueue.global(qos: .userInitiated).async {
                cont.resume(returning: ClypraEngineHost.transcribeJson(
                    modelPath: modelPath,
                    mediaPath: resolvedPath,
                    sourceStartSecs: startSec,
                    durationSecs: durSec,
                    language: language
                ))
            }
        }

        switch result {
        case .success(let json):
            let cues = WhisperModelCatalog.parseSegmentsJson(json, timelineOffsetSec: tlOffset)
            if cues.isEmpty {
                return .failure(.message("No speech detected in this clip."))
            }
            return .success(cues)
        case .failure(let err):
            let msg = err.localizedDescription
            lastError = msg
            return .failure(.message(msg))
        }
    }

    // MARK: - URLSessionDownloadDelegate
    nonisolated func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        let pct = totalBytesExpectedToWrite > 0 ? Double(totalBytesWritten) / Double(totalBytesExpectedToWrite) : 0
        let mbDone = Double(totalBytesWritten) / 1_048_576.0
        let mbTot = totalBytesExpectedToWrite > 0 ? Double(totalBytesExpectedToWrite) / 1_048_576.0 : 0
        Task { @MainActor in
            self.downloadProgress = min(0.99, max(0, pct))
            self.downloadStatus = mbTot > 0
                ? String(format: "%.0f / %.0f MB", mbDone, mbTot)
                : String(format: "%.0f MB", mbDone)
        }
    }

    nonisolated func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didFinishDownloadingTo location: URL
    ) {
        let fm = FileManager.default
        let tempCopy = fm.temporaryDirectory.appendingPathComponent("whisper-\(UUID().uuidString).part")
        do {
            try fm.moveItem(at: location, to: tempCopy)
            // Compute SHA-256 off main thread before finalizing
            var hasher = SHA256()
            let fh = try FileHandle(forReadingFrom: tempCopy)
            defer { try? fh.close() }
            while true {
                let chunk = try fh.read(upToCount: 64 * 1024) ?? Data()
                if chunk.isEmpty { break }
                hasher.update(data: chunk)
            }
            let digest = hasher.finalize().map { String(format: "%02x", $0) }.joined()
            Task { @MainActor in
                guard let spec = self.downloadingSpec else {
                    try? fm.removeItem(at: tempCopy)
                    return
                }
                guard digest.caseInsensitiveCompare(spec.sha256) == .orderedSame else {
                    try? fm.removeItem(at: tempCopy)
                    self.isDownloading = false
                    self.downloadTask = nil
                    self.downloadingSpec = nil
                    self.downloadStatus = ""
                    self.lastError = "Download checksum mismatch — please retry."
                    return
                }
                let dest = self.modelURL(for: spec)
                try? fm.removeItem(at: dest)
                do {
                    try fm.moveItem(at: tempCopy, to: dest)
                    self.downloadProgress = 1.0
                    self.refreshInstalled()
                } catch {
                    try? fm.removeItem(at: tempCopy)
                    self.lastError = "Could not save model file."
                }
                self.isDownloading = false
                self.downloadTask = nil
                self.downloadingSpec = nil
                self.downloadStatus = ""
            }
        } catch {
            Task { @MainActor in
                self.isDownloading = false
                self.downloadTask = nil
                self.downloadingSpec = nil
                self.downloadStatus = ""
                self.lastError = "Model download failed."
            }
        }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error else { return }
        let ns = error as NSError
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        Task { @MainActor in
            self.isDownloading = false
            self.downloadTask = nil
            self.downloadingSpec = nil
            self.downloadStatus = ""
            self.lastError = error.localizedDescription
        }
    }
}
