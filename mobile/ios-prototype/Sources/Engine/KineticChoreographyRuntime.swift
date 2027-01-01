import Foundation
#if canImport(CoreImage)
import CoreImage
#endif
#if canImport(Metal)
import Metal
#endif

/// M1 Mobile Kinetic Typography runtime for iOS (Option 1b).
/// Consumes precomputed `solveAndEvaluateBatch()` tables emitted by the frozen
/// `studio-text-engine-1.7.0.js` bundle (`7179629`). ZERO per-frame JS calls.
enum KineticChoreographyRuntime {
    static let bundleRendererVersion = "1.7.0"
    static let blurSigmaPerRadius: Double = 3.0 / 8.0
    static let blurPaddingMultiplier: Double = 1.25
    static let mobileMaxBlurFractionOfWidth: Double = 0.012
    static let pixelCenterConvention = "geometric-half-extent"
    static let ticksPerSecond: Double = 1_000_000.0

    /// Mirrors desktop `getClientKineticCapabilities()` shape exactly.
    static func clientCapabilities(clymatteAvailable: Bool = false) -> [String: Any] {
        [
            "text.retainedLayers": true,
            "text.gpuBlur": true,
            "text.behindSubject.clymatte": clymatteAvailable,
            "text.springBezier": true,
            "text.graphemeTracking": true,
            "text.spans": true,
            "text.wordTimingsCanonical": false,
            "text.motion.riseSettle": false,
            "maxBlurFractionOfWidth": mobileMaxBlurFractionOfWidth,
        ]
    }

    static func supportsRequiredCapabilities(
        _ required: [String],
        maxBlurFraction: Double? = nil,
        clymatteAvailable: Bool = false
    ) -> Bool {
        let caps = clientCapabilities(clymatteAvailable: clymatteAvailable)
        for key in required {
            if (caps[key] as? Bool) != true {
                return false
            }
        }
        if let maxBlur = maxBlurFraction, maxBlur > mobileMaxBlurFractionOfWidth + 1e-9 {
            return false
        }
        return true
    }

    /// True when the template JSON declares a v4 kinetic choreography document (`document.choreography`).
    static func isKineticTemplate(rawJson: String?) -> Bool {
        guard let rawJson, !rawJson.isEmpty,
              let data = rawJson.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let doc = obj["document"] as? [String: Any] else {
            return false
        }
        return doc["choreography"] != nil
    }

    /// Returns explicit human-readable notices for features gated on mobile (no silent degradation).
    static func detectGatedNotices(rawJson: String?, controlsJson: String? = nil) -> [String] {
        var notices: [String] = []
        guard let rawJson, !rawJson.isEmpty,
              let data = rawJson.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let doc = obj["document"] as? [String: Any] else {
            return notices
        }
        var wantsBehindSubject = false
        if let matteNeed = doc["matteNeed"] as? String, matteNeed != "none" {
            wantsBehindSubject = true
        }
        if let opt = doc["optionalCapabilities"] as? [String], opt.contains("text.behindSubject.clymatte") {
            wantsBehindSubject = true
        }
        if let req = doc["requiredCapabilities"] as? [String], req.contains("text.behindSubject.clymatte") {
            wantsBehindSubject = true
        }
        if let controlsJson, !controlsJson.isEmpty,
           let cData = controlsJson.data(using: .utf8),
           let ctrl = try? JSONSerialization.jsonObject(with: cData) as? [String: Any],
           (ctrl["behindSubjectEnabled"] as? Bool) == true || (ctrl["behindSubject"] as? Bool) == true {
            wantsBehindSubject = true
        }
        if wantsBehindSubject {
            notices.append("Behind-subject unavailable on mobile")
        }
        if let maxBlur = doc["maxBlurFractionOfWidth"] as? Double, maxBlur > mobileMaxBlurFractionOfWidth + 1e-9 {
            notices.append("Blur capped at 1.2% width on mobile")
        } else if let choreo = doc["choreography"] as? [String: Any],
                  let maxBlur = choreo["maxBlurFractionOfWidth"] as? Double,
                  maxBlur > mobileMaxBlurFractionOfWidth + 1e-9 {
            notices.append("Blur capped at 1.2% width on mobile")
        }
        return notices
    }

    /// Builds a single batched `solveAndEvaluateBatch` JSON request string for one clip.
    static func buildBatchRequestJson(
        templateRawJson: String,
        controlsJson: String?,
        text: String,
        durationSec: Double,
        canvasWidth: Int,
        canvasHeight: Int,
        fps: Double = 30.0
    ) -> String? {
        guard let tData = templateRawJson.data(using: .utf8),
              let tplObj = try? JSONSerialization.jsonObject(with: tData) else {
            return nil
        }
        var req: [String: Any] = [
            "template": tplObj,
            "text": text,
            "targetDurationTicks": max(0, Int((max(0.1, durationSec) * ticksPerSecond).rounded())),
            "canvasWidth": max(16, canvasWidth),
            "canvasHeight": max(16, canvasHeight),
            "fps": max(1.0, fps),
            "behindSubjectEnabled": false,
        ]
        if let controlsJson, !controlsJson.isEmpty,
           let cData = controlsJson.data(using: .utf8),
           let ctrl = try? JSONSerialization.jsonObject(with: cData) as? [String: Any] {
            for key in ["fontFamily", "accentColor", "baseColor", "speed", "emphasisIntensity", "placementMode", "seed"] {
                if let val = ctrl[key] {
                    req[key] = val
                }
            }
            if let overrides = ctrl["overrides"] {
                req["overrides"] = overrides
            }
        }
        guard let outData = try? JSONSerialization.data(withJSONObject: req, options: [.sortedKeys]) else {
            return nil
        }
        return String(data: outData, encoding: .utf8)
    }

