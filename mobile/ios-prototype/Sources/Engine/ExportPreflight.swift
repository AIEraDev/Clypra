import Foundation

/// Structured, machine-readable export failure / pre-flight codes shared across iOS & Android.
enum ExportErrorCode: String, Equatable, Sendable {
    case emptyTimeline = "EXP-EMPTY-001"
    case missingMedia = "EXP-MEDIA-002"
    case lowDiskSpace = "EXP-DISK-001"
    case unsupportedCodec = "EXP-CODEC-003"
    case muxOrIntegrity = "EXP-MUX-004"
    case permissionDenied = "EXP-PERM-005"
    case cancelled = "EXP-CANCEL-006"
    case unknown = "EXP-UNKNOWN-007"

    var recommendedAction: String {
        switch self {
        case .emptyTimeline: return "Add Clips"
        case .missingMedia: return "Review Missing Clips"
        case .lowDiskSpace: return "Try 720p"
        case .unsupportedCodec: return "Retry at 1080p"
        case .muxOrIntegrity: return "Retry at 1080p"
        case .permissionDenied: return "Share MP4"
        case .cancelled: return "Export Settings"
        case .unknown: return "Retry Export"
        }
    }
}

enum ExportIssueSeverity: Equatable, Sendable {
    case warn
    case block
}

struct ExportPreflightIssue: Equatable, Sendable, Identifiable {
    let id: String
    let severity: ExportIssueSeverity
    let code: ExportErrorCode
    let title: String
    let detail: String
    let clipIds: [String]
}

struct ExportDeviceSnapshot: Equatable, Sendable {
    let freeBytes: Int64
    let batteryPercent: Int // -1 when unknown (e.g. simulator)
    let isCharging: Bool
    let isThermalThrottled: Bool
    let supports4k60: Bool
    let supportsHevc: Bool
    let isOnline: Bool
    let osLabel: String
    let deviceLabel: String
}

struct ExportPreflightReport: Equatable, Sendable {
    let blockers: [ExportPreflightIssue]
    let warnings: [ExportPreflightIssue]
    let verifiedAssetCount: Int
    let missingClipNames: [String]
    let freeBytes: Int64
    let estimatedBytes: Int64
    let requiredBytes: Int64

    var canExport: Bool { blockers.isEmpty }
    var isClean: Bool { blockers.isEmpty && warnings.isEmpty }
}

struct ExportSourceProfile: Equatable, Sendable {
    let maxShortSidePx: Int
    let maxFps: Int
    let videoCount: Int
    let imageCount: Int

    var resolutionTier: String {
        if maxShortSidePx >= 2000 { return "4K" }
        if maxShortSidePx >= 950 { return "1080p" }
        if maxShortSidePx > 0 { return "720p" }
        return "1080p"
    }

    var displayLabel: String {
        if videoCount == 0 && imageCount == 0 { return "Graphics / Text" }
        if videoCount == 0 { return "Images (\(resolutionTier))" }
        let fpsText = maxFps > 0 ? " · \(maxFps)fps" : ""
        return "\(resolutionTier)\(fpsText)"
    }
}

struct ExportRecommendation: Equatable, Sendable {
    let resolution: String
    let fps: Int
    let quality: String
    let reason: String
}

/// Pure, unit-testable pre-flight checker, bitrate/size estimator, orphan cleaner,
/// and privacy-scrubbed diagnostics builder (no UIKit/SwiftUI dependency).
enum ExportPreflight {
    static let minStorageHeadroomBytes: Int64 = 100 * 1024 * 1024 // 100 MB safety margin

    /// Single source of truth for video target bitrate (Mbps) used by BOTH UI estimates
    /// and actual hardware encoders (`AVAssetWriter` on iOS, `MediaCodec` on Android).
    static func targetVideoBitrateMbps(config: ExportConfig) -> Double {
        let base: Double
        switch config.resolution {
        case "4K": base = 30.0
        case "1080p": base = 11.5
        default: base = 5.0
        }
        let fpsMult: Double = config.fps >= 50 ? 1.4 : (config.fps <= 25 ? 0.9 : 1.0)
        let qMult: Double
        switch config.quality {
        case "Master": qMult = 1.45
        case "Balanced": qMult = 0.72
        default: qMult = 1.0
        }
        let codecMult: Double = config.codec.lowercased() == "hevc" ? 0.68 : 1.0
        return max(1.5, base * fpsMult * qMult * codecMult)
    }

