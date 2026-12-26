import Foundation
import QuartzCore
import Combine

/// Canonical FrameRequest v2 serializer aligned with mobile/crates/clypra-engine-api/src/scene.rs.
enum SceneJsonBuilder {
    static func buildFrameRequestJson(project: Project, timeSec: Double, generation: UInt64) -> String {
        let frameIndex = max(0, Int(timeSec * Double(project.fps)))
        let ticks = max(0, Int64(timeSec * 1_000_000.0))
        let trackOrder = Dictionary(uniqueKeysWithValues: project.tracks.map { ($0.id, $0.index) })
        let activeVisuals = project.clips.filter { c in
            (c.kind == .video || c.kind == .image) &&
            timeSec >= c.startTimeSec &&
            (timeSec < c.startTimeSec + c.durationSec ||
                (project.totalDurationSec > 0 && abs(timeSec - project.totalDurationSec) < 0.05 && abs(c.startTimeSec + c.durationSec - project.totalDurationSec) < 0.05))
        }.sorted { (trackOrder[$0.trackId] ?? 0) < (trackOrder[$1.trackId] ?? 0) }

        let layers = activeVisuals.map { clip -> String in
            let z = trackOrder[clip.trackId] ?? 0
            let localSec = clip.kind == .image ? 0.0 : max(0, timeSec - clip.startTimeSec + clip.trimStartSec)
            let clipTicks = Int64(localSec * 1_000_000.0)
            let clipFrame = Int(localSec * Double(project.fps))
            let w = Float(project.width) * clip.scale
            let h = Float(project.height) * clip.scale
            let x = Float(project.width) * (0.5 + clip.offsetX) - w * 0.5
            let y = Float(project.height) * (0.5 + clip.offsetY) - h * 0.5
            let safePath = (clip.mediaAssetId ?? clip.name).replacingOccurrences(of: "\"", with: "\\\"")
            return String(
                format: "{\"layerId\":\"%@\",\"assetId\":\"%@\",\"videoPath\":\"%@\",\"sourceTime\":{\"frameIndex\":%d,\"ticks\":%lld,\"timescale\":1000000},\"x\":%.2f,\"y\":%.2f,\"width\":%.2f,\"height\":%.2f,\"rotation\":%.2f,\"opacity\":%.3f,\"zIndex\":%d,\"blendMode\":\"%@\",\"fitMode\":\"%@\"}",
                clip.id, clip.id, safePath, clipFrame, clipTicks, x, y, w, h, clip.rotationDeg, clip.opacity, z, clip.blendMode.lowercased(), clip.fitMode.lowercased()
            )
        }.joined(separator: ",")

        return """
        {"contractVersion":2,"requestId":"ios-\(generation)","frameTime":{"frameIndex":\(frameIndex),"ticks":\(ticks),"timescale":1000000},"project":{"schemaVersion":1,"projectRevision":"\(project.id)","frameRate":\(project.fps),"canvasWidth":\(project.width),"canvasHeight":\(project.height),"clearColor":[0.003,0.004,0.006,1.0],"videoLayers":[\(layers)]},"outputWidth":\(project.width),"outputHeight":\(project.height),"quality":"full","colorPolicy":{"version":1,"workingSpace":"linear-rec709","outputFormat":"rgba8Srgb","toneMapHdrToSdr":true,"displayProfile":"srgb-reference"},"renderGraphVersion":1,"generation":\(generation)}
        """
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

    @Published var isEngineReady: Bool = false
    @Published var isSurfaceReady: Bool = false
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
        guard let engine = host else { return }
        nonisolated(unsafe) let layer = metalLayer
        queue.async { [weak self] in
            do {
                try engine.attach(metalLayer: layer, width: width, height: height)
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.surfaceAttached = true
                    self.isSurfaceReady = true
                    self.lastError = nil
                    self.statusMessage = "Rust v\(self.apiMajorVersion) · Metal \(width)×\(height)"
                }
            } catch {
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
                DispatchQueue.main.async { self?.lastError = error.localizedDescription }
            }
        }
    }

    func renderSceneAsync(sceneJson: String) {
        guard surfaceAttached, let engine = host, !renderInFlight else { return }
        renderInFlight = true
        queue.async { [weak self] in
            defer {
                DispatchQueue.main.async { self?.renderInFlight = false }
            }
            do {
                try engine.loadScene(json: sceneJson)
                try engine.renderFrame()
                let tel = (try? engine.telemetryJson()) ?? "{}"
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.framesSubmitted += 1
                    self.lastError = nil
                    self.lastTelemetryJson = tel
                }
            } catch {
                DispatchQueue.main.async { self?.lastError = error.localizedDescription }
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
