import SwiftUI

struct ExportSettingsSheetView: View {
    @ObservedObject var store: PrototypeStore

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA)
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let hairline = isDark ? Color.white.opacity(0.065) : p.borderDefault
        let proj = store.activeProject

        VStack(alignment: .leading, spacing: 14) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .frame(maxWidth: .infinity)
                .padding(.top, 10)

            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Export Video").font(ClypraFont.sans(20, weight: .bold)).tracking(-0.4).foregroundColor(p.textPrimary)
                    Text("\(proj?.aspectRatio ?? store.defaultAspect) · \(store.formatTimecode(proj?.totalDurationSec ?? 0)) · H.264 MP4")
                        .font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                }
                Spacer()
                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(glassBg)
                        .clipShape(Circle())
                }
            }

            if store.scenario.lowBattery {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle").foregroundColor(p.warning)
                    Text("Battery low (11%). 1080p uses noticeably less power than 4K.")
                        .font(ClypraFont.sans(12)).foregroundColor(p.textPrimary)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.warning.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }

            VStack(alignment: .leading, spacing: 12) {
                segmentedGroup(title: "Resolution", options: ["720p", "1080p", "4K"], selected: store.exportConfig.resolution, p: p) {
                    store.exportConfig.resolution = $0
                }
                Rectangle().fill(hairline).frame(height: 0.5)
                segmentedGroup(title: "Frame Rate", options: ["24 fps", "30 fps", "60 fps"], selected: "\(store.exportConfig.fps) fps", p: p) { val in
                    store.exportConfig.fps = Int(val.prefix(2)) ?? 30
                }
                Rectangle().fill(hairline).frame(height: 0.5)
                segmentedGroup(title: "Quality", options: ["Balanced", "High", "Master"], selected: store.exportConfig.quality, p: p) {
                    store.exportConfig.quality = $0
                }
            }
            .padding(14)
            .background(cardBg)
            .clipShape(RoundedRectangle(cornerRadius: 14))

            HStack {
                Text("Estimated size").font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                Spacer()
                Text(String(format: "~%.1f MB", VideoExportEngine.estimateSizeMb(project: proj, config: store.exportConfig)))
                    .font(ClypraFont.mono(12.5)).foregroundColor(p.textPrimary)
            }
            .padding(.horizontal, 4)

            Button {
                store.activeSheet = nil
                store.exportProgress = 0
                store.exportOutputUrl = nil
                store.exportActualBytes = 0
                store.exportStageLabel = "Preparing timeline…"
                store.exportStage = .running
            } label: {
                HStack(spacing: 7) {
                    ClypraIcon(name: .export, size: 16)
                    Text("Start Export").font(ClypraFont.sans(14, weight: .bold))
                }
                .foregroundColor(p.accentOnPrimary)
                .frame(maxWidth: .infinity).frame(height: 48)
                .background(p.accentPrimary)
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)

            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(448)])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }

    private func segmentedGroup(title: String, options: [String], selected: String, p: ClypraPalette, onSelect: @escaping (String) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.textMuted)
            HStack(spacing: 6) {
                ForEach(options, id: \.self) { opt in
                    let active = opt == selected
                    Button { onSelect(opt) } label: {
                        Text(opt)
                            .font(ClypraFont.sans(12, weight: active ? .bold : .medium))
                            .foregroundColor(active ? p.accentPrimary : p.textPrimary.opacity(0.85))
                            .frame(maxWidth: .infinity).frame(height: 36)
                            .background(active ? p.accentPrimary.opacity(0.18) : p.surfaceCard)
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                            .overlay(RoundedRectangle(cornerRadius: 9).stroke(active ? p.accentPrimary : Color.clear, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

struct ExportOverlayView: View {
    @ObservedObject var store: PrototypeStore
    @State private var photosSavedMsg: String? = nil

    var body: some View {
        let p = store.palette
        ZStack {
            p.bgCanvas.opacity(0.97)
                .ignoresSafeArea()
                .contentShape(Rectangle())
                .onTapGesture {}
                .highPriorityGesture(DragGesture(minimumDistance: 0))
            VStack(spacing: 14) {
                switch store.exportStage {
                case .running:
                    ZStack {
                        Circle().stroke(p.surfaceRaised, lineWidth: 6).frame(width: 96, height: 96)
                        Circle()
                            .trim(from: 0, to: CGFloat(store.exportProgress))
                            .stroke(p.accentPrimary, style: StrokeStyle(lineWidth: 6, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                            .frame(width: 96, height: 96)
                        Text("\(Int(store.exportProgress * 100))%").font(ClypraFont.mono(20)).foregroundColor(p.textPrimary)
                    }
                    Text(store.exportStageLabel)
                        .font(ClypraFont.sans(16, weight: .bold)).foregroundColor(p.textPrimary)
                    Text("Exporting original media — proxies are never used.").font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                    Button("Cancel Export") {
                        VideoExportEngine.shared.cancel()
                        store.exportStage = .idle
                    }
                    .buttonStyle(.bordered)
                case .complete:
                    let actualMb = Double(store.exportActualBytes) / 1_048_576.0
                    Image(systemName: "checkmark.circle.fill").font(.system(size: 56)).foregroundColor(p.success)
                    Text("Export Complete").font(ClypraFont.sans(22, weight: .bold)).foregroundColor(p.textPrimary)
                    Text(String(format: "%@ · %d fps · %.1f MB MP4", store.exportConfig.resolution, store.exportConfig.fps, actualMb))
                        .font(ClypraFont.sans(12.5)).foregroundColor(p.textMuted)
                    if let msg = photosSavedMsg {
                        Text(msg).font(ClypraFont.sans(12, weight: .semibold)).foregroundColor(p.success)
                    }
                    HStack(spacing: 10) {
                        Button("Share MP4") {
                            if let url = store.exportOutputUrl {
                                PlatformShareHelper.shareItems([url])
                            } else {
                                let title = store.activeProject?.name ?? "Clypra Export"
                                PlatformShareHelper.shareItems(["\(title) (\(store.exportConfig.resolution) \(store.exportConfig.fps)fps)"])
                            }
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(p.accentPrimary)
                        .foregroundColor(p.accentOnPrimary)
                        if let url = store.exportOutputUrl {
                            Button("Save to Photos") {
                                VideoExportEngine.saveToPhotosLibrary(fileUrl: url) { ok, msg in
                                    photosSavedMsg = msg
                                    if !ok { store.showToast(msg) }
                                }
                            }
                            .buttonStyle(.bordered)
                            .foregroundColor(p.textPrimary)
                        }
                    }
                    Button("Done") { store.exportStage = .idle }.font(ClypraFont.sans(13, weight: .semibold)).foregroundColor(p.textMuted)
                case .failed:
                    Image(systemName: "exclamationmark.circle.fill").font(.system(size: 56)).foregroundColor(p.danger)
                    Text("Export Failed").font(ClypraFont.sans(22, weight: .bold)).foregroundColor(p.textPrimary)
                    Text(store.exportFailureReason).font(ClypraFont.sans(12.5)).foregroundColor(p.textMuted).multilineTextAlignment(.center)
                    HStack(spacing: 10) {
                        Button("Retry at 1080p") {
                            store.scenario.exportShouldFail = false
                            store.exportConfig.resolution = "1080p"
                            store.exportProgress = 0
                            store.exportStage = .running
                        }
                        .buttonStyle(.borderedProminent).tint(p.accentPrimary)
                        Button("Close") { store.exportStage = .idle }.buttonStyle(.bordered)
                    }
                case .idle:
                    EmptyView()
                }
            }
            .padding(28)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .zIndex(999)
        .task(id: store.exportStage) {
            if store.exportStage == .running {
                photosSavedMsg = nil
                #if DEBUG
                if store.scenario.exportShouldFail {
                    try? await Task.sleep(nanoseconds: 400_000_000)
                    store.exportFailureReason = "Simulated storage/encoder error (debug scenario)."
                    store.exportStage = .failed
                    return
                }
                #endif
                guard let proj = store.activeProject else {
                    store.exportFailureReason = "No active project to export."
                    store.exportStage = .failed
                    return
                }
                VideoExportEngine.shared.exportProject(
                    proj,
                    config: store.exportConfig,
                    onProgress: { prog, label in
                        store.exportProgress = Double(prog)
                        store.exportStageLabel = label
                    },
                    onComplete: { url, bytes in
                        store.exportOutputUrl = url
                        store.exportActualBytes = bytes
                        store.exportProgress = 1.0
                        store.exportStage = .complete
                    },
                    onFailure: { reason in
                        store.exportFailureReason = reason
                        store.exportStage = .failed
                    }
                )
            }
        }
    }
}

struct SendToDesktopSheetView: View {
    @ObservedObject var store: PrototypeStore

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA)
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        VStack(alignment: .leading, spacing: 14) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .frame(maxWidth: .infinity)
                .padding(.top, 10)

            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Send to Desktop").font(ClypraFont.sans(20, weight: .bold)).tracking(-0.4).foregroundColor(p.textPrimary)
                    Text("Local LAN handoff to Clypra Desktop").font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                }
                Spacer()
                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(glassBg)
                        .clipShape(Circle())
                }
            }

            VStack(spacing: 10) {
                ClypraIcon(name: .launchPhoneTransfer, size: 22)
                    .foregroundColor(p.accentPrimary)
                    .frame(width: 48, height: 48)
                    .background(p.accentPrimary.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                Text("Coming soon")
                    .font(ClypraFont.sans(15, weight: .bold))
                    .foregroundColor(p.textPrimary)
                Text("Direct Wi-Fi handoff to Clypra Desktop is planned for an upcoming release. Use Export to save your video now.")
                    .font(ClypraFont.sans(12.5))
                    .foregroundColor(p.textMuted)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 22)
            .frame(maxWidth: .infinity)
            .background(cardBg)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.borderDefault.opacity(0.5), lineWidth: 0.75))
            .clipShape(RoundedRectangle(cornerRadius: 16))

            Button {
                store.activeSheet = .exportSettings
            } label: {
                Text("Open Export")
                    .font(ClypraFont.sans(13.5, weight: .bold))
                    .foregroundColor(p.accentOnPrimary)
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
                    .background(p.accentPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .disabled((store.activeProject?.clips.isEmpty ?? true))

            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(360)])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }
}