    static func estimateSizeBytes(project: Project?, config: ExportConfig) -> Int64 {
        let dur = max(0.5, project?.totalDurationSec ?? 1.0)
        let videoMbps = targetVideoBitrateMbps(config: config)
        let audioMbps = 0.192
        let bytes = (dur * (videoMbps + audioMbps) * 1_000_000.0) / 8.0
        return max(200_000, Int64(bytes.rounded()))
    }

    static func estimateSizeMb(project: Project?, config: ExportConfig) -> Double {
        Double(estimateSizeBytes(project: project, config: config)) / 1_048_576.0
    }

    static func formatBytes(_ bytes: Int64) -> String {
        let gb = Double(bytes) / 1_073_741_824.0
        if gb >= 1.0 { return String(format: "%.1f GB", gb) }
        let mb = Double(max(0, bytes)) / 1_048_576.0
        return String(format: "%.1f MB", mb)
    }

    static func resolutionRank(_ res: String) -> Int {
        switch res {
        case "4K": return 3
        case "1080p": return 2
        default: return 1
        }
    }

    /// Recommends the best honest export settings matched to actual source resolution/fps and device capability.
    static func recommend(source: ExportSourceProfile?, device: ExportDeviceSnapshot) -> ExportRecommendation {
        guard let src = source, src.maxShortSidePx > 0 else {
            return ExportRecommendation(
                resolution: "1080p",
                fps: 30,
                quality: "High",
                reason: "Best crisp balance for text, captions, and mixed timelines."
            )
        }
        var res = src.resolutionTier
        var fps = src.maxFps >= 50 ? 60 : (src.maxFps > 0 && src.maxFps <= 25 ? 24 : 30)
        var quality = res == "4K" ? "Master" : (res == "1080p" ? "High" : "Balanced")
        var note = "Matches your \(src.displayLabel) source for sharp output without wasted size."

        if res == "4K" && fps >= 50 && !device.supports4k60 {
            fps = 30
            quality = "High"
            note = "Source is 4K 60fps; this device caps hardware encoding at 4K 30fps."
        }
        if device.batteryPercent >= 0 && device.batteryPercent <= 20 && !device.isCharging && res == "4K" {
            res = "1080p"
            fps = 30
            quality = "High"
            note = "Battery low (\(device.batteryPercent)%) — 1080p saves significant power vs 4K."
        }
        return ExportRecommendation(resolution: res, fps: fps, quality: quality, reason: note)
    }

    /// Returns a human-readable upscale warning when the selected output exceeds source resolution or fps.
    static func upscaleWarning(config: ExportConfig, source: ExportSourceProfile?) -> String? {
        guard let src = source, src.maxShortSidePx > 0 else { return nil }
        let resUpscale = resolutionRank(config.resolution) > resolutionRank(src.resolutionTier)
        let fpsUpscale = src.maxFps > 0 && config.fps >= 50 && src.maxFps <= 35
        if resUpscale && fpsUpscale {
            return "Source is \(src.displayLabel) — exporting at \(config.resolution) · \(config.fps)fps won't add real detail or smoothness and creates a much larger file."
        } else if resUpscale {
            return "Source is \(src.displayLabel) — exporting in \(config.resolution) won't add true \(config.resolution) detail and creates a much larger file."
        } else if fpsUpscale {
            return "Source is \(src.displayLabel) — exporting at \(config.fps)fps duplicates frames without adding real smoothness."
        }
        return nil
    }