    static func sigmaPx(blurFractionOfOutputWidth: Double, outputWidthPx: Double) -> Double {
        let clampedFrac = max(0.0, min(mobileMaxBlurFractionOfWidth, blurFractionOfOutputWidth))
        return clampedFrac * max(1.0, outputWidthPx) * blurSigmaPerRadius
    }

    static func requiredPaddingPx(maxBlurFractionOfOutputWidth: Double, outputWidthPx: Double) -> Int {
        let clampedFrac = max(0.0, min(mobileMaxBlurFractionOfWidth, maxBlurFractionOfOutputWidth))
        return Int(ceil(clampedFrac * max(1.0, outputWidthPx) * blurPaddingMultiplier))
    }

    struct ClipRect: Equatable, Codable {
        let x: Double
        let y: Double
        let w: Double
        let h: Double
    }

    struct Transform: Equatable, Codable {
        let translateX: Double
        let translateY: Double
        let rotateDeg: Double
        let scaleX: Double
        let scaleY: Double
        let skewXDeg: Double
        let skewYDeg: Double
        let anchorX: Double
        let anchorY: Double
    }

    struct SolverMeta: Equatable, Codable {
        let layerPlaneIntent: String?
        let fallbackReason: String?
        let occlusionSource: String?
        let minWordVisibleFraction: Double?
        let emphasisWordVisibleFraction: Double?
    }

    struct BeatState: Equatable, Codable {
        let beatId: String
        let rasterKey: String
        let phase: String
        let phaseProgress: Double
        let transform: Transform
        let opacity: Double
        let blurFractionOfOutputWidth: Double
        let clipRect: ClipRect?
        let layerPlane: String
        var solverMeta: SolverMeta? = nil
    }

    struct ResolvedBeat: Codable {
        let beatId: String
        let rasterKey: String
        let text: String?
        let layerPlane: String?
        let solverMeta: SolverMeta?
        let rawJson: String

        enum CodingKeys: String, CodingKey {
            case beatId, rasterKey, text, layerPlane, solverMeta
        }

        init(beatId: String, rasterKey: String, text: String?, layerPlane: String?, solverMeta: SolverMeta? = nil, rawJson: String) {
            self.beatId = beatId
            self.rasterKey = rasterKey
            self.text = text
            self.layerPlane = layerPlane
            self.solverMeta = solverMeta
            self.rawJson = rawJson
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            beatId = try c.decode(String.self, forKey: .beatId)
            rasterKey = try c.decode(String.self, forKey: .rasterKey)
            text = try c.decodeIfPresent(String.self, forKey: .text)
            layerPlane = try c.decodeIfPresent(String.self, forKey: .layerPlane)
            solverMeta = try c.decodeIfPresent(SolverMeta.self, forKey: .solverMeta)
            rawJson = "{}"
        }
    }

    struct BatchPlanEnvelope: Codable {
        let rendererVersion: String
        let fps: Double
        let frameCount: Int
        let frames: [[BeatState]]
        var beats: [ResolvedBeat] = []

        enum CodingKeys: String, CodingKey {
            case rendererVersion, fps, frameCount, frames
        }
    }

    /// Decodes a `solveAndEvaluateBatch()` JSON payload including full per-beat JSON strings
    /// needed to pass each unique beat back to `renderClypraKineticBeat()` once.
    static func decodeBatchJson(_ json: String) -> BatchPlanEnvelope? {
        guard let data = json.data(using: .utf8),
              var env = try? JSONDecoder().decode(BatchPlanEnvelope.self, from: data) else {
            return nil
        }
        if let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let plan = root["plan"] as? [String: Any],
           let rawBeats = plan["beats"] as? [[String: Any]] {
            var decodedBeats: [ResolvedBeat] = []
            decodedBeats.reserveCapacity(rawBeats.count)
            for b in rawBeats {
                guard let beatId = b["beatId"] as? String,
                      let rasterKey = b["rasterKey"] as? String,
                      let bData = try? JSONSerialization.data(withJSONObject: b),
                      let bStr = String(data: bData, encoding: .utf8) else {
                    continue
                }
                var decodedMeta: SolverMeta? = nil
                if let sm = b["solverMeta"] as? [String: Any] {
                    decodedMeta = SolverMeta(
                        layerPlaneIntent: sm["layerPlaneIntent"] as? String,
                        fallbackReason: sm["fallbackReason"] as? String,
                        occlusionSource: sm["occlusionSource"] as? String,
                        minWordVisibleFraction: sm["minWordVisibleFraction"] as? Double,
                        emphasisWordVisibleFraction: sm["emphasisWordVisibleFraction"] as? Double
                    )
                }
                decodedBeats.append(ResolvedBeat(
                    beatId: beatId,
                    rasterKey: rasterKey,
                    text: b["text"] as? String,
                    layerPlane: b["layerPlane"] as? String,
                    solverMeta: decodedMeta,
                    rawJson: bStr
                ))
            }
            env.beats = decodedBeats
        }
        return env
    }

