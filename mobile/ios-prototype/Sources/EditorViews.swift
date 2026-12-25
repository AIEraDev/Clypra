import SwiftUI

struct EditorView: View {
    @ObservedObject var store: PrototypeStore
    @Environment(\.horizontalSizeClass) private var hSizeClass

    var body: some View {
        let p = store.palette
        guard let proj = store.activeProject else { return AnyView(EmptyView()) }
        return AnyView(
            ZStack {
                VStack(spacing: 0) {
                    // 1. Top Bar
                    HStack(spacing: ClypraSpacing.sm) {
                        Button { store.closeEditor() } label: {
                            Image(systemName: "xmark")
                                .foregroundColor(p.textPrimary)
                                .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                        }
                        .accessibilityLabel("Close project")

                        Text("Saved").font(.caption2).foregroundColor(p.textMuted)
                        Spacer()

                        Button { store.activeSheet = .sendToDesktop } label: {
                            Image(systemName: "laptopcomputer.and.iphone")
                                .foregroundColor(p.textPrimary)
                                .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                        }
                        .accessibilityLabel("Send to Desktop")

                        Button {
                            store.pendingImportAsOverlay = false
                            store.activeSheet = .mediaPicker
                        } label: {
                            Image(systemName: "plus")
                                .foregroundColor(p.textPrimary)
                                .frame(width: 34, height: 34)
                                .background(p.surfaceRaised)
                                .overlay(RoundedRectangle(cornerRadius: 6).stroke(p.borderDefault, lineWidth: 1))
                                .cornerRadius(6)
                        }
                        .accessibilityLabel("Import media")

                        Button { store.activeSheet = .exportSettings } label: {
                            Text("Export")
                                .font(.subheadline.bold())
                                .foregroundColor(p.accentOnPrimary)
                                .padding(.horizontal, 14)
                                .frame(height: 34)
                                .background(proj.clips.isEmpty ? p.surfaceRaised : p.accentPrimary)
                                .cornerRadius(ClypraRadius.sm)
                        }
                        .disabled(proj.clips.isEmpty)
                    }
                    .padding(.horizontal, ClypraSpacing.sm)
                    .frame(height: 48)
                    .background(p.bgCanvas)

                    // 2. Preview Canvas (adaptive split inspector on iPad / regular width)
                    if !store.isFullscreen && hSizeClass == .regular {
                        HStack(spacing: 0) {
                            ZStack {
                                p.bgPreview
                                PreviewCanvasView(store: store, project: proj)
                            }
                            .frame(maxWidth: .infinity, maxHeight: 340)
                            VStack(alignment: .leading, spacing: ClypraSpacing.sm) {
                                let sel = store.selectedClip
                                Text(sel?.name ?? proj.name).font(.headline).foregroundColor(p.textPrimary).lineLimit(1)
                                Text(sel != nil ? "Kind: \(sel!.kind.rawValue) · Speed: \(String(format: "%.1fx", sel!.speed))" : "\(proj.aspectRatio) · \(proj.tracks.count) tracks · \(proj.clips.count) clips")
                                    .font(.caption).foregroundColor(p.textMuted)
                                if let rev = sel?.catalogRevisionId {
                                    Text("Pinned: \(rev)").font(.caption2).foregroundColor(p.accentPrimary)
                                }
                                Spacer()
                            }
                            .padding(ClypraSpacing.lg)
                            .frame(width: 260, height: 340)
                            .background(p.surfaceCard)
                        }
                    } else {
                        ZStack {
                            p.bgPreview
                            PreviewCanvasView(store: store, project: proj)
                        }
                        .frame(maxWidth: .infinity, maxHeight: store.isFullscreen ? .infinity : 300)
                    }

                    if !store.isFullscreen {
                        // 3. Transport Row
                        HStack {
                            Button { store.isFullscreen.toggle() } label: {
                                Image(systemName: "arrow.up.left.and.arrow.down.right")
                                    .foregroundColor(p.textPrimary)
                                    .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                            }
                            .accessibilityLabel("Fullscreen preview")

                            Spacer()

                            Button {
                                if !store.isPlaying && store.playheadSec >= proj.totalDurationSec - 0.05 {
                                    store.playheadSec = 0
                                }
                                store.isPlaying.toggle()
                                store.haptic(0)
                            } label: {
                                Image(systemName: store.isPlaying ? "pause.fill" : "play.fill")
                                    .foregroundColor(proj.clips.isEmpty ? p.textMuted : p.textPrimary)
                                    .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                            }
                            .disabled(proj.clips.isEmpty)
                            .accessibilityLabel(store.isPlaying ? "Pause" : "Play")

                            Spacer()

                            HStack(spacing: 0) {
                                Image(systemName: "arrow.uturn.backward")
                                    .foregroundColor(store.canUndo ? p.textPrimary : p.textMuted)
                                    .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                                    .onTapGesture { store.undo() }
                                    .onLongPressGesture { store.activeSheet = .history }

                                Image(systemName: "arrow.uturn.forward")
                                    .foregroundColor(store.canRedo ? p.textPrimary : p.textMuted)
                                    .frame(width: ClypraSpacing.touchMin, height: ClypraSpacing.touchMin)
                                    .onTapGesture { store.redo() }
                                    .onLongPressGesture { store.activeSheet = .history }
                            }
                        }
                        .padding(.horizontal, ClypraSpacing.sm)
                        .frame(height: 44)
                        .background(p.bgCanvas)

                        // 4. Multi-Track Timeline
                        TimelineAreaView(store: store, project: proj)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(p.timelineBg)

                        Divider().background(p.borderDefault)

                        // 5. Contextual Bottom Toolbar
                        ContextualToolbarView(store: store)
                            .frame(height: 62)
                            .background(p.bgCanvas)
                    }
                }

                if store.exportStage != .idle {
                    ExportOverlayView(store: store)
                }
            }
            .sheet(item: $store.activeSheet) { sheet in
                switch sheet {
                case .mediaPicker: MediaPickerSheetView(store: store)
                case .text: TextSheetView(store: store)
                case .captions: CaptionsSheetView(store: store)
                case .audio: AudioSheetView(store: store)
                case .filtersEffects: FiltersEffectsSheetView(store: store)
                case .transform: TransformBlendSheetView(store: store)
                case .catalog: CatalogBrowserSheetView(store: store)
                case .history: HistorySheetView(store: store)
                case .exportSettings: ExportSettingsSheetView(store: store)
                case .sendToDesktop: SendToDesktopSheetView(store: store)
                }
            }
        )
    }
}