    /// Evaluates every pre-flight gate before export begins.
    /// `fileExists` is injectable so unit tests run deterministically without real media.
    static func evaluate(
        project: Project?,
        config: ExportConfig,
        device: ExportDeviceSnapshot,
        unavailableEffects: [String] = [],
        fileExists: (String) -> Bool = { FileManager.default.fileExists(atPath: $0) }
    ) -> ExportPreflightReport {
        var blockers: [ExportPreflightIssue] = []
        var warnings: [ExportPreflightIssue] = []
        var missingNames: [String] = []
        var missingIds: [String] = []
        var verifiedCount = 0

        let estBytes = estimateSizeBytes(project: project, config: config)
        let reqBytes = estBytes * 2 + minStorageHeadroomBytes

        guard let proj = project, !proj.clips.isEmpty else {
            blockers.append(ExportPreflightIssue(
                id: "empty-timeline",
                severity: .block,
                code: .emptyTimeline,
                title: "Timeline is empty",
                detail: "Add at least one video, image, audio, or text clip before exporting.",
                clipIds: []
            ))
            return ExportPreflightReport(
                blockers: blockers,
                warnings: warnings,
                verifiedAssetCount: 0,
                missingClipNames: [],
                freeBytes: device.freeBytes,
                estimatedBytes: estBytes,
                requiredBytes: reqBytes
            )
        }

        let mutedTrackIds = Set(proj.tracks.filter { $0.muted }.map { $0.id })
        let hiddenTrackIds = Set(proj.tracks.filter { $0.isHidden }.map { $0.id })
        var hasOfflineEffect = false

        for clip in proj.clips {
            let isMedia = (clip.kind == .video || clip.kind == .image || clip.kind == .audio)
            if isMedia {
                let trackDisabled = (clip.kind == .audio && mutedTrackIds.contains(clip.trackId)) ||
                    ((clip.kind == .video || clip.kind == .image) && hiddenTrackIds.contains(clip.trackId))
                if trackDisabled { continue }

                if let path = clip.mediaAssetId, !path.isEmpty {
                    if path.hasPrefix("/") {
                        if fileExists(path) {
                            verifiedCount += 1
                        } else {
                            missingNames.append(clip.name)
                            missingIds.append(clip.id)
                        }
                    } else {
                        // Non-path demo fixture IDs (e.g. "m1") stay non-blocking warnings
                        verifiedCount += 1
                    }
                } else {
                    missingNames.append(clip.name)
                    missingIds.append(clip.id)
                }
            } else {
                verifiedCount += 1
                if !device.isOnline && clip.textEffectStyle?.lowercased() == "api-spec" &&
                    (clip.textEffectSpecJson?.isEmpty != false) {
                    hasOfflineEffect = true
                }
            }
        }

        if !missingNames.isEmpty {
            let preview = missingNames.prefix(3).joined(separator: ", ")
            let suffix = missingNames.count > 3 ? " +\(missingNames.count - 3) more" : ""
            blockers.append(ExportPreflightIssue(
                id: "missing-media",
                severity: .block,
                code: .missingMedia,
                title: "\(missingNames.count) missing media file\(missingNames.count == 1 ? "" : "s")",
                detail: "Missing: \(preview)\(suffix). Restore or remove missing clips so nothing is silently skipped.",
                clipIds: missingIds
            ))
        }

        if device.freeBytes >= 0 && device.freeBytes < reqBytes {
            blockers.append(ExportPreflightIssue(
                id: "low-disk-space",
                severity: .block,
                code: .lowDiskSpace,
                title: "Not enough free storage",
                detail: "Available: \(formatBytes(device.freeBytes)). Needs ~\(formatBytes(reqBytes)) including temporary render space.",
                clipIds: []
            ))
        }

        if config.resolution == "4K" && config.fps >= 50 && !device.supports4k60 {
            blockers.append(ExportPreflightIssue(
                id: "unsupported-4k60",
                severity: .block,
                code: .unsupportedCodec,
                title: "4K 60fps not supported on this device",
                detail: "Switch to 4K 30fps or 1080p 60fps for reliable hardware encoding.",
                clipIds: []
            ))
        } else if config.codec.lowercased() == "hevc" && !device.supportsHevc {
            blockers.append(ExportPreflightIssue(
                id: "unsupported-hevc",
                severity: .block,
                code: .unsupportedCodec,
                title: "HEVC encoder unavailable",
                detail: "Switch codec back to H.264 for universal playback.",
                clipIds: []
            ))
        }

        if device.batteryPercent >= 0 && device.batteryPercent <= 20 && !device.isCharging {
            warnings.append(ExportPreflightIssue(
                id: "low-battery",
                severity: .warn,
                code: .unknown,
                title: "Battery low (\(device.batteryPercent)%)",
                detail: "1080p uses noticeably less power than 4K. Plug in for longer renders.",
                clipIds: []
            ))
        }

        if device.isThermalThrottled {
            warnings.append(ExportPreflightIssue(
                id: "thermal-throttled",
                severity: .warn,
                code: .unknown,
                title: "Device is warm",
                detail: "Export speed may slow down to keep your device cool.",
                clipIds: []
            ))
        }

        if hasOfflineEffect {
            warnings.append(ExportPreflightIssue(
                id: "offline-effect",
                severity: .warn,
                code: .missingMedia,
                title: "Offline text effect",
                detail: "One or more Studio text effects aren't cached locally and will fall back to base typography.",
                clipIds: []
            ))
        }

        if !unavailableEffects.isEmpty {
            let preview = unavailableEffects.prefix(4).joined(separator: ", ")
            let suffix = unavailableEffects.count > 4 ? " +\(unavailableEffects.count - 4) more" : ""
            warnings.append(ExportPreflightIssue(
                id: "unavailable-effects",
                severity: .warn,
                code: .missingMedia,
                title: "Some effects are unavailable",
                detail: "\(preview)\(suffix) will be skipped during export.",
                clipIds: []
            ))
        }

        return ExportPreflightReport(
            blockers: blockers,
            warnings: warnings,
            verifiedAssetCount: verifiedCount,
            missingClipNames: missingNames,
            freeBytes: device.freeBytes,
            estimatedBytes: estBytes,
            requiredBytes: reqBytes
        )
    }

