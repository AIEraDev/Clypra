import Foundation
import QuartzCore
import Combine

/// Canonical FrameRequest v2 serializer aligned with mobile/crates/clypra-engine-api/src/scene.rs.
enum SceneJsonBuilder {
    static func buildFrameRequestJson(
        project: Project,
        timeSec: Double,
        generation: UInt64,
        catalogRepo: CatalogRepository? = nil,
        bypassGrades: Bool = false,
        useProxy: Bool = false,
        previewQuality: String = "Full",
        liveTransforms: [String: LiveElementTransform] = [:]
    ) -> String {
        let frameIndex = max(0, Int(timeSec * Double(project.fps)))
        let ticks = max(0, Int64(timeSec * 1_000_000.0))
        let trackOrder = TimelineRules.layerZIndexMap(tracks: project.tracks)
        let outSpec = TimelineRules.previewOutputSize(canvasWidth: project.width, canvasHeight: project.height, quality: previewQuality)
        let activeVisuals = project.clips.filter { c in
            (c.kind == .video || c.kind == .image) &&
            timeSec >= c.startTimeSec &&
            (timeSec < c.startTimeSec + c.durationSec ||
                (project.totalDurationSec > 0 && abs(timeSec - project.totalDurationSec) < 0.05 && abs(c.startTimeSec + c.durationSec - project.totalDurationSec) < 0.05))
        }.sorted { (trackOrder[$0.trackId] ?? 0) < (trackOrder[$1.trackId] ?? 0) }

        let layers = activeVisuals.compactMap { clip -> String? in
            let z = trackOrder[clip.trackId] ?? 0
            let clipLocalSec = max(0, timeSec - clip.startTimeSec)
            let localSec = clip.kind == .image ? 0.0 : max(0, clipLocalSec + clip.trimStartSec)
            let clipTicks = Int64(localSec * 1_000_000.0)
            let clipFrame = Int(localSec * Double(project.fps))
            let kf = TimelineRules.evaluateClipTransform(clip: clip, localSec: clipLocalSec)
            let lt = liveTransforms[clip.id]
            let effScale = lt?.scale ?? kf.scale
            let effOffsetX = lt?.offsetX ?? kf.offsetX
            let effOffsetY = lt?.offsetY ?? kf.offsetY
            let effRotation = lt?.rotationDeg ?? kf.rotationDeg
            let rawPath = clip.mediaAssetId ?? clip.name
            let playbackPath: String
            let x: Float
            let y: Float
            let w: Float
            let h: Float

            if clip.kind == .image && ImageRgbaCache.isSupportedImagePath(rawPath) {
                guard let cached = ImageRgbaCache.getCached(rawPath) else { return nil }
                playbackPath = cached.rgbaPath
                let rect = ImageRgbaCache.resolveConformRect(
                    fitMode: clip.fitMode,
                    srcWidth: Float(cached.width),
                    srcHeight: Float(cached.height),
                    canvasWidth: Float(project.width),
                    canvasHeight: Float(project.height),
                    userScale: effScale,
                    offsetXNorm: effOffsetX,
                    offsetYNorm: effOffsetY
                )
                x = rect.x
                y = rect.y
                w = rect.w
                h = rect.h
            } else {
                w = Float(project.width) * effScale
                h = Float(project.height) * effScale
                x = Float(project.width) * (0.5 + effOffsetX) - w * 0.5
                y = Float(project.height) * (0.5 + effOffsetY) - h * 0.5
                playbackPath = clip.kind == .video
                    ? ProxyManager.resolvePlaybackPath(rawPath, proxyEnabled: useProxy)
                    : rawPath
            }
            let safePath = playbackPath.replacingOccurrences(of: "\"", with: "\\\"")
            let colorJson = bypassGrades
                ? "{\"exposure\":0,\"contrast\":1,\"saturation\":1,\"temperature\":0,\"tint\":0,\"brightness\":0,\"sepia\":0,\"grayscale\":0,\"hueRotate\":0,\"vignette\":0,\"grainIntensity\":0,\"blurStrength\":0,\"blurRadius\":0,\"glowStrength\":0}"
                : Self.colorGradeJson(for: clip, project: project, timeSec: timeSec, catalogRepo: catalogRepo)
            return String(
                format: "{\"layerId\":\"%@\",\"assetId\":\"%@\",\"videoPath\":\"%@\",\"sourceTime\":{\"frameIndex\":%d,\"ticks\":%lld,\"timescale\":1000000},\"x\":%.2f,\"y\":%.2f,\"width\":%.2f,\"height\":%.2f,\"rotation\":%.2f,\"flipX\":%@,\"flipY\":%@,\"opacity\":%.3f,\"zIndex\":%d,\"blendMode\":\"%@\",\"fitMode\":\"%@\",\"colorGrade\":%@}",
                clip.id, clip.id, safePath, clipFrame, clipTicks, x, y, w, h, effRotation, clip.flipX ? "true" : "false", clip.flipY ? "true" : "false", kf.opacity, z, clip.blendMode.lowercased(), clip.fitMode.lowercased(), colorJson
            )
        }.joined(separator: ",")

        return """
        {"contractVersion":2,"requestId":"ios-\(generation)","frameTime":{"frameIndex":\(frameIndex),"ticks":\(ticks),"timescale":1000000},"project":{"schemaVersion":1,"projectRevision":"\(project.id)","frameRate":\(project.fps),"canvasWidth":\(project.width),"canvasHeight":\(project.height),"clearColor":[0.003,0.004,0.006,1.0],"videoLayers":[\(layers)]},"outputWidth":\(outSpec.width),"outputHeight":\(outSpec.height),"quality":"\(outSpec.tier)","colorPolicy":{"version":1,"workingSpace":"linear-rec709","outputFormat":"rgba8Srgb","toneMapHdrToSdr":true,"displayProfile":"srgb-reference"},"renderGraphVersion":1,"generation":\(generation)}
        """
    }

