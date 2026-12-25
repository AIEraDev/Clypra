import Foundation
import PhotosUI
import SwiftUI
import AVFoundation
import UIKit

/// Copies picked Photos library assets into `Documents/media/` so Rust FFmpeg
/// receives real POSIX file paths, and probes real duration/dimensions via AVFoundation.
enum RealMediaImporter {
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
                    colorSeedHex: 0x28557A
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
