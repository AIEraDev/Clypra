import Foundation
import CoreImage
import CoreVideo
import Vision

/// Parsed body-effect parameters matching desktop/clypra-api manifest schema
/// (`body_outline`, `body_glow`, `body_particles`, `body_cutout`).
struct BodyEffectSpec: Equatable, Sendable {
    enum Kind: String, Equatable, Sendable {
        case outline = "body_outline"
        case glow = "body_glow"
        case particles = "body_particles"
        case cutout = "body_cutout"
    }

    let kind: Kind
    let colorHex: UInt32
    let intensity: Float // [0, 1]
    let radius: Float    // width / glowRadius / particleCount / feather

    var red: CGFloat { CGFloat((colorHex >> 16) & 0xFF) / 255.0 }
    var green: CGFloat { CGFloat((colorHex >> 8) & 0xFF) / 255.0 }
    var blue: CGFloat { CGFloat(colorHex & 0xFF) / 255.0 }

    /// Resolves a clip's `bodyEffectKind` (title, ID, or renderer name) into a spec.
    static func resolve(nameOrId: String?, params: [String: Double] = [:], renderer: String? = nil) -> BodyEffectSpec? {
        guard let raw = nameOrId?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty, raw.lowercased() != "none" else {
            return nil
        }
        let key = (renderer ?? raw).lowercased()
        let kind: Kind
        if key.contains("outline") {
            kind = .outline
        } else if key.contains("particle") {
            kind = .particles
        } else if key.contains("cutout") || key.contains("isolation") {
            kind = .cutout
        } else if key.contains("glow") || key.contains("aura") {
            kind = .glow
        } else {
            return nil
        }
        let intensity: Float = {
            switch kind {
            case .outline: return Float(max(0, min(1, params["outlineIntensity"] ?? 0.85)))
            case .glow: return Float(max(0, min(1, params["glowIntensity"] ?? 0.8)))
            case .particles: return Float(max(0, min(1, params["particleIntensity"] ?? 0.9)))
            case .cutout: return Float(max(0, min(1, params["intensity"] ?? 1.0)))
            }
        }()
        let radius: Float = {
            switch kind {
            case .outline: return Float(max(1, min(64, params["outlineWidth"] ?? 6)))
            case .glow: return Float(max(1, min(64, params["glowRadius"] ?? 22)))
            case .particles: return Float(max(1, min(40, params["particleCount"] ?? 18)))
            case .cutout: return Float(max(0.5, min(10, params["feather"] ?? 3)))
            }
        }()
        let defaultColor: UInt32 = (kind == .outline) ? 0xFFFFFF : 0x00FFFF
        return BodyEffectSpec(kind: kind, colorHex: defaultColor, intensity: intensity, radius: radius)
    }
}

/// On-device offline person segmentation & CoreImage body-effect renderer using Apple Vision
/// (`VNGeneratePersonSegmentationRequest`, iOS 15+). Zero network downloads.
final class BodyEffectRenderer: @unchecked Sendable {
    static let shared = BodyEffectRenderer()

    private let lock = NSLock()
    private let request: VNGeneratePersonSegmentationRequest = {
        let req = VNGeneratePersonSegmentationRequest()
        req.qualityLevel = .balanced
        req.outputPixelFormat = kCVPixelFormatType_OneComponent8
        return req
    }()

    private init() {}

    /// Generates a normalized grayscale person matte `CIImage` aligned to `image.extent`.
    /// Returns `nil` cleanly when Vision finds no person or on unsupported simulator paths.
    func segmentMask(for image: CIImage, fast: Bool = false) -> CIImage? {
        let extent = image.extent
        guard extent.width > 4, extent.height > 4 else { return nil }
        lock.lock()
        defer { lock.unlock() }
        request.qualityLevel = fast ? .fast : .balanced
        let handler = VNImageRequestHandler(ciImage: image, options: [:])
        do {
            try handler.perform([request])
            guard let pixelBuffer = request.results?.first?.pixelBuffer else { return nil }
            let rawMask = CIImage(cvPixelBuffer: pixelBuffer)
            let sx = extent.width / max(1, rawMask.extent.width)
            let sy = extent.height / max(1, rawMask.extent.height)
            return rawMask
                .transformed(by: CGAffineTransform(scaleX: sx, y: sy))
                .transformed(by: CGAffineTransform(translationX: extent.origin.x, y: extent.origin.y))
                .cropped(to: extent)
        } catch {
            return nil
        }
    }

    /// Runs on-device person segmentation and applies the requested body effect.
    /// Falls back safely to the unmodified `image` if segmentation yields no mask.
    func apply(to image: CIImage, spec: BodyEffectSpec, timeSec: Double, fast: Bool = false) -> CIImage {
        guard spec.intensity > 0.001, let mask = segmentMask(for: image, fast: fast) else {
            return image
        }
        return Self.composite(image: image, mask: mask, spec: spec, timeSec: timeSec)
    }

