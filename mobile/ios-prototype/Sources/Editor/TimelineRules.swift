import Foundation

/// Explicit unpopulated interval on a track — mirrors desktop `src/lib/timeline/gapEngine.ts`.
struct TimelineGap: Identifiable, Equatable {
    let id: String
    let trackId: String
    let startTimeSec: Double
    let durationSec: Double

    var endTimeSec: Double { startTimeSec + durationSec }
}

/// Result of dual-edge magnetic snapping with screen-calibrated escape hysteresis.
/// Mirrors desktop `src/lib/timeline/playheadSnapEngine.ts` + `src/lib/snap/snapConstants.ts`.
struct SnapEvalResult: Equatable {
    let startTimeSec: Double
    let snapped: Bool
    let guideTimeSec: Double?
    let edge: SnapEdge
    let anchorSec: Double?

    enum SnapEdge: Equatable { case none, head, tail }
}

/// Single source of truth for Clypra mobile timeline/track/clip rules & invariants.
/// Ported directly from desktop:
/// - `docs/engineering/nle-architecture-and-semantics.md`
/// - `src/lib/timeline/trackTypeConfig.ts`
/// - `src/lib/timeline/placementPolicy.ts`
/// - `src/lib/timeline/gapEngine.ts`
/// - `src/lib/timeline/followMainTrack.ts`
/// - `src/lib/timeline/playheadSnapEngine.ts`
enum TimelineRules {
    /// Touch-calibrated magnetic hysteresis (desktop uses 6px in / 14px escape for mouse).
    static let snapInPt: Double = 8.0
    static let snapEscapePt: Double = 18.0
    static let maxStillDurationSec: Double = 3600.0
    static let epsilon: Double = 0.001

    /// Frame-aligned touch-safe minimum clip duration (never zero or negative).
    static func minClipDuration(fps: Int) -> Double {
        let safeFps = Double(max(1, fps))
        return max(1.0 / safeFps, 0.15)
    }

    /// Strict clip-kind to track-type compatibility (`trackTypeConfig.ts`).
    static func isTrackCompatible(clipKind: ClipKind, trackType: TrackType) -> Bool {
        switch clipKind {
        case .video, .image:
            return trackType == .video || trackType == .overlay
        case .audio:
            return trackType == .audio
        case .text:
            return trackType == .text
        case .caption:
            return trackType == .caption
        case .filter:
            return trackType == .filter
        }
    }

    static func defaultTrackType(for clipKind: ClipKind) -> TrackType {
        switch clipKind {
        case .video, .image: return .video
        case .audio: return .audio
        case .text: return .text
        case .caption: return .caption
        case .filter: return .filter
        }
    }

    static func isTrackLocked(_ trackId: String, tracks: [Track]) -> Bool {
        tracks.first(where: { $0.id == trackId })?.locked ?? false
    }

    static func isTrackHidden(_ trackId: String, tracks: [Track]) -> Bool {
        tracks.first(where: { $0.id == trackId })?.isHidden ?? false
    }

    /// Finds the topmost visible timeline `filter` clip covering `timeSec`
    /// (desktop `evaluator.ts` parity: highest `track.index` / top visual lane wins).
    static func activeFilterClip(tracks: [Track], clips: [Clip], at timeSec: Double) -> Clip? {
        let trackMap = Dictionary(uniqueKeysWithValues: tracks.map { ($0.id, $0) })
        return clips
            .filter { c in
                guard c.kind == .filter else { return false }
                if let tr = trackMap[c.trackId], tr.isHidden { return false }
                guard c.filterPreset != "None", !c.filterPreset.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
                return timeSec >= c.startTimeSec - 1e-4 && timeSec < c.startTimeSec + c.durationSec
            }
            .sorted { a, b in
                let ta = trackMap[a.trackId]?.index ?? 0
                let tb = trackMap[b.trackId]?.index ?? 0
                return ta > tb
            }
            .first
    }

    /// Exact desktop precedence: per-clip filter overrides the global timeline `filter` clip.
    static func effectiveFilter(for clip: Clip, tracks: [Track], clips: [Clip], at timeSec: Double) -> (preset: String, intensity: Float) {
        let own = clip.filterPreset.trimmingCharacters(in: .whitespacesAndNewlines)
        if !own.isEmpty && own != "None" {
            return (own, clip.effectiveFilterIntensity)
        }
        if let fc = activeFilterClip(tracks: tracks, clips: clips, at: timeSec) {
            return (fc.filterPreset.trimmingCharacters(in: .whitespacesAndNewlines), fc.effectiveFilterIntensity)
        }
        return ("None", 1.0)
    }

