import Foundation
import AVFoundation
import Accelerate

/// Native iOS audio playback engine backed by Rust FFmpeg PCM decode and
/// `AVAudioEngine`.
///
/// Key invariants (aligned with desktop `PlaybackClock` / `AudioPreviewSyncEngine`):
/// - Fast chunked startup: decodes an initial 4s chunk first, then chains 12s
///   chunks gaplessly via `AVAudioPlayerNode.scheduleBuffer`.
/// - Zero main-thread copy stalls: uses `Accelerate` (`cblas_scopy`) off the
///   main thread to de-interleave stereo PCM into `AVAudioPCMBuffer`.
/// - Zero backward snap: skips any elapsed frames when the first buffer starts
///   so `playheadSec` never jumps backward or forces a backward video seek.
final class AudioPlaybackEngine {
    static let shared = AudioPlaybackEngine()

    private let sampleRate: Double = 48_000
    private let channels: UInt32 = 2
    private let initialChunkSec: Double = 4.0
    private let nextChunkSec: Double = 12.0
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let decodeQueue = DispatchQueue(label: "com.clypra.audio-decode", qos: .userInitiated)
    private let lock = NSLock()

    private var format: AVAudioFormat?
    private var attached = false
    private var sessionId: UInt64 = 0
    private var clockStartTimelineSec: Double = 0
    private var isAudioClockActive = false

    private init() {
        format = AVAudioFormat(
            commonFormat: .pcmFormatFloat32,
            sampleRate: sampleRate,
            channels: channels,
            interleaved: false
        )
    }

    /// Start chunked playback for the active audible clip at `timelineSec`.
    /// `currentPlayhead` supplies the live video playhead at the instant the
    /// first buffer starts so audio catches up instead of snapping video back.
    func start(project: Project, at timelineSec: Double, currentPlayhead: @escaping () -> Double) {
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

        let clipEndTimeline = clip.startTimeSec + clip.durationSec
        let offsetInClip = max(0, timelineSec - clip.startTimeSec)
        let firstDur = min(initialChunkSec, max(0.1, clipEndTimeline - timelineSec))
        let gain = min(1.0, max(0.0, clip.volume))

        decodeQueue.async { [weak self] in
            guard let self else { return }

            // Phase 1: fast initial chunk decode
            let firstInterleaved = ClypraEngineHost.decodeAudioF32(
                path: path,
                sourceStartSecs: max(0, clip.trimStartSec + offsetInClip),
                durationSecs: firstDur,
                sampleRate: UInt32(self.sampleRate),
                channels: UInt16(self.channels)
            )
            guard self.isActive(sid), !firstInterleaved.isEmpty else { return }

            // Build trimmed first buffer on decodeQueue (skipping elapsed frames)
            let liveNow = self.readPlayheadOnMain(currentPlayhead)
            let elapsedSec = max(0, min(firstDur - 0.05, liveNow - timelineSec))
            let skipFrames = Int((elapsedSec * self.sampleRate).rounded())
            let anchorTimelineSec = timelineSec + Double(skipFrames) / self.sampleRate

            guard let firstBuffer = self.makePlanarBuffer(
                from: firstInterleaved,
                skipFrames: skipFrames,
                gain: gain
            ) else { return }

            DispatchQueue.main.async { [weak self] in
                guard let self, self.isActive(sid) else { return }
                self.startPlayer(with: firstBuffer, anchorTimelineSec: anchorTimelineSec, volume: gain)
            }

            // Phase 2: gaplessly decode & queue remaining chunks
            var cursorTimeline = timelineSec + firstDur
            while self.isActive(sid) && cursorTimeline < clipEndTimeline - 0.02 {
                let chunkDur = min(self.nextChunkSec, clipEndTimeline - cursorTimeline)
                let srcStart = max(0, clip.trimStartSec + (cursorTimeline - clip.startTimeSec))
                let pcm = ClypraEngineHost.decodeAudioF32(
                    path: path,
                    sourceStartSecs: srcStart,
                    durationSecs: chunkDur,
                    sampleRate: UInt32(self.sampleRate),
                    channels: UInt16(self.channels)
                )
                guard self.isActive(sid), !pcm.isEmpty else { break }
                guard let buf = self.makePlanarBuffer(from: pcm, skipFrames: 0, gain: gain) else { break }
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.isActive(sid) else { return }
                    self.player.scheduleBuffer(buf, at: nil, options: [], completionHandler: nil)
                }
                cursorTimeline += chunkDur
            }
        }
    }

    private func readPlayheadOnMain(_ provider: @escaping () -> Double) -> Double {
        var value: Double = 0
        if Thread.isMainThread {
            return provider()
        }
        DispatchQueue.main.sync {
            value = provider()
        }
        return value
    }

    private func isActive(_ sid: UInt64) -> Bool {
        lock.withLock { sessionId == sid }
    }

    /// Vectorized Accelerate de-interleave (`cblas_scopy` with stride 2 -> 1).
    private func makePlanarBuffer(from interleaved: [Float], skipFrames: Int, gain: Float) -> AVAudioPCMBuffer? {
        let totalFrames = interleaved.count / Int(channels)
        let clampedSkip = max(0, min(totalFrames, skipFrames))
        let frameCount = totalFrames - clampedSkip
        guard frameCount > 0,
              let fmt = format,
              let buffer = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: AVAudioFrameCount(frameCount)),
              let ch0 = buffer.floatChannelData?[0],
              let ch1 = buffer.floatChannelData?[1] else {
            return nil
        }
        buffer.frameLength = AVAudioFrameCount(frameCount)
        let count = vDSP_Length(frameCount)
        let startIdx = clampedSkip * 2
        var g = gain
        interleaved.withUnsafeBufferPointer { raw in
            guard let base = raw.baseAddress else { return }
            // Single vectorized pass: de-interleave stereo (stride 2 -> 1) and apply gain.
            vDSP_vsmul(base + startIdx, 2, &g, ch0, 1, count)
            vDSP_vsmul(base + startIdx + 1, 2, &g, ch1, 1, count)
        }
        return buffer
    }

    private func startPlayer(with buffer: AVAudioPCMBuffer, anchorTimelineSec: Double, volume: Float) {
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
        player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        player.play()

        lock.withLock {
            clockStartTimelineSec = anchorTimelineSec
            isAudioClockActive = true
        }
        ClypraEngineHost.devLog(
            category: "audio",
            msg: "audio_clock_started",
            fieldsJson: String(format: "{\"t\":%.3f,\"frames\":%u,\"sr\":%d}", anchorTimelineSec, buffer.frameLength, Int(sampleRate))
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
