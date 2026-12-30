import Foundation
import AVFoundation
import CoreImage
import MediaToolbox
import QuartzCore
import UIKit
import Photos
import VideoToolbox

/// Native hardware-accelerated iOS video exporter (`AVMutableComposition` +
/// `AVMutableVideoComposition` + `AVMutableAudioMix` + `AVVideoCompositionCoreAnimationTool`).
///
/// Non-negotiable invariants:
/// - Export ALWAYS reads original source paths (`clip.mediaAssetId`), NEVER proxy files.
/// - Never mutates `PrototypeStore` timeline state.
/// - Writes atomically (`*.tmp.mp4` -> `*.mp4`) under `Documents/exports/`.
@MainActor
final class VideoExportEngine: ObservableObject {
    static let shared = VideoExportEngine()

    private var activeWriter: AVAssetWriter?
    private var activeReader: AVAssetReader?
    private var pollTask: Task<Void, Never>?
    private var exportGeneration: Int = 0
    private var bgTaskId: UIBackgroundTaskIdentifier = .invalid
    private var cancelled = false

    private init() {}

    static func exportsDirectory() -> URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let dir = docs.appendingPathComponent("exports", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    @discardableResult
    static func cleanupOrphans(olderThanSec: TimeInterval = 3600) -> Int {
        ExportPreflight.cleanupOrphanTempFiles(in: exportsDirectory(), olderThanSec: olderThanSec)
    }

    /// Probes the highest real source resolution & frame rate across local video/image clips
    /// so Export can recommend the best honest output quality and warn on pointless upscaling.
    static func inspectSourceProfile(project: Project?) async -> ExportSourceProfile? {
        guard let proj = project else { return nil }
        var maxShort = 0
        var maxFps = 0
        var vCount = 0
        var iCount = 0
        let hiddenIds = Set(proj.tracks.filter { $0.isHidden }.map { $0.id })

        for clip in proj.clips where !hiddenIds.contains(clip.trackId) {
            guard let path = clip.mediaAssetId, path.hasPrefix("/"),
                  FileManager.default.fileExists(atPath: path) else { continue }
            if clip.kind == .video {
                vCount += 1
                let asset = AVURLAsset(url: URL(fileURLWithPath: path))
                if let track = (try? await asset.loadTracks(withMediaType: .video))?.first {
                    let nat = (try? await track.load(.naturalSize)) ?? .zero
                    let shortSide = Int(min(abs(nat.width), abs(nat.height)).rounded())
                    if shortSide > maxShort { maxShort = shortSide }
                    let fps = (try? await track.load(.nominalFrameRate)) ?? 0
                    let rFps = Int(fps.rounded())
                    if rFps > maxFps { maxFps = rFps }
                }
            } else if clip.kind == .image {
                iCount += 1
                if let img = UIImage(contentsOfFile: path) {
                    let shortSide = Int(min(img.size.width * img.scale, img.size.height * img.scale).rounded())
                    if shortSide > maxShort { maxShort = shortSide }
                }
            }
        }
        guard vCount > 0 || iCount > 0 else { return nil }
        return ExportSourceProfile(maxShortSidePx: maxShort, maxFps: maxFps, videoCount: vCount, imageCount: iCount)
    }

    static func inspectDevice(isOnline: Bool = true) -> ExportDeviceSnapshot {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let freeBytes: Int64 = {
            if let vals = try? docs.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
               let important = vals.volumeAvailableCapacityForImportantUsage {
                return important
            }
            if let attrs = try? FileManager.default.attributesOfFileSystem(forPath: docs.path),
               let free = attrs[.systemFreeSize] as? NSNumber {
                return free.int64Value
            }
            return -1
        }()

        UIDevice.current.isBatteryMonitoringEnabled = true
        let rawLvl = UIDevice.current.batteryLevel
        let batteryPct = rawLvl >= 0 ? Int((rawLvl * 100.0).rounded()) : -1
        let batState = UIDevice.current.batteryState
        let isCharging = (batState == .charging || batState == .full)
        let thermal = ProcessInfo.processInfo.thermalState
        let isWarm = (thermal == .serious || thermal == .critical)
        let supportsHevc = AVAssetExportSession.allExportPresets().contains(AVAssetExportPresetHEVC1920x1080) ||
            AVAssetExportSession.allExportPresets().contains(AVAssetExportPresetHEVC3840x2160)
        let supports4k60 = AVAssetExportSession.allExportPresets().contains(AVAssetExportPreset3840x2160)
        return ExportDeviceSnapshot(
            freeBytes: freeBytes,
            batteryPercent: batteryPct,
            isCharging: isCharging,
            isThermalThrottled: isWarm,
            supports4k60: supports4k60,
            supportsHevc: supportsHevc,
            isOnline: isOnline,
            osLabel: "iOS \(UIDevice.current.systemVersion)",
            deviceLabel: UIDevice.current.model
        )
    }

    static func resolveRenderSize(aspectRatio: String, resolution: String) -> CGSize {
        let shortSide: CGFloat
        switch resolution {
        case "4K": shortSide = 2160
        case "720p": shortSide = 720
        default: shortSide = 1080
        }
        func even(_ v: CGFloat) -> CGFloat {
            let n = max(16, Int(v.rounded()))
            return CGFloat(n - (n % 2))
        }
        switch aspectRatio {
        case "9:16":
            return CGSize(width: even(shortSide), height: even(shortSide * 16.0 / 9.0))
        case "1:1":
            return CGSize(width: even(shortSide), height: even(shortSide))
        case "4:5":
            return CGSize(width: even(shortSide), height: even(shortSide * 5.0 / 4.0))
        case "21:9":
            return CGSize(width: even(shortSide * 21.0 / 9.0), height: even(shortSide))
        default: // 16:9
            return CGSize(width: even(shortSide * 16.0 / 9.0), height: even(shortSide))
        }
    }

    static func estimateSizeMb(project: Project?, config: ExportConfig) -> Double {
        ExportPreflight.estimateSizeMb(project: project, config: config)
    }

    private func beginBackgroundGuard() {
        endBackgroundGuard()
        bgTaskId = UIApplication.shared.beginBackgroundTask(withName: "ClypraExport") { [weak self] in
            Task { @MainActor in
                self?.endBackgroundGuard()
            }
        }
    }

    private func endBackgroundGuard() {
        if bgTaskId != .invalid {
            UIApplication.shared.endBackgroundTask(bgTaskId)
            bgTaskId = .invalid
        }
    }

    func cancel() {
        cancelled = true
        exportGeneration &+= 1
        pollTask?.cancel()
        pollTask = nil
        activeReader?.cancelReading()
        activeReader = nil
        activeWriter?.cancelWriting()
        activeWriter = nil
        endBackgroundGuard()
    }

    func exportProject(
        _ project: Project,
        config: ExportConfig,
        isOnline: Bool = true,
        unavailableEffects: [String] = [],
        onProgress: @escaping @MainActor (Float, String) -> Void,
        onComplete: @escaping @MainActor (URL, Int64) -> Void,
        onFailure: @escaping @MainActor (String) -> Void,
        onFailureWithCode: (@MainActor (ExportErrorCode, String) -> Void)? = nil
    ) {
        cancel()
        cancelled = false
        let gen = exportGeneration
        Self.cleanupOrphans(olderThanSec: 3600)

        func fail(_ code: ExportErrorCode, _ msg: String) {
            guard self.exportGeneration == gen else { return }
            self.endBackgroundGuard()
            if let cb = onFailureWithCode {
                cb(code, msg)
            } else {
                onFailure(msg)
            }
        }

        let devSnapshot = Self.inspectDevice(isOnline: isOnline)
        let preflight = ExportPreflight.evaluate(
            project: project,
            config: config,
            device: devSnapshot,
            unavailableEffects: unavailableEffects
        )
        if let firstBlocker = preflight.blockers.first {
            fail(firstBlocker.code, firstBlocker.detail)
            return
        }

        beginBackgroundGuard()

        let totalDur = max(0.5, project.totalDurationSec)
        let renderSize = Self.resolveRenderSize(aspectRatio: project.aspectRatio, resolution: config.resolution)
        let fps = max(15, min(60, config.fps))
        let mutedTracks = Set(project.tracks.filter { $0.muted }.map { $0.id })
        let hiddenTracks = Set(project.tracks.filter { $0.isHidden }.map { $0.id })

        let hasCustomName = !config.customFileName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let stem = ExportPreflight.sanitizeExportFileName(config.customFileName, fallback: project.name)
        let stamp = Int(Date().timeIntervalSince1970)
        let outDir = Self.exportsDirectory()
        let finalUrl: URL = {
            guard hasCustomName else {
                return outDir.appendingPathComponent("\(stem)_\(config.resolution)_\(stamp).mp4")
            }
            var candidate = outDir.appendingPathComponent("\(stem).mp4")
            var idx = 2
            while FileManager.default.fileExists(atPath: candidate.path) {
                candidate = outDir.appendingPathComponent("\(stem)_\(idx).mp4")
                idx += 1
            }
            return candidate
        }()
        let tmpUrl = outDir.appendingPathComponent("\(stem)_\(stamp).tmp.mp4")
        try? FileManager.default.removeItem(at: tmpUrl)

        onProgress(0.02, "Preparing timeline…")

        let composition = AVMutableComposition()
        let totalCm = CMTime(seconds: totalDur, preferredTimescale: 600)

        guard let compVideoTrack = composition.addMutableTrack(
            withMediaType: .video,
            preferredTrackID: kCMPersistentTrackID_Invalid
        ) else {
            onFailure("Could not allocate video composition track.")
            return
        }

        let videoTrackIds = Set(project.tracks.filter { $0.type == .video && !hiddenTracks.contains($0.id) }.map { $0.id })
        let baseVideoClips = project.clips
            .filter { $0.kind == .video && videoTrackIds.contains($0.trackId) && $0.mediaAssetId?.hasPrefix("/") == true }
            .sorted { $0.startTimeSec < $1.startTimeSec }

        let allVisualClips = project.clips
            .filter { ($0.kind == .video || $0.kind == .image) && !hiddenTracks.contains($0.trackId) && $0.mediaAssetId?.hasPrefix("/") == true }
            .sorted { $0.startTimeSec < $1.startTimeSec }

        let audioClips = project.clips
            .filter { $0.kind == .audio && !mutedTracks.contains($0.trackId) && $0.volume > 0.001 && $0.mediaAssetId?.hasPrefix("/") == true }
            .sorted { $0.startTimeSec < $1.startTimeSec }

        Task { @MainActor [weak self] in
            guard let self, self.exportGeneration == gen, !self.cancelled else { return }
            var audioMixParams: [AVMutableAudioMixInputParameters] = []
            var insertedAnyVideo = false

            // Track 1: Main sequential video clips (ALWAYS original path — never proxy!)
            for clip in baseVideoClips {
                guard let srcPath = clip.mediaAssetId, FileManager.default.fileExists(atPath: srcPath) else { continue }
                let asset = AVURLAsset(url: URL(fileURLWithPath: srcPath))
                guard let srcVideo = (try? await asset.loadTracks(withMediaType: .video))?.first else { continue }

                let speed = max(0.25, min(4.0, Double(clip.speed)))
                let targetDur = max(0.1, clip.durationSec)
                let rawSrcDur = targetDur * speed
                let assetDur = (try? await asset.load(.duration)) ?? .zero
                let maxSrcDur = max(0.1, CMTimeGetSeconds(assetDur) - clip.trimStartSec)
                let clampedSrcDur = min(rawSrcDur, maxSrcDur)
                if clampedSrcDur <= 0.05 { continue }

                let srcRange = CMTimeRange(
                    start: CMTime(seconds: max(0, clip.trimStartSec), preferredTimescale: 600),
                    duration: CMTime(seconds: clampedSrcDur, preferredTimescale: 600)
                )
                let insertAt = CMTime(seconds: max(0, clip.startTimeSec), preferredTimescale: 600)
                do {
                    try compVideoTrack.insertTimeRange(srcRange, of: srcVideo, at: insertAt)
                    if abs(speed - 1.0) > 0.01 {
                        let insertedRange = CMTimeRange(start: insertAt, duration: srcRange.duration)
                        compVideoTrack.scaleTimeRange(insertedRange, toDuration: CMTime(seconds: targetDur, preferredTimescale: 600))
                    }
                    insertedAnyVideo = true

                    if !mutedTracks.contains(clip.trackId), clip.volume > 0.001,
                       let srcAudio = (try? await asset.loadTracks(withMediaType: .audio))?.first,
                       let compAudioTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
                        try? compAudioTrack.insertTimeRange(srcRange, of: srcAudio, at: insertAt)
                        if abs(speed - 1.0) > 0.01 {
                            compAudioTrack.scaleTimeRange(
                                CMTimeRange(start: insertAt, duration: srcRange.duration),
                                toDuration: CMTime(seconds: targetDur, preferredTimescale: 600)
                            )
                        }
                        let params = AVMutableAudioMixInputParameters(track: compAudioTrack)
                        Self.applyAudioFadeRamps(params: params, clip: clip, insertAt: insertAt, targetDur: targetDur)
                        audioMixParams.append(params)
                    }
                } catch {
                    continue
                }
            }

            // Dedicated audio / voiceover clips
            for clip in audioClips {
                guard let srcPath = clip.mediaAssetId, FileManager.default.fileExists(atPath: srcPath) else { continue }
                let asset = AVURLAsset(url: URL(fileURLWithPath: srcPath))
                guard let srcAudio = (try? await asset.loadTracks(withMediaType: .audio))?.first,
                      let compAudioTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
                let speed = max(0.25, min(4.0, Double(clip.speed)))
                let assetDur = (try? await asset.load(.duration)) ?? .zero
                let maxSrcDur = max(0.1, CMTimeGetSeconds(assetDur) - clip.trimStartSec)
                let clampedSrcDur = min(clip.durationSec * speed, maxSrcDur)
                guard clampedSrcDur > 0.05 else { continue }
                let srcRange = CMTimeRange(
                    start: CMTime(seconds: max(0, clip.trimStartSec), preferredTimescale: 600),
                    duration: CMTime(seconds: clampedSrcDur, preferredTimescale: 600)
                )
                let insertAt = CMTime(seconds: max(0, clip.startTimeSec), preferredTimescale: 600)
                try? compAudioTrack.insertTimeRange(srcRange, of: srcAudio, at: insertAt)
                if abs(speed - 1.0) > 0.01 {
                    compAudioTrack.scaleTimeRange(
                        CMTimeRange(start: insertAt, duration: srcRange.duration),
                        toDuration: CMTime(seconds: clip.durationSec, preferredTimescale: 600)
                    )
                }
                let params = AVMutableAudioMixInputParameters(track: compAudioTrack)
                Self.applyAudioFadeRamps(params: params, clip: clip, insertAt: insertAt, targetDur: clip.durationSec)
                audioMixParams.append(params)
            }

            if !insertedAnyVideo {
                if allVisualClips.isEmpty && !project.clips.contains(where: { !hiddenTracks.contains($0.trackId) && ($0.kind == .text || $0.kind == .caption) }) {
                    fail(.emptyTimeline, "Nothing to export — add a video, image, or text clip first.")
                    return
                }
                let exportDir = Self.exportsDirectory()
                guard let blackUrl = await Task.detached(priority: .userInitiated, operation: {
                    await Self.createBlankClipIfNeeded(size: renderSize, durationSec: 1.0, fps: fps, outputDir: exportDir)
                }).value else {
                    fail(.muxOrIntegrity, "Could not prepare canvas background for export.")
                    return
                }
                let blankAsset = AVURLAsset(url: blackUrl)
                guard let src = (try? await blankAsset.loadTracks(withMediaType: .video))?.first else {
                    fail(.muxOrIntegrity, "Blank background clip missing video track.")
                    return
                }
                let chunkDur = (try? await blankAsset.load(.duration)) ?? CMTime(seconds: 1.0, preferredTimescale: 600)
                let safeChunk = CMTimeGetSeconds(chunkDur) > 0.05 ? chunkDur : CMTime(seconds: 1.0, preferredTimescale: 600)
                var cursor = CMTime.zero
                while CMTimeCompare(cursor, totalCm) < 0 {
                    let remaining = CMTimeSubtract(totalCm, cursor)
                    let segDur = CMTimeCompare(remaining, safeChunk) < 0 ? remaining : safeChunk
                    guard CMTimeGetSeconds(segDur) > 0.01 else { break }
                    try? compVideoTrack.insertTimeRange(CMTimeRange(start: .zero, duration: segDur), of: src, at: cursor)
                    cursor = CMTimeAdd(cursor, segDur)
                }
                insertedAnyVideo = true
            }

            guard insertedAnyVideo else {
                fail(.missingMedia, "No readable source video files found for export.")
                return
            }

            if let firstBase = baseVideoClips.first,
               let p = firstBase.mediaAssetId,
               FileManager.default.fileExists(atPath: p),
               let srcTrack = (try? await AVURLAsset(url: URL(fileURLWithPath: p)).loadTracks(withMediaType: .video))?.first,
               let pref = try? await srcTrack.load(.preferredTransform) {
                compVideoTrack.preferredTransform = pref
            }

            let baseVideoIds = Set(baseVideoClips.map { $0.id })
            let baseVideoTransforms: [BaseVideoWindow] = baseVideoClips.map { c in
                let midSec = c.startTimeSec + max(0.01, c.durationSec * 0.5)
                let effFilter = TimelineRules.effectiveFilter(for: c, tracks: project.tracks, clips: project.clips, at: midSec)
                let fp = effFilter.preset.trimmingCharacters(in: .whitespacesAndNewlines)
                let isLut = fp.hasPrefix("builtin:") || fp.lowercased().hasSuffix(".cube")
                var lutSize = 0
                var lutFloatData: Data? = nil
                if isLut, let loaded = ClypraEngineHost.loadLutRgba8(lutKey: fp) {
                    lutSize = loaded.size
                    let count = loaded.rgba8.count
                    var floats = [Float](repeating: 0, count: count)
                    loaded.rgba8.withUnsafeBytes { raw in
                        let bytes = raw.bindMemory(to: UInt8.self)
                        for i in 0..<count {
                            floats[i] = Float(bytes[i]) / 255.0
                        }
                    }
                    lutFloatData = floats.withUnsafeBufferPointer { Data(buffer: $0) }
                }
                return BaseVideoWindow(
                    clip: c,
                    startSec: c.startTimeSec,
                    endSec: c.startTimeSec + c.durationSec,
                    fitFill: c.fitMode == "Fill",
                    flipX: c.flipX,
                    flipY: c.flipY,
                    blendMode: c.blendMode,
                    exposure: Double(c.exposure),
                    contrast: Double(c.contrast),
                    saturation: Double(c.saturation),
                    temperature: Double(c.temperature ?? 0),
                    tint: Double(c.tint ?? 0),
                    brightness: Double(c.brightness ?? 0),
                    vignette: Double(c.vignette ?? 0),
                    grainIntensity: Double(c.grainIntensity ?? 0),
                    lutSize: lutSize,
                    lutFloatData: lutFloatData,
                    lutIntensity: max(0, min(1, effFilter.intensity)),
                    bodyEffectSpec: BodyEffectSpec.resolve(nameOrId: c.bodyEffectKind)
                )
            }
            onProgress(0.04, "Preparing text & effects…")
            guard self.exportGeneration == gen, !self.cancelled else { return }
            let immutableOverlays = await ExportOverlayComposer.prepareOverlays(
                clips: project.clips,
                hiddenTracks: hiddenTracks,
                baseVideoIds: baseVideoIds,
                renderSize: renderSize
            )
            guard self.exportGeneration == gen, !self.cancelled else { return }

            let canvasRect = CGRect(origin: .zero, size: renderSize)
            let blackBG = CIImage(color: .black).cropped(to: canvasRect)
            let videoComp = AVMutableVideoComposition(asset: composition) { request in
                let tSec = CMTimeGetSeconds(request.compositionTime)
                let src = request.sourceImage
                let srcExtent = src.extent
                var out = blackBG
                let win = baseVideoTransforms.first { tSec >= $0.startSec && tSec < $0.endSec }
                if srcExtent.width > 1 && srcExtent.height > 1 {
                    let sx = renderSize.width / srcExtent.width
                    let sy = renderSize.height / srcExtent.height
                    let fitScale = (win?.fitFill == true) ? max(sx, sy) : min(sx, sy)
                    let kf = win.map { TimelineRules.evaluateClipTransform(clip: $0.clip, localSec: max(0, tSec - $0.startSec)) }
                    let userScale = CGFloat(kf?.scale ?? 1.0)
                    let fx: CGFloat = (win?.flipX == true) ? -1.0 : 1.0
                    let fy: CGFloat = (win?.flipY == true) ? -1.0 : 1.0
                    let rad = -(CGFloat(kf?.rotationDeg ?? 0.0) * .pi / 180.0)
                    let cx = renderSize.width * (0.5 + CGFloat(kf?.offsetX ?? 0.0))
                    let cy = renderSize.height * (0.5 - CGFloat(kf?.offsetY ?? 0.0))

                    var fitted = src.transformed(
                        by: CGAffineTransform(translationX: -srcExtent.midX, y: -srcExtent.midY)
                            .concatenating(CGAffineTransform(scaleX: fitScale * userScale * fx, y: fitScale * userScale * fy))
                            .concatenating(CGAffineTransform(rotationAngle: rad))
                            .concatenating(CGAffineTransform(translationX: cx, y: cy))
                    )
                    if let w = win {
                        if abs(w.exposure) > 0.01 {
                            fitted = fitted.applyingFilter("CIExposureAdjust", parameters: [kCIInputEVKey: w.exposure])
                        }
                        if abs(w.contrast - 1.0) > 0.01 || abs(w.saturation - 1.0) > 0.01 || abs(w.brightness) > 0.01 {
                            fitted = fitted.applyingFilter("CIColorControls", parameters: [
                                kCIInputContrastKey: w.contrast,
                                kCIInputSaturationKey: w.saturation,
                                kCIInputBrightnessKey: w.brightness * 0.45
                            ])
                        }
                        if abs(w.temperature) > 0.01 || abs(w.tint) > 0.01 {
                            // Map [-1, 1] to gentle warm/cool Kelvin & green/magenta tint shifts.
                            fitted = fitted.applyingFilter("CITemperatureAndTint", parameters: [
                                "inputNeutral": CIVector(x: 6500, y: 0),
                                "inputTargetNeutral": CIVector(x: 6500.0 - w.temperature * 2200.0, y: w.tint * 45.0)
                            ])
                        }
                        if w.vignette > 0.01 {
                            fitted = fitted.applyingFilter("CIVignette", parameters: [
                                kCIInputIntensityKey: w.vignette * 1.6,
                                kCIInputRadiusKey: 1.8
                            ])
                        }
                        if w.grainIntensity > 0.01, let noise = CIFilter(name: "CIRandomGenerator")?.outputImage {
                            let mono = noise.applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 0.0])
                                .cropped(to: fitted.extent)
                                .applyingFilter("CIColorMatrix", parameters: [
                                    "inputAVector": CIVector(x: 0, y: 0, z: 0, w: CGFloat(min(0.45, w.grainIntensity * 0.55)))
                                ])
                            fitted = mono.applyingFilter("CIOverlayBlendMode", parameters: [kCIInputBackgroundImageKey: fitted])
                        }
                        if w.lutSize >= 2, let cubeData = w.lutFloatData, w.lutIntensity > 0.001 {
                            let srgb = CGColorSpace(name: CGColorSpace.sRGB)
                            if let f = CIFilter(name: "CIColorCubeWithColorSpace") {
                                f.setValue(fitted, forKey: kCIInputImageKey)
                                f.setValue(w.lutSize, forKey: "inputCubeDimension")
                                f.setValue(cubeData, forKey: "inputCubeData")
                                if let srgb { f.setValue(srgb, forKey: "inputColorSpace") }
                                if let graded = f.outputImage {
                                    if w.lutIntensity >= 0.999 {
                                        fitted = graded
                                    } else {
                                        let partial = graded.applyingFilter("CIColorMatrix", parameters: [
                                            "inputAVector": CIVector(x: 0, y: 0, z: 0, w: CGFloat(w.lutIntensity))
                                        ])
                                        fitted = partial.composited(over: fitted)
                                    }
                                }
                            }
                        }
                        if let bfx = w.bodyEffectSpec {
                            fitted = BodyEffectRenderer.shared.apply(
                                to: fitted,
                                spec: bfx,
                                timeSec: max(0, tSec - w.startSec),
                                fast: false
                            )
                        }
                        let effOpacity = CGFloat(kf?.opacity ?? 1.0)
                        if effOpacity < 0.999 {
                            fitted = fitted.applyingFilter("CIColorMatrix", parameters: [
                                "inputAVector": CIVector(x: 0, y: 0, z: 0, w: effOpacity)
                            ])
                        }
                    }
                    out = Self.compositeCI(foreground: fitted, over: out, blendMode: win?.blendMode ?? "Normal")
                }
                for ov in immutableOverlays {
                    if tSec >= ov.startSec && tSec < ov.endSec {
                        let frameImg = ov.imageAt(timeSec: tSec, renderSize: renderSize)
                        out = Self.compositeCI(foreground: frameImg, over: out, blendMode: ov.blendMode)
                    }
                }
                request.finish(with: out.cropped(to: canvasRect), context: nil)
            }
            videoComp.renderSize = renderSize
            videoComp.frameDuration = CMTime(value: 1, timescale: CMTimeScale(fps))
            // Enforce explicit BT.709 SDR color tagging matching Desktop & Android export contracts.
            videoComp.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
            videoComp.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
            videoComp.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2