    /// Primary video track (A-roll, lowest index `.video` track) is never auto-pruned.
    static func primaryVideoTrackId(tracks: [Track]) -> String? {
        tracks.filter { $0.type == .video }.min(by: { $0.index < $1.index })?.id
    }

    /// Canonical Option A (desktop `trackTypeConfig.ts`) visual row order top-to-bottom:
    /// 1. Upper visual layers (`caption`, `text`, `overlay`) sorted highest `index` first (top = frontmost).
    /// 2. Main video track(s) (`video`) sorted highest `index` first (A-roll sits below overlays, above audio).
    /// 3. Audio lanes (`audio`) sorted lowest `index` first (`A1`, `A2`... at bottom).
    static func displayOrder(tracks: [Track]) -> [Track] {
        func groupRank(_ t: TrackType) -> Int {
            switch t {
            case .caption: return 0
            case .text: return 1
            case .filter: return 2
            case .overlay: return 3
            case .video: return 4
            case .audio: return 5
            }
        }
        return tracks.sorted { a, b in
            let ga = groupRank(a.type)
            let gb = groupRank(b.type)
            if ga != gb { return ga < gb }
            return a.type == .audio ? (a.index < b.index) : (a.index > b.index)
        }
    }

    /// Deterministic back-to-front compositor `zIndex` map (`video` always behind `overlay`,
    /// ascending by `track.index`). Guarantees `OV` layers always render on top of main `V1`.
    static func layerZIndexMap(tracks: [Track]) -> [String: Int] {
        func rank(_ t: TrackType) -> Int {
            switch t {
            case .video: return 0
            case .overlay: return 1
            case .text: return 2
            case .caption: return 3
            case .audio: return 4
            case .filter: return 5
            }
        }
        let sorted = tracks.sorted { a, b in
            let ra = rank(a.type)
            let rb = rank(b.type)
            if ra != rb { return ra < rb }
            return a.index < b.index
        }
        var out: [String: Int] = [:]
        for (idx, t) in sorted.enumerated() { out[t.id] = idx }
        return out
    }

    /// Hit-tests a vertical drag delta (`dragOffsetYPt`) against actual cumulative track row
    /// heights (`rowHeightsPt` matching `displayTracks` order).
    /// - Dragging a `.video`/`.image` clip above the topmost visual row creates a new `.overlay` lane
    ///   at `maxVisualIndex + 1` (above `V1`).
    /// - Dragging onto an incompatible lane (e.g., image onto `.audio`) returns `sourceTrack.index`.
    static func resolveDropTrackIndex(
        sourceTrack: Track,
        clipKind: ClipKind,
        dragOffsetYPt: CGFloat,
        displayTracks: [Track],
        rowHeightsPt: [CGFloat],
        trackGapPt: CGFloat
    ) -> Int {
        guard let srcRow = displayTracks.firstIndex(where: { $0.id == sourceTrack.id }),
              rowHeightsPt.count == displayTracks.count else {
            return sourceTrack.index
        }
        var centers: [CGFloat] = []
        centers.reserveCapacity(displayTracks.count)
        var cursor: CGFloat = 0
        for i in displayTracks.indices {
            centers.append(cursor + rowHeightsPt[i] * 0.5)
            cursor += rowHeightsPt[i] + trackGapPt
        }
        let targetY = centers[srcRow] + dragOffsetYPt

        if (clipKind == .video || clipKind == .image), targetY < -rowHeightsPt[0] * 0.35 {
            let maxVisualIdx = displayTracks
                .filter { $0.type == .video || $0.type == .overlay }
                .map(\.index)
                .max() ?? 0
            return maxVisualIdx + 1
        }

        let nearestIdx = centers.indices.min(by: { abs(centers[$0] - targetY) < abs(centers[$1] - targetY) }) ?? srcRow
        let targetTrack = displayTracks[nearestIdx]
        if !targetTrack.locked && isTrackCompatible(clipKind: clipKind, trackType: targetTrack.type) {
            return targetTrack.index
        }
        return sourceTrack.index
    }

