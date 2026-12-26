import Foundation
import AVFoundation

/// Native iOS audio playback engine backed by Rust FFmpeg PCM decode and
/// `AVAudioEngine`. Exposes a hardware-locked master audio clock so video
/// playback tracks real audio samples with zero drift (mirroring desktop `PlaybackClock`).
final class AudioPlaybackEngine {
    static let shared = AudioPlaybackEngine()

    private let sampleRate: Double = 48_000
    private let channels: UInt32 = 2
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let decodeQueue = DispatchQueue(label: "com.clypra.audio-decode", qos: .userInitiated)
    private let lock = NSLock()

    private var format: AVAudioFormat?
    private var attached = false
    private var sessionId: UInt64 = 0
    private var clockStartTimelineSec: Double = 0
    private var isAudioClockActive = false
    private var currentClipVolume: Float = 1.0

    private init() {
        format = AVAudioFormat(
            commonFormat: .pcmFormatFloat32,
            sampleRate: sampleRate,
            channels: channels,
            interleaved: false
        )
    }

    /// Start playback for the active audible clip at `timelineSec`.
    /// Decodes asynchronously on a utility queue so play button stays instant.
    func start(project: Project, at timelineSec: Double) {
        stop()
        let sid: UInt64 = lock.withLock {
            sessionId &+= 1
            return sessionId
        }
        let mutedTracks = Set(project.tracks.filter { $0.muted }.map { $0.id })
        guard let clip = project.clips.first(where: { c in
            (c.kind == .video || c.kind == .audio) &&
            !mutedTracks.contains(c.trackId) &&
            c.volume > 0.001 &&
            (c.mediaAssetId?.hasPrefix("/") == true) &&
            timelineSec >= c.startTimeSec &&
            timelineSec < c.startTimeSec + c.durationSec
        }), let path = clip.mediaAssetId else {
            return
        }

        let offsetInClip = max(0, timelineSec - clip.startTimeSec)
        let sourceStart = max(0, clip.trimStartSec + offsetInClip)
        let remainingDur = max(0.1, min(60.0, clip.durationSec - offsetInClip))
        let gain = min(1.0, max(0.0, clip.volume))

        decodeQueue.async { [weak self] in
            guard let self else { return }
            let interleaved = ClypraEngineHost.decodeAudioF32(
                path: path,
                sourceStartSecs: sourceStart,
                durationSecs: remainingDur,
                sampleRate: UInt32(self.sampleRate),
                channels: UInt16(self.channels)
            )
            let stillActive = self.lock.withLock { self.sessionId == sid }
            guard stillActive, !interleaved.isEmpty else { return }

            let frameCount = interleaved.count / Int(self.channels)
            guard frameCount > 0,
                  let fmt = self.format,
                  let buffer = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: AVAudioFrameCount(frameCount)),
                  let ch0 = buffer.floatChannelData?[0],
                  let ch1 = buffer.floatChannelData?[1] else { return }

            buffer.frameLength = AVAudioFrameCount(frameCount)
            for i in 0..<frameCount {
                ch0[i] = interleaved[i * 2] * gain
                ch1[i] = interleaved[i * 2 + 1] * gain
            }

            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                let ok = self.lock.withLock { self.sessionId == sid }
                guard ok else { return }
                self.playBuffer(buffer, startTimelineSec: timelineSec, volume: gain)
            }
        }
    }

    private func playBuffer(_ buffer: AVAudioPCMBuffer, startTimelineSec: Double, volume: Float) {
        guard let fmt = format else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)

        if !attached {
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: fmt)
            attached = true
        }
        if !engine.isRunning {
            do {
                try engine.start()
            } catch {
                ClypraEngineHost.devLog(
                    category: "audio",
                    level: "warn",
                    msg: "avaudioengine_start_failed",
                    fieldsJson: "{\"err\":\"\(error.localizedDescription.replacingOccurrences(of: "\"", with: "'"))\"}"
                )
                return
            }
        }

        player.stop()
        player.volume = volume
        currentClipVolume = volume
        player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        player.play()

        lock.withLock {
            clockStartTimelineSec = startTimelineSec
            isAudioClockActive = true
        }
        ClypraEngineHost.devLog(
            category: "audio",
            msg: "audio_clock_started",
            fieldsJson: String(format: "{\"t\":%.3f,\"frames\":%u,\"sr\":%d}", startTimelineSec, buffer.frameLength, Int(sampleRate))
        )
    }

    /// Returns the hardware-locked audio timeline timestamp in seconds, or `nil`
    /// if no real audio buffer is currently playing (caller falls back to wall clock).
    func currentTimelineTimeSec() -> Double? {
        let (active, base) = lock.withLock { (isAudioClockActive, clockStartTimelineSec) }
        guard active,
              player.isPlaying,
              let renderTime = player.lastRenderTime,
              renderTime.isSampleTimeValid,
              let playerTime = player.playerTime(forNodeTime: renderTime),
              playerTime.sampleTime >= 0 else {
            return nil
        }
        return base + Double(playerTime.sampleTime) / playerTime.sampleRate
    }

    func stop() {
        lock.withLock {
            sessionId &+= 1
            isAudioClockActive = false
        }
        if attached && player.isPlaying {
            player.stop()
        }
    }
}
