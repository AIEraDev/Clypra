import Foundation
import AVFoundation
import Combine

/// Native iOS microphone voice-over recorder outputting 48 kHz AAC `.m4a` files
/// under `Documents/media/vo_<id>.m4a` so recorded clips play immediately in `AudioPlaybackEngine`
/// and export cleanly in `VideoExportEngine`.
@MainActor
final class VoiceOverRecorder: ObservableObject {
    static let shared = VoiceOverRecorder()

    struct RecordingResult {
        let filePath: String
        let fileName: String
        let durationSec: Double
    }

    enum PermissionState {
        case unknown
        case granted
        case denied
    }

    @Published private(set) var isRecording: Bool = false
    @Published private(set) var elapsedSec: Double = 0
    @Published private(set) var level: Float = 0
    @Published private(set) var permissionState: PermissionState = .unknown

    private var recorder: AVAudioRecorder?
    private var activeURL: URL?
    private var startedAt: Date?
    private var meterTimer: Timer?

    private init() {
        refreshPermissionState()
    }

    func refreshPermissionState() {
        if #available(iOS 17.0, *) {
            switch AVAudioApplication.shared.recordPermission {
            case .granted: permissionState = .granted
            case .denied: permissionState = .denied
            case .undetermined: permissionState = .unknown
            @unknown default: permissionState = .unknown
            }
        } else {
            switch AVAudioSession.sharedInstance().recordPermission {
            case .granted: permissionState = .granted
            case .denied: permissionState = .denied
            case .undetermined: permissionState = .unknown
            @unknown default: permissionState = .unknown
            }
        }
    }

    func requestPermission() async -> Bool {
        let granted: Bool
        if #available(iOS 17.0, *) {
            granted = await AVAudioApplication.requestRecordPermission()
        } else {
            granted = await withCheckedContinuation { cont in
                AVAudioSession.sharedInstance().requestRecordPermission { ok in
                    cont.resume(returning: ok)
                }
            }
        }
        permissionState = granted ? .granted : .denied
        ClypraEngineHost.devLog(category: "audio", msg: "mic_permission", fieldsJson: "{\"granted\":\(granted)}")
        return granted
    }

    func start() -> Bool {
        if isRecording { stopAndDiscard() }
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let mediaDir = docs.appendingPathComponent("media", isDirectory: true)
        try? FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        let fileName = "vo_\(UUID().uuidString.prefix(8).lowercased()).m4a"
        let outURL = mediaDir.appendingPathComponent(fileName)

        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
            try session.setActive(true)

            let settings: [String: Any] = [
                AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                AVSampleRateKey: 48_000.0,
                AVNumberOfChannelsKey: 1,
                AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
                AVEncoderBitRateKey: 96_000
            ]
            let rec = try AVAudioRecorder(url: outURL, settings: settings)
            rec.isMeteringEnabled = true
            guard rec.prepareToRecord(), rec.record() else {
                try? FileManager.default.removeItem(at: outURL)
                ClypraEngineHost.devLog(category: "audio", level: "error", msg: "voiceover_error", fieldsJson: "{\"stage\":\"record_start_false\"}")
                return false
            }

            recorder = rec
            activeURL = outURL
            startedAt = Date()
            elapsedSec = 0
            level = 0
            isRecording = true

            meterTimer?.invalidate()
            meterTimer = Timer.scheduledTimer(withTimeInterval: 0.08, repeats: true) { [weak self] _ in
                Task { @MainActor [weak self] in
                    guard let self, let r = self.recorder, self.isRecording else { return }
                    r.updateMeters()
                    let db = r.averagePower(forChannel: 0)
                    let norm = max(0.0, min(1.0, (db + 55.0) / 53.0))
                    self.level = norm
                    if let s = self.startedAt {
                        self.elapsedSec = max(0.0, Date().timeIntervalSince(s))
                    }
                }
            }
            ClypraEngineHost.devLog(category: "audio", msg: "voiceover_start", fieldsJson: "{\"file\":\"\(fileName)\",\"sr\":48000,\"ch\":1}")
            return true
        } catch {
            try? FileManager.default.removeItem(at: outURL)
            let safe = error.localizedDescription.replacingOccurrences(of: "\"", with: "'").prefix(140)
            ClypraEngineHost.devLog(category: "audio", level: "error", msg: "voiceover_error", fieldsJson: "{\"stage\":\"start\",\"reason\":\"\(safe)\"}")
            return false
        }
    }

    func stopAndSave() -> RecordingResult? {
        guard let rec = recorder else { return nil }
        let url = activeURL
        let elapsed = startedAt.map { Date().timeIntervalSince($0) } ?? elapsedSec
        meterTimer?.invalidate()
        meterTimer = nil
        rec.stop()
        recorder = nil
        activeURL = nil
        startedAt = nil
        isRecording = false
        level = 0
        elapsedSec = 0
        restorePlaybackSession()

        guard let url, FileManager.default.fileExists(atPath: url.path) else { return nil }
        let bytes = ((try? FileManager.default.attributesOfItem(atPath: url.path)[.size]) as? NSNumber)?.int64Value ?? 0
        guard bytes >= 1024, elapsed >= 0.35 else {
            try? FileManager.default.removeItem(at: url)
            ClypraEngineHost.devLog(category: "audio", level: "warn", msg: "voiceover_discarded", fieldsJson: String(format: "{\"reason\":\"too_short\",\"elapsed\":%.2f,\"bytes\":%lld}", elapsed, bytes))
            return nil
        }

        let probed: Double = {
            guard let f = try? AVAudioFile(forReading: url), f.processingFormat.sampleRate > 0 else { return 0 }
            return Double(f.length) / f.processingFormat.sampleRate
        }()
        let dur = (probed.isFinite && probed > 0.2) ? probed : elapsed
        ClypraEngineHost.devLog(category: "audio", msg: "voiceover_saved", fieldsJson: String(format: "{\"file\":\"%@\",\"dur\":%.3f,\"bytes\":%lld}", url.lastPathComponent, dur, bytes))
        return RecordingResult(filePath: url.path, fileName: url.lastPathComponent, durationSec: dur)
    }

    func stopAndDiscard() {
        meterTimer?.invalidate()
        meterTimer = nil
        recorder?.stop()
        recorder = nil
        if let url = activeURL {
            try? FileManager.default.removeItem(at: url)
            ClypraEngineHost.devLog(category: "audio", msg: "voiceover_discarded", fieldsJson: "{\"reason\":\"user_cancel\"}")
        }
        activeURL = nil
        startedAt = nil
        isRecording = false
        level = 0
        elapsedSec = 0
        restorePlaybackSession()
    }

    private func restorePlaybackSession() {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback, options: [.mixWithOthers])
    }
}