    /// Auto-prunes empty non-primary tracks (`trackTypeConfig.ts`: `autoPrune: true`).
    static func pruneEmptySecondaryTracks(tracks: [Track], clips: [Clip]) -> [Track] {
        let primaryId = primaryVideoTrackId(tracks: tracks)
        let occupiedTrackIds = Set(clips.map { $0.trackId })
        return tracks.filter { t in
            t.id == primaryId || occupiedTrackIds.contains(t.id)
        }
    }

    /// Speed-aware, media-bound-safe trim clamping (`nle-architecture-and-semantics.md`).
    /// Preserves: `0 <= start`, `duration >= minDur`, `0 <= trimIn`, `trimIn + duration * speed <= maxSource`.
    static func clampTrim(
        clip: Clip,
        newStartSec: Double,
        newDurationSec: Double,
        newTrimStartSec: Double,
        fps: Int
    ) -> (start: Double, duration: Double, trimStart: Double) {
        let minDur = minClipDuration(fps: fps)
        let speed = Double(max(0.1, clip.speed))
        let isFiniteSource = (clip.kind == .video || clip.kind == .audio)
        let currentSourceEnd = clip.trimStartSec + clip.durationSec * speed
        let maxSource = isFiniteSource ? max(clip.mediaDurationSec, currentSourceEnd) : maxStillDurationSec

        let safeStart = max(0.0, newStartSec.isFinite ? newStartSec : clip.startTimeSec)
        var safeTrim = max(0.0, newTrimStartSec.isFinite ? newTrimStartSec : clip.trimStartSec)
        var safeDur = max(minDur, newDurationSec.isFinite ? newDurationSec : clip.durationSec)

        if isFiniteSource {
            let maxTrimStart = max(0.0, maxSource - minDur * speed)
            safeTrim = min(safeTrim, maxTrimStart)
            let maxDurFromTrim = max(minDur, (maxSource - safeTrim) / speed)
            safeDur = min(safeDur, maxDurFromTrim)
        } else {
            safeDur = min(safeDur, maxStillDurationSec)
        }

        return (safeStart, safeDur, safeTrim)
    }

    /// Returns whether `[start, start + duration)` collides with any clip on `trackId`.
    static func hasOverlap(
        start: Double,
        duration: Double,
        trackId: String,
        ignoreClipId: String? = nil,
        clips: [Clip]
    ) -> Bool {
        let end = start + max(0, duration)
        return clips.contains { c in
            guard c.trackId == trackId && c.id != ignoreClipId else { return false }
            let cEnd = c.startTimeSec + c.durationSec
            return c.startTimeSec < end - epsilon && cEnd > start + epsilon
        }
    }

    /// Resolves a non-overlapping start position on `trackId` by snapping cleanly to the nearest
    /// free edge (left of blocker if room exists, otherwise right after blocker).
    static func resolveNonOverlappingStart(
        candidateStart: Double,
        duration: Double,
        trackId: String,
        ignoreClipId: String,
        clips: [Clip]
    ) -> Double {
        let safeStart = max(0.0, candidateStart)
        let others = clips
            .filter { $0.trackId == trackId && $0.id != ignoreClipId }
            .sorted { $0.startTimeSec < $1.startTimeSec }
        if others.isEmpty { return safeStart }

        let end = safeStart + duration
        guard let hit = others.first(where: { c in
            c.startTimeSec < end - epsilon && (c.startTimeSec + c.durationSec) > safeStart + epsilon
        }) else {
            return safeStart
        }

        // Prefer closest free edge (before blocker or after blocker)
        let beforePos = hit.startTimeSec - duration
        let afterPos = hit.startTimeSec + hit.durationSec
        if beforePos >= 0 && !hasOverlap(start: beforePos, duration: duration, trackId: trackId, ignoreClipId: ignoreClipId, clips: others) {
            if abs(safeStart - beforePos) <= abs(afterPos - safeStart) {
                return beforePos
            }
        }
        var cursor = afterPos
        for c in others where (c.startTimeSec + c.durationSec) > cursor + epsilon {
            if c.startTimeSec < cursor + duration - epsilon {
                cursor = c.startTimeSec + c.durationSec
            } else {
                break
            }
        }
        return cursor
    }

    /// Finds an unlocked compatible track that has no overlap during `[start, start + duration)`.
    static func findUnoccupiedCompatibleTrack(
        clipKind: ClipKind,
        start: Double,
        duration: Double,
        tracks: [Track],
        clips: [Clip],
        preferTrackId: String? = nil
    ) -> Track? {
        let candidates = tracks
            .filter { !$0.locked && isTrackCompatible(clipKind: clipKind, trackType: $0.type) }
            .sorted { a, b in
                if a.id == preferTrackId { return true }
                if b.id == preferTrackId { return false }
                return a.index < b.index
            }
        return candidates.first { t in
            !hasOverlap(start: start, duration: duration, trackId: t.id, clips: clips)
        }
    }