            let expectAudio = !audioMixParams.isEmpty
            let targetMbps = ExportPreflight.targetVideoBitrateMbps(config: config)
            let targetBps = max(1_500_000, Int((targetMbps * 1_000_000.0).rounded()))
            let useHevc = config.codec.lowercased() == "hevc" && devSnapshot.supportsHevc
            let codecType: AVVideoCodecType = useHevc ? .hevc : .h264

            guard let reader = try? AVAssetReader(asset: composition),
                  let writer = try? AVAssetWriter(outputURL: tmpUrl, fileType: .mp4) else {
                fail(.unsupportedCodec, "Could not initialize hardware encoder pipeline for \(config.resolution).")
                return
            }

            let videoReaderOut = AVAssetReaderVideoCompositionOutput(
                videoTracks: [compVideoTrack],
                videoSettings: [
                    kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
                ]
            )
            videoReaderOut.videoComposition = videoComp
            videoReaderOut.alwaysCopiesSampleData = false
            guard reader.canAdd(videoReaderOut) else {
                fail(.unsupportedCodec, "Could not attach video composition output for \(config.resolution).")
                return
            }
            reader.add(videoReaderOut)

            var compProps: [String: Any] = [
                AVVideoAverageBitRateKey: targetBps,
                AVVideoExpectedSourceFrameRateKey: fps,
                AVVideoMaxKeyFrameIntervalKey: fps * 2
            ]
            if !useHevc {
                compProps[AVVideoProfileLevelKey] = AVVideoProfileLevelH264HighAutoLevel
            }
            let videoWriterIn = AVAssetWriterInput(
                mediaType: .video,
                outputSettings: [
                    AVVideoCodecKey: codecType,
                    AVVideoWidthKey: Int(renderSize.width),
                    AVVideoHeightKey: Int(renderSize.height),
                    AVVideoColorPropertiesKey: [
                        AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                        AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                        AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2
                    ],
                    AVVideoCompressionPropertiesKey: compProps
                ]
            )
            videoWriterIn.expectsMediaDataInRealTime = false
            guard writer.canAdd(videoWriterIn) else {
                fail(.unsupportedCodec, "Hardware \(useHevc ? "HEVC" : "H.264") encoder rejected \(Int(renderSize.width))×\(Int(renderSize.height)).")
                return
            }
            writer.add(videoWriterIn)

