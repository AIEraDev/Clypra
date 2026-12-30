import SwiftUI
import UIKit

final class RustFilmstripCache {
    static let shared = RustFilmstripCache()
    private let cache = NSCache<NSString, UIImage>()
    private let queue = DispatchQueue(label: "com.clypra.filmstrip", qos: .background)
    private let lock = NSLock()
    private var inFlight: [String: [(UIImage?) -> Void]] = [:]

    init() { cache.countLimit = 360 }

    func cached(path: String, bucketMs: Int) -> UIImage? {
        cache.object(forKey: "\(path)#\(bucketMs)" as NSString)
    }

    func load(path: String, bucketMs: Int, isPlaying: Bool = false, completion: @escaping (UIImage?) -> Void) {
        let rawKey = "\(path)#\(bucketMs)"
        let key = rawKey as NSString
        if let hit = cache.object(forKey: key) {
            completion(hit)
            return
        }
        lock.lock()
        if inFlight[rawKey] != nil {
            inFlight[rawKey]?.append(completion)
            lock.unlock()
            return
        }
        // Bound queued backlog while actively playing so preview decode always wins CPU.
        if isPlaying && inFlight.count >= 6 {
            lock.unlock()
            completion(nil)
            return
        }
        inFlight[rawKey] = [completion]
        lock.unlock()

        queue.async { [weak self] in
            guard let self else { return }
            if isPlaying {
                Thread.sleep(forTimeInterval: 0.028)
            }
            let result: UIImage?
            if let hit = self.cache.object(forKey: key) {
                result = hit
            } else {
                // Prefer ready 540p proxy (16x fewer pixels than 4K) for smooth live streaming during playback!
                let decodePath = ProxyManager.resolvePlaybackPath(path, proxyEnabled: true)
                if let raw = ClypraEngineHost.extractThumbnailRgba(path: decodePath, timeSecs: Double(bucketMs) / 1000.0, maxHeight: 96),
                   let provider = CGDataProvider(data: raw.data as CFData),
                   let cg = CGImage(
                    width: raw.width,
                    height: raw.height,
                    bitsPerComponent: 8,
                    bitsPerPixel: 32,
                    bytesPerRow: raw.width * 4,
                    space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                    provider: provider,
                    decode: nil,
                    shouldInterpolate: true,
                    intent: .defaultIntent
                   ) {
                    let img = UIImage(cgImage: cg)
                    self.cache.setObject(img, forKey: key)
                    result = img
                } else {
                    result = nil
                }
            }
            self.lock.lock()
            let callbacks = self.inFlight.removeValue(forKey: rawKey) ?? []
            self.lock.unlock()
            DispatchQueue.main.async {
                for cb in callbacks { cb(result) }
            }
        }
    }
}

