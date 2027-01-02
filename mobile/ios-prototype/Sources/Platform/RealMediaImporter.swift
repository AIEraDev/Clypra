import Foundation
import PhotosUI
import SwiftUI
import AVFoundation
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Copies picked Photos library assets or incoming file URLs into `Documents/media/`
/// so Rust FFmpeg receives real POSIX file paths, and probes real duration/dimensions via AVFoundation.
enum RealMediaImporter {
    static func suggestProjectName(_ rawName: String?, kind: MediaKind) -> String {
        let fallback: String = {
            switch kind {
            case .video: return "Shared Video"
            case .image: return "Shared Photo"
            case .audio: return "Shared Audio"
            }
        }()
        guard let rawName, !rawName.isEmpty else { return fallback }
        let stem = (rawName as NSString).deletingPathExtension
            .replacingOccurrences(of: #"[_-]+"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard !stem.isEmpty else { return fallback }
        let compact = stem.replacingOccurrences(of: " ", with: "")
        if compact.range(of: #"^[a-fA-F0-9]{16,}$"#, options: .regularExpression) != nil { return fallback }
        if compact.range(of: #"^\d{6,}$"#, options: .regularExpression) != nil { return fallback }
        if stem.lowercased().hasPrefix("imported "), stem.count <= 16 { return fallback }
        return stem.count > 32 ? String(stem.prefix(32)).trimmingCharacters(in: .whitespaces) : stem
    }

    static func importFileURLs(_ urls: [URL]) async -> [MediaAsset] {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            return []
        }
        let mediaDir = docs.appendingPathComponent("media", isDirectory: true)
        try? FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)

        var seen = Set<URL>()
        let uniqueUrls = urls.filter { $0.isFileURL && seen.insert($0.standardizedFileURL).inserted }
        var imported: [MediaAsset] = []

        for url in uniqueUrls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }

            let extRaw = url.pathExtension.lowercased()
            let utType = UTType(filenameExtension: extRaw)
            let isImage = utType?.conforms(to: .image) == true || ["jpg", "jpeg", "png", "webp", "heic"].contains(extRaw)
            let isAudio = utType?.conforms(to: .audio) == true || ["mp3", "wav", "m4a", "aac", "ogg", "flac"].contains(extRaw)
            let kind: MediaKind = isImage ? .image : (isAudio ? .audio : .video)
            let defaultExt = isImage ? "jpg" : (isAudio ? "m4a" : "mp4")
            let ext = extRaw.isEmpty ? defaultExt : extRaw
            let fileId = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12))
            let dest = mediaDir.appendingPathComponent("\(fileId).\(ext)")

            do {
                try FileManager.default.copyItem(at: url, to: dest)
                let attrs = try FileManager.default.attributesOfItem(atPath: dest.path)
                let fileSize = (attrs[.size] as? NSNumber)?.int64Value ?? 0
                if fileSize <= 0 {
                    try? FileManager.default.removeItem(at: dest)
                    continue
                }
            } catch {
                try? FileManager.default.removeItem(at: dest)
                continue
            }

            let displayName = url.lastPathComponent.isEmpty ? "Shared.\(ext)" : url.lastPathComponent
            if kind == .video {
                let asset = AVURLAsset(url: dest)
                let dur = (try? await asset.load(.duration)).map { CMTimeGetSeconds($0) } ?? 5.0
                let audioTracks = try? await asset.loadTracks(withMediaType: .audio)
                var aspect = "9:16"
                if let track = (try? await asset.loadTracks(withMediaType: .video))?.first,
                   let size = try? await track.load(.naturalSize),
                   let t = try? await track.load(.preferredTransform) {
                    let transformed = size.applying(t)
                    aspect = classifyAspect(w: abs(transformed.width), h: abs(transformed.height))
                }
                imported.append(MediaAsset(
                    id: dest.path,
                    name: displayName,
                    kind: .video,
                    durationSec: max(0.5, dur.isFinite ? dur : 5.0),
                    aspectLabel: aspect,
                    colorSeedHex: 0x28557A,
                    hasAudio: audioTracks.map { !$0.isEmpty }
                ))
            } else if kind == .image {
                let aspect = probeImageAspect(at: dest) ?? "9:16"
                imported.append(MediaAsset(
                    id: dest.path,
                    name: displayName,
                    kind: .image,
                    durationSec: 3.0,
                    aspectLabel: aspect,
                    colorSeedHex: 0x5D4B7A
                ))
            } else {
                let asset = AVURLAsset(url: dest)
                let dur = (try? await asset.load(.duration)).map { CMTimeGetSeconds($0) } ?? 5.0
                imported.append(MediaAsset(
                    id: dest.path,
                    name: displayName,
                    kind: .audio,
                    durationSec: max(0.5, dur.isFinite ? dur : 5.0),
                    aspectLabel: "Audio",
                    colorSeedHex: 0x2A6B5C,
                    hasAudio: true
                ))
            }
        }
        return imported
    }

    static func importItems(_ items: [PhotosPickerItem]) async -> [MediaAsset] {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
            return []
        }
        let mediaDir = docs.appendingPathComponent("media", isDirectory: true)
        try? FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)

        var imported: [MediaAsset] = []
        for (idx, item) in items.enumerated() {
            let isVideo = item.supportedContentTypes.contains { $0.conforms(to: .movie) || $0.conforms(to: .video) }
            guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
            let ext = isVideo ? "mp4" : "jpg"
            let fileId = String(UUID().uuidString.prefix(10))
            let dest = mediaDir.appendingPathComponent("\(fileId).\(ext)")
            do {
                try data.write(to: dest, options: .atomic)
            } catch {
                continue
            }

            if isVideo {
                let asset = AVURLAsset(url: dest)
                let dur = (try? await asset.load(.duration)).map { CMTimeGetSeconds($0) } ?? 5.0
                let audioTracks = try? await asset.loadTracks(withMediaType: .audio)
                var aspect = "9:16"
                if let track = (try? await asset.loadTracks(withMediaType: .video))?.first,
                   let size = try? await track.load(.naturalSize),
                   let t = try? await track.load(.preferredTransform) {
                    let transformed = size.applying(t)
                    aspect = classifyAspect(w: abs(transformed.width), h: abs(transformed.height))
                }
                imported.append(MediaAsset(
                    id: dest.path,
                    name: "Video_\(idx + 1)_\(fileId.prefix(4)).mp4",
                    kind: .video,
                    durationSec: max(0.5, dur.isFinite ? dur : 5.0),
                    aspectLabel: aspect,
                    colorSeedHex: 0x28557A,
                    hasAudio: audioTracks.map { !$0.isEmpty }
                ))
            } else {
                let img = UIImage(data: data)
                let aspect = img.map { classifyAspect(w: $0.size.width, h: $0.size.height) } ?? "9:16"
                imported.append(MediaAsset(
                    id: dest.path,
                    name: "Photo_\(idx + 1)_\(fileId.prefix(4)).jpg",
                    kind: .image,
                    durationSec: 3.0,
                    aspectLabel: aspect,
                    colorSeedHex: 0x5D4B7A
                ))
            }
        }
        return imported
    }

    private static func probeImageAspect(at url: URL) -> String? {
        if let src = CGImageSourceCreateWithURL(url as CFURL, nil),
           let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
           let w = props[kCGImagePropertyPixelWidth] as? CGFloat,
           let h = props[kCGImagePropertyPixelHeight] as? CGFloat {
            let orient = props[kCGImagePropertyOrientation] as? UInt32 ?? 1
            let rotated = (5...8).contains(orient)
            return classifyAspect(w: rotated ? h : w, h: rotated ? w : h)
        }
        return UIImage(contentsOfFile: url.path).map { classifyAspect(w: $0.size.width, h: $0.size.height) }
    }

    private static func classifyAspect(w: CGFloat, h: CGFloat) -> String {
        guard w > 0, h > 0 else { return "9:16" }
        let r = w / h
        if abs(r - 16.0/9.0) < 0.25 { return "16:9" }
        if abs(r - 9.0/16.0) < 0.2 { return "9:16" }
        if abs(r - 1.0) < 0.2 { return "1:1" }
        if r > 2.0 { return "21:9" }
        return r > 1.15 ? "16:9" : "9:16"
    }
}