struct PreviewCanvasView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project

    var body: some View {
        let p = store.palette
        let ratio: CGFloat = project.aspectRatio == "16:9" ? 16.0/9.0 : (project.aspectRatio == "1:1" ? 1.0 : 9.0/16.0)
        let active = store.activeClipsAt(store.playheadSec)
        let base = active.first { $0.kind == .video || $0.kind == .image }
        let overlays = active.filter { ($0.kind == .video || $0.kind == .image) && $0.id != base?.id }
        let texts = active.filter { $0.kind == .text }
        let captions = active.filter { $0.kind == .caption }

        ZStack {
            Color(hex: base?.colorSeedHex ?? 0x10151C)
            if project.clips.isEmpty {
                VStack(spacing: 4) {
                    Text("Empty Timeline").font(.subheadline.bold()).foregroundColor(.white)
                    Text("Tap + to add videos or photos").font(.caption).foregroundColor(p.textMuted)
                }
            } else if let b = base {
                VStack(spacing: 2) {
                    Text(b.isMissing ? "MISSING MEDIA" : b.name)
                        .font(.caption.bold())
                        .foregroundColor(b.isMissing ? p.danger : .white)
                        .lineLimit(1)
                    Text("\(b.aspectLabel) · \(String(format: "%.1fx", b.speed))")
                        .font(.caption2).foregroundColor(.white.opacity(0.8))
                }
            }

            ForEach(overlays) { ov in
                let isSel = store.selectedClipId == ov.id
                Color(hex: ov.colorSeedHex)
                    .frame(width: CGFloat(140 * ov.scale), height: CGFloat(100 * ov.scale))
                    .opacity(Double(ov.opacity))
                    .scaleEffect(x: ov.flipX ? -1 : 1, y: ov.flipY ? -1 : 1)
                    .rotationEffect(.degrees(Double(ov.rotationDeg)))
                    .overlay(Text("PIP").font(.caption2.bold()).foregroundColor(.white))
                    .overlay(Rectangle().stroke(isSel ? p.accentPrimary : p.trackOverlayBorder, lineWidth: isSel ? 2 : 1))
                    .offset(x: CGFloat(ov.offsetX * 160), y: CGFloat(ov.offsetY * 220))
                    .onTapGesture { store.selectedClipId = ov.id }
                    .gesture(
                        DragGesture().onEnded { val in
                            store.selectedClipId = ov.id
                            let nx = ov.offsetX + Float(val.translation.width / 160.0)
                            let ny = ov.offsetY + Float(val.translation.height / 220.0)
                            store.updateSelectedTransform(
                                offsetX: abs(nx) < 0.04 ? 0 : nx,
                                offsetY: abs(ny) < 0.04 ? 0 : ny,
                                label: "Move Overlay"
                            )
                        }
                    )
            }

            if let t = texts.first {
                VStack {
                    Text(t.textContent).font(.caption.bold()).foregroundColor(.white)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(Color.black.opacity(0.6)).cornerRadius(4)
                        .padding(.top, 12)
                    Spacer()
                }
            }

            if let cap = captions.first {
                VStack {
                    Spacer()
                    Text(cap.textContent).font(.caption2.bold()).foregroundColor(.yellow)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(Color.black.opacity(0.75)).cornerRadius(4)
                        .padding(.bottom, 10)
                }
            }
        }
        .aspectRatio(ratio, contentMode: .fit)
        .padding(8)
    }
}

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