/// Option A · Unified Studio Canvas Timeline (exact parity with Android `EditorTimeline.kt`).
struct TimelineAreaView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project
    @State private var trimMagnifierTime: Double? = nil
    @State private var snapGuideSec: Double? = nil
    @State private var snapAnchorSec: Double? = nil
    @State private var lastSnapSec: Double? = nil
    @State private var scrubBaseSec: Double? = nil
    @State private var pinchBasePps: CGFloat? = nil
    @State private var flingVelSecPerSec: Double = 0
    @State private var lastFlingTick: Double = 0
    @State private var isClipDragging: Bool = false
    @State private var isTrimmingAny: Bool = false
    @State private var autoScrollVelPt: CGFloat = 0
    @State private var actionTrack: Track? = nil
    @State private var actionClip: Clip? = nil
    @State private var renameDraft: String = ""
    private let autoScrollTimer = Timer.publish(every: 1.0 / 60.0, on: .main, in: .common).autoconnect()

    var body: some View {
        let p = store.palette
        let hairline = p.isDark ? Color.white.opacity(0.06) : p.borderDefault
        let totalDur = max(4.0, project.totalDurationSec + 2.0)
        let headerW = TimelineMetrics.headerWidth
        let sortedTracks = TimelineRules.displayOrder(tracks: project.tracks)
        let rowHeightsPt: [CGFloat] = sortedTracks.map { t in
            TimelineMath.trackSpec(for: t, allTracks: project.tracks, trackClips: project.clips.filter { $0.trackId == t.id }).rowHeight
        }
        let pps = store.pixelsPerSecond
        let rulerScale = TimelineMath.rulerScale(pixelsPerSecond: pps, frameRate: project.fps)
        let pxPerFrame = pps / CGFloat(max(1, project.fps))
        let showMinimap = project.totalDurationSec >= 6.0
        let minimapH: CGFloat = showMinimap ? TimelineMetrics.minimapHeight : 0

        GeometryReader { geo in
            let laneW = max(1, geo.size.width - headerW)
            let halfW = laneW / 2
            let contentW = max(320, CGFloat(totalDur) * pps + 72)
            let xOffset = -CGFloat(store.playheadSec) * pps
            let tracksViewportH = max(0, geo.size.height - minimapH - TimelineMetrics.rulerHeight - (showMinimap ? 1.0 : 0.5))

            ZStack(alignment: .topLeading) {
                // Full-height fixed left header rail backdrop + crisp 0.5pt seam
                HStack(spacing: 0) {
                    Rectangle()
                        .fill(p.surfaceCard)
                        .frame(width: headerW)
                    Rectangle()
                        .fill(hairline)
                        .frame(width: 0.5)
                    Spacer(minLength: 0)
                }

                VStack(alignment: .leading, spacing: 0) {
                    // Long-video Overview Minimap / Navigator Bar (tap or drag anywhere to jump instantly)
                    if showMinimap {
                        TimelineOverviewMinimapView(
                            project: project,
                            playheadSec: store.playheadSec,
                            laneWidth: laneW,
                            pps: pps,
                            headerWidth: headerW,
                            palette: p,
                            onJump: { targetSec in
                                flingVelSecPerSec = 0
                                store.isPlaying = false
                                store.playheadSec = max(0, min(project.totalDurationSec, targetSec))
                            }
                        )
                        Rectangle().fill(hairline).frame(width: geo.size.width, height: 0.5)
                    }

                    // Fixed top row: corner cap + Adaptive Canvas Ruler
                    HStack(spacing: 0) {
                        Rectangle()
                            .fill(p.timelineRulerBg)
                            .frame(width: headerW, height: TimelineMetrics.rulerHeight)
                            .overlay(alignment: .trailing) {
                                Rectangle().fill(hairline).frame(width: 0.5)
                            }

                        ZStack(alignment: .bottom) {
                            Canvas { ctx, size in
                                let midX = size.width / 2
                                let visStart = max(0.0, store.playheadSec - Double(midX / max(1, pps)) - rulerScale.majorIntervalSeconds)
                                let visEnd = store.playheadSec + Double(midX / max(1, pps)) + rulerScale.majorIntervalSeconds
                                let startIdx = max(0, Int(floor(visStart / rulerScale.minorIntervalSeconds)))
                                let endIdx = Int(ceil(visEnd / rulerScale.minorIntervalSeconds))
                                let majorCol = p.textMuted.opacity(0.58)
                                let minorCol = p.textMuted.opacity(0.24)
                                let labelCol = p.textMuted.opacity(0.86)

                                for i in startIdx...endIdx {
                                    let sec = Double(i) * rulerScale.minorIntervalSeconds
                                    let x = midX + CGFloat(sec - store.playheadSec) * pps
                                    if x < -80 || x > size.width + 80 { continue }
                                    let ratio = sec / rulerScale.majorIntervalSeconds
                                    let isMajor = abs(ratio - ratio.rounded()) < 0.02
                                    let tickH: CGFloat = isMajor ? 7 : 3.5
                                    var path = Path()
                                    path.move(to: CGPoint(x: x, y: size.height - tickH))
                                    path.addLine(to: CGPoint(x: x, y: size.height))
                                    ctx.stroke(path, with: .color(isMajor ? majorCol : minorCol), lineWidth: 1)

                                    if isMajor {
                                        let lbl = TimelineMath.formatRulerLabel(
                                            seconds: sec,
                                            frameRate: project.fps,
                                            mode: rulerScale.labelMode
                                        )
                                        let text = Text(lbl)
                                            .font(.system(size: 9, weight: .medium, design: .monospaced))
                                            .foregroundColor(labelCol)
                                        ctx.draw(text, at: CGPoint(x: x + 3, y: 4), anchor: .topLeading)
                                    }
                                }
                            }
                            .frame(width: laneW, height: TimelineMetrics.rulerHeight)
                            .background(p.timelineRulerBg)

                            // High-zoom frame-cell indicator (desktop Playhead.tsx parity)
                            if pxPerFrame >= TimelineMetrics.frameCellMinPxPerFrame {
                                Rectangle()
                                    .fill(p.accentPrimary.opacity(0.18))
                                    .overlay(Rectangle().stroke(p.accentPrimary.opacity(0.65), lineWidth: 0.75))
                                    .frame(width: pxPerFrame, height: TimelineMetrics.rulerHeight - 2)
                            }
                        }
                        .frame(width: laneW, height: TimelineMetrics.rulerHeight)
                        .clipped()
                        .contentShape(Rectangle())
                        .gesture(
                            DragGesture(minimumDistance: 3)
                                .onChanged { val in
                                    guard !isClipDragging && !isTrimmingAny else { return }
                                    flingVelSecPerSec = 0
                                    if scrubBaseSec == nil {
                                        store.isPlaying = false
                                        scrubBaseSec = store.playheadSec
                                    }
                                    let base = scrubBaseSec ?? store.playheadSec
                                    let next = base - Double(val.translation.width / max(1, pps))
                                    store.playheadSec = max(0, min(project.totalDurationSec, next))
                                }
                                .onEnded { val in
                                    let estSecPerSec = -Double(val.predictedEndTranslation.width - val.translation.width) / max(1.0, Double(pps)) * 4.5
                                    if abs(estSecPerSec) > 0.35 && !isClipDragging && !isTrimmingAny {
                                        flingVelSecPerSec = max(-180.0, min(180.0, estSecPerSec))
                                        lastFlingTick = CACurrentMediaTime()
                                    }
                                    scrubBaseSec = nil
                                }
                        )
                    }

                    Rectangle().fill(hairline).frame(width: geo.size.width, height: 0.5)

                    // Single shared vertical ScrollView locks every track header pixel-for-pixel to its clip row
                    ScrollView(.vertical, showsIndicators: false) {
                        HStack(alignment: .top, spacing: 0) {
                            VStack(spacing: TimelineMetrics.trackGap) {
                                ForEach(sortedTracks) { track in
                                    let headerClips = project.clips.filter { $0.trackId == track.id }
                                    let spec = TimelineMath.trackSpec(for: track, allTracks: project.tracks, trackClips: headerClips)
                                    VStack(spacing: 1) {
                                        HStack(spacing: 2) {
                                            if let sys = spec.systemIcon {
                                                Image(systemName: sys)
                                                    .font(.system(size: 9, weight: .semibold))
                                                    .foregroundColor(track.locked ? p.warning : p.textMuted.opacity(0.72))
                                            } else {
                                                ClypraIcon(name: spec.icon, size: 10)
                                                    .foregroundColor(track.locked ? p.warning : p.textMuted.opacity(0.72))
                                            }
                                            Text(spec.badge)
                                                .font(ClypraFont.sans(8.5, weight: .bold))
                                                .tracking(0.4)
                                                .foregroundColor(track.isHidden ? p.textMuted.opacity(0.45) : p.textMuted.opacity(0.8))
                                            if track.locked {
                                                Image(systemName: "lock.fill")
                                                    .font(.system(size: 7.5))
                                                    .foregroundColor(p.warning)
                                            } else if track.isHidden {
                                                Image(systemName: "eye.slash.fill")
                                                    .font(.system(size: 7.5))
                                                    .foregroundColor(p.textMuted.opacity(0.6))
                                            }
                                        }
                                        if spec.isAudio || track.type == .video {
                                            Button { store.toggleTrackMute(trackId: track.id) } label: {
                                                ClypraIcon(name: track.muted ? .volumeMute : .volume, size: 12)
                                                    .foregroundColor(track.muted ? p.danger : p.textMuted.opacity(0.7))
                                                    .frame(width: 22, height: 20)
                                            }
                                        }
                                    }
                                    .frame(width: headerW, height: spec.rowHeight)
                                    .background(track.locked ? p.warning.opacity(0.08) : p.surfaceCard)
                                    .contentShape(Rectangle())
                                    .onTapGesture {
                                        actionTrack = track
                                        store.haptic(0)
                                    }
                                }
                            }
                            .padding(.vertical, 8)
                            .frame(minWidth: headerW, maxWidth: headerW, minHeight: tracksViewportH, alignment: .top)
                            .background(p.surfaceCard)
                            .overlay(alignment: .trailing) {
                                Rectangle().fill(hairline).frame(width: 0.5)
                            }
                            .zIndex(2)

                            ZStack(alignment: .leading) {
                                VStack(alignment: .leading, spacing: TimelineMetrics.trackGap) {
                                    ForEach(sortedTracks) { track in
                                        let trackClips = project.clips
                                            .filter { $0.trackId == track.id }
                                            .sorted { $0.startTimeSec < $1.startTimeSec }
                                        let spec = TimelineMath.trackSpec(for: track, allTracks: project.tracks, trackClips: trackClips)
                                        ZStack(alignment: .leading) {
                                            Color.clear.frame(width: contentW, height: spec.rowHeight)
                                            let halfSec = Double(halfW / max(1, pps))
                                            let visStartSec = max(0.0, store.playheadSec - halfSec - 2.0)
                                            let visEndSec = store.playheadSec + halfSec + (store.isPlaying ? 6.0 : 2.5)
                                            // First-class Gap Pills (desktop gapEngine.ts parity)
                                            if !track.locked {
                                                ForEach(TimelineRules.detectGaps(on: track.id, clips: project.clips)) { gap in
                                                    let gapW = CGFloat(gap.durationSec) * pps
                                                    if gapW >= 40 && gap.endTimeSec >= visStartSec && gap.startTimeSec <= visEndSec {
                                                        Button {
                                                            store.closeGap(trackId: gap.trackId, startSec: gap.startTimeSec, durationSec: gap.durationSec)
                                                        } label: {
                                                            Text(gapW >= 74 ? "Close Gap" : "×")
                                                                .font(ClypraFont.sans(8.5, weight: .semibold))
                                                                .foregroundColor(p.textMuted.opacity(0.85))
                                                                .frame(width: max(28, gapW - 4), height: max(20, spec.clipHeight - 8))
                                                                .background(p.surfaceRaised.opacity(0.45))
                                                                .overlay(
                                                                    RoundedRectangle(cornerRadius: 5)
                                                                        .strokeBorder(style: StrokeStyle(lineWidth: 0.75, dash: [3, 3]))
                                                                        .foregroundColor(p.borderDefault.opacity(0.7))
                                                                )
                                                                .clipShape(RoundedRectangle(cornerRadius: 5))
                                                        }
                                                        .buttonStyle(.plain)
                                                        .offset(x: CGFloat(gap.startTimeSec) * pps + 2)
                                                    }
                                                }
                                            }
                                            ForEach(trackClips) { clip in
                                                IOSClipPillView(
                                                    clip: clip,
                                                    sourceTrack: track,
                                                    displayTracks: sortedTracks,
                                                    rowHeightsPt: rowHeightsPt,
                                                    trackType: track.type,
                                                    clipHeight: spec.clipHeight,
                                                    selected: store.selectedClipId == clip.id,
                                                    isLocked: track.locked,
                                                    fps: project.fps,
                                                    isPlaying: store.isPlaying,
                                                    pps: pps,
                                                    laneWidthPt: laneW,
                                                    playheadSec: store.playheadSec,
                                                    viewportStartSec: visStartSec,
                                                    viewportEndSec: visEndSec,
                                                    palette: p,
                                                    onTap: {
                                                        store.selectedClipId = store.selectedClipId == clip.id ? nil : clip.id
                                                        store.isOverlayToolbarOpen = false
                                                        store.haptic(0)
                                                    },
                                                    onDragActiveChange: { active in
                                                        isClipDragging = active
                                                        if !active { autoScrollVelPt = 0 }
                                                        if active {
                                                            store.isPlaying = false
                                                            store.selectedClipId = clip.id
                                                            store.haptic(1)
                                                        }
                                                    },
                                                    onTrimActiveChange: { active in
                                                        isTrimmingAny = active
                                                        if !active { autoScrollVelPt = 0 }
                                                        if active { store.isPlaying = false }
                                                    },
                                                    onAutoScrollVelocity: { vel in autoScrollVelPt = vel },
                                                    onMovePreview: { rawSec in
                                                        let res = TimelineRules.evaluateDragSnap(
                                                            candidateStartSec: rawSec,
                                                            clipDurationSec: clip.durationSec,
                                                            ignoreClipId: clip.id,
                                                            clips: project.clips,
                                                            tracks: project.tracks,
                                                            playheadSec: store.playheadSec,
                                                            sequenceEndSec: project.totalDurationSec,
                                                            pixelsPerSecond: Double(pps),
                                                            snapEnabled: store.scenario.magneticSnapEnabled,
                                                            currentAnchorSec: snapAnchorSec
                                                        )
                                                        snapAnchorSec = res.anchorSec
                                                        snapGuideSec = res.guideTimeSec
                                                        if res.snapped && lastSnapSec != res.guideTimeSec {
                                                            store.haptic(0)
                                                        }
                                                        lastSnapSec = res.guideTimeSec
                                                        return res.startTimeSec
                                                    },
                                                    onMoveCommit: { ns, nt in
                                                        snapGuideSec = nil
                                                        snapAnchorSec = nil
                                                        lastSnapSec = nil
                                                        store.moveClip(clipId: clip.id, newStartSec: ns, targetTrackIndex: nt)
                                                    },
                                                    onTrimLive: { t in trimMagnifierTime = t },
                                                    onTrimCommit: { ns, nd, nt in
                                                        trimMagnifierTime = nil
                                                        store.trimClip(clipId: clip.id, newStartSec: ns, newDurationSec: nd, newTrimStartSec: nt)
                                                    },
                                                    onLockedFeedback: { store.showToast("Track is locked") }
                                                )
                                            }

                                            // Transition cut badges between adjacent video clips
                                            if track.type == .video && trackClips.count > 1 {
                                                ForEach(0..<(trackClips.count - 1), id: \.self) { i in
                                                    let a = trackClips[i]
                                                    let b = trackClips[i + 1]
                                                    let gap = b.startTimeSec - (a.startTimeSec + a.durationSec)
                                                    if gap >= -0.1 && gap <= 0.35 {
                                                        let cutX = CGFloat(a.startTimeSec + a.durationSec) * pps
                                                        let hasTrans = !(a.transitionAfter ?? "").isEmpty
                                                        Button {
                                                            store.selectedClipId = a.id
                                                            store.activeCatalogKind = .transition
                                                            store.activeSheet = .catalog
                                                        } label: {
                                                            ClypraIcon(name: .transitionsTab, size: 11)
                                                                .foregroundColor(hasTrans ? p.accentOnPrimary : p.textPrimary)
                                                                .frame(width: 20, height: 20)
                                                                .background(hasTrans ? p.accentPrimary : p.surfaceFloating)
                                                                .overlay(RoundedRectangle(cornerRadius: 5).stroke(Color.white.opacity(0.55), lineWidth: 0.75))
                                                                .clipShape(RoundedRectangle(cornerRadius: 5))
                                                        }
                                                        .buttonStyle(.plain)
                                                        .offset(x: cutX - 10)
                                                    }
                                                }
                                            }

                                            // Iconic trailing '+' Add Clip tile on primary video track
                                            if track.type == .video {
                                                let endSec = trackClips.map { $0.startTimeSec + $0.durationSec }.max() ?? 0
                                                Button {
                                                    store.pendingImportAsOverlay = false
                                                    store.activeSheet = .mediaPicker
                                                } label: {
                                                    ClypraIcon(name: .launchPlus, size: 16)
                                                        .foregroundColor(p.textPrimary)
                                                        .frame(width: 34, height: 38)
                                                        .background(p.surfaceRaised)
                                                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.white.opacity(0.14), lineWidth: 0.75))
                                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                                }
                                                .offset(x: CGFloat(endSec) * pps + 8)
                                            }
                                        }
                                        .opacity(track.isHidden ? 0.35 : (track.locked ? 0.62 : 1.0))
                                    }
                                }
                                if let sg = snapGuideSec {
                                    Rectangle()
                                        .fill(p.timelineSnapGuide)
                                        .frame(width: 2)
                                        .offset(x: CGFloat(sg) * pps)
                                }
                            }
                            .padding(.vertical, 8)
                            .frame(minWidth: contentW, maxWidth: contentW, minHeight: tracksViewportH, alignment: .topLeading)
                            .offset(x: halfW + xOffset)
                            .frame(width: laneW, alignment: .leading)
                            .coordinateSpace(name: "timelineLane")
                            .clipped()
                            .contentShape(Rectangle())
                            .simultaneousGesture(
                                DragGesture(minimumDistance: 6)
                                    .onChanged { val in
                                        guard !isClipDragging && !isTrimmingAny else { return }
                                        flingVelSecPerSec = 0
                                        if scrubBaseSec == nil {
                                            guard abs(val.translation.width) > abs(val.translation.height) * 1.15 else { return }
                                            store.isPlaying = false
                                            scrubBaseSec = store.playheadSec
                                        }
                                        let base = scrubBaseSec ?? store.playheadSec
                                        let next = base - Double(val.translation.width / max(1, pps))
                                        store.playheadSec = max(0, min(project.totalDurationSec, next))
                                    }
                                    .onEnded { val in
                                        if scrubBaseSec != nil && !isClipDragging && !isTrimmingAny {
                                            let estSecPerSec = -Double(val.predictedEndTranslation.width - val.translation.width) / max(1.0, Double(pps)) * 4.5
                                            if abs(estSecPerSec) > 0.35 {
                                                flingVelSecPerSec = max(-180.0, min(180.0, estSecPerSec))
                                                lastFlingTick = CACurrentMediaTime()
                                            }
                                        }
                                        scrubBaseSec = nil
                                    }
                            )
                            .simultaneousGesture(
                                MagnificationGesture()
                                    .onChanged { val in
                                        flingVelSecPerSec = 0
                                        if pinchBasePps == nil {
                                            pinchBasePps = store.pixelsPerSecond
                                        }
                                        let base = pinchBasePps ?? store.pixelsPerSecond
                                        let dynamicMin = min(CGFloat(24), TimelineMath.fitPps(totalDurationSec: project.totalDurationSec, laneWidth: laneW))
                                        store.pixelsPerSecond = max(dynamicMin, min(TimelineMetrics.maxPps, base * val))
                                    }
                                    .onEnded { _ in
                                        pinchBasePps = nil
                                    }
                            )
                        }
                    }
                }

                // Playhead pinned exactly at center of lane area (headerW + halfW)
                VStack(spacing: 0) {
                    RoundedRectangle(cornerRadius: 3)
                        .fill(p.timelinePlayhead)
                        .frame(width: 10, height: 10)
                        .padding(.top, minimapH + 15)
                    Rectangle()
                        .fill(p.timelinePlayhead)
                        .frame(width: 2)
                }
                .offset(x: headerW + halfW - 5)
                .allowsHitTesting(false)
                .zIndex(3)

                if let tm = trimMagnifierTime {
                    HStack(spacing: 6) {
                        Circle().fill(p.accentPrimary).frame(width: 6, height: 6)
                        Text("TRIM  \(store.formatPreciseTimecode(tm))")
                            .font(ClypraFont.mono(11.5))
                            .foregroundColor(p.textPrimary)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(p.surfaceFloating)
                    .overlay(RoundedRectangle(cornerRadius: 9).stroke(p.accentPrimary, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 9))
                    .frame(maxWidth: .infinity)
                    .padding(.top, 30)
                    .zIndex(4)
                }
            }
            .sheet(item: $actionTrack) { track in
                TrackActionSheetView(store: store, track: track)
                    .presentationDetents([.height(340)])
                    .presentationDragIndicator(.hidden)
                    .presentationCornerRadius(ClypraRadius.sheet)
            }
            .sheet(item: $actionClip) { clip in
                ClipActionSheetView(store: store, clip: clip, renameDraft: $renameDraft)
                    .presentationDetents([.height(480)])
                    .presentationDragIndicator(.hidden)
                    .presentationCornerRadius(ClypraRadius.sheet)
            }
            .onChange(of: store.showClipActions) { _, open in
                if open, let sel = store.selectedClip {
                    renameDraft = sel.name
                    actionClip = sel
                    store.showClipActions = false
                }
            }
            .onReceive(autoScrollTimer) { _ in
                let now = CACurrentMediaTime()
                if (isClipDragging || isTrimmingAny), abs(autoScrollVelPt) > 0.5 {
                    flingVelSecPerSec = 0
                    let dt = 1.0 / 60.0
                    let deltaSec = (Double(autoScrollVelPt) * dt) / max(1.0, Double(pps))
                    let maxSec = max(project.totalDurationSec + 10.0, store.playheadSec + 6.0)
                    store.playheadSec = max(0.0, min(maxSec, store.playheadSec + deltaSec))
                    return
                }
                if store.isPlaying {
                    flingVelSecPerSec = 0
                    return
                }
                if abs(flingVelSecPerSec) > 0.08 {
                    let dt = min(0.05, max(0.001, lastFlingTick > 0 ? (now - lastFlingTick) : (1.0 / 60.0)))
                    lastFlingTick = now
                    let next = store.playheadSec + flingVelSecPerSec * dt
                    let maxDur = max(0.0, project.totalDurationSec)
                    if next <= 0.0 || next >= maxDur {
                        store.playheadSec = max(0.0, min(maxDur, next))
                        flingVelSecPerSec = 0
                    } else {
                        store.playheadSec = next
                        flingVelSecPerSec *= exp(-5.2 * dt)
                    }
                }
            }
        }
    }
}