            var audioReaderOut: AVAssetReaderAudioMixOutput? = nil
            var audioWriterIn: AVAssetWriterInput? = nil
            if expectAudio {
                let aTracks = composition.tracks(withMediaType: .audio)
                if !aTracks.isEmpty {
                    let aOut = AVAssetReaderAudioMixOutput(
                        audioTracks: aTracks,
                        audioSettings: [
                            AVFormatIDKey: kAudioFormatLinearPCM,
                            AVLinearPCMBitDepthKey: 16,
                            AVLinearPCMIsFloatKey: false,
                            AVLinearPCMIsBigEndianKey: false,
                            AVLinearPCMIsNonInterleaved: false,
                            AVSampleRateKey: 48_000,
                            AVNumberOfChannelsKey: 2
                        ]
                    )
                    let mix = AVMutableAudioMix()
                    mix.inputParameters = audioMixParams
                    aOut.audioMix = mix
                    aOut.alwaysCopiesSampleData = false
                    let aIn = AVAssetWriterInput(
                        mediaType: .audio,
                        outputSettings: [
                            AVFormatIDKey: kAudioFormatMPEG4AAC,
                            AVSampleRateKey: 48_000,
                            AVNumberOfChannelsKey: 2,
                            AVEncoderBitRateKey: 192_000
                        ]
                    )
                    aIn.expectsMediaDataInRealTime = false
                    if reader.canAdd(aOut) && writer.canAdd(aIn) {
                        reader.add(aOut)
                        writer.add(aIn)
                        audioReaderOut = aOut
                        audioWriterIn = aIn
                    }
                }
            }