    static func hasRenderableVisual(project: Project, timeSec: Double) -> Bool {
        project.clips.contains { c in
            let active = (c.kind == .video || c.kind == .image) &&
                timeSec >= c.startTimeSec &&
                (timeSec < c.startTimeSec + c.durationSec ||
                    (project.totalDurationSec > 0 && abs(timeSec - project.totalDurationSec) < 0.05 && abs(c.startTimeSec + c.durationSec - project.totalDurationSec) < 0.05))
            guard active, let rawPath = c.mediaAssetId, rawPath.hasPrefix("/") else { return false }
            if c.kind == .image && ImageRgbaCache.isSupportedImagePath(rawPath) {
                return ImageRgbaCache.getCached(rawPath) != nil
            }
            return true
        }
    }

    private static func colorGradeJson(for clip: Clip, project: Project, timeSec: Double, catalogRepo: CatalogRepository?) -> String {
        var exp = clip.exposure
        var con = clip.contrast
        var sat = clip.saturation
        var temp: Float = clip.temperature ?? 0
        let tint: Float = clip.tint ?? 0
        let bright: Float = clip.brightness ?? 0
        var sepia: Float = 0
        var gray: Float = 0
        var vig: Float = clip.vignette ?? 0
        var grain: Float = clip.grainIntensity ?? 0
        var blurStr: Float = 0
        var blurRad: Float = 0
        var glow: Float = 0
        let resolvedFilter = TimelineRules.effectiveFilter(for: clip, tracks: project.tracks, clips: project.clips, at: timeSec)
        let activeFilterPreset = resolvedFilter.preset
        let t = resolvedFilter.intensity

        // Blend live/cached API or built-in filter params smoothly toward identity by `t`.
        if t > 0.001 {
            if let fp = catalogRepo?.resolveParams(kind: .filter, nameOrId: activeFilterPreset) {
                if let v = fp["exposure"] { exp += Float(v) * t }
                if let v = fp["contrast"] { con *= 1.0 + (Float(v) - 1.0) * t }
                if let v = fp["saturation"] { sat *= 1.0 + (Float(v) - 1.0) * t }
                if let v = fp["temperature"] { temp += Float(v) * t }
                if let v = fp["sepia"] { sepia = max(sepia, Float(v) * t) }
                if let v = fp["grayscale"] { gray = max(gray, Float(v) * t) }
                if let v = fp["vignette"] { vig = max(vig, Float(v) * t) }
            } else {
                switch activeFilterPreset {
                case "Cinematic":
                    con *= 1.0 + (1.12 - 1.0) * t
                    sat *= 1.0 + (0.88 - 1.0) * t
                    temp -= 0.08 * t
                    vig = 0.35 * t
                case "Warm":
                    temp += 0.28 * t
                    sat *= 1.0 + (1.08 - 1.0) * t
                    sepia = 0.14 * t
                case "Cool":
                    temp -= 0.28 * t
                    sat *= 1.0 + (0.94 - 1.0) * t
                case "B&W":
                    gray = 1.0 * t
                    con *= 1.0 + (1.1 - 1.0) * t
                default: break
                }
            }
        }

        if let ep = catalogRepo?.resolveParams(kind: .videoEffect, nameOrId: clip.effectKind) {
            if let v = ep["grain_intensity"] ?? ep["grainIntensity"] { grain = max(grain, Float(v)) }
            if let v = ep["vignette"] { vig = max(vig, Float(v)) }
            if let v = ep["blur_strength"] ?? ep["blurStrength"] { blurStr = max(blurStr, Float(v)) }
            if let v = ep["blur_radius"] ?? ep["blurRadius"] { blurRad = max(blurRad, Float(v)) }
            if let v = ep["glowIntensity"] ?? ep["glow_strength"] ?? ep["glowStrength"] {
                glow = max(glow, Float(v))
            } else if let amt = ep["glowAmount"] {
                glow = max(glow, min(1.0, Float(amt) / 60.0))
            }
            if let leak = ep["leakIntensity"] {
                temp += Float(leak) * 0.35
                glow = max(glow, Float(leak) * 0.45)
            }
        } else {
            switch clip.effectKind {
            case "Blur": blurStr = 1.0; blurRad = 10.0
            case "Glow": glow = 0.55
            case "Grain": grain = 0.22
            default: break
            }
        }

        // Real 3D .cube LUT path (either "builtin:<id>" or absolute imported .cube file path).
        let fp = activeFilterPreset.trimmingCharacters(in: .whitespacesAndNewlines)
        let isLut = fp.hasPrefix("builtin:") || fp.lowercased().hasSuffix(".cube")
        let lutJson: String
        if isLut {
            let esc = fp.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
            lutJson = String(format: ",\"lutPath\":\"%@\",\"lutIntensity\":%.3f", esc, t)
        } else {
            lutJson = ""
        }

        return String(
            format: "{\"exposure\":%.3f,\"contrast\":%.3f,\"saturation\":%.3f,\"temperature\":%.3f,\"tint\":%.3f,\"brightness\":%.3f,\"sepia\":%.3f,\"grayscale\":%.3f,\"hueRotate\":0,\"vignette\":%.3f,\"grainIntensity\":%.3f,\"blurStrength\":%.3f,\"blurRadius\":%.3f,\"glowStrength\":%.3f%@}",
            exp, con, sat, temp, tint, bright, sepia, gray, vig, grain, blurStr, blurRad, glow, lutJson
        )
    }
}

