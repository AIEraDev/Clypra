import Foundation
#if canImport(CoreImage)
import CoreImage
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

    /// Mirrors desktop `getClientKineticCapabilities()` shape exactly.
    static func clientCapabilities() -> [String: Any] {
        [
            "text.retainedLayers": true,
            "text.gpuBlur": true,
            "text.behindSubject.clymatte": false,
            "text.springBezier": true,
            "text.graphemeTracking": true,
            "text.spans": true,
            "text.wordTimingsCanonical": false,
            "maxBlurFractionOfWidth": mobileMaxBlurFractionOfWidth,
        ]
    }

    static func supportsRequiredCapabilities(_ required: [String], maxBlurFraction: Double? = nil) -> Bool {
        let caps = clientCapabilities()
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
    }

    struct BatchPlanEnvelope: Codable {
        let rendererVersion: String
        let fps: Double
        let frameCount: Int
        let frames: [[BeatState]]
    }

    static func decodeBatchJson(_ json: String) -> BatchPlanEnvelope? {
        guard let data = json.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(BatchPlanEnvelope.self, from: data)
    }

    /// Returns the exact precomputed beat states for a clip-local frame index (no JS call).
    static func states(in envelope: BatchPlanEnvelope, frameIndex: Int) -> [BeatState] {
        guard !envelope.frames.isEmpty else { return [] }
        let idx = max(0, min(envelope.frames.count - 1, frameIndex))
        return envelope.frames[idx]
    }

    #if canImport(CoreImage)
    /// Shared CoreImage context matching Step 2 measured parity (`PSNR 56.95 dB`, `0.029 px` centroid):
    /// premultiplied RGBA composited in sRGB working space (`NSNull()`).
    static func makeParityCIContext() -> CIContext {
        CIContext(options: [.workingColorSpace: NSNull()])
    }

    /// Applies one `evaluatePlanAt` beat state to a retained padded beat `CIImage`.
    /// Uses `geometric-half-extent` pivot (`extent.midX/midY`), Gaussian `sigma = r * 3/8`,
    /// `clipRect` crop for `line-mask-reveal`, and `CIColorMatrix` alpha.
    static func applyBeatState(
        _ baseImage: CIImage,
        state: BeatState,
        renderSize: CGSize
    ) -> CIImage {
        var ci = baseImage
        let sigma = sigmaPx(
            blurFractionOfOutputWidth: state.blurFractionOfOutputWidth,
            outputWidthPx: Double(renderSize.width)
        )
        if sigma > 0.01 {
            ci = ci.clampedToExtent()
                .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: sigma])
                .cropped(to: baseImage.extent)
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