struct ContextualToolbarView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        let p = store.palette
        if let clip = store.selectedClip {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: ClypraSpacing.sm) {
                    toolItem("chevron.left", "Back", p.textPrimary) { store.selectedClipId = nil }
                    toolItem("scissors", "Split", p.textPrimary) { store.splitSelectedClip() }
                    toolItem("speedometer", String(format: "%.1fx", clip.speed), p.textPrimary) { store.cycleSelectedSpeed() }
                    toolItem(clip.volume == 0 ? "speaker.slash" : "speaker.wave.2", clip.volume == 0 ? "Unmute" : "Mute", p.textPrimary) { store.toggleSelectedMute() }
                    toolItem("diamond", "Keyframe", p.accentPrimary) { store.toggleKeyframeAtPlayhead() }
                    toolItem("slider.horizontal.3", "Transform", p.textPrimary) { store.activeSheet = .transform }
                    toolItem("plus.square.on.square", "Duplicate", p.textPrimary) { store.duplicateSelectedClip(toOverlay: false) }
                    toolItem("square.on.square", "Stack", p.textPrimary) { store.duplicateSelectedClip(toOverlay: true) }
                    toolItem("trash", "Delete", p.danger) { store.deleteSelectedClip() }
                }.padding(.horizontal, ClypraSpacing.sm)
            }
        } else if store.isOverlayToolbarOpen {
            HStack {
                Button { store.isOverlayToolbarOpen = false } label: {
                    Image(systemName: "chevron.left").foregroundColor(p.textPrimary)
                        .frame(width: 38, height: 44).background(p.surfaceRaised).cornerRadius(ClypraRadius.sm)
                }
                Spacer()
                toolItem("plus.square", "Add overlay", p.textPrimary) {
                    store.pendingImportAsOverlay = true
                    store.activeSheet = .mediaPicker
                }
                Spacer()
            }.padding(.horizontal, ClypraSpacing.md)
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: ClypraSpacing.sm) {
                    toolItem("scissors", "Edit", p.textPrimary) { store.selectedClipId = store.activeProject?.clips.first?.id }
                    toolItem("music.note", "Audio", p.textPrimary) { store.activeSheet = .audio }
                    toolItem("textformat", "Text", p.textPrimary) { store.activeSheet = .text }
                    toolItem("captions.bubble", "Captions", p.textPrimary) { store.activeSheet = .captions }
                    toolItem("square.on.square", "Overlay", p.textPrimary) { store.isOverlayToolbarOpen = true }
                    toolItem("camera.filters", "Filters", p.textPrimary) { store.activeCatalogKind = .filter; store.activeSheet = .catalog }
                    toolItem("sparkles", "Effects", p.textPrimary) { store.activeCatalogKind = .videoEffect; store.activeSheet = .catalog }
                    toolItem("arrow.left.arrow.right", "Transitions", p.textPrimary) { store.activeCatalogKind = .transition; store.activeSheet = .catalog }
                    toolItem("face.smiling", "Stickers", p.textPrimary) { store.activeCatalogKind = .sticker; store.activeSheet = .catalog }
                    toolItem("text.badge.plus", "Templates", p.textPrimary) { store.activeCatalogKind = .textTemplate; store.activeSheet = .catalog }
                }.padding(.horizontal, ClypraSpacing.sm)
            }
        }
    }

    private func toolItem(_ icon: String, _ label: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 3) {
                Image(systemName: icon).font(.system(size: 18))
                Text(label).font(.caption2.bold())
            }
            .foregroundColor(color)
            .frame(minWidth: 56, minHeight: 48)
        }
    }
}