    /// Direct mobile port of desktop `resolveAddToTimelinePlacement` (`placementPolicy.ts`):
    /// - Reuses an existing unlocked track of exact `trackType` only when `[start, start + duration)` is free.
    /// - If every track of that type is occupied or locked, creates a brand-new lane so clips NEVER stack.
    static func resolveInsertTrack(
        trackType: TrackType,
        startSec: Double,
        durationSec: Double,
        tracks: [Track],
        clips: [Clip],
        makeId: () -> String
    ) -> (track: Track, tracks: [Track]) {
        let candidates = tracks
            .filter { $0.type == trackType && !$0.locked }
            .sorted { $0.index < $1.index }
        if let free = candidates.first(where: { t in
            !hasOverlap(start: startSec, duration: durationSec, trackId: t.id, clips: clips)
        }) {
            return (free, tracks)
        }
        let nextIdx = (tracks.map { $0.index }.max() ?? 0) + 1
        let countOfType = tracks.filter { $0.type == trackType }.count + 1
        let baseLabel: String = {
            switch trackType {
            case .video: return "Video"
            case .overlay: return "Overlay"
            case .audio: return "Audio"
            case .text: return "Text"
            case .caption: return "Captions"
            case .filter: return "Filter"
            }
        }()
        let label = countOfType == 1 ? baseLabel : "\(baseLabel) \(countOfType)"
        let created = Track(id: makeId(), type: trackType, name: label, index: nextIdx)
        return (created, tracks + [created])
    }

    /// Detects explicit empty gaps between clips on `trackId` (`gapEngine.ts`).
    static func detectGaps(on trackId: String, clips: [Clip]) -> [TimelineGap] {
        let sorted = clips
            .filter { $0.trackId == trackId }
            .sorted { $0.startTimeSec < $1.startTimeSec }
        guard !sorted.isEmpty else { return [] }

        var gaps: [TimelineGap] = []
        if sorted[0].startTimeSec > 0.08 {
            gaps.append(TimelineGap(
                id: "gap-\(trackId)-0",
                trackId: trackId,
                startTimeSec: 0,
                durationSec: sorted[0].startTimeSec
            ))
        }
        for i in 0..<(sorted.count - 1) {
            let curEnd = sorted[i].startTimeSec + sorted[i].durationSec
            let nextStart = sorted[i + 1].startTimeSec
            if nextStart > curEnd + 0.08 {
                gaps.append(TimelineGap(
                    id: "gap-\(trackId)-\(Int((curEnd * 1000).rounded()))",
                    trackId: trackId,
                    startTimeSec: curEnd,
                    durationSec: nextStart - curEnd
                ))
            }
        }
        return gaps
    }

    /// Shifts clips on other unlocked tracks to follow removals/insertions on the main video track
    /// (`followMainTrack.ts`). Clips maintain order and never overlap neighbors.
    static func applyMainTrackFollow(
        tracks: [Track],
        clips: [Clip],
        mainTrackId: String,
        removedStart: Double,
        removedDuration: Double
    ) -> [Clip] {
        guard removedDuration > epsilon else { return clips }
        var updates: [String: Double] = [:]

        for track in tracks where track.id != mainTrackId && !track.locked {
            let trackClips = clips.filter { $0.trackId == track.id }.sorted { $0.startTimeSec < $1.startTimeSec }
            var floor: Double = 0
            for c in trackClips {
                let shift = max(0, min(c.startTimeSec - removedStart, removedDuration))
                let nextStart = shift > epsilon ? max(floor, c.startTimeSec - shift) : max(floor, c.startTimeSec)
                if abs(nextStart - c.startTimeSec) > epsilon {
                    updates[c.id] = nextStart
                }
                floor = max(floor, nextStart + c.durationSec)
            }
        }

        guard !updates.isEmpty else { return clips }
        return clips.map { c in
            guard let ns = updates[c.id] else { return c }
            return c.copying(startTimeSec: ns)
        }
    }

