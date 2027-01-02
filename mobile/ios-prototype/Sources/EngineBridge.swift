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
        let hiddenTracks = Set(project.tracks.filter { $0.isHidden }.map { $0.id })
        let activeVisuals = project.clips.filter { c in
            !hiddenTracks.contains(c.trackId) &&
            (c.kind == .video || c.kind == .image) &&
            timeSec >= c.startTimeSec &&
            (timeSec < c.startTimeSec + c.durationSec ||
                (project.totalDurationSec > 0 && abs(timeSec - project.totalDurationSec) < 0.05 && abs(c.startTimeSec + c.durationSec - project.totalDurationSec) < 0.05))
        }.sorted { (trackOrder[$0.trackId] ?? 0) < (trackOrder[$1.trackId] ?? 0) }

        let activeTransition = Self.findActiveTransition(project: project, timeSec: timeSec, catalogRepo: catalogRepo)
        var effectiveVisuals = activeVisuals
        if let tr = activeTransition {
            var seen = Set(effectiveVisuals.map { $0.id })
            for c in [tr.outgoingClip, tr.incomingClip] {
                if !hiddenTracks.contains(c.trackId), seen.insert(c.id).inserted {
                    effectiveVisuals.append(c)
                }
            }
            effectiveVisuals.sort { (trackOrder[$0.trackId] ?? 0) < (trackOrder[$1.trackId] ?? 0) }
        }

        let layers = effectiveVisuals.compactMap { clip -> [String: Any]? in
            let z = trackOrder[clip.trackId] ?? 0
            let clipLocalSec = max(0, timeSec - clip.startTimeSec)
            let effSpeed = max(0.1, Double(clip.speed))
            let localSec = clip.kind == .image ? 0.0 : max(0, clipLocalSec * effSpeed + clip.trimStartSec)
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
            let colorJson = bypassGrades
                ? "{\"exposure\":0,\"contrast\":1,\"saturation\":1,\"temperature\":0,\"tint\":0,\"brightness\":0,\"sepia\":0,\"grayscale\":0,\"hueRotate\":0,\"vignette\":0,\"grainIntensity\":0,\"blurStrength\":0,\"blurRadius\":0,\"glowStrength\":0}"
                : Self.colorGradeJson(for: clip, project: project, timeSec: timeSec, catalogRepo: catalogRepo)
            let colorObj = (try? JSONSerialization.jsonObject(with: Data(colorJson.utf8)) as? [String: Any]) ?? [:]
            return [
                "layerId": clip.id,
                "assetId": clip.id,
                "videoPath": playbackPath,
                "sourceTime": ["frameIndex": clipFrame, "ticks": clipTicks, "timescale": 1_000_000],
                "x": Double(x),
                "y": Double(y),
                "width": Double(w),
                "height": Double(h),
                "rotation": Double(effRotation),
                "flipX": clip.flipX,
                "flipY": clip.flipY,
                "opacity": Double(kf.opacity),
                "zIndex": z,
                "blendMode": clip.blendMode.lowercased(),
                "fitMode": clip.fitMode.lowercased(),
                "colorGrade": colorObj
            ]
        }

        var projectObj: [String: Any] = [
            "schemaVersion": 1,
            "projectRevision": project.id,
            "frameRate": project.fps,
            "canvasWidth": project.width,
            "canvasHeight": project.height,
            "clearColor": [0.003, 0.004, 0.006, 1.0],
            "videoLayers": layers
        ]
        if let tr = activeTransition,
           !hiddenTracks.contains(tr.outgoingClip.trackId),
           !hiddenTracks.contains(tr.incomingClip.trackId) {
            projectObj["transition"] = [
                "outgoingLayer": tr.outgoingClip.id,
                "incomingLayer": tr.incomingClip.id,
                "transitionType": tr.transitionKey,
                "progress": tr.progress,
                "feather": 0.08,
                "intensity": 1.0
            ]
        }

        var payload: [String: Any] = [
            "contractVersion": 2,
            "requestId": "ios-\(generation)",
            "frameTime": ["frameIndex": frameIndex, "ticks": ticks, "timescale": 1_000_000],
            "project": projectObj,
            "outputWidth": outSpec.width,
            "outputHeight": outSpec.height,
            "quality": outSpec.tier,
            "colorPolicy": [
                "version": 1,
                "workingSpace": "linear-rec709",
                "outputFormat": "rgba8Srgb",
                "toneMapHdrToSdr": true,
                "displayProfile": "srgb-reference"
            ],
            "renderGraphVersion": 1,
            "generation": generation
        ]
        if activeTransition == nil,
           let upcoming = Self.findUpcomingTransitionClip(project: project, timeSec: timeSec, catalogRepo: catalogRepo),
           upcoming.kind == .video,
           !hiddenTracks.contains(upcoming.trackId) {
            let rawPath = upcoming.mediaAssetId ?? ""
            let path = ProxyManager.resolvePlaybackPath(rawPath, proxyEnabled: useProxy)
            if path.hasPrefix("/") {
                payload["prewarmLayer"] = [
                    "layerId": upcoming.id,
                    "videoPath": path,
                    "targetUs": Int64(max(0.0, upcoming.trimStartSec) * 1_000_000.0)
                ]
            }
        }
        if let data = try? JSONSerialization.data(withJSONObject: payload),
           let json = String(data: data, encoding: .utf8) {
            return json
        }
        return "{}"
    }

    static func hasRenderableVisual(project: Project, timeSec: Double) -> Bool {
        let hiddenTracks = Set(project.tracks.filter { $0.isHidden }.map { $0.id })
        return project.clips.contains { c in
            let active = !hiddenTracks.contains(c.trackId) &&
                (c.kind == .video || c.kind == .image) &&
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
        var grainSize: Float = 0
        var blurStr: Float = 0
        var blurRad: Float = 0
        var glow: Float = 0
        var hueRotate: Float = 0
        var pixelateSize: Float = 0
        var rgbSplitX: Float = 0
        var rgbSplitY: Float = 0
        var chromaticAmount: Float = 0
        var chromaticAngle: Float = 0
        var chromaticFeather: Float = 0
        var glitchIntensity: Float = 0
        var glitchTime: Float = 0
        var glitchSlices: Float = 0
        var glitchColorShift: Float = 0
        let resolvedFilter = TimelineRules.effectiveFilter(for: clip, tracks: project.tracks, clips: project.clips, at: timeSec)
        let activeFilterPreset = resolvedFilter.preset
        let t = resolvedFilter.intensity

        // Blend live/cached API or built-in filter params smoothly toward identity by `t`.
        if t > 0.001 {
            if let fp = catalogRepo?.resolveParams(kind: .filter, nameOrId: activeFilterPreset) {
                if let v = fp["exposure"] { exp += Float(v) * t }
                if let v = fp["contrast"] { con *= 1.0 + (Float(v) - 1.0) * t }
                if let v = fp["hueRotate"] { hueRotate += Float(v) * t }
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
            if let v = ep["grain_size"] ?? ep["grainSize"] { grainSize = max(grainSize, Float(v)) }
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
            if let rawPix = ep["pixelateSize"] ?? ep["pixelate_size"] {
                let intensity = max(0, min(1, Float(ep["intensity"] ?? 1.0)))
                pixelateSize = max(pixelateSize, intensity > 0 ? 1.0 + (Float(rawPix) - 1.0) * intensity : 0)
            }
            if let v = ep["rgb_split_x"] ?? ep["splitX"] ?? ep["split_x"] { rgbSplitX = max(rgbSplitX, Float(v)) }
            if let v = ep["rgb_split_y"] ?? ep["splitY"] ?? ep["split_y"] { rgbSplitY = max(rgbSplitY, Float(v)) }
            if let amt = ep["amount"] {
                chromaticAmount = max(chromaticAmount, Float(amt))
                chromaticAngle = Float(ep["angleDegrees"] ?? 0)
                chromaticFeather = max(0, min(1, Float(ep["edgeFeather"] ?? 0.75)))
            }
            if let gi = ep["glitchIntensity"] ?? ep["glitch_intensity"] {
                glitchIntensity = max(glitchIntensity, Float(gi))
                glitchTime = max(0, Float(timeSec))
                glitchSlices = Float(ep["sliceCount"] ?? ep["slice_count"] ?? 18)
                glitchColorShift = max(0, min(2, Float(ep["colorShift"] ?? ep["color_shift"] ?? 0.4)))
            }
        } else {
            switch clip.effectKind {
            case "Blur": blurStr = 1.0; blurRad = 10.0
            case "Glow": glow = 0.55
            case "Grain": grain = 0.22
            case "Pixelate", "fx-pixelate": pixelateSize = 16.0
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
            format: "{\"exposure\":%.3f,\"contrast\":%.3f,\"saturation\":%.3f,\"temperature\":%.3f,\"tint\":%.3f,\"brightness\":%.3f,\"sepia\":%.3f,\"grayscale\":%.3f,\"hueRotate\":%.3f,\"vignette\":%.3f,\"grainIntensity\":%.3f,\"grainSize\":%.3f,\"blurStrength\":%.3f,\"blurRadius\":%.3f,\"glowStrength\":%.3f,\"pixelateSize\":%.3f,\"rgbSplitX\":%.3f,\"rgbSplitY\":%.3f,\"chromaticAmount\":%.3f,\"chromaticAngleDegrees\":%.3f,\"chromaticEdgeFeather\":%.3f,\"glitchIntensity\":%.3f,\"glitchTime\":%.3f,\"glitchSliceCount\":%.3f,\"glitchColorShift\":%.3f%@}",
            exp, con, sat, temp, tint, bright, sepia, gray, hueRotate, vig, grain, grainSize, blurStr, blurRad, glow, pixelateSize, rgbSplitX, rgbSplitY, chromaticAmount, chromaticAngle, chromaticFeather, glitchIntensity, glitchTime, glitchSlices, glitchColorShift, lutJson
        )
    }

    private struct ActiveTransitionWindow {
        let outgoingClip: Clip
        let incomingClip: Clip
        let transitionKey: String
        let progress: Float
    }

    private static func findActiveTransition(project: Project, timeSec: Double, catalogRepo: CatalogRepository?) -> ActiveTransitionWindow? {
        let visuals = project.clips
            .filter { $0.kind == .video || $0.kind == .image }
            .sorted { $0.startTimeSec < $1.startTimeSec }
        guard visuals.count >= 2 else { return nil }
        for i in 0..<(visuals.count - 1) {
            let a = visuals[i]
            let trRaw = (a.transitionAfter ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if trRaw.isEmpty || trRaw == "None" { continue }
            guard let b = visuals[(i + 1)...].first(where: { $0.trackId == a.trackId }) else { continue }
            let joinTime = a.startTimeSec + a.durationSec
            if abs(b.startTimeSec - joinTime) > 0.25 { continue }
            let item = catalogRepo?.fetch(.transition, isOnline: false, includeBuiltIn: false)
                .items.first(where: { $0.title == trRaw || $0.id == trRaw })
            let dur = max(0.15, min(min(a.durationSec, b.durationSec), a.transitionDurationSec ?? item?.durationSec ?? 0.6))
            let half = dur * 0.5
            if timeSec < joinTime - half || timeSec > joinTime + half { continue }
            let linearT = Float(max(0, min(1, (timeSec - (joinTime - half)) / dur)))
            let isLinear = item?.easing?.lowercased().contains("linear") == true
            let easedT = isLinear ? linearT : linearT * linearT * (3 - 2 * linearT)
            return ActiveTransitionWindow(
                outgoingClip: a,
                incomingClip: b,
                transitionKey: item?.renderer ?? item?.id ?? trRaw,
                progress: easedT
            )
        }
        return nil
    }

    private static func findUpcomingTransitionClip(project: Project, timeSec: Double, catalogRepo: CatalogRepository?) -> Clip? {
        let visuals = project.clips
            .filter { $0.kind == .video || $0.kind == .image }
            .sorted { $0.startTimeSec < $1.startTimeSec }
        guard visuals.count >= 2 else { return nil }
        for i in 0..<(visuals.count - 1) {
            let a = visuals[i]
            let trRaw = (a.transitionAfter ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if trRaw.isEmpty || trRaw == "None" { continue }
            guard let b = visuals[(i + 1)...].first(where: { $0.trackId == a.trackId }) else { continue }
            let joinTime = a.startTimeSec + a.durationSec
            if abs(b.startTimeSec - joinTime) > 0.25 { continue }
            let item = catalogRepo?.fetch(.transition, isOnline: false, includeBuiltIn: false)
                .items.first(where: { $0.title == trRaw || $0.id == trRaw })
            let dur = max(0.15, min(min(a.durationSec, b.durationSec), a.transitionDurationSec ?? item?.durationSec ?? 0.6))
            let half = dur * 0.5
            let trStart = joinTime - half
            if timeSec >= trStart - 1.2 && timeSec < trStart {
                return b
            }
        }
        return nil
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
    private var surfaceWidth: UInt32 = 1
    private var surfaceHeight: UInt32 = 1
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
        surfaceWidth = width
        surfaceHeight = height
        nonisolated(unsafe) let layer = metalLayer
        queue.async { [weak self] in
            do {
                try engine.attach(metalLayer: layer, width: width, height: height)
                DispatchQueue.main.async {
                    guard let self else { return }
                    do {
                        // `prepareSurface` calls wgpu::Surface::configure, which
                        // mutates CAMetalLayer and must remain on UIKit's main thread.
                        try engine.prepareSurface(width: self.surfaceWidth, height: self.surfaceHeight)
                        ClypraEngineHost.devLog(category: "render", msg: "surface_attached", fieldsJson: "{\"w\":\(self.surfaceWidth),\"h\":\(self.surfaceHeight)}")
                        self.surfaceAttached = true
                        self.isSurfaceReady = true
                        self.attachRevision += 1
                        self.lastError = nil
                        self.statusMessage = "Rust v\(self.apiMajorVersion) · Metal \(self.surfaceWidth)×\(self.surfaceHeight)"
                    } catch {
                        let safe = error.localizedDescription.replacingOccurrences(of: "\"", with: "'").replacingOccurrences(of: "\n", with: " ")
                        ClypraEngineHost.devLog(category: "render", level: "error", msg: "surface_prepare_failed", fieldsJson: "{\"err\":\"\(safe)\"}")
                        self.surfaceAttached = false
                        self.isSurfaceReady = false
                        self.lastError = error.localizedDescription
                    }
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
        surfaceWidth = width
        surfaceHeight = height
        guard surfaceAttached, let engine = host else { return }
        do {
            // CAMetalLayer drawable-size and wgpu surface configuration are both
            // changed from UIView.layoutSubviews on the main thread.
            try engine.resize(width: width, height: height)
            statusMessage = "Rust v\(apiMajorVersion) · Metal \(width)×\(height)"
        } catch {
            let safe = error.localizedDescription.replacingOccurrences(of: "\"", with: "'").replacingOccurrences(of: "\n", with: " ")
            ClypraEngineHost.devLog(category: "render", level: "error", msg: "surface_resize_failed", fieldsJson: "{\"err\":\"\(safe)\"}")
            lastError = error.localizedDescription
        }
    }

    func renderSceneAsync(sceneJson: String, allowSurfaceRecovery: Bool = true) {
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
                    let needsSurfaceRecovery = allowSurfaceRecovery &&
                        error.localizedDescription.localizedCaseInsensitiveContains("reconfigure on main thread")
                    if needsSurfaceRecovery {
                        do {
                            // The only recovery path for a lost swapchain is a
                            // main-thread resize/configure, then one bounded retry.
                            try engine.resize(width: self.surfaceWidth, height: self.surfaceHeight)
                            let retryScene = self.pendingSceneJson ?? sceneJson
                            self.pendingSceneJson = nil
                            self.renderSceneAsync(sceneJson: retryScene, allowSurfaceRecovery: false)
                            return
                        } catch {
                            self.lastError = error.localizedDescription
                        }
                    }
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
