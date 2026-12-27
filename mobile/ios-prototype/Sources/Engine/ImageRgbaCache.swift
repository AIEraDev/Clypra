import Foundation
import CoreGraphics
import ImageIO
import CryptoKit
import Combine

/// Decodes still images (.jpg/.jpeg/.png/.webp/.heic/.heif/.bmp) on a background queue
/// into cached downsampled raw `.rgba` sidecars matching `clypra-engine`'s binary contract:
///   `[width: u32 LE][height: u32 LE][straight RGBA8 pixels]`
///
/// Uses `CGImageSourceCreateThumbnailAtIndex` so EXIF orientation, HEIC/WebP/PNG/JPEG,
/// and 1920px downsampling are all handled natively off the main thread.
@MainActor
final class ImageRgbaCache: ObservableObject {
    static let shared = ImageRgbaCache()

    struct CachedImage: Sendable {
        let rgbaPath: String
        let width: Int
        let height: Int
    }

    nonisolated private static let maxImageDim: Int = 1920
    nonisolated private static let supportedExtensions: Set<String> = [
        "jpg", "jpeg", "png", "webp", "heic", "heif", "bmp"
    ]

    nonisolated private static let lock = NSLock()
    nonisolated(unsafe) private static var memoryCache: [String: CachedImage] = [:]
    nonisolated(unsafe) private static var inFlight: Set<String> = []
    nonisolated(unsafe) private static var failed: Set<String> = []

    /// Observable bump incremented whenever a new `.rgba` image sidecar completes.
    @Published private(set) var revision: Int = 0

    private init() {}

