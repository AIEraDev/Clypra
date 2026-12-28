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
        let audibleClips = project.clips
            .filter { c in
                (c.kind == .video || c.kind == .audio) &&
                !mutedTracks.contains(c.trackId) &&
                c.volume > 0.001 &&
                (c.mediaAssetId?.hasPrefix("/") == true) &&
                c.durationSec > 0.005
            }
            .sorted { $0.startTimeSec < $1.startTimeSec }
        let timelineEnd = audibleClips.map { $0.startTimeSec + $0.durationSec }.max() ?? 0
        guard timelineEnd > timelineSec + 0.01 else {
            return
        }

        let firstDur = min(initialChunkSec, max(0.1, timelineEnd - timelineSec))

        decodeQueue.async { [weak self] in
            guard let self, self.isActive(sid) else { return }

            let firstInterleaved = self.mixTimelineChunk(
                clips: audibleClips,
                chunkStart: timelineSec,
                chunkDur: firstDur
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
                gain: 1.0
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
                    anchorTimelineSec: max(anchorTimelineSec, currentPlayhead()),
                    volume: 1.0,
                    onConsumed: { queueSem.signal() }
                )
            }

            // Phase 2: seamless multi-clip bounded lookahead streaming across splits, cuts, gaps, and overlays.
            var cursorTimeline = timelineSec + firstDur
            while self.isActive(sid) && cursorTimeline < timelineEnd - 0.01 {
                // Wait for a slot with short timeout so Pause exits immediately.
                while self.isActive(sid) {
                    if queueSem.wait(timeout: .now() + .milliseconds(80)) == .success { break }
                }
                guard self.isActive(sid) else { break }

                let chunkDur = min(self.nextChunkSec, timelineEnd - cursorTimeline)
                guard chunkDur > 0.005 else { break }
                let pcm = self.mixTimelineChunk(
                    clips: audibleClips,
                    chunkStart: cursorTimeline,
                    chunkDur: chunkDur
                )
                guard self.isActive(sid), !pcm.isEmpty,
                      let buf = self.makePlanarBuffer(from: pcm, skipFrames: 0, gain: 1.0) else {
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

    /// Mixes all audible clips overlapping `[chunkStart, chunkStart + chunkDur)` into interleaved stereo F32.
    /// Emits exact silence across gaps and seamlessly bridges consecutive split/cut boundaries.
    private func mixTimelineChunk(clips: [Clip], chunkStart: Double, chunkDur: Double) -> [Float] {
        let ch = Int(channels)
        let totalFrames = max(1, Int((chunkDur * sampleRate).rounded()))
        let totalSamples = totalFrames * ch
        let chunkEnd = chunkStart + chunkDur

        let overlapping = clips.filter { c in
            c.startTimeSec < chunkEnd && (c.startTimeSec + c.durationSec) > chunkStart
        }
        guard !overlapping.isEmpty else {
            return [Float](repeating: 0, count: totalSamples)
        }

        // Fast zero-copy path when a single clip covers the entire chunk.
        if overlapping.count == 1 {
            let clip = overlapping[0]
            let clipEnd = clip.startTimeSec + clip.durationSec
            if clip.startTimeSec <= chunkStart + 0.001 && clipEnd >= chunkEnd - 0.001,
               let path = clip.mediaAssetId {
                let speed = Double(max(0.1, clip.speed))
                let srcStart = max(0, clip.trimStartSec + (chunkStart - clip.startTimeSec) * speed)
                let decoded = ClypraEngineHost.decodeAudioF32(
                    path: path,
                    sourceStartSecs: srcStart,
                    durationSecs: chunkDur,
                    sampleRate: UInt32(sampleRate),
                    channels: UInt16(channels)
                )
                if !decoded.isEmpty {
                    let baseGain = min(1.0, max(0.0, clip.volume))
                    let fadeIn = Double(max(0, clip.fadeInSec ?? 0))
                    let fadeOut = Double(max(0, clip.fadeOutSec ?? 0))
                    let pan = max(-1.0, min(1.0, clip.pan ?? 0))
                    let hasSimple = abs(baseGain - 1.0) < 0.001 && fadeIn < 0.005 && fadeOut < 0.005 && abs(pan) < 0.005
                    if hasSimple {
                        return decoded
                    }
                    let lPan = pan > 0 ? (1.0 - pan) : 1.0
                    let rPan = pan < 0 ? (1.0 + pan) : 1.0
                    let frames = decoded.count / ch
                    var out = decoded
                    for f in 0..<frames {
                        let t = (chunkStart - clip.startTimeSec) + Double(f) / sampleRate
                        let rem = clip.durationSec - t
                        var env: Float = baseGain
                        if fadeIn > 0.005 && t < fadeIn {
                            env *= Float(max(0, min(1, t / fadeIn)))
                        }
                        if fadeOut > 0.005 && rem < fadeOut {
                            env *= Float(max(0, min(1, rem / fadeOut)))
                        }
                        let idx = f * ch
                        out[idx] = decoded[idx] * env * lPan
                        if ch > 1 { out[idx + 1] = decoded[idx + 1] * env * rPan }
                    }
                    return out
                }
            }
        }

        var mix = [Float](repeating: 0, count: totalSamples)
        for clip in overlapping {
            guard let path = clip.mediaAssetId else { continue }
            let ovStart = max(chunkStart, clip.startTimeSec)
            let ovEnd = min(chunkEnd, clip.startTimeSec + clip.durationSec)
            let ovDur = ovEnd - ovStart
            if ovDur <= 0.002 { continue }

            let speed = Double(max(0.1, clip.speed))
            let srcStart = max(0, clip.trimStartSec + (ovStart - clip.startTimeSec) * speed)
            let decoded = ClypraEngineHost.decodeAudioF32(
                path: path,
                sourceStartSecs: srcStart,
                durationSecs: ovDur,
                sampleRate: UInt32(sampleRate),
                channels: UInt16(channels)
            )
            if decoded.isEmpty { continue }

            let dstFrameOffset = max(0, Int(((ovStart - chunkStart) * sampleRate).rounded()))
            let dstSampleOffset = dstFrameOffset * ch
            if dstSampleOffset >= totalSamples { continue }
            let count = min(decoded.count, totalSamples - dstSampleOffset)
            let baseGain = min(1.0, max(0.0, clip.volume))
            let fadeIn = Double(max(0, clip.fadeInSec ?? 0))
            let fadeOut = Double(max(0, clip.fadeOutSec ?? 0))
            let pan = max(-1.0, min(1.0, clip.pan ?? 0))
            let lPan = pan > 0 ? (1.0 - pan) : 1.0
            let rPan = pan < 0 ? (1.0 + pan) : 1.0
            for i in 0..<count {
                let f = i / ch
                let t = (ovStart - clip.startTimeSec) + Double(f) / sampleRate
                let rem = clip.durationSec - t
                var env: Float = baseGain
                if fadeIn > 0.005 && t < fadeIn { env *= Float(max(0, min(1, t / fadeIn))) }
                if fadeOut > 0.005 && rem < fadeOut { env *= Float(max(0, min(1, rem / fadeOut))) }
                let panGain = (i % ch == 0) ? lPan : rPan
                mix[dstSampleOffset + i] = max(-1.0, min(1.0, mix[dstSampleOffset + i] + decoded[i] * env * panGain))
            }
        }
        return mix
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