            guard self.exportGeneration == gen, !self.cancelled else { return }
            writer.shouldOptimizeForNetworkUse = true
            guard reader.startReading() else {
                let msg = reader.error?.localizedDescription ?? "Could not start reading media for export."
                try? FileManager.default.removeItem(at: tmpUrl)
                fail(.muxOrIntegrity, msg)
                return
            }
            guard writer.startWriting() else {
                reader.cancelReading()
                let msg = writer.error?.localizedDescription ?? "Could not start hardware export."
                try? FileManager.default.removeItem(at: tmpUrl)
                fail(.muxOrIntegrity, msg)
                return
            }
            writer.startSession(atSourceTime: .zero)

            self.activeReader = reader
            self.activeWriter = writer
            let totalSecForProg = max(0.2, CMTimeGetSeconds(composition.duration))
            onProgress(0.08, "Rendering \(config.resolution) · \(fps) fps…")

            ClypraEngineHost.devLog(
                category: "export",
                msg: "export_started",
                fieldsJson: "{\"res\":\"\(config.resolution)\",\"codec\":\"\(useHevc ? "hevc" : "h264")\",\"mbps\":\(String(format: "%.1f", targetMbps)),\"fps\":\(fps),\"dur\":\(String(format: "%.2f", totalSecForProg)),\"overlays\":\(immutableOverlays.count),\"src_clips\":\(baseVideoClips.count)}"
            )