    nonisolated private static var cacheDirectory: URL {
        let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first!
        let dir = base.appendingPathComponent("image_rgba_cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    nonisolated static func isSupportedImagePath(_ path: String) -> Bool {
        guard path.hasPrefix("/") else { return false }
        let ext = URL(fileURLWithPath: path).pathExtension.lowercased()
        return supportedExtensions.contains(ext)
    }

    nonisolated private static func cacheKey(for path: String) -> String {
        let attrs = try? FileManager.default.attributesOfItem(atPath: path)
        let size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
        let modTime = ((attrs?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0)
        let sig = "\(path)|\(size)|\(Int64(modTime))|\(maxImageDim)"
        let digest = SHA256.hash(data: Data(sig.utf8))
        return digest.prefix(8).map { String(format: "%02x", $0) }.joined()
    }

    /// Fast zero-decode lookup for `SceneJsonBuilder`.
    nonisolated static func getCached(_ originalPath: String) -> CachedImage? {
        guard isSupportedImagePath(originalPath) else { return nil }
        let key = cacheKey(for: originalPath)
        lock.lock()
        let memHit = memoryCache[key]
        lock.unlock()
        if let hit = memHit {
            if FileManager.default.fileExists(atPath: hit.rgbaPath) { return hit }
            lock.lock()
            memoryCache.removeValue(forKey: key)
            lock.unlock()
        }
        let outURL = cacheDirectory.appendingPathComponent("\(key).rgba")
        guard let parsed = readHeaderIfValid(outURL) else { return nil }
        lock.lock()
        memoryCache[key] = parsed
        lock.unlock()
        return parsed
    }

    func ensureCached(for project: Project) {
        let paths = Set(
            project.clips
                .filter { $0.kind == .image }
                .compactMap { $0.mediaAssetId }
                .filter { Self.isSupportedImagePath($0) }
        )
        for path in paths {
            enqueue(path)
        }
    }

    func enqueue(_ originalPath: String) {
        guard Self.isSupportedImagePath(originalPath) else { return }
        let key = Self.cacheKey(for: originalPath)
        Self.lock.lock()
        let skip = Self.failed.contains(key) || Self.inFlight.contains(key)
        if !skip { Self.inFlight.insert(key) }
        Self.lock.unlock()
        if skip { return }

        if Self.getCached(originalPath) != nil {
            Self.lock.lock()
            Self.inFlight.remove(key)
            Self.lock.unlock()
            return
        }

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            defer {
                Self.lock.lock()
                Self.inFlight.remove(key)
                Self.lock.unlock()
            }
            let outURL = Self.cacheDirectory.appendingPathComponent("\(key).rgba")
            if let existing = Self.readHeaderIfValid(outURL) {
                Self.lock.lock()
                Self.memoryCache[key] = existing
                Self.lock.unlock()
                Task { @MainActor in self?.revision += 1 }
                return
            }
            if let created = Self.decodeToRgbaSidecar(srcPath: originalPath, outURL: outURL) {
                Self.lock.lock()
                Self.memoryCache[key] = created
                Self.lock.unlock()
                Task { @MainActor in self?.revision += 1 }
            } else {
                Self.lock.lock()
                Self.failed.insert(key)
                Self.lock.unlock()
            }
        }
    }

    nonisolated private static func readHeaderIfValid(_ url: URL) -> CachedImage? {
        guard let attrs = try? FileManager.default.attributesOfItem(atPath: url.path),
              let size = (attrs[.size] as? NSNumber)?.int64Value,
              size >= 12,
              let handle = try? FileHandle(forReadingFrom: url) else {
            return nil
        }
        defer { try? handle.close() }
        guard let header = try? handle.read(upToCount: 8), header.count == 8 else { return nil }
        let w = Int(UInt32(header[0]) | (UInt32(header[1]) << 8) | (UInt32(header[2]) << 16) | (UInt32(header[3]) << 24))
        let h = Int(UInt32(header[4]) | (UInt32(header[5]) << 8) | (UInt32(header[6]) << 16) | (UInt32(header[7]) << 24))
        guard w > 0, h > 0, w <= 8192, h <= 8192 else { return nil }
        let expected = Int64(8) + Int64(w) * Int64(h) * Int64(4)
        guard size >= expected else { return nil }
        return CachedImage(rgbaPath: url.path, width: w, height: h)
    }

    nonisolated private static func decodeToRgbaSidecar(srcPath: String, outURL: URL) -> CachedImage? {
        let srcURL = URL(fileURLWithPath: srcPath)
        guard let source = CGImageSourceCreateWithURL(srcURL as CFURL, nil) else { return nil }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxImageDim
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(source, 0, opts as CFDictionary) else {
            return nil
        }
        let w = cgImage.width
        let h = cgImage.height
        guard w > 0, h > 0 else { return nil }

        let bytesPerRow = w * 4
        let pixelByteCount = bytesPerRow * h
        var pixels = Data(count: pixelByteCount)
        let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()

        let drawn = pixels.withUnsafeMutableBytes { rawBuf -> Bool in
            guard let ptr = rawBuf.baseAddress else { return false }
            guard let ctx = CGContext(
                data: ptr,
                width: w,
                height: h,
                bitsPerComponent: 8,
                bytesPerRow: bytesPerRow,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
            ) else {
                return false
            }
            ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        guard drawn else { return nil }

        let alphaInfo = cgImage.alphaInfo
        let hasAlpha = alphaInfo != .none && alphaInfo != .noneSkipFirst && alphaInfo != .noneSkipLast
        if hasAlpha {
            pixels.withUnsafeMutableBytes { rawBuf in
                let ptr = rawBuf.bindMemory(to: UInt8.self)
                var i = 0
                while i + 3 < ptr.count {
                    let a = Int(ptr[i + 3])
                    if a > 0 && a < 255 {
                        let half = a / 2
                        ptr[i] = UInt8(min(255, (Int(ptr[i]) * 255 + half) / a))
                        ptr[i + 1] = UInt8(min(255, (Int(ptr[i + 1]) * 255 + half) / a))
                        ptr[i + 2] = UInt8(min(255, (Int(ptr[i + 2]) * 255 + half) / a))
                    }
                    i += 4
                }
            }
        }

        var output = Data(capacity: 8 + pixelByteCount)
        var wu = UInt32(w).littleEndian
        var hu = UInt32(h).littleEndian
        withUnsafeBytes(of: &wu) { output.append(contentsOf: $0) }
        withUnsafeBytes(of: &hu) { output.append(contentsOf: $0) }
        output.append(pixels)

        let tmpURL = outURL.deletingLastPathComponent().appendingPathComponent("\(outURL.lastPathComponent).\(UUID().uuidString).tmp")
        do {
            try output.write(to: tmpURL, options: .atomic)
            if FileManager.default.fileExists(atPath: outURL.path) {
                _ = try? FileManager.default.replaceItemAt(outURL, withItemAt: tmpURL)
            } else {
                try FileManager.default.moveItem(at: tmpURL, to: outURL)
            }
            return CachedImage(rgbaPath: outURL.path, width: w, height: h)
        } catch {
            try? FileManager.default.removeItem(at: tmpURL)
            return nil
        }
    }

    /// Exact port of `clypra-engine::decode::resolve_conform` for `.rgba` still images.
    nonisolated static func resolveConformRect(
        fitMode: String,
        srcWidth: Float,
        srcHeight: Float,
        canvasWidth: Float,
        canvasHeight: Float,
        userScale: Float,
        offsetXNorm: Float,
        offsetYNorm: Float
    ) -> (x: Float, y: Float, w: Float, h: Float) {
        let scale: Float = (userScale.isFinite && userScale > 0) ? userScale : 1.0
        let mode = fitMode.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let w: Float
        let h: Float
        if mode == "stretch" {
            w = canvasWidth * scale
            h = canvasHeight * scale
        } else {
            let baseScale: Float
            switch mode {
            case "fill", "cover", "smart":
                baseScale = max(canvasWidth / srcWidth, canvasHeight / srcHeight)
            case "none", "original":
                baseScale = 1.0
            default:
                baseScale = min(canvasWidth / srcWidth, canvasHeight / srcHeight)
            }
            let finalScale = baseScale * scale
            w = srcWidth * finalScale
            h = srcHeight * finalScale
        }
        let x = canvasWidth * (0.5 + offsetXNorm) - w * 0.5
        let y = canvasHeight * (0.5 + offsetYNorm) - h * 0.5
        return (x, y, w, h)
    }
}