/// Slim full-duration navigator strip (tap or drag anywhere to jump instantly across long timelines).
private struct TimelineOverviewMinimapView: View {
    let project: Project
    let playheadSec: Double
    let laneWidth: CGFloat
    let pps: CGFloat
    let headerWidth: CGFloat
    let palette: ClypraPalette
    let onJump: (Double) -> Void

    var body: some View {
        let totalDur = max(1.0, project.totalDurationSec)
        let hairline = palette.isDark ? Color.white.opacity(0.06) : palette.borderDefault
        HStack(spacing: 0) {
            HStack(spacing: 2) {
                Image(systemName: "map")
                    .font(.system(size: 8.5, weight: .semibold))
                    .foregroundColor(palette.textMuted.opacity(0.65))
                Text("MAP")
                    .font(ClypraFont.mono(7.5, weight: .bold))
                    .foregroundColor(palette.textMuted.opacity(0.65))
            }
            .frame(width: headerWidth, height: TimelineMetrics.minimapHeight)
            .background(palette.timelineRulerBg)

            Rectangle().fill(hairline).frame(width: 0.5, height: TimelineMetrics.minimapHeight)

            Canvas { ctx, size in
                let w = max(1, size.width)
                let h = size.height
                for clip in project.clips {
                    let x0 = CGFloat(max(0.0, clip.startTimeSec) / totalDur) * w
                    let x1 = CGFloat(min(totalDur, clip.startTimeSec + clip.durationSec) / totalDur) * w
                    let rectW = max(2.0, x1 - x0)
                    let (y, bh, col): (CGFloat, CGFloat, Color) = {
                        switch clip.kind {
                        case .video, .image: return (h * 0.42, 4.0, palette.accentPrimary.opacity(0.75))
                        case .audio: return (h * 0.72, 3.0, palette.success.opacity(0.70))
                        case .text, .caption: return (h * 0.18, 2.5, Color.orange.opacity(0.78))
                        case .filter: return (h * 0.30, 2.5, palette.trackFilterFill.opacity(0.92))
                        }
                    }()
                    let rr = Path(roundedRect: CGRect(x: x0, y: y, width: rectW, height: bh), cornerRadius: 1.2)
                    ctx.fill(rr, with: .color(col))
                }

                // Visible viewport bracket
                let visDur = Double(laneWidth / max(1, pps))
                let vx0 = CGFloat(max(0.0, playheadSec - visDur / 2.0) / totalDur) * w
                let vx1 = CGFloat(min(totalDur, playheadSec + visDur / 2.0) / totalDur) * w
                let vw = max(6.0, vx1 - vx0)
                let vpRect = CGRect(x: max(0, min(w - vw, vx0)), y: 1.5, width: min(w, vw), height: h - 3.0)
                let vpPath = Path(roundedRect: vpRect, cornerRadius: 3.0)
                ctx.fill(vpPath, with: .color(palette.accentPrimary.opacity(0.14)))
                ctx.stroke(vpPath, with: .color(palette.accentPrimary.opacity(0.8)), lineWidth: 1.0)

                // Playhead needle
                let px = CGFloat(max(0.0, min(totalDur, playheadSec)) / totalDur) * w
                let needle = Path(CGRect(x: px - 0.75, y: 0, width: 1.5, height: h))
                ctx.fill(needle, with: .color(palette.timelinePlayhead))
            }
            .frame(width: laneWidth, height: TimelineMetrics.minimapHeight)
            .background(palette.timelineRulerBg.opacity(0.88))
            .contentShape(Rectangle())
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { val in
                        let frac = max(0.0, min(1.0, Double(val.location.x / max(1, laneWidth))))
                        onJump(frac * totalDur)
                    }
            )
        }
        .frame(height: TimelineMetrics.minimapHeight)
    }
}