    /// Removes orphaned `*.tmp.mp4` and `.blank_*.mp4` artifacts left behind by crashes/kills.
    @discardableResult
    static func cleanupOrphanTempFiles(in directory: URL, olderThanSec: TimeInterval = 3600) -> Int {
        let fm = FileManager.default
        guard let entries = try? fm.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: [.contentModificationDateKey],
            options: [.skipsHiddenFiles.symmetricDifference([])]
        ) else { return 0 }

        let now = Date()
        var removed = 0
        for url in entries {
            let name = url.lastPathComponent
            let isTemp = name.hasSuffix(".tmp.mp4") || (name.hasPrefix(".blank_") && name.hasSuffix(".mp4"))
            guard isTemp else { continue }
            let mtime = (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            if olderThanSec <= 0 || now.timeIntervalSince(mtime) >= olderThanSec {
                if (try? fm.removeItem(at: url)) != nil { removed += 1 }
            }
        }
        return removed
    }

    /// Builds a privacy-scrubbed diagnostic string (zero personal paths, per Invariant 14).
    static func scrubbedDiagnostics(
        project: Project?,
        config: ExportConfig,
        code: ExportErrorCode,
        detail: String,
        device: ExportDeviceSnapshot
    ) -> String {
        let sanitizedDetail = detail
            .replacingOccurrences(of: #"/[^\s"'(),;:]+"#, with: "<path>", options: .regularExpression)
        let dur = String(format: "%.1fs", project?.totalDurationSec ?? 0)
        let clipCount = project?.clips.count ?? 0
        let trackCount = project?.tracks.count ?? 0
        return """
        Clypra Export Diagnostics
        Code: \(code.rawValue)
        OS: \(device.osLabel) (\(device.deviceLabel))
        Settings: \(config.resolution) · \(config.fps)fps · \(config.quality) · \(config.codec.uppercased())
        Project: \(project?.aspectRatio ?? "-") · \(dur) · \(trackCount) tracks · \(clipCount) clips
        Free Space: \(formatBytes(device.freeBytes)) · Battery: \(device.batteryPercent)% · Thermal: \(device.isThermalThrottled ? "warm" : "nominal")
        Detail: \(sanitizedDetail)
        """
    }

    /// Sanitizes a user-supplied export filename stem (no extension, no path separators, max 60 chars).
    static func sanitizeExportFileName(_ raw: String, fallback: String = "Clypra_Export") -> String {
        func clean(_ input: String) -> String {
            var s = input.trimmingCharacters(in: .whitespacesAndNewlines)
            let lower = s.lowercased()
            if lower.hasSuffix(".mp4") || lower.hasSuffix(".mov") {
                s = String(s.dropLast(4))
            }
            s = s.replacingOccurrences(of: #"[/\\:*?"<>|\x00-\x1F]+"#, with: " ", options: .regularExpression)
            s = s.replacingOccurrences(of: #"[^a-zA-Z0-9._ -]+"#, with: "_", options: .regularExpression)
            s = s.replacingOccurrences(of: #"\s+"#, with: "_", options: .regularExpression)
            s = s.replacingOccurrences(of: #"_+"#, with: "_", options: .regularExpression)
            let trimSet = CharacterSet(charactersIn: "._- ")
            s = s.trimmingCharacters(in: trimSet)
            if s.count > 60 {
                s = String(s.prefix(60)).trimmingCharacters(in: trimSet)
            }
            return s
        }
        let cleaned = clean(raw)
        if !cleaned.isEmpty { return cleaned }
        let fb = clean(fallback)
        return fb.isEmpty ? "Clypra_Export" : fb
    }
}