    /// Collects sorted unique snap targets (sequence start/end, playhead, clip head & tail)
    /// while skipping locked tracks (`playheadSnapEngine.ts`).
    static func collectSnapTargets(
        clips: [Clip],
        tracks: [Track],
        playheadSec: Double,
        sequenceEndSec: Double,
        ignoreClipId: String? = nil
    ) -> [Double] {
        let lockedIds = Set(tracks.filter { $0.locked }.map { $0.id })
        var raw: [Double] = [0.0, playheadSec]
        if sequenceEndSec > 0.05 { raw.append(sequenceEndSec) }
        for c in clips where c.id != ignoreClipId && !lockedIds.contains(c.trackId) {
            raw.append(c.startTimeSec)
            raw.append(c.startTimeSec + c.durationSec)
        }
        return raw.sorted()
    }

    /// Dual-edge (head & tail) magnetic snapping with asymmetric snap-in / escape hysteresis.
    static func evaluateDragSnap(
        candidateStartSec: Double,
        clipDurationSec: Double,
        ignoreClipId: String,
        clips: [Clip],
        tracks: [Track],
        playheadSec: Double,
        sequenceEndSec: Double,
        pixelsPerSecond: Double,
        snapEnabled: Bool,
        currentAnchorSec: Double? = nil
    ) -> SnapEvalResult {
        let clampedStart = max(0.0, candidateStartSec)
        guard snapEnabled else {
            return SnapEvalResult(startTimeSec: clampedStart, snapped: false, guideTimeSec: nil, edge: .none, anchorSec: nil)
        }
        let safePps = max(12.0, pixelsPerSecond)
        let snapInSec = snapInPt / safePps
        let escapeSec = snapEscapePt / safePps
        let targets = collectSnapTargets(
            clips: clips,
            tracks: tracks,
            playheadSec: playheadSec,
            sequenceEndSec: sequenceEndSec,
            ignoreClipId: ignoreClipId
        )

        // Sticky hysteresis: stay locked to previous anchor until pointer breaks free past `escapeSec`
        if let anchor = currentAnchorSec {
            let headDist = abs(clampedStart - anchor)
            let tailDist = abs((clampedStart + clipDurationSec) - anchor)
            if headDist <= escapeSec {
                return SnapEvalResult(startTimeSec: max(0.0, anchor), snapped: true, guideTimeSec: anchor, edge: .head, anchorSec: anchor)
            }
            if tailDist <= escapeSec && anchor - clipDurationSec >= -epsilon {
                return SnapEvalResult(startTimeSec: max(0.0, anchor - clipDurationSec), snapped: true, guideTimeSec: anchor, edge: .tail, anchorSec: anchor)
            }
        }

        var bestStart = clampedStart
        var bestDist = snapInSec
        var bestGuide: Double? = nil
        var bestEdge: SnapEvalResult.SnapEdge = .none

        for t in targets {
            let headDist = abs(clampedStart - t)
            if headDist < bestDist {
                bestDist = headDist
                bestStart = max(0.0, t)
                bestGuide = t
                bestEdge = .head
            }
            let tailTargetStart = t - clipDurationSec
            if tailTargetStart >= -epsilon {
                let tailDist = abs((clampedStart + clipDurationSec) - t)
                if tailDist < bestDist {
                    bestDist = tailDist
                    bestStart = max(0.0, tailTargetStart)
                    bestGuide = t
                    bestEdge = .tail
                }
            }
        }

        return SnapEvalResult(
            startTimeSec: bestStart,
            snapped: bestGuide != nil,
            guideTimeSec: bestGuide,
            edge: bestEdge,
            anchorSec: bestGuide
        )
    }

    /// Finds the immediately following abutting clip on the same track if it shares the same source
    /// asset & speed (eligible for desktop `clip.join`).
    static func findJoinableNextClip(for clip: Clip, clips: [Clip]) -> Clip? {
        guard let assetId = clip.mediaAssetId, !assetId.isEmpty else { return nil }
        let seam = clip.startTimeSec + clip.durationSec
        return clips
            .filter { $0.trackId == clip.trackId && $0.id != clip.id && $0.mediaAssetId == assetId }
            .first { next in
                abs(next.startTimeSec - seam) < 0.08 && abs(next.speed - clip.speed) < 0.01
            }
    }

    /// Evaluated per-frame clip properties after linear keyframe interpolation.
    struct EvaluatedClipTransform: Equatable {
        let scale: Float
        let offsetX: Float
        let offsetY: Float
        let rotationDeg: Float
        let opacity: Float
        let volume: Float
    }