/// Mobile touch alternative to desktop `TrackContextMenu.tsx` (24pt radius).
private struct TrackActionSheetView: View {
    @ObservedObject var store: PrototypeStore
    let track: Track
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: 10) {
            SheetDragHandlePill(palette: p)
            HStack {
                Text(track.name)
                    .font(ClypraFont.sans(16, weight: .bold))
                    .foregroundColor(p.textPrimary)
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundColor(p.textMuted)
                        .frame(width: 28, height: 28)
                        .background(p.surfaceRaised)
                        .clipShape(Circle())
                }
            }
            .padding(.bottom, 4)

            actionRow(track.locked ? "lock.open" : "lock.fill", track.locked ? "Unlock Track" : "Lock Track", p.textPrimary) {
                store.toggleTrackLock(trackId: track.id); dismiss()
            }
            actionRow(track.muted ? "speaker.wave.2" : "speaker.slash", track.muted ? "Unmute Track" : "Mute Track", p.textPrimary) {
                store.toggleTrackMute(trackId: track.id); dismiss()
            }
            actionRow(track.isHidden ? "eye" : "eye.slash", track.isHidden ? "Show Track" : "Hide Track", p.textPrimary) {
                store.toggleTrackVisibility(trackId: track.id); dismiss()
            }
            actionRow("arrow.right.to.line.compact", "Close Track Gaps", p.textPrimary) {
                store.closeAllGaps(trackId: track.id); dismiss()
            }
            actionRow("trash", "Clear All Clips on Track", p.danger) {
                store.deleteAllClipsOnTrack(trackId: track.id); dismiss()
            }
            Spacer()
        }
        .padding(18)
        .background(p.surfaceCard)
    }

    private func actionRow(_ icon: String, _ label: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.system(size: 14, weight: .semibold)).frame(width: 22)
                Text(label).font(ClypraFont.sans(14, weight: .semibold))
                Spacer()
            }
            .foregroundColor(color)
            .padding(.horizontal, 12)
            .frame(height: 44)
            .background(store.palette.surfaceRaised)
            .clipShape(RoundedRectangle(cornerRadius: 11))
        }
        .buttonStyle(.plain)
    }
}