struct MediaPickerSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var selectedIds: [String] = []

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: ClypraSpacing.md) {
            Text(store.pendingImportAsOverlay ? "Add Overlay Media" : "Import Media").font(.headline).foregroundColor(p.textPrimary)
            if !store.scenario.permissionsGranted {
                VStack(spacing: ClypraSpacing.sm) {
                    Text("Photo Library Access Denied").font(.subheadline.bold()).foregroundColor(p.warning)
                    Button("Allow Access") { store.scenario.permissionsGranted = true }.buttonStyle(.borderedProminent)
                }.frame(maxWidth: .infinity).padding()
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                        ForEach(DummyFixtures.mediaLibrary) { asset in
                            let sel = selectedIds.contains(asset.id)
                            ZStack(alignment: .bottomLeading) {
                                Color(hex: asset.colorSeedHex).frame(height: 76).cornerRadius(8)
                                Text(asset.name).font(.caption2).foregroundColor(.white).lineLimit(2).padding(6)
                            }
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(sel ? p.accentPrimary : Color.clear, lineWidth: 2))
                            .onTapGesture {
                                if sel { selectedIds.removeAll { $0 == asset.id } } else { selectedIds.append(asset.id) }
                            }
                        }
                    }
                }
                Button("Add \(selectedIds.count) Item(s)") {
                    let chosen = DummyFixtures.mediaLibrary.filter { selectedIds.contains($0.id) }
                    store.importMediaAssets(chosen, asOverlay: store.pendingImportAsOverlay)
                }
                .disabled(selectedIds.isEmpty)
                .frame(maxWidth: .infinity, minHeight: 48)
                .buttonStyle(.borderedProminent).tint(p.accentPrimary)
            }
        }
        .padding(ClypraSpacing.lg)
        .presentationDetents([.medium, .large])
    }
}

struct TextSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var text = ""
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Add Text").font(.headline)
            TextField("Enter title text", text: $text).textFieldStyle(.roundedBorder)
            Button("Add to Timeline") { store.addTextOrCaption(text, style: "Bold Title", isCaption: false) }
                .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent)
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}

struct CaptionsSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var text = ""
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Captions").font(.headline)
            if !store.scenario.isOnline {
                Text("Offline — Auto Captions unavailable. Use manual captions below.").font(.caption).foregroundColor(store.palette.warning)
            } else {
                Button("Generate Auto Captions") { store.addTextOrCaption("Auto-transcribed subtitle", style: "Caption Box", isCaption: true) }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent)
            }
            TextField("Manual caption…", text: $text).textFieldStyle(.roundedBorder)
            Button("Add Manual Caption") { store.addTextOrCaption(text, style: "Caption Box", isCaption: true) }
                .disabled(text.trimmingCharacters(in: .whitespaces).isEmpty)
                .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.bordered)
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}

struct AudioSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var voSeconds: Double = 0
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Audio & Voice-Over").font(.headline)
            ForEach(DummyFixtures.mediaLibrary.filter { $0.kind == .audio }) { track in
                HStack {
                    Text(track.name).font(.subheadline)
                    Spacer()
                    Button("Add") { store.importMediaAssets([track], asOverlay: false) }.buttonStyle(.bordered)
                }
            }
            if !store.scenario.permissionsGranted {
                Text("Microphone denied — enable in Settings or Debug Menu.").font(.caption).foregroundColor(store.palette.warning)
                Button("Allow Microphone") { store.scenario.permissionsGranted = true }.buttonStyle(.borderedProminent)
            } else {
                Button(store.isRecordingVoiceOver ? "Stop Voice-Over (\(store.formatTimecode(voSeconds)))" : "Record Voice-Over") {
                    if store.isRecordingVoiceOver {
                        store.isRecordingVoiceOver = false
                        store.addVoiceOverClip(durationSec: voSeconds)
                        voSeconds = 0
                        store.activeSheet = nil
                    } else {
                        voSeconds = 0
                        store.isRecordingVoiceOver = true
                    }
                }
                .frame(maxWidth: .infinity, minHeight: 48)
                .buttonStyle(.borderedProminent)
                .tint(store.isRecordingVoiceOver ? store.palette.danger : store.palette.accentPrimary)
            }
            Spacer()
        }
        .padding(ClypraSpacing.lg)
        .presentationDetents([.medium])
        .task(id: store.isRecordingVoiceOver) {
            while store.isRecordingVoiceOver {
                try? await Task.sleep(nanoseconds: 200_000_000)
                voSeconds += 0.2
            }
        }
    }
}

