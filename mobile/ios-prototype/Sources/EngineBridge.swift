import Foundation

/// Canonical FrameRequest v2 serializer aligned with mobile/crates/clypra-engine-api/src/scene.rs
/// and mobile/ios-spike/Sources/ClypraEngineBridge.swift.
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
                format: "{\"layerId\":\"%@\",\"assetId\":\"%@\",\"videoPath\":\"%@\",\"sourceTime\":{\"frameIndex\":%d,\"ticks\":%lld,\"timescale\":1000000},\"x\":%.2f,\"y\":%.2f,\"width\":%.2f,\"height\":%.2f,\"rotation\":%.2f,\"opacity\":%.3f,\"zIndex\":%d,\"blendMode\":\"%@\"}",
                clip.id, clip.id, safePath, clipFrame, clipTicks, x, y, w, h, clip.rotationDeg, clip.opacity, z, clip.blendMode.lowercased()
            )
        }.joined(separator: ",")

        return """
        {"contractVersion":2,"requestId":"ios-\(generation)","frameTime":{"frameIndex":\(frameIndex),"ticks":\(ticks),"timescale":1000000},"project":{"schemaVersion":1,"projectRevision":"\(project.id)","frameRate":\(project.fps),"canvasWidth":\(project.width),"canvasHeight":\(project.height),"clearColor":[0.04,0.05,0.07,1.0],"videoLayers":[\(layers)]},"outputWidth":\(project.width),"outputHeight":\(project.height),"quality":"full","colorPolicy":{"version":1,"workingSpace":"linear-rec709","outputFormat":"rgba8Srgb","toneMapHdrToSdr":true,"displayProfile":"srgb-reference"},"renderGraphVersion":1,"generation":\(generation)}
        """
    }
}

/// Swift bridge facade matching mobile/ios-spike/Sources/ClypraEngineBridge.swift.
/// Reports `isNativeEngineLinked = false` in dummy-data Simulator builds until `libclypra_engine_ffi.a` is linked.
final class ClypraEngineBridge {
    let isNativeEngineLinked: Bool = false

    func loadAndRender(sceneJson: String) -> String {
        guard isNativeEngineLinked else { return "FALLBACK: dummy preview" }
        return "OK"
    }
}