/// Mobile touch alternative to desktop `ClipContextMenu.tsx` (24pt radius).
private struct ClipActionSheetView: View {
    @ObservedObject var store: PrototypeStore
    let clip: Clip
    @Binding var renameDraft: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let p = store.palette
        let canJoin = store.activeProject.map { TimelineRules.findJoinableNextClip(for: clip, clips: $0.clips) != nil } ?? false
        ScrollView {
            VStack(alignment: .leading, spacing: 9) {
                SheetDragHandlePill(palette: p)
                HStack {
                    Text("Clip Actions")
                        .font(ClypraFont.sans(16, weight: .bold))
                        .foregroundColor(p.textPrimary)
                    Spacer()
                    Button { dismiss() } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundColor(p.textMuted)
                            .frame(width: 28, height: 28)
                            .background(p.surfaceRaised)
                            .clipShape(Circle())
                    }
                }

                HStack(spacing: 8) {
                    TextField("Rename clip", text: $renameDraft)
                        .font(ClypraFont.sans(13.5))
                        .foregroundColor(p.textPrimary)
                        .padding(.horizontal, 12)
                        .frame(height: 40)
                        .background(p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(p.borderDefault, lineWidth: 1))
                    Button("Save") {
                        store.renameClip(clipId: clip.id, newName: renameDraft)
                        dismiss()
                    }
                    .font(ClypraFont.sans(13, weight: .bold))
                    .foregroundColor(p.accentOnPrimary)
                    .padding(.horizontal, 14)
                    .frame(height: 40)
                    .background(p.accentPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                }

                row("scissors", "Split at Playhead", p.textPrimary) { store.selectedClipId = clip.id; store.splitSelectedClip(); dismiss() }
                row("square.split.2x1", "Split All at Playhead", p.textPrimary) { store.splitAllAtPlayhead(); dismiss() }
                row("arrow.left.to.line", "Trim Start to Playhead", p.textPrimary) { store.selectedClipId = clip.id; store.trimStartToPlayhead(); dismiss() }
                row("arrow.right.to.line", "Trim End to Playhead", p.textPrimary) { store.selectedClipId = clip.id; store.trimEndToPlayhead(); dismiss() }
                if canJoin {
                    row("link", "Join Adjacent Clip", p.accentPrimary) { store.joinClipWithNext(clipId: clip.id); dismiss() }
                }
                row("plus.square.on.square", "Duplicate Clip", p.textPrimary) { store.selectedClipId = clip.id; store.duplicateSelectedClip(toOverlay: false); dismiss() }
                row("arrow.right.to.line.compact", "Close All Gaps", p.textPrimary) { store.closeAllGaps(); dismiss() }
                row("delete.left", "Ripple Delete", p.danger) { store.selectedClipId = clip.id; store.rippleDeleteSelectedClip(); dismiss() }
                row("trash", "Delete Clip", p.danger) { store.selectedClipId = clip.id; store.deleteSelectedClip(); dismiss() }
            }
            .padding(18)
        }
        .background(p.surfaceCard)
    }

    private func row(_ icon: String, _ label: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon).font(.system(size: 13.5, weight: .semibold)).frame(width: 22)
                Text(label).font(ClypraFont.sans(13.5, weight: .semibold))
                Spacer()
            }
            .foregroundColor(color)
            .padding(.horizontal, 12)
            .frame(height: 42)
            .background(store.palette.surfaceRaised)
            .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
    }
}

struct IOSClipPillView: View {
    let clip: Clip
    let sourceTrack: Track
    let displayTracks: [Track]
    let rowHeightsPt: [CGFloat]
    let trackType: TrackType
    let clipHeight: CGFloat
    let selected: Bool
    let isLocked: Bool
    let fps: Int
    let isPlaying: Bool
    let pps: CGFloat
    let laneWidthPt: CGFloat
    let playheadSec: Double
    let viewportStartSec: Double
    let viewportEndSec: Double
    let palette: ClypraPalette
    let onTap: () -> Void
    let onDragActiveChange: (Bool) -> Void
    let onTrimActiveChange: (Bool) -> Void
    let onAutoScrollVelocity: (CGFloat) -> Void
    let onMovePreview: (Double) -> Double
    let onMoveCommit: (Double, Int) -> Void
    let onTrimLive: (Double) -> Void
    let onTrimCommit: (Double, Double, Double) -> Void
    let onLockedFeedback: () -> Void