struct FiltersEffectsSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Filters & Effects").font(.headline)
            Text("Tap any preset to preview non-destructively.").font(.caption).foregroundColor(store.palette.textMuted)
            Button("Done") { store.activeSheet = nil }.buttonStyle(.borderedProminent)
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}

struct CatalogBrowserSheetView: View {
    @ObservedObject var store: PrototypeStore
    let quickKinds: [(CatalogKind, String)] = [
        (.filter, "Filters"), (.videoEffect, "FX"), (.transition, "Trans"),
        (.sticker, "Stick"), (.textTemplate, "Tmpl"), (.captionStyle, "Cap")
    ]

    var body: some View {
        let p = store.palette
        let result = store.fetchCatalog(store.activeCatalogKind)
        VStack(alignment: .leading, spacing: ClypraSpacing.md) {
            HStack {
                Text(store.activeCatalogKind.rawValue).font(.headline).foregroundColor(p.textPrimary)
                Spacer()
                Text(result.isFromOfflineCache ? "Offline Cache" : "Live Catalog")
                    .font(.caption2.bold())
                    .foregroundColor(result.isFromOfflineCache ? p.warning : p.success)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: ClypraSpacing.xs) {
                    ForEach(quickKinds, id: \.0) { kind, lbl in
                        Button(lbl) { store.activeCatalogKind = kind }
                            .buttonStyle(.bordered)
                            .tint(store.activeCatalogKind == kind ? p.accentPrimary : p.textMuted)
                    }
                }
            }
            if result.isFromOfflineCache, let msg = result.message {
                Text(msg).font(.caption).foregroundColor(p.warning)
            }
            ScrollView {
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                    ForEach(result.items) { item in
                        Button {
                            store.applyCatalogItem(item)
                            store.activeSheet = nil
                        } label: {
                            ZStack(alignment: .bottomLeading) {
                                Color(hex: item.colorSeedHex).frame(height: 68).cornerRadius(8)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.isBuiltIn ? "Built-in" : (store.catalogRepo.isCached(item.id) ? "Cached · \(item.revisionId)" : "Cloud · \(item.revisionId)"))
                                        .font(.caption2).foregroundColor(.white.opacity(0.85))
                                    Text(item.title).font(.caption.bold()).foregroundColor(.white).lineLimit(1)
                                }.padding(8)
                            }
                        }
                    }
                }
            }
        }
        .padding(ClypraSpacing.lg)
        .presentationDetents([.medium, .large])
    }
}

struct TransformBlendSheetView: View {
    @ObservedObject var store: PrototypeStore
    let blendModes = ["Normal", "Multiply", "Screen", "Overlay"]

    var body: some View {
        let p = store.palette
        if let target = store.selectedClip {
            VStack(alignment: .leading, spacing: ClypraSpacing.md) {
                HStack {
                    Text("Transform & Blend").font(.headline).foregroundColor(p.textPrimary)
                    Spacer()
                    Button("Reset") { store.resetSelectedTransform() }
                }
                Text("Drag overlays directly on the preview above.").font(.caption).foregroundColor(p.textMuted)
                HStack(spacing: ClypraSpacing.xs) {
                    Button("Fit") { store.updateSelectedTransform(fitMode: "Fit", label: "Fit") }.buttonStyle(.bordered)
                    Button("Fill") { store.updateSelectedTransform(fitMode: "Fill", label: "Fill") }.buttonStyle(.bordered)
                    Button("Flip H") { store.updateSelectedTransform(flipX: !target.flipX, label: "Flip H") }.buttonStyle(.bordered)
                    Button("Flip V") { store.updateSelectedTransform(flipY: !target.flipY, label: "Flip V") }.buttonStyle(.bordered)
                }
                Text("Opacity: \(Int(target.opacity * 100))%").font(.caption).foregroundColor(p.textMuted)
                Slider(value: Binding(
                    get: { Double(target.opacity) },
                    set: { store.updateSelectedTransform(opacity: Float($0), label: "Opacity") }
                ), in: 0...1)
                HStack(spacing: ClypraSpacing.xs) {
                    ForEach(blendModes, id: \.self) { m in
                        Button(m) { store.updateSelectedTransform(blendMode: m, label: "Blend \(m)") }
                            .buttonStyle(.bordered)
                            .tint(target.blendMode == m ? p.accentPrimary : p.textMuted)
                    }
                }
                Spacer()
            }
            .padding(ClypraSpacing.lg)
            .presentationDetents([.medium])
        } else {
            EmptyView()
        }
    }
}