    /// Evaluates keyframed properties (`scale`, `offsetX`, `offsetY`, `rotationDeg`, `opacity`, `volume`)
    /// at clip-local `localSec` with linear interpolation and endpoint clamping.
    static func evaluateClipTransform(clip: Clip, localSec: Double) -> EvaluatedClipTransform {
        guard !clip.keyframes.isEmpty else {
            return EvaluatedClipTransform(
                scale: clip.scale,
                offsetX: clip.offsetX,
                offsetY: clip.offsetY,
                rotationDeg: clip.rotationDeg,
                opacity: clip.opacity,
                volume: clip.volume
            )
        }
        func sample(_ prop: String, fallback: Float) -> Float {
            let matching = clip.keyframes
                .filter { $0.property == prop }
                .sorted { $0.timeOffsetSec < $1.timeOffsetSec }
            guard let first = matching.first else { return fallback }
            guard let last = matching.last else { return first.value }
            if localSec <= first.timeOffsetSec { return first.value }
            if localSec >= last.timeOffsetSec { return last.value }
            for i in 0..<(matching.count - 1) {
                let a = matching[i]
                let b = matching[i + 1]
                if localSec >= a.timeOffsetSec && localSec <= b.timeOffsetSec {
                    let span = b.timeOffsetSec - a.timeOffsetSec
                    if span <= 1e-6 { return b.value }
                    let t = Float((localSec - a.timeOffsetSec) / span)
                    return a.value + (b.value - a.value) * t
                }
            }
            return last.value
        }
        return EvaluatedClipTransform(
            scale: max(0.05, sample("scale", fallback: clip.scale)),
            offsetX: sample("offsetX", fallback: clip.offsetX),
            offsetY: sample("offsetY", fallback: clip.offsetY),
            rotationDeg: sample("rotationDeg", fallback: clip.rotationDeg),
            opacity: max(0.0, min(1.0, sample("opacity", fallback: clip.opacity))),
            volume: max(0.0, min(2.0, sample("volume", fallback: clip.volume)))
        )
    }

    /// Maps the Settings `Preview Quality` label to an even-pixel Rust output size & tier string.
    static func previewOutputSize(canvasWidth: Int, canvasHeight: Int, quality: String) -> (width: Int, height: Int, tier: String) {
        let factor: Double
        let tier: String
        switch quality.lowercased() {
        case "low": factor = 0.35; tier = "quarter"
        case "med", "medium": factor = 0.50; tier = "half"
        case "high": factor = 0.75; tier = "full"
        default: factor = 1.00; tier = "full"
        }
        func even(_ v: Double) -> Int { max(128, (Int(v.rounded()) / 2) * 2) }
        return (even(Double(max(128, canvasWidth)) * factor), even(Double(max(128, canvasHeight)) * factor), tier)
    }

    // MARK: - Smart Long-Video Import Policy (Option A)

    static let softWarnVideoDurationSec: Double = 600.0     // 10 min
    static let hardMaxVideoDurationSec: Double = 3600.0     // 60 min
    static let softWarnVideoBytes: Int64 = 1_000_000_000    // ~1 GB

    enum VideoImportAdvice: Equatable {
        case allow
        case warnLong(durationSec: Double, bytes: Int64, reason: String)
        case blockExtreme(durationSec: Double, bytes: Int64, reason: String)
    }

    static func evaluateVideoImport(durationSec: Double, fileSizeBytes: Int64 = 0) -> VideoImportAdvice {
        let dur = max(0.0, durationSec)
        let bytes = max(0, fileSizeBytes)
        if dur > hardMaxVideoDurationSec {
            let mins = Int((dur / 60.0).rounded())
            return .blockExtreme(
                durationSec: dur,
                bytes: bytes,
                reason: "This clip is \(mins) min long — over the 60 min single-clip limit. Trim a segment to keep editing and export reliable."
            )
        }
        if dur > softWarnVideoDurationSec || bytes > softWarnVideoBytes {
            let mins = Int((dur / 60.0).rounded())
            let gb = Double(bytes) / 1_073_741_824.0
            let sizeStr = bytes > softWarnVideoBytes ? String(format: " (%.1f GB)", gb) : ""
            return .warnLong(
                durationSec: dur,
                bytes: bytes,
                reason: "This video is \(mins) min\(sizeStr). Trim a segment for instant editing & smaller exports, or enable Proxy Editing for smooth full-length scrubbing."
            )
        }
        return .allow
    }
}