            let hasAudioWriter = (audioWriterIn != nil)
            Self.pumpReaderWriterNonIsolated(
                reader: reader,
                writer: writer,
                videoOut: videoReaderOut,
                videoIn: videoWriterIn,
                audioOut: audioReaderOut,
                audioIn: audioWriterIn,
                totalDurationSec: totalSecForProg,
                fps: fps,
                resolutionLabel: config.resolution,
                onProgress: { prog, lbl in
                    Task { @MainActor [weak self] in
                        guard let self, self.exportGeneration == gen, !self.cancelled else { return }
                        onProgress(prog, lbl)
                    }
                },
                onDone: { success, errText in
                    Task { @MainActor [weak self] in
                        guard let self else { return }
                        guard self.exportGeneration == gen else { return }
                        self.activeReader = nil
                        self.activeWriter = nil
                        if self.cancelled {
                            try? FileManager.default.removeItem(at: tmpUrl)
                            self.endBackgroundGuard()
                            ClypraEngineHost.devLog(category: "export", msg: "export_cancelled", fieldsJson: "{}")
                            return
                        }
                        guard success else {
                            try? FileManager.default.removeItem(at: tmpUrl)
                            ClypraEngineHost.devLog(category: "export", level: "error", msg: "export_failed", fieldsJson: "{\"reason\":\"\(errText.replacingOccurrences(of: "\"", with: "'"))\"}")
                            fail(.muxOrIntegrity, errText)
                            return
                        }
                        onProgress(0.97, "Verifying MP4 integrity…")
                        let verified = await Self.verifyExportedMp4(url: tmpUrl, expectAudio: hasAudioWriter)
                        guard verified.ok else {
                            try? FileManager.default.removeItem(at: tmpUrl)
                            ClypraEngineHost.devLog(category: "export", level: "error", msg: "export_verify_failed", fieldsJson: "{\"reason\":\"\(verified.reason.replacingOccurrences(of: "\"", with: "'"))\"}")
                            fail(.muxOrIntegrity, verified.reason)
                            return
                        }
                        do {
                            try? FileManager.default.removeItem(at: finalUrl)
                            try FileManager.default.moveItem(at: tmpUrl, to: finalUrl)
                            let attrs = try FileManager.default.attributesOfItem(atPath: finalUrl.path)
                            let bytes = (attrs[.size] as? NSNumber)?.int64Value ?? 0
                            ClypraEngineHost.devLog(
                                category: "export",
                                msg: "export_completed",
                                fieldsJson: "{\"bytes\":\(bytes),\"res\":\"\(config.resolution)\",\"codec\":\"\(useHevc ? "hevc" : "h264")\",\"mbps\":\(String(format: "%.1f", targetMbps)),\"fps\":\(fps)}"
                            )
                            self.endBackgroundGuard()
                            onProgress(1.0, "Complete")
                            onComplete(finalUrl, bytes)
                        } catch {
                            try? FileManager.default.removeItem(at: tmpUrl)
                            let msg = "Could not finalize exported MP4: \(error.localizedDescription)"
                            ClypraEngineHost.devLog(category: "export", level: "error", msg: "export_failed", fieldsJson: "{\"reason\":\"\(msg.replacingOccurrences(of: "\"", with: "'"))\"}")
                            fail(.muxOrIntegrity, msg)
                        }
                    }
                }
            )
        }
    }

    nonisolated private static func verifyExportedMp4(url: URL, expectAudio: Bool) async -> (ok: Bool, reason: String) {
        let fm = FileManager.default
        guard fm.fileExists(atPath: url.path) else {
            return (false, "Exported file was not created.")
        }
        let attrs = try? fm.attributesOfItem(atPath: url.path)
        let size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
        guard size >= 4096 else {
            return (false, "Exported MP4 is too small (\(size) bytes).")
        }
        let asset = AVURLAsset(url: url)
        let dur = (try? await asset.load(.duration)) ?? .zero
        let durSec = CMTimeGetSeconds(dur)
        guard durSec.isFinite && durSec >= 0.05 else {
            return (false, "Exported MP4 has invalid duration.")
        }
        let vTracks = (try? await asset.loadTracks(withMediaType: .video)) ?? []
        guard !vTracks.isEmpty else {
            return (false, "Exported MP4 is missing its video track.")
        }
        if expectAudio {
            let aTracks = (try? await asset.loadTracks(withMediaType: .audio)) ?? []
            if aTracks.isEmpty {
                return (false, "Exported MP4 is missing its expected audio track.")
            }
        }
        return (true, "")
    }

    nonisolated private static func pumpReaderWriterNonIsolated(
        reader: AVAssetReader,
        writer: AVAssetWriter,
        videoOut: AVAssetReaderVideoCompositionOutput,
        videoIn: AVAssetWriterInput,
        audioOut: AVAssetReaderAudioMixOutput?,
        audioIn: AVAssetWriterInput?,
        totalDurationSec: Double,
        fps: Int,
        resolutionLabel: String,
        onProgress: @escaping @Sendable (Float, String) -> Void,
        onDone: @escaping @Sendable (Bool, String) -> Void
    ) {
        nonisolated(unsafe) let r = reader
        nonisolated(unsafe) let w = writer
        nonisolated(unsafe) let vOut = videoOut
        nonisolated(unsafe) let vIn = videoIn
        nonisolated(unsafe) let aOut = audioOut
        nonisolated(unsafe) let aIn = audioIn

        let vQueue = DispatchQueue(label: "com.clypra.export.video", qos: .userInitiated)
        let aQueue = DispatchQueue(label: "com.clypra.export.audio", qos: .userInitiated)
        let group = DispatchGroup()
        let lock = NSLock()
        var videoFinished = false
        var audioFinished = (aOut == nil || aIn == nil)
        var lastPct = -1

        group.enter()
        vIn.requestMediaDataWhenReady(on: vQueue) {
            while vIn.isReadyForMoreMediaData {
                if r.status == .cancelled || w.status == .cancelled || r.status == .failed || w.status == .failed {
                    vIn.markAsFinished()
                    lock.lock()
                    let shouldLeave = !videoFinished
                    videoFinished = true
                    lock.unlock()
                    if shouldLeave { group.leave() }
                    return
                }
                if let sample = vOut.copyNextSampleBuffer() {
                    if !vIn.append(sample) {
                        vIn.markAsFinished()
                        lock.lock()
                        let shouldLeave = !videoFinished
                        videoFinished = true
                        lock.unlock()
                        if shouldLeave { group.leave() }
                        return
                    }
                    let pts = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sample))
                    if pts.isFinite {
                        let frac = max(0.08, min(0.95, Float(0.08 + 0.87 * (pts / totalDurationSec))))
                        let pct = Int((frac * 100).rounded())
                        if pct != lastPct {
                            lastPct = pct
                            onProgress(frac, "Rendering \(resolutionLabel) · \(fps) fps…")
                        }
                    }
                } else {
                    vIn.markAsFinished()
                    lock.lock()
                    let shouldLeave = !videoFinished
                    videoFinished = true
                    lock.unlock()
                    if shouldLeave { group.leave() }
                    return
                }
            }
        }

        if let aOutObj = aOut, let aInObj = aIn {
            nonisolated(unsafe) let aOutSafe = aOutObj
            nonisolated(unsafe) let aInSafe = aInObj
            group.enter()
            aInSafe.requestMediaDataWhenReady(on: aQueue) {
                while aInSafe.isReadyForMoreMediaData {
                    if r.status == .cancelled || w.status == .cancelled || r.status == .failed || w.status == .failed {
                        aInSafe.markAsFinished()
                        lock.lock()
                        let shouldLeave = !audioFinished
                        audioFinished = true
                        lock.unlock()
                        if shouldLeave { group.leave() }
                        return
                    }
                    if let sample = aOutSafe.copyNextSampleBuffer() {
                        if !aInSafe.append(sample) {
                            aInSafe.markAsFinished()
                            lock.lock()
                            let shouldLeave = !audioFinished
                            audioFinished = true
                            lock.unlock()
                            if shouldLeave { group.leave() }
                            return
                        }
                    } else {
                        aInSafe.markAsFinished()
                        lock.lock()
                        let shouldLeave = !audioFinished
                        audioFinished = true
                        lock.unlock()
                        if shouldLeave { group.leave() }
                        return
                    }
                }
            }
        }

        group.notify(queue: DispatchQueue.global(qos: .userInitiated)) {
            if r.status == .cancelled || w.status == .cancelled {
                onDone(false, "Cancelled.")
                return
            }
            if r.status == .failed {
                w.cancelWriting()
                onDone(false, r.error?.localizedDescription ?? "Reader failed during export.")
                return
            }
            if w.status == .failed {
                onDone(false, w.error?.localizedDescription ?? "Writer failed during export.")
                return
            }
            w.finishWriting {
                if w.status == .completed {
                    onDone(true, "")
                } else {
                    onDone(false, w.error?.localizedDescription ?? "Export finalization failed.")
                }
            }
        }
    }

    private struct BaseVideoWindow: Sendable {
        let clip: Clip
        let startSec: Double
        let endSec: Double
        let fitFill: Bool
        let flipX: Bool
        let flipY: Bool
        let blendMode: String
        let exposure: Double
        let contrast: Double
        let saturation: Double
        let temperature: Double
        let tint: Double
        let brightness: Double
        let vignette: Double
        let grainIntensity: Double
        let lutSize: Int
        let lutFloatData: Data?
        let lutIntensity: Float
        let bodyEffectSpec: BodyEffectSpec?
    }

    nonisolated private static func compositeCI(foreground: CIImage, over background: CIImage, blendMode: String) -> CIImage {
        let filterName: String?
        switch blendMode.lowercased() {
        case "multiply": filterName = "CIMultiplyBlendMode"
        case "screen": filterName = "CIScreenBlendMode"
        case "overlay": filterName = "CIOverlayBlendMode"
        default: filterName = nil
        }
        if let name = filterName, let f = CIFilter(name: name) {
            f.setValue(foreground, forKey: kCIInputImageKey)
            f.setValue(background, forKey: kCIInputBackgroundImageKey)
            if let out = f.outputImage { return out }
        }
        return foreground.composited(over: background)
    }

    /// Runs `AVAssetExportSession.exportAsynchronously` outside `@MainActor` isolation so
    /// AVFoundation's background callback queue never trips Swift runtime actor assertions.
    nonisolated private static func runExportSessionNonIsolated(
        _ session: AVAssetExportSession,
        completion: @escaping @Sendable (AVAssetExportSession.Status, String) -> Void
    ) {
        nonisolated(unsafe) let expSession = session
        expSession.exportAsynchronously {
            let status = expSession.status
            let errText = expSession.error?.localizedDescription ?? "Export stopped unexpectedly."
            completion(status, errText)
        }
    }

    /// Saves the exported `.mp4` directly into a dedicated `"Clypra"` album in iOS Photos Library.
    /// Falls back cleanly to Recents if the user only grants add-only access.
    nonisolated static func saveToPhotosLibrary(fileUrl: URL, completion: @escaping @MainActor (Bool, String) -> Void) {
        let albumName = "Clypra"
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            if status == .authorized || status == .limited {
                let fetchOptions = PHFetchOptions()
                fetchOptions.predicate = NSPredicate(format: "title = %@", albumName)
                let existingAlbum = PHAssetCollection.fetchAssetCollections(
                    with: .album,
                    subtype: .any,
                    options: fetchOptions
                ).firstObject

                PHPhotoLibrary.shared().performChanges({
                    guard let assetReq = PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: fileUrl),
                          let placeholder = assetReq.placeholderForCreatedAsset else {
                        return
                    }
                    if let album = existingAlbum,
                       let albumReq = PHAssetCollectionChangeRequest(for: album) {
                        albumReq.addAssets([placeholder] as NSArray)
                    } else if status == .authorized {
                        let createReq = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: albumName)
                        createReq.addAssets([placeholder] as NSArray)
                    }
                }) { ok, err in
                    let msg: String
                    if ok {
                        msg = (existingAlbum != nil || status == .authorized)
                            ? "Saved to Photos › Clypra"
                            : "Saved to Photos"
                    } else {
                        msg = err?.localizedDescription ?? "Could not save to Photos."
                    }
                    Task { @MainActor in completion(ok, msg) }
                }
                return
            }

            // Fallback: try add-only permission so the video still lands in Photos.
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { addStatus in
                guard addStatus == .authorized || addStatus == .limited else {
                    Task { @MainActor in completion(false, "Allow Photos access to save to Clypra.") }
                    return
                }
                PHPhotoLibrary.shared().performChanges({
                    PHAssetChangeRequest.creationRequestForAssetFromVideo(atFileURL: fileUrl)
                }) { ok, err in
                    Task { @MainActor in
                        completion(ok, ok ? "Saved to Photos" : (err?.localizedDescription ?? "Could not save to Photos."))
                    }
                }
            }
        }
    }

    /// Applies per-clip volume, fade-in/fade-out ramps, and stereo pan (`MTAudioProcessingTap`)
    /// to an AVFoundation audio mix input.
    private static func applyAudioFadeRamps(
        params: AVMutableAudioMixInputParameters,
        clip: Clip,
        insertAt: CMTime,
        targetDur: Double
    ) {
        let baseVol = max(Float(0), min(Float(1), clip.volume))
        let dur = max(0.05, targetDur)
        let fadeIn = max(0.0, min(dur * 0.9, Double(clip.fadeInSec ?? 0)))
        let fadeOut = max(0.0, min(dur - fadeIn, Double(clip.fadeOutSec ?? 0)))
        params.setVolume(baseVol, at: insertAt)
        if fadeIn > 0.01 {
            let fiRange = CMTimeRange(
                start: insertAt,
                duration: CMTime(seconds: fadeIn, preferredTimescale: 600)
            )
            params.setVolumeRamp(fromStartVolume: 0, toEndVolume: baseVol, timeRange: fiRange)
        }
        if fadeOut > 0.01 {
            let outStart = CMTime(seconds: CMTimeGetSeconds(insertAt) + dur - fadeOut, preferredTimescale: 600)
            let foRange = CMTimeRange(
                start: outStart,
                duration: CMTime(seconds: fadeOut, preferredTimescale: 600)
            )
            params.setVolumeRamp(fromStartVolume: baseVol, toEndVolume: 0, timeRange: foRange)
        }
        let pan = max(Float(-1), min(Float(1), clip.pan ?? 0))
        if abs(pan) > 0.01, let tap = makeStereoPanTap(pan: pan) {
            params.audioTapProcessor = tap
        }
    }

    private final class PanTapState {
        let leftGain: Float
        let rightGain: Float
        var channels: UInt32 = 2
        var isNonInterleaved: Bool = true
        var isFloat: Bool = true

        init(pan: Float) {
            let p = max(Float(-1), min(Float(1), pan))
            self.leftGain = p > 0 ? 1.0 - p : 1.0
            self.rightGain = p < 0 ? 1.0 + p : 1.0
        }
    }

    private static func makeStereoPanTap(pan: Float) -> MTAudioProcessingTap? {
        let state = PanTapState(pan: pan)
        let clientInfo = UnsafeMutableRawPointer(Unmanaged.passRetained(state).toOpaque())

        let tapInit: MTAudioProcessingTapInitCallback = { _, info, tapStorageOut in
            tapStorageOut.pointee = info
        }
        let tapFinalize: MTAudioProcessingTapFinalizeCallback = { tap in
            let storage = MTAudioProcessingTapGetStorage(tap)
            Unmanaged<PanTapState>.fromOpaque(storage).release()
        }
        let tapPrepare: MTAudioProcessingTapPrepareCallback = { tap, _, processingFormat in
            let storage = MTAudioProcessingTapGetStorage(tap)
            let ctx = Unmanaged<PanTapState>.fromOpaque(storage).takeUnretainedValue()
            let asbd = processingFormat.pointee
            ctx.channels = max(1, asbd.mChannelsPerFrame)
            ctx.isNonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
            ctx.isFloat = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0
        }
        let tapUnprepare: MTAudioProcessingTapUnprepareCallback = { _ in }
        let tapProcess: MTAudioProcessingTapProcessCallback = { tap, numberFrames, _, bufferListInOut, numberFramesOut, flagsOut in
            let status = MTAudioProcessingTapGetSourceAudio(
                tap,
                numberFrames,
                bufferListInOut,
                flagsOut,
                nil,
                numberFramesOut
            )
            guard status == noErr else { return }
            let storage = MTAudioProcessingTapGetStorage(tap)
            let ctx = Unmanaged<PanTapState>.fromOpaque(storage).takeUnretainedValue()
            guard ctx.isFloat, ctx.channels >= 2 else { return }
            let nFrames = Int(numberFramesOut.pointee)
            guard nFrames > 0 else { return }

            let abl = UnsafeMutableAudioBufferListPointer(bufferListInOut)
            if ctx.isNonInterleaved && abl.count >= 2 {
                if let leftRaw = abl[0].mData {
                    let leftPtr = leftRaw.bindMemory(to: Float.self, capacity: nFrames)
                    let g = ctx.leftGain
                    if abs(g - 1.0) > 0.0001 {
                        for i in 0..<nFrames { leftPtr[i] *= g }
                    }
                }
                if let rightRaw = abl[1].mData {
                    let rightPtr = rightRaw.bindMemory(to: Float.self, capacity: nFrames)
                    let g = ctx.rightGain
                    if abs(g - 1.0) > 0.0001 {
                        for i in 0..<nFrames { rightPtr[i] *= g }
                    }
                }
            } else if !ctx.isNonInterleaved, let dataRaw = abl.first?.mData {
                let ch = Int(ctx.channels)
                let ptr = dataRaw.bindMemory(to: Float.self, capacity: nFrames * ch)
                let lg = ctx.leftGain
                let rg = ctx.rightGain
                for i in 0..<nFrames {
                    let base = i * ch
                    ptr[base] *= lg
                    ptr[base + 1] *= rg
                }
            }
        }

        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: clientInfo,
            init: tapInit,
            finalize: tapFinalize,
            prepare: tapPrepare,
            unprepare: tapUnprepare,
            process: tapProcess
        )
        var tapOut: MTAudioProcessingTap?
        let err = MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks, kMTAudioProcessingTapCreationFlag_PostEffects, &tapOut)
        guard err == noErr, let created = tapOut else {
            Unmanaged<PanTapState>.fromOpaque(clientInfo).release()
            return nil
        }
        return created
    }

    /// Renders an image/PIP clip into a full-canvas upright `CIImage` on `@MainActor`.
    private static func buildImageOverlayCI(uiImg: UIImage, clip: Clip, renderSize: CGSize) -> CIImage? {
        let maxW = renderSize.width * 0.72 * CGFloat(max(0.2, clip.scale))
        let ratio = uiImg.size.height / max(1, uiImg.size.width)
        let h = maxW * ratio
        let cx = renderSize.width * (0.5 + CGFloat(clip.offsetX))
        let cy = renderSize.height * (0.5 + CGFloat(clip.offsetY))
        let alpha = CGFloat(max(0, min(1, clip.opacity)))

        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = false
        let renderer = UIGraphicsImageRenderer(size: renderSize, format: fmt)
        let rendered = renderer.image { ctx in
            ctx.cgContext.translateBy(x: cx, y: cy)
            ctx.cgContext.rotate(by: CGFloat(clip.rotationDeg) * .pi / 180.0)
            uiImg.draw(in: CGRect(x: -maxW / 2, y: -h / 2, width: maxW, height: h), blendMode: .normal, alpha: alpha)
        }
        guard let cg = rendered.cgImage else { return nil }
        return CIImage(cgImage: cg)
    }

    /// Rasterizes a text or caption clip into an upright transparent full-canvas `CIImage` on `@MainActor`
    /// with crisp pill background, stroke, rotation, and opacity — zero `CALayer` / `IOSurface` XPC involvement.
    private static func buildTextOverlayCI(clip: Clip, renderSize: CGSize) -> CIImage? {
        let rawText = clip.textContent.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !rawText.isEmpty else { return nil }

        let scaleFactor = renderSize.width / 360.0
        let basePt = CGFloat(clip.textFontSize ?? (clip.kind == .caption ? 22 : 26))
        let fontPx = max(18, min(140, basePt * scaleFactor * 0.78 * CGFloat(max(0.35, clip.scale))))
        let text = clip.kind == .caption ? rawText.uppercased() : rawText
        let alpha = CGFloat(max(0, min(1, clip.opacity)))

        let maxW = renderSize.width * 0.88
        let font = UIFont.systemFont(ofSize: fontPx, weight: clip.kind == .caption ? .heavy : .bold)
        let para = NSMutableParagraphStyle()
        para.alignment = .center
        para.lineBreakMode = .byWordWrapping
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: UIColor(hex: clip.textColorHex ?? 0xFFFFFF).withAlphaComponent(alpha),
            .strokeColor: UIColor.black.withAlphaComponent(0.92 * alpha),
            .strokeWidth: NSNumber(value: clip.kind == .caption ? -3.0 : -1.5),
            .paragraphStyle: para
        ]
        let attrStr = NSAttributedString(string: text, attributes: attrs)
        let bounds = attrStr.boundingRect(
            with: CGSize(width: maxW, height: renderSize.height * 0.45),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            context: nil
        )
        let padX = fontPx * (clip.textBgEnabled == true ? 0.55 : 0.25)
        let padY = fontPx * (clip.textBgEnabled == true ? 0.28 : 0.14)
        let w = max(44, ceil(bounds.width + padX * 2))
        let h = max(28, ceil(bounds.height + padY * 2))
        let cx = renderSize.width * (0.5 + CGFloat(clip.offsetX))
        let cy = renderSize.height * (0.5 + CGFloat(clip.offsetY))

        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1.0
        fmt.opaque = false
        let renderer = UIGraphicsImageRenderer(size: renderSize, format: fmt)
        let rendered = renderer.image { ctx in
            ctx.cgContext.translateBy(x: cx, y: cy)
            ctx.cgContext.rotate(by: CGFloat(clip.rotationDeg) * .pi / 180.0)
            let box = CGRect(x: -w / 2, y: -h / 2, width: w, height: h)
            if clip.textBgEnabled == true {
                let bgPath = UIBezierPath(roundedRect: box, cornerRadius: fontPx * 0.26)
                UIColor.black.withAlphaComponent(0.76 * alpha).setFill()
                bgPath.fill()
            }
            let textRect = CGRect(x: box.minX + padX, y: box.minY + padY, width: max(10, w - padX * 2), height: max(10, h - padY * 2))
            attrStr.draw(in: textRect)
        }
        guard let cg = rendered.cgImage else { return nil }
        return CIImage(cgImage: cg)
    }

    private struct PreparedOverlay: @unchecked Sendable {
        let startSec: Double
        let endSec: Double
        let image: CIImage
    }

    nonisolated private static func createBlankClipIfNeeded(size: CGSize, durationSec: Double, fps: Int, outputDir: URL) async -> URL? {
        let out = outputDir.appendingPathComponent(".blank_\(Int(size.width))x\(Int(size.height)).mp4")
        try? FileManager.default.removeItem(at: out)
        guard let writer = try? AVAssetWriter(outputURL: out, fileType: .mp4) else { return nil }
        let settings: [String: Any] = [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(size.width),
            AVVideoHeightKey: Int(size.height)
        ]
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(
            assetWriterInput: input,
            sourcePixelBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: Int(size.width),
                kCVPixelBufferHeightKey as String: Int(size.height)
            ]
        )
        guard writer.canAdd(input) else { return nil }
        writer.add(input)
        guard writer.startWriting() else { return nil }
        writer.startSession(atSourceTime: .zero)
        let frameDur = CMTime(value: 1, timescale: CMTimeScale(max(15, fps)))
        var px: CVPixelBuffer?
        CVPixelBufferCreate(nil, Int(size.width), Int(size.height), kCVPixelFormatType_32BGRA, nil, &px)
        if let px {
            let totalFrames = max(2, Int((durationSec * Double(fps)).rounded()))
            var t: CMTime = .zero
            for _ in 0..<totalFrames {
                while !input.isReadyForMoreMediaData {
                    if writer.status != .writing { return nil }
                    try? await Task.sleep(nanoseconds: 2_000_000)
                }
                if writer.status != .writing { return nil }
                adaptor.append(px, withPresentationTime: t)
                t = CMTimeAdd(t, frameDur)
            }
        }
        input.markAsFinished()
        await writer.finishWriting()
        return writer.status == .completed ? out : nil
    }
}

private extension UIColor {
    convenience init(hex: UInt32) {
        let r = CGFloat((hex >> 16) & 0xFF) / 255.0
        let g = CGFloat((hex >> 8) & 0xFF) / 255.0
        let b = CGFloat(hex & 0xFF) / 255.0
        self.init(red: r, green: g, blue: b, alpha: 1.0)
    }
}
