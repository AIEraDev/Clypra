import SwiftUI

struct TimelineAreaView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project
    @State private var trimMagnifierTime: Double? = nil
    @State private var snapGuideSec: Double? = nil

    var body: some View {
        let p = store.palette
        ZStack(alignment: .top) {
            VStack(spacing: 0) {
                // Ruler
                HStack {
                    Text("\(store.formatTimecode(store.playheadSec)) / \(store.formatTimecode(project.totalDurationSec))")
                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                        .foregroundColor(p.textPrimary)
                        .padding(.horizontal, ClypraSpacing.sm)
                    Spacer()
                }
                .frame(height: 26)
                .background(p.timelineRulerBg)

                // Multi-track lanes with compact Track Headers (Mute / Lock)
                HStack(spacing: 0) {
                    VStack(spacing: 6) {
                        ForEach(project.tracks.sorted { $0.index < $1.index }) { track in
                            HStack(spacing: 2) {
                                Button { store.toggleTrackMute(trackId: track.id) } label: {
                                    Image(systemName: track.muted ? "speaker.slash.fill" : "speaker.wave.2")
                                        .font(.system(size: 10))
                                        .foregroundColor(track.muted ? p.danger : p.textMuted)
                                        .frame(width: 22, height: 22)
                                }
                                Button { store.toggleTrackLock(trackId: track.id) } label: {
                                    Image(systemName: track.locked ? "lock.fill" : "lock.open")
                                        .font(.system(size: 10))
                                        .foregroundColor(track.locked ? p.warning : p.textMuted)
                                        .frame(width: 22, height: 22)
                                }
                            }
                            .frame(width: 48, height: track.type == .video ? 46 : 34)
                            .background(p.surfaceCard)
                        }
                    }
                    .padding(.vertical, ClypraSpacing.sm)

                    ScrollView([.horizontal, .vertical], showsIndicators: false) {
                        ZStack(alignment: .leading) {
                            VStack(alignment: .leading, spacing: 6) {
                                ForEach(project.tracks.sorted { $0.index < $1.index }) { track in
                                    ZStack(alignment: .leading) {
                                        Color.clear.frame(width: max(320, CGFloat(project.totalDurationSec + 4) * store.pixelsPerSecond), height: track.type == .video ? 46 : 34)
                                        ForEach(project.clips.filter { $0.trackId == track.id }) { clip in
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
                        .padding(.vertical, ClypraSpacing.sm)
                    }
                    .gesture(
                        MagnificationGesture().onChanged { val in
                            store.pixelsPerSecond = max(24, min(260, store.pixelsPerSecond * val))
                        }
                    )
                }
            }

            Rectangle()
                .fill(p.timelinePlayhead)
                .frame(width: 2)
                .padding(.top, 22)

            if let tm = trimMagnifierTime {
                Text("TRIM  \(store.formatPreciseTimecode(tm))")
                    .font(.system(size: 12, weight: .bold, design: .monospaced))
                    .foregroundColor(p.textPrimary)
                    .padding(.horizontal, 12).padding(.vertical, 6)
                    .background(p.surfaceFloating)
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(p.accentPrimary, lineWidth: 1))
                    .cornerRadius(8)
                    .padding(.top, 28)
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
        let h: CGFloat = trackType == .video ? 42 : 30
        let w = max(28, CGFloat(clip.durationSec - trimLeftDelta + trimRightDelta) * pps)
        let x = max(0, CGFloat(clip.startTimeSec + trimLeftDelta) * pps)

        ZStack {
            Rectangle()
                .fill(fill)
                .overlay(Rectangle().stroke(selected ? Color.white : (clip.isMissing ? palette.danger : fill.opacity(0.8)), lineWidth: selected ? 2 : 1))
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
                                let rowDelta = Int((drag.translation.height / 40.0).rounded())
                                dragX = 0; dragY = 0
                                onMoveCommit(ns, max(0, trackIndex + rowDelta))
                            } else {
                                dragX = 0; dragY = 0
                                onMovePreview(nil)
                            }
                        }
                )

            if selected {
                HStack {
                    Rectangle().fill(Color.white).frame(width: 10)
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
                    Rectangle().fill(Color.white).frame(width: 10)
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
        .offset(x: x + dragX, y: dragY)
    }
}
