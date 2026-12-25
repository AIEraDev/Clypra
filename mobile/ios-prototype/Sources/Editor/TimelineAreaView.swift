import SwiftUI

struct TimelineAreaView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project
    @State private var trimMagnifierTime: Double? = nil
    @State private var snapGuideSec: Double? = nil

    var body: some View {
        let p = store.palette
        let hairline = p.isDark ? Color.white.opacity(0.06) : p.borderDefault
        let totalDur = max(4.0, project.totalDurationSec + 2.0)

        ZStack(alignment: .top) {
            VStack(spacing: 0) {
                // Flagship Ruler Row with tick marks & tabular timestamps
                VStack(spacing: 0) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 0) {
                            ForEach(0...(Int(totalDur) + 1), id: \.self) { s in
                                VStack(alignment: .leading, spacing: 0) {
                                    Spacer()
                                    if s % 2 == 0 {
                                        Text(store.formatTimecode(Double(s)))
                                            .font(ClypraFont.mono(9))
                                            .foregroundColor(p.textMuted.opacity(0.85))
                                            .padding(.bottom, 2)
                                    }
                                    HStack {
                                        Rectangle()
                                            .fill(p.textMuted.opacity(0.55))
                                            .frame(width: 1, height: s % 2 == 0 ? 6 : 4)
                                        Spacer()
                                        Rectangle()
                                            .fill(p.textMuted.opacity(0.25))
                                            .frame(width: 1, height: 3)
                                        Spacer()
                                    }
                                }
                                .frame(width: store.pixelsPerSecond, height: 26, alignment: .bottomLeading)
                            }
                        }
                        .padding(.horizontal, 120)
                    }
                    .frame(height: 26)
                    Rectangle().fill(hairline).frame(height: 0.5)
                }
                .background(p.timelineRulerBg)

                // Multi-track lanes with compact Track Headers (micro label + Mute)
                HStack(spacing: 0) {
                    VStack(spacing: 7) {
                        ForEach(project.tracks.sorted { $0.index < $1.index }) { track in
                            let label: String = {
                                switch track.type {
                                case .video: return "V\(track.index + 1)"
                                case .overlay: return "OV"
                                case .audio: return "A1"
                                case .text: return "TX"
                                case .caption: return "CC"
                                }
                            }()
                            VStack(spacing: 1) {
                                Text(label)
                                    .font(ClypraFont.sans(8.5, weight: .bold))
                                    .tracking(0.5)
                                    .foregroundColor(p.textMuted.opacity(0.72))
                                Button { store.toggleTrackMute(trackId: track.id) } label: {
                                    ClypraIcon(name: track.muted ? .volumeMute : .volume, size: 12)
                                        .foregroundColor(track.muted ? p.danger : p.textMuted)
                                        .frame(width: 22, height: 20)
                                }
                            }
                            .frame(width: 50, height: track.type == .video ? 50 : 38)
                            .background(p.surfaceCard)
                        }
                    }
                    .padding(.vertical, 8)
                    .background(p.surfaceCard)

                    ScrollView([.horizontal, .vertical], showsIndicators: false) {
                        ZStack(alignment: .leading) {
                            VStack(alignment: .leading, spacing: 7) {
                                ForEach(project.tracks.sorted { $0.index < $1.index }) { track in
                                    let trackClips = project.clips.filter { $0.trackId == track.id }
                                    let rowH: CGFloat = track.type == .video ? 50 : 38
                                    ZStack(alignment: .leading) {
                                        Color.clear.frame(width: max(320, CGFloat(totalDur) * store.pixelsPerSecond + 64), height: rowH)
                                        ForEach(trackClips) { clip in
                                            IOSClipPillView(
                                                clip: clip,
                                                trackType: track.type,
                                                trackIndex: track.index,
                                                selected: store.selectedClipId == clip.id,
                                                pps: store.pixelsPerSecond,
                                                palette: p,
                                                onTap: {
                                                    store.selectedClipId = store.selectedClipId == clip.id ? nil : clip.id
                                                    store.isOverlayToolbarOpen = false
                                                    store.haptic(0)
                                                },
                                                onMovePreview: { sec in snapGuideSec = sec },
                                                onMoveCommit: { ns, nt in
                                                    snapGuideSec = nil
                                                    store.moveClip(clipId: clip.id, newStartSec: ns, targetTrackIndex: nt)
                                                },
                                                onTrimLive: { t in trimMagnifierTime = t },
                                                onTrimCommit: { ns, nd, nt in
                                                    trimMagnifierTime = nil
                                                    store.trimClip(clipId: clip.id, newStartSec: ns, newDurationSec: nd, newTrimStartSec: nt)
                                                }
                                            )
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
                                                    .frame(width: 34, height: 36)
                                                    .background(p.surfaceRaised)
                                                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.white.opacity(0.14), lineWidth: 0.75))
                                                    .clipShape(RoundedRectangle(cornerRadius: 8))
                                            }
                                            .offset(x: CGFloat(endSec) * store.pixelsPerSecond + 8)
                                        }
                                    }
                                }
                            }
                            if let sg = snapGuideSec {
                                Rectangle()
                                    .fill(p.timelineSnapGuide)
                                    .frame(width: 2)
                                    .offset(x: CGFloat(sg) * store.pixelsPerSecond)
                            }
                        }
                        .padding(.horizontal, 120)
                        .padding(.vertical, 8)
                    }
                    .gesture(
                        MagnificationGesture().onChanged { val in
                            store.pixelsPerSecond = max(24, min(260, store.pixelsPerSecond * val))
                        }
                    )
                }
            }

            // Center-pinned Studio Playhead with crisp cap handle
            VStack(spacing: 0) {
                RoundedRectangle(cornerRadius: 3)
                    .fill(p.timelinePlayhead)
                    .frame(width: 10, height: 10)
                    .padding(.top, 15)
                Rectangle()
                    .fill(p.timelinePlayhead)
                    .frame(width: 2)
            }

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
                .padding(.top, 30)
            }
        }
    }
}