    @State private var dragY: CGFloat = 0
    @State private var isHeldDragging: Bool = false
    @State private var isTrimmingLeft: Bool = false
    @State private var isTrimmingRight: Bool = false
    @State private var liveMoveStartSec: Double? = nil
    @State private var trimLeftDelta: Double = 0
    @State private var trimRightDelta: Double = 0
    @State private var anchorFingerX: CGFloat = 0
    @State private var latestFingerX: CGFloat = 0
    @State private var anchorPlayheadSec: Double = 0
    @State private var anchorClipStartSec: Double = 0
    @State private var anchorClipDurSec: Double = 0
    @State private var anchorClipTrimSec: Double = 0

    private func edgeScrollVelocityPt(_ laneX: CGFloat) -> CGFloat {
        let edge: CGFloat = 44
        guard laneWidthPt > edge * 2 else { return 0 }
        if laneX < edge {
            let t = max(0, min(1, (edge - laneX) / edge))
            return -(36 + 290 * t * t)
        }
        if laneX > laneWidthPt - edge {
            let t = max(0, min(1, (laneX - (laneWidthPt - edge)) / edge))
            return 36 + 290 * t * t
        }
        return 0
    }

    var body: some View {
        let fill: Color = {
            switch trackType {
            case .video: return palette.trackVideoFill
            case .overlay: return palette.trackOverlayFill
            case .audio: return palette.trackAudioFill
            case .text: return palette.trackTextFill
            case .caption: return palette.trackCaptionFill
            case .filter: return palette.trackFilterFill
            }
        }()
        let borderCol: Color = selected ? .white : (clip.isMissing ? palette.danger : fill.blended(with: .white, fraction: 0.25))
        let h = clipHeight
        let w = max(30, CGFloat((liveMoveStartSec != nil ? clip.durationSec : (clip.durationSec - trimLeftDelta + trimRightDelta))) * pps)
        let x = max(0, CGFloat((liveMoveStartSec ?? (clip.startTimeSec + trimLeftDelta))) * pps)
        let shape = RoundedRectangle(cornerRadius: TimelineMetrics.clipCornerRadius)

        ZStack {
            LinearGradient(
                colors: [fill.blended(with: .white, fraction: 0.08), fill.blended(with: .black, fraction: 0.16)],
                startPoint: .top,
                endPoint: .bottom
            )

            // True viewport-culled filmstrip tiles (never stalls inside offset containers!)
            if trackType == .video || trackType == .overlay {
                let tileW: CGFloat = 46
                let count = max(1, Int(ceil(w / tileW)))
                let isImageClip: Bool = clip.kind == .image
                let hasLocalPath: Bool = clip.mediaAssetId?.hasPrefix("/") == true
                let realPath: String? = ((clip.kind == .video || isImageClip) && hasLocalPath) ? clip.mediaAssetId : nil
                let effStart: Double = clip.startTimeSec + trimLeftDelta
                let effDur: Double = max(0.3, clip.durationSec - trimLeftDelta + trimRightDelta)
                let ppsD: Double = Double(pps)
                let tileWD: Double = Double(tileW)
                let rawFirst: Int = Int(floor(((viewportStartSec - effStart) * ppsD) / tileWD))
                let rawLast: Int = Int(ceil(((viewportEndSec - effStart) * ppsD) / tileWD))
                let firstIdx: Int = max(0, min(count - 1, rawFirst))
                let lastIdx: Int = max(0, min(count - 1, rawLast))
                let maxSample: Double? = clip.mediaDurationSec > 0.05 ? (clip.mediaDurationSec - 0.05) : nil
                let showStrip: Bool = (effStart + effDur >= viewportStartSec) && (effStart <= viewportEndSec)
                ZStack(alignment: .leading) {
                    if showStrip {
                        ForEach(firstIdx...lastIdx, id: \.self) { i in
                            let rawSample: Double = clip.trimStartSec + (effDur * (Double(i) + 0.5) / Double(count))
                            let clampedSample: Double = maxSample.map { min(max(0.0, rawSample), $0) } ?? max(0.0, rawSample)
                            let bucketMs: Int = isImageClip ? -1 : Int((clampedSample * 2.0).rounded()) * 500
                            FilmstripTileView(path: realPath, isImage: isImageClip, bucketMs: bucketMs, isPlaying: isPlaying, allowDecode: pps >= TimelineMetrics.lowZoomFilmstripMinPps)
                                .frame(width: tileW, height: h)
                                .clipped()
                                .overlay(alignment: .trailing) {
                                    if i < count - 1 {
                                        Rectangle().fill(Color.black.opacity(0.28)).frame(width: 0.75)
                                    }
                                }
                                .offset(x: CGFloat(i) * tileW)
                        }
                    }
                }
                .frame(width: w, height: h, alignment: .leading)
                .clipped()
            } else if trackType == .audio {
                // Absolute-time culled waveform bars matching Android `EditorTimeline.kt` (no 48-bar cap on long clips!)
                let barPitch: CGFloat = 6.0
                let effStart = clip.startTimeSec + trimLeftDelta
                let effDur = max(0.3, clip.durationSec - trimLeftDelta + trimRightDelta)
                let totalBars = max(1, Int(ceil((Double(effDur) * Double(pps)) / Double(barPitch))))
                let firstBar = max(0, min(totalBars - 1, Int(floor(((viewportStartSec - effStart) * Double(pps)) / Double(barPitch)))))
                let lastBar = max(0, min(totalBars - 1, Int(ceil(((viewportEndSec - effStart) * Double(pps)) / Double(barPitch)))))
                let pattern: [CGFloat] = [0.32, 0.72, 0.54, 0.92, 0.44, 0.80, 0.60, 0.36]
                let idHash = abs(clip.id.hashValue)
                ZStack(alignment: .leading) {
                    if effStart + effDur >= viewportStartSec && effStart <= viewportEndSec {
                        ForEach(firstBar...lastBar, id: \.self) { i in
                            let frac = pattern[(idHash &+ i * 3) % pattern.count]
                            Capsule()
                                .fill(Color.white.opacity(0.42))
                                .frame(width: 2, height: max(4, (h - 10) * frac * 0.76))
                                .offset(x: CGFloat(i) * barPitch + 2)
                        }
                    }
                }
                .frame(width: w, height: h, alignment: .leading)
                .clipped()
            }

            // Subtle top scrim for crisp label & micro-badge legibility
            VStack {
                LinearGradient(colors: [Color.black.opacity(0.52), .clear], startPoint: .top, endPoint: .bottom)
                    .frame(height: 20)
                Spacer()
            }

            // Sticky inline clip label + micro-badges pinned cleanly inside the visible leading edge
            let effStartForLbl = clip.startTimeSec + trimLeftDelta
            let visibleLeftSec = max(0.0, playheadSec - Double((laneWidthPt * 0.5) / max(1, pps)))
            let stickyOffset = max(0, min(max(0, w - 72), CGFloat(visibleLeftSec - effStartForLbl) * pps))
            let leadPad: CGFloat = (selected && !isLocked && stickyOffset < 1.0) ? 15 : 6
            let trailPad: CGFloat = (selected && !isLocked) ? 15 : 6
            VStack {
                HStack(spacing: 3) {
                    Text(clip.name)
                        .font(ClypraFont.sans(9, weight: .semibold))
                        .foregroundColor(.white.opacity(0.95))
                        .lineLimit(1)
                    if w >= 78 && clip.kind == .filter {
                        Text("\(Int((clip.effectiveFilterIntensity * 100).rounded()))%")
                            .font(ClypraFont.sans(7.5, weight: .bold))
                            .foregroundColor(.white)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .background(Color.black.opacity(0.32))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                            .lineLimit(1)
                    } else if w >= 78 && clip.filterPreset != "None" && !clip.filterPreset.isEmpty {
                        Text(clip.filterPreset)
                            .font(ClypraFont.sans(7.5, weight: .bold))
                            .foregroundColor(.white)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .background(palette.success.opacity(0.78))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                            .lineLimit(1)
                    }
                    if w >= 64 && abs(clip.speed - 1.0) > 0.05 {
                        Text(String(format: "%.1f×", clip.speed))
                            .font(ClypraFont.sans(7.5, weight: .bold))
                            .foregroundColor(.white)
                            .padding(.horizontal, 4)
                            .padding(.vertical, 1)
                            .background(Color.black.opacity(0.58))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                    }
                    if clip.volume <= 0.01 && (trackType == .video || trackType == .audio) {
                        ClypraIcon(name: .volumeMute, size: 8)
                            .foregroundColor(.white)
                            .padding(2)
                            .background(palette.danger.opacity(0.78))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, leadPad + stickyOffset)
                .padding(.trailing, trailPad)
                .padding(.top, 3)
                Spacer()
            }

            // Keyframe diamonds
            ForEach(Array(clip.keyframes.enumerated()), id: \.offset) { _, kf in
                Image(systemName: "diamond.fill")
                    .font(.system(size: 7))
                    .foregroundColor(palette.accentSoft)
                    .offset(x: -w / 2 + CGFloat(kf.timeOffsetSec) * pps + 6)
            }

            // Ergonomic rounded pill trim handles with wide 30pt invisible thumb hit targets
            if selected && !isLocked {
                let speed = Double(max(0.1, clip.speed))
                let minDur = TimelineRules.minClipDuration(fps: fps)
                HStack {
                    ZStack(alignment: .leading) {
                        Color.clear
                        ZStack {
                            UnevenRoundedRectangle(
                                topLeadingRadius: TimelineMetrics.clipCornerRadius,
                                bottomLeadingRadius: TimelineMetrics.clipCornerRadius
                            )
                            .fill(Color.white)
                            .frame(width: TimelineMetrics.trimHandleVisualWidth)
                            Capsule().fill(Color(hex: 0x0B0E12).opacity(0.5)).frame(width: 2, height: 14)
                        }
                    }
                    .frame(width: TimelineMetrics.trimHandleHitWidth)
                    .contentShape(Rectangle())
                    .highPriorityGesture(
                        DragGesture(minimumDistance: 0, coordinateSpace: .named("timelineLane"))
                            .onChanged { val in
                                if !isTrimmingLeft {
                                    isTrimmingLeft = true
                                    anchorFingerX = val.startLocation.x
                                    anchorPlayheadSec = playheadSec
                                    anchorClipStartSec = clip.startTimeSec
                                    anchorClipDurSec = clip.durationSec
                                    anchorClipTrimSec = clip.trimStartSec
                                    onTrimActiveChange(true)
                                }
                                latestFingerX = val.location.x
                                onAutoScrollVelocity(edgeScrollVelocityPt(val.location.x))
                                let totalDelta = Double((val.location.x - anchorFingerX) / max(1, pps)) + (playheadSec - anchorPlayheadSec)
                                let maxExtendLeft = anchorClipTrimSec / speed
                                trimLeftDelta = max(-maxExtendLeft, min(anchorClipDurSec - minDur, totalDelta))
                                onTrimLive(max(0, anchorClipStartSec + trimLeftDelta))
                            }
                            .onEnded { _ in
                                let applied = trimLeftDelta
                                trimLeftDelta = 0
                                isTrimmingLeft = false
                                onAutoScrollVelocity(0)
                                onTrimActiveChange(false)
                                onTrimCommit(
                                    max(0, anchorClipStartSec + applied),
                                    max(minDur, anchorClipDurSec - applied),
                                    max(0, anchorClipTrimSec + applied * speed)
                                )
                            }
                    )
                    Spacer()
                    ZStack(alignment: .trailing) {
                        Color.clear
                        ZStack {
                            UnevenRoundedRectangle(
                                bottomTrailingRadius: TimelineMetrics.clipCornerRadius,
                                topTrailingRadius: TimelineMetrics.clipCornerRadius
                            )
                            .fill(Color.white)
                            .frame(width: TimelineMetrics.trimHandleVisualWidth)
                            Capsule().fill(Color(hex: 0x0B0E12).opacity(0.5)).frame(width: 2, height: 14)
                        }
                    }
                    .frame(width: TimelineMetrics.trimHandleHitWidth)
                    .contentShape(Rectangle())
                    .highPriorityGesture(
                        DragGesture(minimumDistance: 0, coordinateSpace: .named("timelineLane"))
                            .onChanged { val in
                                if !isTrimmingRight {
                                    isTrimmingRight = true
                                    anchorFingerX = val.startLocation.x
                                    anchorPlayheadSec = playheadSec
                                    anchorClipStartSec = clip.startTimeSec
                                    anchorClipDurSec = clip.durationSec
                                    anchorClipTrimSec = clip.trimStartSec
                                    onTrimActiveChange(true)
                                }
                                latestFingerX = val.location.x
                                onAutoScrollVelocity(edgeScrollVelocityPt(val.location.x))
                                let totalDelta = Double((val.location.x - anchorFingerX) / max(1, pps)) + (playheadSec - anchorPlayheadSec)
                                let clamped = TimelineRules.clampTrim(
                                    clip: clip.copying(startTimeSec: anchorClipStartSec, durationSec: anchorClipDurSec, trimStartSec: anchorClipTrimSec),
                                    newStartSec: anchorClipStartSec,
                                    newDurationSec: anchorClipDurSec + totalDelta,
                                    newTrimStartSec: anchorClipTrimSec,
                                    fps: fps
                                )
                                trimRightDelta = clamped.duration - anchorClipDurSec
                                onTrimLive(max(minDur, anchorClipStartSec + clamped.duration))
                            }
                            .onEnded { _ in
                                let d = trimRightDelta
                                trimRightDelta = 0
                                isTrimmingRight = false
                                onAutoScrollVelocity(0)
                                onTrimActiveChange(false)
                                onTrimCommit(anchorClipStartSec, max(minDur, anchorClipDurSec + d), anchorClipTrimSec)
                            }
                    )
                }
            }
        }
        .frame(width: w, height: h)
        .clipShape(shape)
        .overlay(shape.stroke(borderCol.opacity(selected ? 1.0 : 0.75), lineWidth: selected ? 2 : 0.75))
        .scaleEffect(isHeldDragging ? 1.04 : 1.0)
        .opacity(isHeldDragging ? 0.94 : 1.0)
        .zIndex((isHeldDragging || isTrimmingLeft || isTrimmingRight) ? 10 : (selected ? 2 : 0))
        .onChange(of: playheadSec) { _, nextPh in
            guard isHeldDragging || isTrimmingLeft || isTrimmingRight else { return }
            let scrollSec = nextPh - anchorPlayheadSec
            guard abs(scrollSec) > 0.0005 else { return }
            let totalDelta = Double((latestFingerX - anchorFingerX) / max(1, pps)) + scrollSec
            let speed = Double(max(0.1, clip.speed))
            let minDur = TimelineRules.minClipDuration(fps: fps)
            if isHeldDragging {
                let raw = max(0, anchorClipStartSec + totalDelta)
                liveMoveStartSec = onMovePreview(raw)
            } else if isTrimmingLeft {
                let maxExtendLeft = anchorClipTrimSec / speed
                trimLeftDelta = max(-maxExtendLeft, min(anchorClipDurSec - minDur, totalDelta))
                onTrimLive(max(0, anchorClipStartSec + trimLeftDelta))
            } else if isTrimmingRight {
                let clamped = TimelineRules.clampTrim(
                    clip: clip.copying(startTimeSec: anchorClipStartSec, durationSec: anchorClipDurSec, trimStartSec: anchorClipTrimSec),
                    newStartSec: anchorClipStartSec,
                    newDurationSec: anchorClipDurSec + totalDelta,
                    newTrimStartSec: anchorClipTrimSec,
                    fps: fps
                )
                trimRightDelta = clamped.duration - anchorClipDurSec
                onTrimLive(max(minDur, anchorClipStartSec + clamped.duration))
            }
        }
        .onTapGesture(perform: onTap)
        .gesture(
            LongPressGesture(minimumDuration: 0.22)
                .sequenced(before: DragGesture(coordinateSpace: .named("timelineLane")))
                .onChanged { value in
                    switch value {
                    case .second(true, let drag):
                        if isLocked {
                            onLockedFeedback()
                            return
                        }
                        if isTrimmingLeft || isTrimmingRight { return }
                        if !isHeldDragging {
                            isHeldDragging = true
                            anchorFingerX = drag?.startLocation.x ?? latestFingerX
                            anchorPlayheadSec = playheadSec
                            anchorClipStartSec = clip.startTimeSec
                            anchorClipDurSec = clip.durationSec
                            anchorClipTrimSec = clip.trimStartSec
                            liveMoveStartSec = clip.startTimeSec
                            onDragActiveChange(true)
                        }
                        if let drag {
                            latestFingerX = drag.location.x
                            dragY = drag.translation.height
                            onAutoScrollVelocity(edgeScrollVelocityPt(drag.location.x))
                            let totalDelta = Double((drag.location.x - anchorFingerX) / max(1, pps)) + (playheadSec - anchorPlayheadSec)
                            let rawStart = max(0, anchorClipStartSec + totalDelta)
                            liveMoveStartSec = onMovePreview(rawStart)
                        }
                    default:
                        break
                    }
                }
                .onEnded { value in
                    guard !isLocked else { return }
                    let wasDragging = isHeldDragging
                    isHeldDragging = false
                    onAutoScrollVelocity(0)
                    onDragActiveChange(false)
                    if wasDragging, case .second(true, let drag?) = value {
                        let totalDelta = Double((drag.location.x - anchorFingerX) / max(1, pps)) + (playheadSec - anchorPlayheadSec)
                        let rawStart = max(0, anchorClipStartSec + totalDelta)
                        let ns = onMovePreview(rawStart)
                        let newTrackIdx = TimelineRules.resolveDropTrackIndex(
                            sourceTrack: sourceTrack,
                            clipKind: clip.kind,
                            dragOffsetYPt: drag.translation.height,
                            displayTracks: displayTracks,
                            rowHeightsPt: rowHeightsPt,
                            trackGapPt: TimelineMetrics.trackGap
                        )
                        liveMoveStartSec = nil; dragY = 0
                        onMoveCommit(ns, newTrackIdx)
                    } else {
                        liveMoveStartSec = nil; dragY = 0
                        let _ = onMovePreview(clip.startTimeSec)
                    }
                }
        )
        .offset(x: x, y: dragY)
    }
}

@MainActor
private enum FilmstripOpenGate {
    private static var firstSeen: [String: Double] = [:]
    static func remainingDelaySec(for path: String) -> Double {
        let now = CFAbsoluteTimeGetCurrent()
        let t0 = firstSeen[path] ?? {
            firstSeen[path] = now
            return now
        }()
        return max(0, 0.32 - (now - t0))
    }
}

private struct FilmstripTileView: View {
    let path: String?
    let isImage: Bool
    let bucketMs: Int
    let isPlaying: Bool
    var allowDecode: Bool = true
    @State private var image: UIImage? = nil

