import Foundation
import Photos
import PhotosUI
import UIKit
import AVFoundation

enum GalleryAccessLevel { case full, limited, denied, notDetermined }

struct DeviceGalleryItem: Identifiable, Equatable {
    let id: String
    let asset: PHAsset
    let isVideo: Bool
    let durationSec: Double
    let pixelWidth: Int
    let pixelHeight: Int

    var formatTag: String {
        if isVideo {
            if max(pixelWidth, pixelHeight) >= 3800 { return "4K" }
            if max(pixelWidth, pixelHeight) >= 1900 { return "HD" }
            return "VID"
        }
        return "IMG"
    }

    var aspectLabel: String {
        guard pixelWidth > 0, pixelHeight > 0 else { return "9:16" }
        let r = Double(pixelWidth) / Double(pixelHeight)
        if abs(r - 16.0/9.0) < 0.25 { return "16:9" }
        if abs(r - 9.0/16.0) < 0.2 { return "9:16" }
        if abs(r - 1.0) < 0.2 { return "1:1" }
        if r > 2.0 { return "21:9" }
        return r > 1.15 ? "16:9" : "9:16"
    }

    static func == (lhs: DeviceGalleryItem, rhs: DeviceGalleryItem) -> Bool {
        lhs.id == rhs.id
    }
}

/// Real PhotoKit (`PHAsset`) gallery loader with `PHCachingImageManager` thumbnails,
/// limited-library support, and atomic export into `Documents/media/` for Rust FFmpeg.
final class DeviceGalleryRepository {
    static let shared = DeviceGalleryRepository()
    private let imageManager = PHCachingImageManager()

    func currentAccess() -> GalleryAccessLevel {
        switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
        case .authorized: return .full
        case .limited: return .limited
        case .denied, .restricted: return .denied
        case .notDetermined: return .notDetermined
        @unknown default: return .denied
        }
    }

    func requestAccess() async -> GalleryAccessLevel {
        let status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        switch status {
        case .authorized: return .full
        case .limited: return .limited
        default: return .denied
        }
    }

    @MainActor
    func presentLimitedLibraryPicker() {
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
              let root = scene.windows.first?.rootViewController else { return }
        PHPhotoLibrary.shared().presentLimitedLibraryPicker(from: root)
    }

    func fetchRecent(limit: Int = 180) -> [DeviceGalleryItem] {
        let opts = PHFetchOptions()
        opts.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        opts.fetchLimit = limit
        opts.predicate = NSPredicate(format: "mediaType == %d || mediaType == %d",
                                     PHAssetMediaType.video.rawValue,
                                     PHAssetMediaType.image.rawValue)
        let result = PHAsset.fetchAssets(with: opts)
        var items: [DeviceGalleryItem] = []
        items.reserveCapacity(result.count)
        result.enumerateObjects { asset, _, _ in
            items.append(
                DeviceGalleryItem(
                    id: asset.localIdentifier,
                    asset: asset,
                    isVideo: asset.mediaType == .video,
                    durationSec: asset.mediaType == .video ? max(0.1, asset.duration) : 3.0,
                    pixelWidth: asset.pixelWidth,
                    pixelHeight: asset.pixelHeight
                )
            )
        }
        return items
    }

    func requestThumbnail(for item: DeviceGalleryItem, targetSize: CGSize = CGSize(width: 240, height: 240), completion: @escaping (UIImage?) -> Void) {
        let opts = PHImageRequestOptions()
        opts.deliveryMode = .opportunistic
        opts.resizeMode = .fast
        opts.isNetworkAccessAllowed = true
        imageManager.requestImage(for: item.asset, targetSize: targetSize, contentMode: .aspectFill, options: opts) { img, _ in
            completion(img)
        }
    }

    func exportAssetsToWorkspace(_ items: [DeviceGalleryItem]) async -> [MediaAsset] {
        guard let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else { return [] }
        let mediaDir = docs.appendingPathComponent("media", isDirectory: true)
        try? FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)

        var imported: [MediaAsset] = []
        for (idx, item) in items.enumerated() {
            let shortId = String(UUID().uuidString.prefix(10))
            let origName = PHAssetResource.assetResources(for: item.asset).first?.originalFilename
            if item.isVideo {
                let dest = mediaDir.appendingPathComponent("\(shortId).mp4")
                if let url = await exportVideoURL(asset: item.asset, dest: dest) {
                    imported.append(MediaAsset(
                        id: url.path,
                        name: origName ?? "Video_\(idx + 1)_\(shortId.prefix(4)).mp4",
                        kind: .video,
                        durationSec: max(0.5, item.durationSec),
                        aspectLabel: item.aspectLabel,
                        colorSeedHex: 0x28557A
                    ))
                }
            } else {
                let dest = mediaDir.appendingPathComponent("\(shortId).jpg")
                if let data = await exportImageData(asset: item.asset) {
                    try? data.write(to: dest, options: .atomic)
                    imported.append(MediaAsset(
                        id: dest.path,
                        name: origName ?? "Photo_\(idx + 1)_\(shortId.prefix(4)).jpg",
                        kind: .image,
                        durationSec: 3.0,
                        aspectLabel: item.aspectLabel,
                        colorSeedHex: 0x5D4B7A
                    ))
                }
            }
        }
        return imported
    }

    private func exportVideoURL(asset: PHAsset, dest: URL) async -> URL? {
        await withCheckedContinuation { cont in
            let opts = PHVideoRequestOptions()
            opts.isNetworkAccessAllowed = true
            opts.deliveryMode = .highQualityFormat
            PHImageManager.default().requestAVAsset(forVideo: asset, options: opts) { avAsset, _, _ in
                guard let urlAsset = avAsset as? AVURLAsset else {
                    cont.resume(returning: nil)
                    return
                }
                do {
                    if FileManager.default.fileExists(atPath: dest.path) {
                        try FileManager.default.removeItem(at: dest)
                    }
                    try FileManager.default.copyItem(at: urlAsset.url, to: dest)
                    cont.resume(returning: dest)
                } catch {
                    cont.resume(returning: nil)
                }
            }
        }
    }

    private func exportImageData(asset: PHAsset) async -> Data? {
        await withCheckedContinuation { cont in
            let opts = PHImageRequestOptions()
            opts.isNetworkAccessAllowed = true
            opts.deliveryMode = .highQualityFormat
            PHImageManager.default().requestImageDataAndOrientation(for: asset, options: opts) { data, _, _, _ in
                cont.resume(returning: data)
            }
        }
    }

    static func formatDuration(_ sec: Double) -> String {
        let total = max(0, Int(sec))
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}