struct IOSClipPillView: View {
    let clip: Clip
    let trackType: TrackType
    let trackIndex: Int
    let selected: Bool
    let pps: CGFloat
    let palette: ClypraPalette
    let onTap: () -> Void
    let onMovePreview: (Double?) -> Void
    let onMoveCommit: (Double, Int) -> Void
    let onTrimLive: (Double) -> Void
    let onTrimCommit: (Double, Double, Double) -> Void

    @State private var dragX: CGFloat = 0
    @State private var dragY: CGFloat = 0
    @State private var trimLeftDelta: Double = 0
    @State private var trimRightDelta: Double = 0

    var body: some View {
        let fill: Color = {
            switch trackType {
            case .video: return palette.trackVideoFill
            case .overlay: return palette.trackOverlayFill
            case .audio: return palette.trackAudioFill
            case .text: return palette.trackTextFill
            case .caption: return palette.trackCaptionFill
            }
        }()
        let borderCol: Color = selected ? .white : (clip.isMissing ? palette.danger : fill.blended(with: .white, fraction: 0.25))
        let h: CGFloat = trackType == .video ? 46 : 34
        let w = max(30, CGFloat(clip.durationSec - trimLeftDelta + trimRightDelta) * pps)
        let x = max(0, CGFloat(clip.startTimeSec + trimLeftDelta) * pps)
        let shape = RoundedRectangle(cornerRadius: 7)

        ZStack {
            LinearGradient(
                colors: [fill.blended(with: .white, fraction: 0.08), fill.blended(with: .black, fraction: 0.16)],
                startPoint: .top,
                endPoint: .bottom
            )

            // Filmstrip separators or Audio waveform bars
            if trackType == .video || trackType == .overlay {
                let count = max(1, min(14, Int(w / 34)))
                HStack(spacing: 0) {
                    ForEach(0..<count, id: \.self) { i in
                        Color.clear.frame(maxWidth: .infinity)
                        if i < count - 1 {
                            Rectangle().fill(Color.black.opacity(0.28)).frame(width: 0.75)
                        }
                    }
                }
            } else if trackType == .audio {
                let barCount = max(4, min(32, Int(w / 6)))
                let pattern: [CGFloat] = [0.32, 0.72, 0.54, 0.92, 0.44, 0.80, 0.60, 0.36]
                HStack(spacing: 0) {
                    ForEach(0..<barCount, id: \.self) { i in
                        Capsule()
                            .fill(Color.white.opacity(0.36))
                            .frame(width: 2, height: (h - 12) * pattern[(i * 3) % pattern.count])
                        if i < barCount - 1 { Spacer(minLength: 1) }
                    }
                }
                .padding(.horizontal, 4)
            }

            // Top accent rim
            VStack {
                Rectangle().fill(borderCol.opacity(0.7)).frame(height: 2)
                Spacer()
            }

            // Inline clip label
            HStack {
                Text(clip.name)
                    .font(ClypraFont.sans(9.5, weight: .semibold))
                    .foregroundColor(.white.opacity(0.94))
                    .lineLimit(1)
                    .padding(.horizontal, selected ? 16 : 6)
                Spacer()
            }

            // Keyframe diamonds
            ForEach(Array(clip.keyframes.enumerated()), id: \.offset) { _, kf in
                Image(systemName: "diamond.fill")
                    .font(.system(size: 7))
                    .foregroundColor(palette.accentSoft)
                    .offset(x: -w / 2 + CGFloat(kf.timeOffsetSec) * pps + 6)
            }

            // Ergonomic rounded pill trim handles when selected
            if selected {
                HStack {
                    ZStack {
                        UnevenRoundedRectangle(topLeadingRadius: 7, bottomLeadingRadius: 7)
                            .fill(Color.white)
                            .frame(width: 12)
                        Capsule().fill(Color(hex: 0x0B0E12).opacity(0.5)).frame(width: 2, height: 14)
                    }
                    .gesture(
                        DragGesture().onChanged { val in
                            let d = Double(val.translation.width / pps)
                            trimLeftDelta = max(-clip.trimStartSec, min(clip.durationSec - 0.3, d))
                            onTrimLive(max(0, clip.startTimeSec + trimLeftDelta))
                        }.onEnded { _ in
                            let applied = trimLeftDelta
                            trimLeftDelta = 0
                            onTrimCommit(max(0, clip.startTimeSec + applied), max(0.3, clip.durationSec - applied), max(0, clip.trimStartSec + applied))
                        }
                    )
                    Spacer()
                    ZStack {
                        UnevenRoundedRectangle(bottomTrailingRadius: 7, topTrailingRadius: 7)
                            .fill(Color.white)
                            .frame(width: 12)
                        Capsule().fill(Color(hex: 0x0B0E12).opacity(0.5)).frame(width: 2, height: 14)
                    }
                    .gesture(
                        DragGesture().onChanged { val in
                            let d = Double(val.translation.width / pps)
                            trimRightDelta = max(-(clip.durationSec - 0.3), d)
                            onTrimLive(max(0.3, clip.startTimeSec + clip.durationSec + trimRightDelta))
                        }.onEnded { _ in
                            let d = trimRightDelta
                            trimRightDelta = 0
                            onTrimCommit(clip.startTimeSec, max(0.3, clip.durationSec + d), clip.trimStartSec)
                        }
                    )
                }
            }
        }
        .frame(width: w, height: h)
        .clipShape(shape)
        .overlay(shape.stroke(borderCol.opacity(selected ? 1.0 : 0.75), lineWidth: selected ? 2 : 0.75))
        .onTapGesture(perform: onTap)
        .gesture(
            LongPressGesture(minimumDuration: 0.22)
                .sequenced(before: DragGesture())
                .onChanged { value in
                    if case .second(true, let drag?) = value {
                        dragX = drag.translation.width
                        dragY = drag.translation.height
                        onMovePreview(max(0, clip.startTimeSec + Double(dragX / pps)))
                    }
                }
                .onEnded { value in
                    if case .second(true, let drag?) = value {
                        let ns = max(0, clip.startTimeSec + Double(drag.translation.width / pps))
                        let rowDelta = Int((drag.translation.height / 44.0).rounded())
                        dragX = 0; dragY = 0
                        onMoveCommit(ns, max(0, trackIndex + rowDelta))
                    } else {
                        dragX = 0; dragY = 0
                        onMovePreview(nil)
                    }
                }
        )
        .offset(x: x + dragX, y: dragY)
    }
}
