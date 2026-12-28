import SwiftUI

/// Exact mobile port of desktop `src/lib/timeline/rulerScale.ts` and
/// `src/lib/timeline/trackTypeConfig.ts` (Option A · Unified Studio Canvas).
enum TimelineMetrics {
    static let headerWidth: CGFloat = 54
    static let minimapHeight: CGFloat = 20
    static let rulerHeight: CGFloat = 26
    static let trackGap: CGFloat = 6
    static let clipCornerRadius: CGFloat = 7
    static let trimHandleVisualWidth: CGFloat = 12
    static let trimHandleHitWidth: CGFloat = 30
    static let minRulerLabelGapPx: CGFloat = 90
    static let frameCellMinPxPerFrame: CGFloat = 10
    static let minPps: CGFloat = 1.5
    static let defaultEditPps: CGFloat = 72
    static let maxPps: CGFloat = 420
    static let lowZoomFilmstripMinPps: CGFloat = 14
}

enum TimelineRulerLabelMode: Equatable {
    case frames
    case timecode
}

struct TimelineRulerScale: Equatable {
    let majorIntervalSeconds: Double
    let minorIntervalSeconds: Double
    let labelMode: TimelineRulerLabelMode
}

struct TrackVisualSpec {
    let badge: String
    let rowHeight: CGFloat
    let clipHeight: CGFloat
    let icon: ClypraIconName
    let systemIcon: String?
    let isAudio: Bool
}

enum TimelineMath {
    private static let secondCandidates: [(seconds: Double, divisions: Int)] = [
        (1, 5), (2, 4), (3, 3), (5, 5), (10, 5),
        (15, 3), (30, 6), (60, 6), (120, 4), (300, 5), (600, 5)
    ]

    /// Computes exact pixels-per-second so the entire project fits comfortably inside `laneWidth`.
    static func fitPps(totalDurationSec: Double, laneWidth: CGFloat) -> CGFloat {
        let safeDur = max(1.0, totalDurationSec)
        let usable = max(80.0, Double(laneWidth) - 16.0)
        return CGFloat(max(Double(TimelineMetrics.minPps), min(Double(TimelineMetrics.maxPps), usable / safeDur)))
    }

    /// Direct port of desktop `getTimelineRulerScale(pixelsPerSecond, frameRate)`.
    static func rulerScale(pixelsPerSecond: CGFloat, frameRate: Int) -> TimelineRulerScale {
        let safePps = pixelsPerSecond > 0 && pixelsPerSecond.isFinite ? Double(pixelsPerSecond) : 50.0
        let safeFps = frameRate > 0 ? frameRate : 30

        var candidates: [(major: Double, minorDiv: Int, mode: TimelineRulerLabelMode)] = []
        for frames in [2, 3, 5, 10, 15] where frames < safeFps {
            let div = frames <= 3 ? frames : (frames == 5 ? 5 : (frames == 10 ? 5 : 3))
            candidates.append((Double(frames) / Double(safeFps), div, .frames))
        }
        for (sec, div) in secondCandidates {
            candidates.append((sec, div, .timecode))
        }

        let selected = candidates.first(where: { $0.major * safePps >= Double(TimelineMetrics.minRulerLabelGapPx) })
            ?? candidates.last!
        return TimelineRulerScale(
            majorIntervalSeconds: selected.major,
            minorIntervalSeconds: selected.major / Double(selected.minorDiv),
            labelMode: selected.mode
        )
    }

    /// Direct port of desktop `formatTimelineRulerLabel`.
    static func formatRulerLabel(seconds: Double, frameRate: Int, mode: TimelineRulerLabelMode) -> String {
        let safeFps = max(1, frameRate)
        if mode == .timecode {
            let s = max(0, Int(seconds.rounded()))
            return String(format: "%02d:%02d", s / 60, s % 60)
        }
        let totalFrames = max(0, Int((seconds * Double(safeFps)).rounded()))
        let frameInSec = totalFrames % safeFps
        if frameInSec == 0 {
            let wholeSec = totalFrames / safeFps
            return String(format: "%02d:%02d", wholeSec / 60, wholeSec % 60)
        }
        return "\(frameInSec)f"
    }

    /// Shared TrackVisualSpec heights, icons & content-aware badges aligned with desktop `trackTypeConfig.ts`.
    static func trackSpec(for track: Track, allTracks: [Track] = [], trackClips: [Clip] = []) -> TrackVisualSpec {
        let sameTypeAsc = allTracks.filter { $0.type == track.type }.sorted { $0.index < $1.index }
        let rank = (sameTypeAsc.firstIndex(where: { $0.id == track.id }) ?? 0) + 1
        let totalOfType = max(1, sameTypeAsc.count)
        let isImageOnlyLane = !trackClips.isEmpty && trackClips.allSatisfy { $0.kind == .image }
        switch track.type {
        case .video:
            return TrackVisualSpec(badge: "V\(rank)", rowHeight: 56, clipHeight: 50, icon: .video, systemIcon: isImageOnlyLane ? "photo" : nil, isAudio: false)
        case .overlay:
            let label = isImageOnlyLane ? (totalOfType > 1 ? "IMG\(rank)" : "IMG") : (totalOfType > 1 ? "OV\(rank)" : "OV1")
            return TrackVisualSpec(badge: label, rowHeight: 40, clipHeight: 36, icon: .layers, systemIcon: isImageOnlyLane ? "photo" : nil, isAudio: false)
        case .audio:
            return TrackVisualSpec(badge: "A\(rank)", rowHeight: 38, clipHeight: 34, icon: .audioTab, systemIcon: nil, isAudio: true)
        case .text:
            return TrackVisualSpec(badge: totalOfType > 1 ? "TX\(rank)" : "TX", rowHeight: 32, clipHeight: 28, icon: .textTab, systemIcon: nil, isAudio: false)
        case .caption:
            return TrackVisualSpec(badge: totalOfType > 1 ? "CC\(rank)" : "CC", rowHeight: 32, clipHeight: 28, icon: .captionsTab, systemIcon: nil, isAudio: false)
        case .filter:
            return TrackVisualSpec(badge: totalOfType > 1 ? "F\(rank)" : "F", rowHeight: 30, clipHeight: 26, icon: .filtersTab, systemIcon: nil, isAudio: false)
        }
    }
}
