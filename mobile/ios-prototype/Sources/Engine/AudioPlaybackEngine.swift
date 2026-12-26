import Foundation
import AVFoundation
import Accelerate

/// Native iOS audio playback engine backed by Rust FFmpeg PCM decode and `AVAudioEngine`.
///
/// Reliability invariants for instant Play / Pause / Resume:
/// - Configures `AVAudioSession` once (never reconfigures category on every Play tap).
/// - Zero `DispatchQueue.main.sync` from background decode queues (uses locked timestamps).
/// - Bounded streaming backpressure (`maxQueuedBuffers = 2`): low RAM and instant cancellation.
/// - Resets `AVAudioPlayerNode` cleanly before starting each session so `playerTime(forNodeTime:)`
///   always starts from frame `0` with zero stale drift across rapid Play/Pause toggles.
/// - Strictly monotonic `currentTimelineTimeSec()` within a session.
final class AudioPlaybackEngine {
    static let shared = AudioPlaybackEngine()

    private let sampleRate: Double = 48_000
    private let channels: UInt32 = 2
    private let initialChunkSec: Double = 1.5
    private let nextChunkSec: Double = 4.0
    private let maxQueuedBuffers: Int = 2

    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let decodeQueue = DispatchQueue(label: "com.clypra.audio-decode", qos: .userInitiated, attributes: .concurrent)
    private let lock = NSLock()

    private var format: AVAudioFormat?
    private var attached = false
    private var sessionConfigured = false
    private var sessionId: UInt64 = 0
    private var clockStartTimelineSec: Double = 0
    private var lastReportedTimelineSec: Double = 0
    private var isAudioClockActive = false
    private var liveSessionStartWall: Double = 0
    private var liveSessionStartTimeline: Double = 0

    private init() {
        format = AVAudioFormat(
            commonFormat: .pcmFormatFloat32,
            sampleRate: sampleRate,
            channels: channels,
            interleaved: false
        )
    }

