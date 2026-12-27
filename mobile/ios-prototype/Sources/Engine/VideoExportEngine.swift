import Foundation
import AVFoundation
import CoreImage
import MediaToolbox
import QuartzCore
import UIKit
import Photos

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

    private var activeSession: AVAssetExportSession?
    private var pollTask: Task<Void, Never>?
    private var cancelled = false

    private init() {}

    static func exportsDirectory() -> URL {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let dir = docs.appendingPathComponent("exports", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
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
        let dur = max(1.0, project?.totalDurationSec ?? 1.0)
        let baseMbps: Double = config.resolution == "4K" ? 32.0 : (config.resolution == "1080p" ? 12.0 : 5.5)
        let fpsMult: Double = config.fps == 60 ? 1.45 : (config.fps == 24 ? 0.9 : 1.0)
        let qMult: Double = config.quality == "Master" ? 1.5 : (config.quality == "Balanced" ? 0.72 : 1.0)
        let mb = (dur * baseMbps * fpsMult * qMult) / 8.0
        return max(0.2, mb)
    }

    func cancel() {
        cancelled = true
        pollTask?.cancel()
        pollTask = nil
        activeSession?.cancelExport()
        activeSession = nil
    }

    func exportProject(
        _ project: Project,
        config: ExportConfig,
        onProgress: @escaping @MainActor (Float, String) -> Void,
        onComplete: @escaping @MainActor (URL, Int64) -> Void,
        onFailure: @escaping @MainActor (String) -> Void
    ) {
        cancel()
        cancelled = false

        let totalDur = max(0.5, project.totalDurationSec)
        let renderSize = Self.resolveRenderSize(aspectRatio: project.aspectRatio, resolution: config.resolution)
        let fps = max(15, min(60, config.fps))
        let mutedTracks = Set(project.tracks.filter { $0.muted }.map { $0.id })

        let safeName = project.name
            .replacingOccurrences(of: "[^a-zA-Z0-9_-]+", with: "_", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "_"))
        let stem = safeName.isEmpty ? "Clypra_Export" : safeName
        let stamp = Int(Date().timeIntervalSince1970)
        let outDir = Self.exportsDirectory()
        let finalUrl = outDir.appendingPathComponent("\(stem)_\(config.resolution)_\(stamp).mp4")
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

        let videoTrackIds = Set(project.tracks.filter { $0.type == .video }.map { $0.id })
        let baseVideoClips = project.clips
            .filter { $0.kind == .video && videoTrackIds.contains($0.trackId) && $0.mediaAssetId?.hasPrefix("/") == true }
            .sorted { $0.startTimeSec < $1.startTimeSec }

        let allVisualClips = project.clips
            .filter { ($0.kind == .video || $0.kind == .image) && !mutedTracks.contains($0.trackId) && $0.mediaAssetId?.hasPrefix("/") == true }
            .sorted { $0.startTimeSec < $1.startTimeSec }

        let audioClips = project.clips
            .filter { $0.kind == .audio && !mutedTracks.contains($0.trackId) && $0.volume > 0.001 && $0.mediaAssetId?.hasPrefix("/") == true }
            .sorted { $0.startTimeSec < $1.startTimeSec }

        Task { @MainActor [weak self] in
            guard let self, !self.cancelled else { return }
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
                if allVisualClips.isEmpty && !project.clips.contains(where: { $0.kind == .text || $0.kind == .caption }) {
                    onFailure("Nothing to export — add a video, image, or text clip first.")
                    return
                }
                guard let blackUrl = Self.createBlankClipIfNeeded(size: renderSize, durationSec: totalDur, fps: fps) else {
                    onFailure("Could not prepare canvas background for export.")
                    return
                }
                let blankAsset = AVURLAsset(url: blackUrl)
                if let src = (try? await blankAsset.loadTracks(withMediaType: .video))?.first {
                    let blankDur = (try? await blankAsset.load(.duration)) ?? totalCm
                    let dur = min(totalCm, blankDur)
                    try? compVideoTrack.insertTimeRange(CMTimeRange(start: .zero, duration: dur), of: src, at: .zero)
                    insertedAnyVideo = true
                }
            }

            guard insertedAnyVideo else {
                onFailure("No readable source video files found for export.")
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
                let fp = c.filterPreset.trimmingCharacters(in: .whitespacesAndNewlines)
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
                    lutIntensity: c.effectiveFilterIntensity
                )
            }
            onProgress(0.04, "Preparing text & effects…")
            guard !self.cancelled else { return }
            let immutableOverlays = await ExportOverlayComposer.prepareOverlays(
                clips: project.clips,
                mutedTracks: mutedTracks,
                baseVideoIds: baseVideoIds,
                renderSize: renderSize
            )
            guard !self.cancelled else { return }

            let canvasRect = CGRect(origin: .zero, size: renderSize)
            let blackBG = CIImage(color: .black).cropped(to: canvasRect)
            let videoComp = AVMutableVideoComposition(asset: composition) { request in
                let tSec = CMTimeGetSeconds(request.compositionTime)
                let src = request.sourceImage
                let srcExtent = src.extent
                var out = blackBG
                let win = baseVideoTransforms.first { tSec >= $0.startSec && tSec < $0.endSec } ?? baseVideoTransforms.first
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

            let presetName: String
            switch config.resolution {
            case "4K": presetName = AVAssetExportPreset3840x2160
            case "720p": presetName = AVAssetExportPreset1280x720
            default: presetName = AVAssetExportPresetHighestQuality
            }
            guard let session = AVAssetExportSession(asset: composition, presetName: presetName)
                ?? AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
                onFailure("Hardware H.264 encoder is unavailable for \(config.resolution).")
                return
            }

            session.outputURL = tmpUrl
            session.outputFileType = .mp4
            session.shouldOptimizeForNetworkUse = true
            session.videoComposition = videoComp
            if !audioMixParams.isEmpty {
                let mix = AVMutableAudioMix()
                mix.inputParameters = audioMixParams
                session.audioMix = mix
            }

            self.activeSession = session
            onProgress(0.08, "Rendering \(config.resolution) · \(fps) fps…")

            ClypraEngineHost.devLog(
                category: "export",
                msg: "export_started",
                fieldsJson: "{\"res\":\"\(config.resolution)\",\"fps\":\(fps),\"dur\":\(String(format: "%.2f", CMTimeGetSeconds(composition.duration))),\"overlays\":\(immutableOverlays.count),\"src_clips\":\(baseVideoClips.count)}"
            )

            self.pollTask = Task { [weak self] in
                while !Task.isCancelled {
                    let st = session.status
                    if st == .completed || st == .failed || st == .cancelled { break }
                    let prog = max(0.08, min(0.99, session.progress))
                    await MainActor.run {
                        onProgress(prog, "Rendering \(config.resolution) · \(fps) fps…")
                    }
                    try? await Task.sleep(nanoseconds: 120_000_000)
                }
                _ = self
            }

            Self.runExportSessionNonIsolated(session) { [weak self] status, errText in
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.pollTask?.cancel()
                    self.pollTask = nil
                    self.activeSession = nil

                    if self.cancelled || status == .cancelled {
                        try? FileManager.default.removeItem(at: tmpUrl)
                        ClypraEngineHost.devLog(category: "export", msg: "export_cancelled", fieldsJson: "{}")
                        return
                    }
                    if status == .completed {
                        do {
                            try? FileManager.default.removeItem(at: finalUrl)
                            try FileManager.default.moveItem(at: tmpUrl, to: finalUrl)
                            let attrs = try FileManager.default.attributesOfItem(atPath: finalUrl.path)
                            let bytes = (attrs[.size] as? NSNumber)?.int64Value ?? 0
                            ClypraEngineHost.devLog(
                                category: "export",
                                msg: "export_completed",
                                fieldsJson: "{\"bytes\":\(bytes),\"res\":\"\(config.resolution)\",\"fps\":\(fps)}"
                            )
                            onProgress(1.0, "Complete")
                            onComplete(finalUrl, bytes)
                        } catch {
                            try? FileManager.default.removeItem(at: tmpUrl)
                            let msg = "Could not finalize exported MP4: \(error.localizedDescription)"
                            ClypraEngineHost.devLog(category: "export", level: "error", msg: "export_failed", fieldsJson: "{\"reason\":\"\(msg.replacingOccurrences(of: "\"", with: "'"))\"}")
                            onFailure(msg)
                        }
                    } else {
                        try? FileManager.default.removeItem(at: tmpUrl)
                        ClypraEngineHost.devLog(category: "export", level: "error", msg: "export_failed", fieldsJson: "{\"reason\":\"\(errText.replacingOccurrences(of: "\"", with: "'"))\"}")
                        onFailure(errText)
                    }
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

    private static func createBlankClipIfNeeded(size: CGSize, durationSec: Double, fps: Int) -> URL? {
        let out = exportsDirectory().appendingPathComponent(".blank_\(Int(size.width))x\(Int(size.height)).mp4")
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
        writer.startWriting()
        writer.startSession(atSourceTime: .zero)
        let frameDur = CMTime(value: 1, timescale: CMTimeScale(max(15, fps)))
        var px: CVPixelBuffer?
        CVPixelBufferCreate(nil, Int(size.width), Int(size.height), kCVPixelFormatType_32BGRA, nil, &px)
        if let px {
            let totalFrames = max(2, Int(durationSec * Double(fps)))
            var t: CMTime = .zero
            for _ in 0..<min(totalFrames, 600) {
                while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
                adaptor.append(px, withPresentationTime: t)
                t = CMTimeAdd(t, frameDur)
            }
        }
        input.markAsFinished()
        let sem = DispatchSemaphore(value: 0)
        writer.finishWriting { sem.signal() }
        sem.wait()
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