    /// Deduplicates beats by `rasterKey` so each unique beat bitmap is rasterised ONCE.
    static func uniqueBeats(in envelope: BatchPlanEnvelope) -> [ResolvedBeat] {
        var seen = Set<String>()
        var out: [ResolvedBeat] = []
        for b in envelope.beats {
            if seen.insert(b.rasterKey).inserted {
                out.append(b)
            }
        }
        return out
    }

    /// Returns the exact precomputed beat states for a clip-local frame index (no JS call).
    static func states(in envelope: BatchPlanEnvelope, frameIndex: Int) -> [BeatState] {
        guard !envelope.frames.isEmpty else { return [] }
        let idx = max(0, min(envelope.frames.count - 1, frameIndex))
        return envelope.frames[idx]
    }

    /// Returns the precomputed beat states for a clip-local time in seconds (no JS call).
    static func states(in envelope: BatchPlanEnvelope, localTimeSec: Double) -> [BeatState] {
        guard !envelope.frames.isEmpty else { return [] }
        let idx = Int((max(0.0, localTimeSec) * max(1.0, envelope.fps)).rounded(.down))
        return states(in: envelope, frameIndex: idx)
    }

    #if canImport(CoreImage)
    /// Shared CoreImage context matching Step 2 measured parity (`PSNR 56.95 dB`, `0.029 px` centroid):
    /// premultiplied RGBA composited in sRGB working space (`NSNull()`). Reused to avoid shader recompile.
    static let sharedParityCIContext: CIContext = makeParityCIContext()

    static func makeParityCIContext() -> CIContext {
        #if canImport(Metal)
        if let dev = MTLCreateSystemDefaultDevice() {
            return CIContext(mtlDevice: dev, options: [.workingColorSpace: NSNull()])
        }
        #endif
        return CIContext(options: [.workingColorSpace: NSNull()])
    }

    /// Applies one `evaluatePlanAt` beat state to a retained padded beat `CIImage`.
    /// When `preblurInParityContext` is true, renders the `CIGaussianBlur` pass inside
    /// `sharedParityCIContext` (`workingColorSpace: NSNull()`) so `AVMutableVideoComposition`'s
    /// default linear-sRGB `CIContext` preserves sRGB text parity (`0.029 px` vs `1.015 px` drift).
    static func applyBeatState(
        _ baseImage: CIImage,
        state: BeatState,
        renderSize: CGSize,
        preblurInParityContext: Bool = false
    ) -> CIImage {
        var ci = baseImage
        let sigma = sigmaPx(
            blurFractionOfOutputWidth: state.blurFractionOfOutputWidth,
            outputWidthPx: Double(renderSize.width)
        )
        if sigma > 0.01 {
            let blurred = ci.clampedToExtent()
                .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: sigma])
                .cropped(to: baseImage.extent)
            if preblurInParityContext,
               let cg = sharedParityCIContext.createCGImage(blurred, from: baseImage.extent) {
                ci = CIImage(cgImage: cg)
            } else {
                ci = blurred
            }
        }
        if let clip = state.clipRect {
            let ext = baseImage.extent
            let cropRect = CGRect(
                x: ext.minX + ext.width * CGFloat(clip.x),
                y: ext.minY + ext.height * CGFloat(1.0 - clip.y - clip.h),
                width: ext.width * CGFloat(max(0.0, clip.w)),
                height: ext.height * CGFloat(max(0.0, clip.h))
            )
            ci = ci.cropped(to: cropRect)
        }
        let rad = -CGFloat(state.transform.rotateDeg) * .pi / 180.0
        let cx = renderSize.width * CGFloat(state.transform.translateX)
        let cy = renderSize.height * CGFloat(1.0 - state.transform.translateY)
        let pivotX = baseImage.extent.midX
        let pivotY = baseImage.extent.midY
        let tx = CGAffineTransform(translationX: -pivotX, y: -pivotY)
            .concatenating(CGAffineTransform(scaleX: CGFloat(state.transform.scaleX), y: CGFloat(state.transform.scaleY)))
            .concatenating(CGAffineTransform(rotationAngle: rad))
            .concatenating(CGAffineTransform(translationX: cx, y: cy))
        ci = ci.transformed(by: tx)
        let alpha = CGFloat(max(0.0, min(1.0, state.opacity)))
        if alpha < 0.999 {
            ci = ci.applyingFilter("CIColorMatrix", parameters: [
                "inputAVector": CIVector(x: 0, y: 0, z: 0, w: alpha),
            ])
        }
        return ci
    }
    #endif
}