    /// Pure CoreImage compositor matching desktop `multi_track_blend.wgsl` semantics.
    /// Unit-testable with any synthetic grayscale `mask` image.
    static func composite(image: CIImage, mask: CIImage, spec: BodyEffectSpec, timeSec: Double) -> CIImage {
        let extent = image.extent
        let tint = CIColor(red: spec.red, green: spec.green, blue: spec.blue, alpha: 1.0)
        let colorLayer = CIImage(color: tint).cropped(to: extent)
        let clampedIntensity = CGFloat(max(0, min(1, spec.intensity)))

        switch spec.kind {
        case .cutout:
            let blurRadius = max(0.5, CGFloat(spec.radius))
            let softMask = mask.clampedToExtent()
                .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: blurRadius])
                .cropped(to: extent)
            let clearBg = CIImage(color: CIColor(red: 0, green: 0, blue: 0, alpha: 0)).cropped(to: extent)
            let blended = image.applyingFilter("CIBlendWithMask", parameters: [
                kCIInputBackgroundImageKey: clearBg,
                kCIInputMaskImageKey: softMask
            ]).cropped(to: extent)
            if clampedIntensity >= 0.999 { return blended }
            return blended.applyingFilter("CIColorMatrix", parameters: [
                "inputAVector": CIVector(x: 0, y: 0, z: 0, w: clampedIntensity)
            ]).composited(over: clearBg).cropped(to: extent)

        case .outline:
            let dilated = mask.clampedToExtent()
                .applyingFilter("CIMorphologyMaximum", parameters: [kCIInputRadiusKey: CGFloat(max(1, spec.radius))])
                .cropped(to: extent)
            // Edge ring = max(dilated - original, 0) — CISubtractBlendMode computes background - inputImage
            let edge = mask.applyingFilter("CISubtractBlendMode", parameters: [kCIInputBackgroundImageKey: dilated])
                .applyingFilter("CIColorControls", parameters: [kCIInputContrastKey: 1.35])
                .cropped(to: extent)
            let tintedEdge = colorLayer.applyingFilter("CIBlendWithMask", parameters: [
                kCIInputBackgroundImageKey: CIImage(color: .clear).cropped(to: extent),
                kCIInputMaskImageKey: edge
            ]).applyingFilter("CIColorMatrix", parameters: [
                "inputAVector": CIVector(x: 0, y: 0, z: 0, w: clampedIntensity)
            ])
            return tintedEdge.applyingFilter("CIScreenBlendMode", parameters: [
                kCIInputBackgroundImageKey: image
            ]).cropped(to: extent)

        case .glow:
            let blurred = mask.clampedToExtent()
                .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: CGFloat(max(2, spec.radius))])
                .cropped(to: extent)
            // Emphasize outer silhouette halo while softly wrapping subject edges.
            let glowOverlay = colorLayer.applyingFilter("CIBlendWithMask", parameters: [
                kCIInputBackgroundImageKey: CIImage(color: .clear).cropped(to: extent),
                kCIInputMaskImageKey: blurred
            ]).applyingFilter("CIColorMatrix", parameters: [
                "inputAVector": CIVector(x: 0, y: 0, z: 0, w: clampedIntensity * 0.85)
            ])
            let halo = glowOverlay.applyingFilter("CIScreenBlendMode", parameters: [
                kCIInputBackgroundImageKey: image
            ]).cropped(to: extent)
            // Re-composite crisp subject foreground slightly on top so the glow radiates behind.
            let coreMask = mask.applyingFilter("CIColorMatrix", parameters: [
                "inputRVector": CIVector(x: 0.72, y: 0, z: 0, w: 0),
                "inputGVector": CIVector(x: 0, y: 0.72, z: 0, w: 0),
                "inputBVector": CIVector(x: 0, y: 0, z: 0.72, w: 0)
            ])
            return image.applyingFilter("CIBlendWithMask", parameters: [
                kCIInputBackgroundImageKey: halo,
                kCIInputMaskImageKey: coreMask
            ]).cropped(to: extent)

        case .particles:
            let count = max(1, min(40, Int(spec.radius.rounded())))
            let grid = max(2, Int(ceil(sqrt(Double(count)))))
            let cellW = extent.width / CGFloat(grid)
            let cellH = extent.height / CGFloat(grid)
            var dots = CIImage(color: .clear).cropped(to: extent)
            for idx in 0..<count {
                let gx = idx % grid
                let gy = idx / grid
                let seedA = Double((idx * 73 + 17) % 1000) / 1000.0
                let seedB = Double((idx * 41 + 91) % 1000) / 1000.0
                let jx = 0.5 + 0.38 * sin(timeSec * 0.9 + seedA * 6.28318)
                let jy = 0.5 + 0.38 * cos(timeSec * 1.15 + seedB * 6.28318)
                let px = extent.origin.x + (CGFloat(gx) + CGFloat(jx)) * cellW
                let py = extent.origin.y + (CGFloat(gy) + CGFloat(jy)) * cellH
                let pr = max(3.0, min(cellW, cellH) * CGFloat(0.055 + 0.045 * seedA))
                guard let grad = CIFilter(name: "CIRadialGradient", parameters: [
                    "inputCenter": CIVector(x: px, y: py),
                    "inputRadius0": 0,
                    "inputRadius1": pr,
                    "inputColor0": CIColor(red: spec.red, green: spec.green, blue: spec.blue, alpha: clampedIntensity),
                    "inputColor1": CIColor(red: spec.red, green: spec.green, blue: spec.blue, alpha: 0)
                ])?.outputImage else { continue }
                dots = grad.cropped(to: extent).composited(over: dots)
            }
            let maskedDots = dots.applyingFilter("CIBlendWithMask", parameters: [
                kCIInputBackgroundImageKey: CIImage(color: .clear).cropped(to: extent),
                kCIInputMaskImageKey: mask
            ])
            return maskedDots.applyingFilter("CIScreenBlendMode", parameters: [
                kCIInputBackgroundImageKey: image
            ]).cropped(to: extent)
        }
    }
}