/// Real Rust engine bridge wired directly to `libclypra_engine_ffi.dylib` (wgpu + Metal + FFmpeg 9.1).
@MainActor
final class ClypraEngineBridge: ObservableObject {
    let isNativeEngineLinked: Bool = true
    private var host: ClypraEngineHost?
    private let queue = DispatchQueue(label: "com.clypra.native-engine", qos: .userInteractive)
    private var generation: UInt64 = 0
    private var surfaceAttached = false
    private var renderInFlight = false
    private var pendingSceneJson: String? = nil

    @Published var isEngineReady: Bool = false
    @Published var isSurfaceReady: Bool = false
    @Published var attachRevision: Int = 0
    @Published var apiMajorVersion: Int = -1
    @Published var statusMessage: String = "Initializing Rust engine…"
    @Published var lastError: String? = nil
    @Published var framesSubmitted: Int = 0
    @Published var lastBackendLabel: String = "Metal"
    @Published var lastTelemetryJson: String = "{}"

    func initializeAsync() {
        guard host == nil else { return }
        queue.async { [weak self] in
            do {
                let engine = try ClypraEngineHost()
                let tel = (try? engine.telemetryJson()) ?? "{}"
                let ver = Int(engine.apiMajorVersion)
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.host = engine
                    self.apiMajorVersion = ver
                    self.isEngineReady = true
                    self.lastError = nil
                    self.lastTelemetryJson = tel
                    self.statusMessage = "Rust v\(ver) Ready"
                }
            } catch {
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.isEngineReady = false
                    self.lastError = error.localizedDescription
                    self.statusMessage = "Engine init failed"
                }
            }
        }
    }

    func attach(metalLayer: CAMetalLayer, width: UInt32, height: UInt32) {
        guard let engine = host else {
            ClypraEngineHost.devLog(category: "render", level: "warn", msg: "surface_attach_skipped", fieldsJson: "{\"reason\":\"no_host\"}")
            return
        }
        nonisolated(unsafe) let layer = metalLayer
        queue.async { [weak self] in
            do {
                try engine.attach(metalLayer: layer, width: width, height: height)
                ClypraEngineHost.devLog(category: "render", msg: "surface_attached", fieldsJson: "{\"w\":\(width),\"h\":\(height)}")
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.surfaceAttached = true
                    self.isSurfaceReady = true
                    self.attachRevision += 1
                    self.lastError = nil
                    self.statusMessage = "Rust v\(self.apiMajorVersion) · Metal \(width)×\(height)"
                }
            } catch {
                let safe = error.localizedDescription.replacingOccurrences(of: "\"", with: "'").replacingOccurrences(of: "\n", with: " ")
                ClypraEngineHost.devLog(category: "render", level: "error", msg: "surface_attach_failed", fieldsJson: "{\"err\":\"\(safe)\"}")
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.surfaceAttached = false
                    self.isSurfaceReady = false
                    self.lastError = error.localizedDescription
                }
            }
        }
    }

    func resize(width: UInt32, height: UInt32) {
        guard surfaceAttached, let engine = host else { return }
        queue.async { [weak self] in
            do {
                try engine.resize(width: width, height: height)
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.statusMessage = "Rust v\(self.apiMajorVersion) · Metal \(width)×\(height)"
                }
            } catch {
                let safe = error.localizedDescription.replacingOccurrences(of: "\"", with: "'").replacingOccurrences(of: "\n", with: " ")
                ClypraEngineHost.devLog(category: "render", level: "error", msg: "surface_resize_failed", fieldsJson: "{\"err\":\"\(safe)\"}")
                DispatchQueue.main.async { self?.lastError = error.localizedDescription }
            }
        }
    }

    func renderSceneAsync(sceneJson: String) {
        guard surfaceAttached, let engine = host else { return }
        // Coalesce rapid live drag/resize updates so the newest transform always renders next.
        pendingSceneJson = sceneJson
        guard !renderInFlight else { return }
        renderInFlight = true
        queue.async { [weak self] in
            do {
                try engine.loadScene(json: sceneJson)
                try engine.renderFrame()
                let tel = (try? engine.telemetryJson()) ?? "{}"
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.renderInFlight = false
                    self.framesSubmitted += 1
                    self.lastError = nil
                    self.lastTelemetryJson = tel
                    if let next = self.pendingSceneJson, next != sceneJson {
                        self.pendingSceneJson = nil
                        self.renderSceneAsync(sceneJson: next)
                    } else {
                        self.pendingSceneJson = nil
                    }
                }
            } catch {
                let safe = error.localizedDescription.replacingOccurrences(of: "\"", with: "'").replacingOccurrences(of: "\n", with: " ")
                ClypraEngineHost.devLog(category: "render", level: "error", msg: "render_frame_failed", fieldsJson: "{\"err\":\"\(safe)\"}")
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.renderInFlight = false
                    self.lastError = error.localizedDescription
                    if let next = self.pendingSceneJson, next != sceneJson {
                        self.pendingSceneJson = nil
                        self.renderSceneAsync(sceneJson: next)
                    } else {
                        self.pendingSceneJson = nil
                    }
                }
            }
        }
    }

    func nextGeneration() -> UInt64 {
        generation += 1
        return generation
    }

    func suspend() {
        guard let engine = host else { return }
        queue.async { try? engine.suspend() }
    }

    func resume() {
        guard let engine = host else { return }
        queue.async { try? engine.resume() }
    }
}
