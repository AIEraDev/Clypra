import SwiftUI

struct EditorView: View {
    @ObservedObject var store: PrototypeStore
    var fallbackProject: Project? = nil
    @ObservedObject private var proxyMgr = ProxyManager.shared
    @Environment(\.horizontalSizeClass) private var hSizeClass
    @State private var edgeSwipeOffset: CGFloat = 0
    @State private var isEdgeSwiping: Bool = false

    var body: some View {
        let p = store.palette
        let glassBg = p.isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.055)
        guard let proj = store.activeProject ?? fallbackProject else { return AnyView(EmptyView()) }
        return AnyView(
            ZStack {
                VStack(spacing: 0) {
                    // 1. Flagship Studio Top Bar (official ClypraIcons)
                    HStack(spacing: 5) {
                        Button {
                            guard !store.isRecordingVoiceOver && store.exportStage != .running else {
                                store.showToast(store.isRecordingVoiceOver ? "Stop recording before closing" : "Wait for export to finish")
                                return
                            }
                            store.closeEditor()
                        } label: {
                            ClypraIcon(name: .close, size: 15)
                                .foregroundColor(p.textPrimary)
                                .frame(width: 32, height: 32)
                                .background(glassBg)
                                .clipShape(Circle())
                        }
                        .accessibilityLabel("Close project")

                        Button { store.cycleProjectAspectRatio() } label: {
                            HStack(spacing: 4) {
                                Circle().fill(Color(hex: 0x22C55E)).frame(width: 5, height: 5)
                                Text("\(proj.aspectRatio) · \(store.defaultFps)fps")
                                    .font(ClypraFont.sans(10, weight: .medium))
                                    .foregroundColor(p.textMuted)
                                    .lineLimit(1)
                                    .fixedSize(horizontal: true, vertical: false)
                            }
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(p.surfaceRaised)
                            .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("\(proj.aspectRatio), \(store.defaultFps) frames per second, saved")

                        Button {
                            let next = !store.proxyEditingEnabled
                            store.proxyEditingEnabled = next
                            store.haptic(0)
                            store.showToast(next ? "Proxy Editing ON — optimizing heavy clips" : "Proxy Editing OFF — full original decode")
                        } label: {
                            let pct = ProxyManager.shared.activeProgress.values.first
                            let lbl: String = {
                                if let pct, store.proxyEditingEnabled { return "PRX \(pct)%" }
                                if store.proxyEditingEnabled && ProxyManager.shared.isProxyActiveForProject(proj) { return "PROXY" }
                                if store.proxyEditingEnabled { return "PRX ON" }
                                return "ORIG"
                            }()
                            Text(lbl)
                                .font(ClypraFont.sans(9.5, weight: .bold))
                                .foregroundColor(store.proxyEditingEnabled ? p.accentPrimary : p.textMuted)
                                .lineLimit(1)
                                .fixedSize(horizontal: true, vertical: false)
                                .padding(.horizontal, 7).padding(.vertical, 4)
                                .background(store.proxyEditingEnabled ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)

                        Spacer(minLength: 2)

                        Button { store.activeSheet = .sendToDesktop } label: {
                            ClypraIcon(name: .launchPhoneTransfer, size: 16)
                                .foregroundColor(p.textPrimary)
                                .frame(width: 32, height: 32)
                                .background(glassBg)
                                .clipShape(Circle())
                        }
                        .accessibilityLabel("Send to Desktop")

                        Button {
                            store.pendingImportAsOverlay = false
                            store.activeSheet = .mediaPicker
                        } label: {
                            ClypraIcon(name: .launchPlus, size: 16)
                                .foregroundColor(p.textPrimary)
                                .frame(width: 32, height: 32)
                                .background(p.surfaceRaised)
                                .clipShape(RoundedRectangle(cornerRadius: 9))
                        }
                        .accessibilityLabel("Import media")

                        Button {
                            store.isPlaying = false
                            store.exportStage = .idle
                            store.isExportPresented = true
                        } label: {
                            HStack(spacing: 4) {
                                ClypraIcon(name: .export, size: 13)
                                Text("Export")
                                    .font(ClypraFont.sans(12, weight: .bold))
                                    .lineLimit(1)
                                    .fixedSize(horizontal: true, vertical: false)
                            }
                            .foregroundColor(proj.clips.isEmpty ? p.textMuted : p.accentOnPrimary)
                            .padding(.horizontal, 10)
                            .frame(height: 32)
                            .background(proj.clips.isEmpty ? p.surfaceRaised : p.accentPrimary)
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                        }
                        .disabled(proj.clips.isEmpty)
                    }
                    .padding(.horizontal, 8)
                    .frame(height: 50)
                    .background(p.bgCanvas)
                    .zIndex(1)

                    // 2. Preview Canvas (adaptive split inspector on iPad / regular width)
                    if !store.isFullscreen && hSizeClass == .regular {
                        HStack(spacing: 0) {
                            ZStack {
                                p.bgPreview
                                PreviewCanvasView(store: store, project: proj)
                            }
                            .frame(maxWidth: .infinity, maxHeight: 340)
                            .clipped()
                            VStack(alignment: .leading, spacing: ClypraSpacing.sm) {
                                let sel = store.selectedClip
                                Text(sel?.name ?? proj.name).font(ClypraFont.sans(15, weight: .bold)).foregroundColor(p.textPrimary).lineLimit(1)
                                Text(sel != nil ? "Kind: \(sel!.kind.rawValue) · Speed: \(String(format: "%.1fx", sel!.speed))" : "\(proj.aspectRatio) · \(proj.tracks.count) tracks · \(proj.clips.count) clips")
                                    .font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                                if let rev = sel?.catalogRevisionId {
                                    Text("Pinned: \(rev)").font(ClypraFont.sans(11, weight: .medium)).foregroundColor(p.accentPrimary)
                                }
                                Spacer()
                            }
                            .padding(ClypraSpacing.lg)
                            .frame(width: 260, height: 340)
                            .background(p.surfaceCard)
                        }
                        .frame(height: 340)
                        .background(p.bgPreview)
                        .clipped()
                    } else {
                        ZStack {
                            p.bgPreview
                            PreviewCanvasView(store: store, project: proj)
                        }
                        .frame(maxWidth: .infinity, maxHeight: store.isFullscreen ? .infinity : 300)
                    }

                    if !store.isFullscreen {
                        // 3. Elevated Transport Row (official ClypraIcons + tabular timecode)
                        HStack(spacing: 6) {
                            Button { store.isFullscreen.toggle() } label: {
                                ClypraIcon(name: store.isFullscreen ? .exitFullscreen : .fullscreen, size: 18)
                                    .foregroundColor(p.textPrimary)
                                    .frame(width: 36, height: 36)
                            }
                            .accessibilityLabel("Fullscreen preview")

                            Text("\(store.formatTimecode(store.playheadSec)) / \(store.formatTimecode(proj.totalDurationSec))")
                                .font(ClypraFont.mono(11))
                                .foregroundColor(p.textMuted)

                            if proj.totalDurationSec >= 6.0 {
                                let estLaneW: CGFloat = max(160, UIScreen.main.bounds.width - TimelineMetrics.headerWidth)
                                let fitVal = TimelineMath.fitPps(totalDurationSec: proj.totalDurationSec, laneWidth: estLaneW)
                                let isFitted = abs(store.pixelsPerSecond - fitVal) <= max(2.0, fitVal * 0.25)
                                Button {
                                    store.haptic(0)
                                    withAnimation(.easeOut(duration: 0.18)) {
                                        store.pixelsPerSecond = isFitted ? TimelineMetrics.defaultEditPps : fitVal
                                    }
                                } label: {
                                    Text(isFitted ? "1×" : "Fit")
                                        .font(ClypraFont.sans(10, weight: .bold))
                                        .foregroundColor(isFitted ? p.accentPrimary : p.textMuted)
                                        .padding(.horizontal, 7)
                                        .padding(.vertical, 3)
                                        .background(isFitted ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(isFitted ? "Zoom to editing view" : "Fit full timeline")
                            }

                            Spacer()

                            Button {
                                if !store.isPlaying && store.playheadSec >= proj.totalDurationSec - 0.05 {
                                    store.playheadSec = 0
                                }
                                store.isPlaying.toggle()
                                store.haptic(0)
                            } label: {
                                ClypraIcon(name: store.isPlaying ? .pause : .play, size: 17)
                                    .foregroundColor(proj.clips.isEmpty ? p.textMuted : p.textPrimary)
                                    .frame(width: 36, height: 36)
                                    .background(proj.clips.isEmpty ? p.surfaceRaised.opacity(0.5) : p.surfaceRaised)
                                    .clipShape(Circle())
                            }
                            .disabled(proj.clips.isEmpty)
                            .accessibilityLabel(store.isPlaying ? "Pause" : "Play")

                            Spacer()

                            HStack(spacing: 2) {
                                ClypraIcon(name: .toolbarUndo, size: 18)
                                    .foregroundColor(store.canUndo ? p.textPrimary : p.textMuted.opacity(0.55))
                                    .frame(width: 36, height: 36)
                                    .contentShape(Rectangle())
                                    .onTapGesture { store.undo() }
                                    .onLongPressGesture { store.activeSheet = .history }

                                ClypraIcon(name: .toolbarRedo, size: 18)
                                    .foregroundColor(store.canRedo ? p.textPrimary : p.textMuted.opacity(0.55))
                                    .frame(width: 36, height: 36)
                                    .contentShape(Rectangle())
                                    .onTapGesture { store.redo() }
                                    .onLongPressGesture { store.activeSheet = .history }
                            }
                        }
                        .padding(.horizontal, 10)
                        .frame(height: 46)
                        .background(p.bgCanvas)

                        // 4. Multi-Track Timeline
                        TimelineAreaView(store: store, project: proj)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .background(p.timelineBg)

                        Rectangle().fill(p.isDark ? Color.white.opacity(0.06) : p.borderDefault).frame(height: 0.5)

                        // 5. Contextual Bottom Toolbar
                        ContextualToolbarView(store: store)
                            .frame(height: 68)
                            .background(p.bgCanvas)
                    }
                }

            }
            .background(p.bgCanvas.ignoresSafeArea())
            .offset(x: edgeSwipeOffset)
            .simultaneousGesture(
                DragGesture(minimumDistance: 12, coordinateSpace: .global)
                    .onChanged { value in
                        guard store.activeSheet == nil,
                              !store.isExportPresented,
                              store.exportStage == .idle,
                              !store.isRecordingVoiceOver,
                              !store.isFullscreen else {
                            return
                        }
                        if !isEdgeSwiping {
                            if value.startLocation.x < 24 && value.translation.width > 8 && abs(value.translation.width) > abs(value.translation.height) * 1.4 {
                                isEdgeSwiping = true
                            } else {
                                return
                            }
                        }
                        edgeSwipeOffset = max(0, value.translation.width)
                    }
                    .onEnded { value in
                        guard isEdgeSwiping else { return }
                        isEdgeSwiping = false
                        let shouldClose = value.translation.width > 110 || value.predictedEndTranslation.width > 240
                        if shouldClose {
                            store.haptic(0)
                            edgeSwipeOffset = 0
                            store.closeEditor()
                        } else {
                            withAnimation(.spring(response: 0.25, dampingFraction: 0.85)) {
                                edgeSwipeOffset = 0
                            }
                        }
                    }
            )
            .fullScreenCover(isPresented: $store.isExportPresented) {
                ExportFlowView(store: store)
            }
            .sheet(item: $store.activeSheet) { sheet in
                switch sheet {
                case .mediaPicker: MediaPickerSheetView(store: store)
                case .text: TextSheetView(store: store)
                case .captions: CaptionsSheetView(store: store)
                case .audio: AudioSheetView(store: store)
                case .filters: FiltersStripSheetView(store: store)
                case .filtersEffects: FiltersEffectsSheetView(store: store)
                case .transform: TransformBlendSheetView(store: store)
                case .animation: AnimationSheetView(store: store)
                case .catalog: CatalogBrowserSheetView(store: store)
                case .history: HistorySheetView(store: store)
                case .exportSettings: ExportFlowView(store: store)
                case .sendToDesktop: SendToDesktopSheetView(store: store)
                }
            }
            .onAppear {
                UIApplication.shared.isIdleTimerDisabled = true
                StudioTextEffectRenderer.shared.prewarm()
            }
            .onDisappear {
                UIApplication.shared.isIdleTimerDisabled = false
            }
            .onChange(of: store.activeSheet) { _, nextSheet in
                if nextSheet == nil {
                    store.flushPendingHistoryGesture()
                }
            }
        )
    }
}