    var body: some View {
        let cachedImg: UIImage? = path.flatMap {
            isImage ? StudioThumbnailLoader.cachedLocal(path: $0, maxDim: 160) : RustFilmstripCache.shared.cached(path: $0, bucketMs: bucketMs)
        }
        ZStack {
            Color.clear
            if let img = image ?? cachedImg {
                Image(uiImage: img)
                    .resizable()
                    .scaledToFill()
            }
        }
        .task(id: "\(path ?? "")#\(isImage ? -1 : bucketMs)") {
            guard let path else { return }
            if isImage {
                if let hit = StudioThumbnailLoader.cachedLocal(path: path, maxDim: 160) {
                    self.image = hit
                    return
                }
                guard !isPlaying else { return }
                Task.detached(priority: .utility) {
                    let loaded = StudioThumbnailLoader.loadDownsampledLocalImage(path: path, maxDim: 160)
                    await MainActor.run { if let loaded { self.image = loaded } }
                }
                return
            }
            if let hit = RustFilmstripCache.shared.cached(path: path, bucketMs: bucketMs) {
                self.image = hit
                return
            }
            // Skip queueing new FFmpeg thumbnail decodes when zoomed way out on long timelines.
            if !allowDecode { return }
            // Yield initial CPU/decoder bandwidth so preview frame 0 renders first on cold open.
            let remaining = FilmstripOpenGate.remainingDelaySec(for: path)
            if remaining > 0 {
                try? await Task.sleep(nanoseconds: UInt64(remaining * 1_000_000_000))
                guard !Task.isCancelled else { return }
            }
            // Stream live even during playback (proxy-backed + background QoS paced).
            // Retry briefly if the bounded queue is full so scrolling tiles never stay blank.
            for _ in 0..<8 {
                if Task.isCancelled { return }
                let loaded: UIImage? = await withCheckedContinuation { cont in
                    RustFilmstripCache.shared.load(path: path, bucketMs: bucketMs, isPlaying: isPlaying) { img in
                        cont.resume(returning: img)
                    }
                }
                if let loaded {
                    self.image = loaded
                    return
                }
                try? await Task.sleep(nanoseconds: 95_000_000)
            }
        }
    }
}