    func start(project: Project, at timelineSec: Double, currentPlayhead: @escaping () -> Double) {
        stop()
        let sid: UInt64 = lock.withLock {
            sessionId &+= 1
            liveSessionStartWall = CACurrentMediaTime()
            liveSessionStartTimeline = timelineSec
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
            guard let self, self.isActive(sid) else { return }

            let firstInterleaved = ClypraEngineHost.decodeAudioF32(
                path: path,
                sourceStartSecs: max(0, clip.trimStartSec + offsetInClip),
                durationSecs: firstDur,
                sampleRate: UInt32(self.sampleRate),
                channels: UInt16(self.channels)
            )
            guard self.isActive(sid), !firstInterleaved.isEmpty else { return }

            // Compute elapsed time lock-free (no DispatchQueue.main.sync stall/deadlock!)
            let elapsedWall = self.lock.withLock { max(0, CACurrentMediaTime() - self.liveSessionStartWall) }
            let elapsedSec = min(max(0, firstDur - 0.05), elapsedWall)
            let skipFrames = Int((elapsedSec * self.sampleRate).rounded())
            let anchorTimelineSec = timelineSec + Double(skipFrames) / self.sampleRate

            guard let firstBuffer = self.makePlanarBuffer(
                from: firstInterleaved,
                skipFrames: skipFrames,
                gain: gain
            ) else { return }

            let queueSem = DispatchSemaphore(value: self.maxQueuedBuffers - 1)
            DispatchQueue.main.async { [weak self] in
                guard let self, self.isActive(sid) else {
                    queueSem.signal()
                    return
                }
                self.startPlayer(
                    with: firstBuffer,
                    sid: sid,
                    anchorTimelineSec: anchorTimelineSec,
                    volume: gain,
                    onConsumed: { queueSem.signal() }
                )
            }

            // Phase 2: bounded lookahead streaming (never decodes the entire clip eagerly).
            var cursorTimeline = timelineSec + firstDur
            while self.isActive(sid) && cursorTimeline < clipEndTimeline - 0.02 {
                // Wait for a slot with short timeout so Pause exits immediately.
                while self.isActive(sid) {
                    if queueSem.wait(timeout: .now() + .milliseconds(80)) == .success { break }
                }
                guard self.isActive(sid) else { break }

                let chunkDur = min(self.nextChunkSec, clipEndTimeline - cursorTimeline)
                let srcStart = max(0, clip.trimStartSec + (cursorTimeline - clip.startTimeSec))
                let pcm = ClypraEngineHost.decodeAudioF32(
                    path: path,
                    sourceStartSecs: srcStart,
                    durationSecs: chunkDur,
                    sampleRate: UInt32(self.sampleRate),
                    channels: UInt16(self.channels)
                )
                guard self.isActive(sid), !pcm.isEmpty,
                      let buf = self.makePlanarBuffer(from: pcm, skipFrames: 0, gain: gain) else {
                    queueSem.signal()
                    break
                }
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.isActive(sid) else {
                        queueSem.signal()
                        return
                    }
                    self.player.scheduleBuffer(buf, at: nil, options: []) {
                        queueSem.signal()
                    }
                }
                cursorTimeline += chunkDur
            }
        }
    }

    private func isActive(_ sid: UInt64) -> Bool {
        lock.withLock { sessionId == sid }
    }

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
            vDSP_vsmul(base + startIdx, 2, &g, ch0, 1, count)
            vDSP_vsmul(base + startIdx + 1, 2, &g, ch1, 1, count)
        }
        return buffer
    }

    private func startPlayer(
        with buffer: AVAudioPCMBuffer,
        sid: UInt64,
        anchorTimelineSec: Double,
        volume: Float,
        onConsumed: @escaping () -> Void
    ) {
        guard let fmt = format, isActive(sid) else {
            onConsumed()
            return
        }
        if !sessionConfigured {
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
            try? AVAudioSession.sharedInstance().setActive(true)
            sessionConfigured = true
        }
        if !attached {
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: fmt)
            attached = true
        }
        if !engine.isRunning {
            try? AVAudioSession.sharedInstance().setActive(true)
            do {
                try engine.start()
            } catch {
                onConsumed()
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
        player.reset()
        player.volume = volume
        player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: onConsumed)
        player.play()

        lock.withLock {
            clockStartTimelineSec = anchorTimelineSec
            lastReportedTimelineSec = anchorTimelineSec
            isAudioClockActive = true
        }
        ClypraEngineHost.devLog(
            category: "audio",
            msg: "audio_clock_started",
            fieldsJson: String(format: "{\"t\":%.3f,\"frames\":%u,\"sr\":%d,\"chunked\":true}", anchorTimelineSec, buffer.frameLength, Int(sampleRate))
        )
    }

    /// Monotonic hardware-locked audio timeline timestamp, or `nil` when falling back to wall clock.
    func currentTimelineTimeSec() -> Double? {
        let (active, base, last) = lock.withLock { (isAudioClockActive, clockStartTimelineSec, lastReportedTimelineSec) }
        guard active,
              player.isPlaying,
              let renderTime = player.lastRenderTime,
              renderTime.isSampleTimeValid,
              let playerTime = player.playerTime(forNodeTime: renderTime),
              playerTime.sampleTime >= 0 else {
            return nil
        }
        let candidate = base + Double(playerTime.sampleTime) / playerTime.sampleRate
        if candidate >= last {
            lock.withLock { lastReportedTimelineSec = candidate }
            return candidate
        }
        return last
    }

    func stop() {
        lock.withLock {
            sessionId &+= 1
            isAudioClockActive = false
        }
        if attached {
            let doStop = { [weak self] in
                guard let self, self.attached else { return }
                self.player.stop()
            }
            if Thread.isMainThread { doStop() } else { DispatchQueue.main.async(execute: doStop) }
        }
    }
}