struct HistorySheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        List(store.history) { cmd in
            HStack {
                Text(cmd.label)
                Spacer()
                Text(cmd.timestampLabel).font(.caption).foregroundColor(store.palette.textMuted)
            }
        }.presentationDetents([.medium])
    }
}

struct ExportSettingsSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Export Settings").font(.headline)
            if store.scenario.lowBattery {
                Text("Low battery (11%) — 1080p recommended.").font(.caption).foregroundColor(store.palette.warning)
            }
            Text("Estimated size: ~\(store.exportConfig.estimatedSizeMb) MB").font(.caption).foregroundColor(store.palette.textMuted)
            Button("Start Export") {
                store.activeSheet = nil
                store.exportProgress = 0
                store.exportStage = .running
            }
            .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent)
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}

struct ExportOverlayView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        let p = store.palette
        ZStack {
            p.bgCanvas.opacity(0.96).ignoresSafeArea()
            VStack(spacing: ClypraSpacing.md) {
                switch store.exportStage {
                case .running:
                    ProgressView(value: store.exportProgress).frame(width: 200)
                    Text("\(Int(store.exportProgress * 100))%").font(.title2.bold()).foregroundColor(p.textPrimary)
                    Text("Live Activity active — safe to switch apps.").font(.caption).foregroundColor(p.textMuted)
                    Button("Cancel") { store.exportStage = .idle }.buttonStyle(.bordered)
                case .complete:
                    Image(systemName: "checkmark.circle.fill").font(.largeTitle).foregroundColor(p.success)
                    Text("Export Complete").font(.title2.bold()).foregroundColor(p.textPrimary)
                    Button("Done") { store.exportStage = .idle }.buttonStyle(.borderedProminent)
                case .failed:
                    Image(systemName: "exclamationmark.circle.fill").font(.largeTitle).foregroundColor(p.danger)
                    Text("Export Failed").font(.title2.bold()).foregroundColor(p.textPrimary)
                    Text(store.exportFailureReason).font(.caption).foregroundColor(p.textMuted)
                    Button("Retry at 1080p") {
                        store.scenario.exportShouldFail = false
                        store.exportProgress = 0
                        store.exportStage = .running
                    }.buttonStyle(.borderedProminent)
                case .idle:
                    EmptyView()
                }
            }
        }
        .task(id: store.exportStage) {
            if store.exportStage == .running {
                while store.exportProgress < 1.0 && store.exportStage == .running {
                    try? await Task.sleep(nanoseconds: 90_000_000)
                    store.exportProgress = min(1.0, store.exportProgress + 0.05)
                    if store.scenario.exportShouldFail && store.exportProgress >= 0.5 {
                        store.exportFailureReason = "Simulated encoder/storage error at 50%."
                        store.exportStage = .failed
                        return
                    }
                }
                if store.exportStage == .running { store.exportStage = .complete }
            }
        }
    }
}

struct SendToDesktopSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        VStack(spacing: ClypraSpacing.md) {
            Text("Send to Clypra Desktop (LocalSend v2)").font(.headline)
            if !store.scenario.isOnline {
                Text("Offline — connect phone and desktop to the same Wi-Fi.").font(.caption).foregroundColor(store.palette.warning)
            } else {
                Text("Clypra Desktop — MacBook Pro (192.168.1.42:53317)").font(.subheadline)
                Button("Send Project") { store.showToast("Sent project to Clypra Desktop"); store.activeSheet = nil }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent)
            }
            Spacer()
        }.padding(ClypraSpacing.lg).presentationDetents([.medium])
    }
}
