import SwiftUI
import AVFoundation
import UIKit

private enum ExportQuickPreset: String, CaseIterable, Identifiable {
    case draft
    case social
    case studio4K

    var id: String { rawValue }
    var title: String {
        switch self {
        case .draft: return "Draft"
        case .social: return "Social"
        case .studio4K: return "Studio 4K"
        }
    }
    var subtitle: String {
        switch self {
        case .draft: return "720p · 30fps"
        case .social: return "1080p · 30fps"
        case .studio4K: return "4K · 60fps"
        }
    }
    var resolution: String {
        switch self {
        case .draft: return "720p"
        case .social: return "1080p"
        case .studio4K: return "4K"
        }
    }
    var fps: Int {
        switch self {
        case .draft: return 30
        case .social: return 30
        case .studio4K: return 60
        }
    }
    var quality: String {
        switch self {
        case .draft: return "Balanced"
        case .social: return "High"
        case .studio4K: return "Master"
        }
    }
    var icon: String {
        switch self {
        case .draft: return "bolt.fill"
        case .social: return "sparkles"
        case .studio4K: return "crown.fill"
        }
    }
    func matches(_ c: ExportConfig) -> Bool {
        c.resolution == resolution && c.fps == fps && c.quality == quality
    }
}

private func fmtExportSec(_ sec: Double) -> String {
    let total = max(0, Int(sec.rounded(.down)))
    return String(format: "%02d:%02d", total / 60, total % 60)
}

private func friendlyLutLabel(_ raw: String) -> String {
    switch raw {
    case "builtin:teal-orange": return "Teal & Orange"
    case "builtin:warm-film": return "Warm Film"
    case "builtin:moody-fade": return "Moody Fade"
    case "builtin:noir": return "Noir B&W"
    default:
        if raw.lowercased().hasSuffix(".cube") {
            return URL(fileURLWithPath: raw).deletingPathExtension().lastPathComponent
        }
        return raw
    }
}

/// Looping, muted-by-default inline video player for the Export Complete stage.
private struct ExportPreviewPlayerView: UIViewRepresentable {
    let url: URL
    let muted: Bool

    final class PlayerContainerView: UIView {
        var player: AVQueuePlayer?
        var looper: AVPlayerLooper?
        var playerLayer: AVPlayerLayer?

        override func layoutSubviews() {
            super.layoutSubviews()
            playerLayer?.frame = bounds
        }

        func configure(url: URL, muted: Bool) {
            let item = AVPlayerItem(url: url)
            let q = AVQueuePlayer(playerItem: item)
            q.isMuted = muted
            let l = AVPlayerLooper(player: q, templateItem: item)
            let layer = AVPlayerLayer(player: q)
            layer.videoGravity = .resizeAspect
            layer.frame = bounds
            playerLayer?.removeFromSuperlayer()
            self.layer.addSublayer(layer)
            self.player = q
            self.looper = l
            self.playerLayer = layer
            q.play()
        }

        deinit {
            player?.pause()
        }
    }

    func makeUIView(context: Context) -> PlayerContainerView {
        let v = PlayerContainerView()
        v.backgroundColor = .black
        v.configure(url: url, muted: muted)
        return v
    }

    func updateUIView(_ uiView: PlayerContainerView, context: Context) {
        uiView.player?.isMuted = muted
    }
}

/// Flagship 100% Opaque Full-Screen Export Flow (Configure -> Exporting -> Complete / Failed).
/// Zero editor bleed-through, zero bottom-sheet-to-overlay flash, unified `p.bgCanvas` studio surface.
struct ExportFlowView: View {
    @ObservedObject var store: PrototypeStore
    @State private var device: ExportDeviceSnapshot = VideoExportEngine.inspectDevice(isOnline: true)
    @State private var sourceProfile: ExportSourceProfile? = nil
    @State private var confirmCancel: Bool = false
    @State private var startedAt: Date = Date()
    @State private var checkPopped: Bool = false
    @State private var photosSaved: Bool = false
    @State private var photosSavedMsg: String? = nil
    @State private var savingToPhotos: Bool = false
    @State private var copiedDiagnostics: Bool = false
    @State private var previewMuted: Bool = true
    @State private var livePosterImage: UIImage? = nil

    private var proj: Project? { store.activeProject }

    private var effectiveDevice: ExportDeviceSnapshot {
        ExportDeviceSnapshot(
            freeBytes: device.freeBytes,
            batteryPercent: store.scenario.lowBattery ? 11 : device.batteryPercent,
            isCharging: store.scenario.lowBattery ? false : device.isCharging,
            isThermalThrottled: device.isThermalThrottled,
            supports4k60: device.supports4k60,
            supportsHevc: device.supportsHevc,
            isOnline: store.effectiveIsOnline,
            osLabel: device.osLabel,
            deviceLabel: device.deviceLabel
        )
    }

    private var preflight: ExportPreflightReport {
        let unavailable = proj.map { store.catalogRepo.unavailableAppliedItems(for: $0) } ?? []
        return ExportPreflight.evaluate(
            project: proj,
            config: store.exportConfig,
            device: effectiveDevice,
            unavailableEffects: unavailable
        )
    }

    private var pipelineStep: Int {
        if store.exportStage == .complete || store.exportProgress >= 0.96 { return 3 }
        if store.exportProgress >= 0.08 { return 2 }
        if store.exportProgress >= 0.04 { return 1 }
        return 0
    }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let accentGlowColor: Color = {
            switch store.exportStage {
            case .complete: return p.success
            case .failed: return p.danger
            case .running: return p.accentPrimary
            case .idle: return Color(hex: proj?.clips.first?.colorSeedHex ?? 0x2B4C7E)
            }
        }()

        ZStack {
            // 100% solid opaque studio canvas — NEVER translucent over the editor!
            p.bgCanvas.ignoresSafeArea()

            // Soft opaque-composited ambient tint strictly for depth
            RadialGradient(
                colors: [accentGlowColor.opacity(isDark ? 0.14 : 0.08), Color.clear],
                center: .top,
                startRadius: 20,
                endRadius: 420
            )
            .ignoresSafeArea()
            .allowsHitTesting(false)

            Group {
                switch store.exportStage {
                case .idle:
                    configureStage(p: p)
                        .transition(.opacity.combined(with: .scale(scale: 0.985)))
                case .running:
                    runningStage(p: p)
                        .transition(.opacity)
                case .complete:
                    completeStage(p: p)
                        .transition(.opacity.combined(with: .scale(scale: 0.98)))
                case .failed:
                    failedStage(p: p)
                        .transition(.opacity.combined(with: .scale(scale: 0.98)))
                }
            }
            .animation(.easeOut(duration: 0.24), value: store.exportStage)
        }
        .interactiveDismissDisabled(store.exportStage == .running)
        .onAppear {
            device = VideoExportEngine.inspectDevice(isOnline: store.effectiveIsOnline)
            if let proj = proj, store.exportConfig.customFileName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                store.exportConfig.customFileName = ExportPreflight.sanitizeExportFileName("", fallback: proj.name)
            }
        }
        .task(id: proj?.id) {
            sourceProfile = await VideoExportEngine.inspectSourceProfile(project: proj)
        }
        .alert("Cancel export?", isPresented: $confirmCancel) {
            Button("Stop Export", role: .destructive) {
                VideoExportEngine.shared.cancel()
                store.exportStage = .idle
                store.exportProgress = 0
            }
            Button("Keep Exporting", role: .cancel) {}
        } message: {
            Text("Progress (\(Int((store.exportProgress * 100).rounded()))%) will be discarded. Your project stays saved.")
        }
        .task(id: store.exportStage) {
            await handleStageChange()
        }
    }

    // MARK: - Phase 1: Configure

    private func configureStage(p: ClypraPalette) -> some View {
        let isDark = p.isDark
        let hairline = isDark ? Color.white.opacity(0.08) : p.borderDefault
        let cardBg = p.surfaceCard
        let report = preflight
        let outSize = VideoExportEngine.resolveRenderSize(
            aspectRatio: proj?.aspectRatio ?? store.defaultAspect,
            resolution: store.exportConfig.resolution
        )
        let targetMbps = ExportPreflight.targetVideoBitrateMbps(config: store.exportConfig)
        let estMb = Double(report.estimatedBytes) / 1_048_576.0
        let codecLabel = store.exportConfig.codec.lowercased() == "hevc" ? "HEVC" : "H.264"
        let badges = summaryBadges(project: proj)

        return VStack(spacing: 0) {
            // Fixed Top Bar
            HStack(spacing: 10) {
                Button {
                    store.isExportPresented = false
                } label: {
                    ClypraIcon(name: .close, size: 15)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 36, height: 36)
                        .background(p.surfaceRaised)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close export")

                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text("Export")
                            .font(ClypraFont.sans(18, weight: .bold))
                            .tracking(-0.3)
                            .foregroundColor(p.textPrimary)
                        Text("MP4 · \(codecLabel)")
                            .font(ClypraFont.mono(9.5, weight: .bold))
                            .foregroundColor(p.accentPrimary)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2.5)
                            .background(p.accentPrimary.opacity(0.14))
                            .clipShape(Capsule())
                    }
                    Text("\(Int(outSize.width))×\(Int(outSize.height)) · \(store.exportConfig.fps) fps · \(String(format: "%.1f", targetMbps)) Mbps")
                        .font(ClypraFont.sans(11))
                        .foregroundColor(p.textMuted)
                }

                Spacer()

                Text(String(format: "~%.1f MB", estMb))
                    .font(ClypraFont.mono(12, weight: .bold))
                    .foregroundColor(p.textPrimary)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(p.surfaceCard)
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(hairline, lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }
            .padding(.horizontal, 16)
            .frame(height: 58)
            .background(p.bgCanvas)

            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 14) {
                    // Aspect-Accurate Live Preview Bay matching the Editor frame 1:1
                    if let proj = proj {
                        let (frameW, frameH): (CGFloat, CGFloat) = {
                            switch proj.aspectRatio {
                            case "9:16": return (108, 192)
                            case "4:5": return (144, 180)
                            case "1:1": return (156, 156)
                            case "21:9": return (252, 108)
                            default: return (240, 135) // 16:9
                            }
                        }()

                        VStack(spacing: 10) {
                            ZStack {
                                if let live = livePosterImage {
                                    Image(uiImage: live)
                                        .resizable()
                                        .scaledToFit()
                                        .frame(width: frameW, height: frameH)
                                        .background(Color(hex: 0x0A0D12))
                                        .clipShape(RoundedRectangle(cornerRadius: 11))
                                        .overlay(RoundedRectangle(cornerRadius: 11).stroke(Color.white.opacity(0.12), lineWidth: 0.8))
                                        .shadow(color: Color.black.opacity(0.45), radius: 16, y: 8)
                                } else {
                                    ProjectPosterImage(store: store, project: proj, showPlayFallback: true)
                                        .frame(width: frameW, height: frameH)
                                        .clipShape(RoundedRectangle(cornerRadius: 11))
                                        .overlay(RoundedRectangle(cornerRadius: 11).stroke(Color.white.opacity(0.12), lineWidth: 0.8))
                                        .shadow(color: Color.black.opacity(0.45), radius: 16, y: 8)
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 14)
                            .overlay(alignment: .bottomTrailing) {
                                Text(store.formatTimecode(proj.totalDurationSec))
                                    .font(ClypraFont.mono(10, weight: .bold))
                                    .foregroundColor(.white)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 3)
                                    .background(Color.black.opacity(0.68))
                                    .clipShape(Capsule())
                                    .padding(10)
                            }
                            .background(p.bgPreview)
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                            .overlay(RoundedRectangle(cornerRadius: 16).stroke(hairline, lineWidth: 0.7))
                            .task(id: "\(proj.id)|\(proj.aspectRatio)|\(proj.clips.count)|\(store.playheadSec)|\(store.thumbnailVersion)|\(store.catalogRevision)") {
                                ProjectThumbnailService.shared.renderLiveSnapshot(project: proj, at: store.playheadSec) { img in
                                    if let img { livePosterImage = img }
                                }
                            }

                            HStack(spacing: 8) {
                                Text(proj.name)
                                    .font(ClypraFont.sans(14.5, weight: .bold))
                                    .foregroundColor(p.textPrimary)
                                    .lineLimit(1)
                                Spacer()
                                HStack(spacing: 4) {
                                    Image(systemName: "checkmark.shield.fill")
                                        .font(.system(size: 10))
                                    Text("Originals only")
                                        .font(ClypraFont.sans(10.5, weight: .semibold))
                                }
                                .foregroundColor(p.success)
                            }

                            if !badges.isEmpty {
                                ScrollView(.horizontal, showsIndicators: false) {
                                    HStack(spacing: 6) {
                                        Text("\(proj.aspectRatio) · \(proj.clips.count) clip\(proj.clips.count == 1 ? "" : "s")")
                                            .font(ClypraFont.sans(10.5, weight: .semibold))
                                            .foregroundColor(p.textMuted)
                                            .padding(.horizontal, 8)
                                            .padding(.vertical, 4)
                                            .background(p.surfaceCard)
                                            .clipShape(Capsule())
                                        ForEach(badges, id: \.self) { label in
                                            Text(label)
                                                .font(ClypraFont.sans(10.5, weight: .semibold))
                                                .foregroundColor(p.textPrimary.opacity(0.9))
                                                .padding(.horizontal, 8)
                                                .padding(.vertical, 4)
                                                .background(p.surfaceRaised)
                                                .clipShape(Capsule())
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Live Pre-Flight Readiness Strip
                    preflightStrip(report: report, p: p, hairline: hairline)

                    // Source-Aware Best Quality Recommendation & Upscale Warning
                    sourceQualityBanner(p: p)

                    // Quick Presets
                    let rec = ExportPreflight.recommend(source: sourceProfile, device: effectiveDevice)
                    VStack(alignment: .leading, spacing: 7) {
                        Text("Quick Preset")
                            .font(ClypraFont.sans(11.5, weight: .semibold))
                            .foregroundColor(p.textMuted)
                            .padding(.horizontal, 2)
                        HStack(spacing: 8) {
                            ForEach(ExportQuickPreset.allCases) { preset in
                                let active = preset.matches(store.exportConfig)
                                let isBest = (preset.resolution == rec.resolution && (preset != .studio4K || rec.fps >= 50))
                                let disabled4k60 = preset == .studio4K && !effectiveDevice.supports4k60
                                Button {
                                    guard !disabled4k60 else { return }
                                    store.haptic(0)
                                    withAnimation(.easeOut(duration: 0.16)) {
                                        store.exportConfig.resolution = preset.resolution
                                        store.exportConfig.fps = preset.fps
                                        store.exportConfig.quality = preset.quality
                                    }
                                } label: {
                                    ZStack(alignment: .topTrailing) {
                                        VStack(alignment: .leading, spacing: 3) {
                                            HStack(spacing: 4) {
                                                Image(systemName: preset.icon)
                                                    .font(.system(size: 10, weight: .bold))
                                                Text(preset.title)
                                                    .font(ClypraFont.sans(12, weight: .bold))
                                                    .lineLimit(1)
                                                    .minimumScaleFactor(0.88)
                                            }
                                            .foregroundColor(active ? p.accentPrimary : p.textPrimary)
                                            Text(disabled4k60 ? "1080p Max" : preset.subtitle)
                                                .font(ClypraFont.sans(10, weight: .medium))
                                                .foregroundColor(active ? p.accentPrimary.opacity(0.85) : p.textMuted)
                                                .lineLimit(1)
                                        }
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 10)
                                        .background(active ? p.accentPrimary.opacity(0.16) : cardBg)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 12)
                                                .stroke(active ? p.accentPrimary : hairline, lineWidth: active ? 1.3 : 0.7)
                                        )
                                        .clipShape(RoundedRectangle(cornerRadius: 12))
                                        .opacity(disabled4k60 ? 0.5 : 1.0)

                                        if isBest && !disabled4k60 {
                                            Text("Best")
                                                .font(ClypraFont.sans(8.5, weight: .bold))
                                                .foregroundColor(p.accentOnPrimary)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 2)
                                                .background(p.accentPrimary)
                                                .clipShape(Capsule())
                                                .overlay(Capsule().stroke(p.bgCanvas, lineWidth: 1.5))
                                                .offset(x: -6, y: -8)
                                        }
                                    }
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.top, 5)
                    }

                    // Detailed Encoding Settings Card
                    VStack(alignment: .leading, spacing: 12) {
                        segmentedRow(
                            title: "Resolution",
                            options: [
                                ("720p", rec.resolution == "720p" ? "HD · Best" : "HD · Small"),
                                ("1080p", rec.resolution == "1080p" ? "FHD · Best" : "FHD · Standard"),
                                ("4K", rec.resolution == "4K" ? "UHD · Best" : "UHD · Crisp")
                            ],
                            selected: store.exportConfig.resolution,
                            p: p
                        ) { val in
                            store.haptic(0)
                            withAnimation(.easeOut(duration: 0.15)) { store.exportConfig.resolution = val }
                        }
                        Rectangle().fill(hairline).frame(height: 0.5)
                        segmentedRow(
                            title: "Frame Rate",
                            options: [("24 fps", "Cinema"), ("30 fps", "Standard"), ("60 fps", "Smooth")],
                            selected: "\(store.exportConfig.fps) fps",
                            p: p
                        ) { val in
                            store.haptic(0)
                            withAnimation(.easeOut(duration: 0.15)) { store.exportConfig.fps = Int(val.prefix(2)) ?? 30 }
                        }
                        Rectangle().fill(hairline).frame(height: 0.5)
                        segmentedRow(
                            title: "Quality (Target Bitrate)",
                            options: [("Balanced", "Compact"), ("High", "Sharp"), ("Master", "Maximum")],
                            selected: store.exportConfig.quality,
                            p: p
                        ) { val in
                            store.haptic(0)
                            withAnimation(.easeOut(duration: 0.15)) { store.exportConfig.quality = val }
                        }
                        if effectiveDevice.supportsHevc {
                            Rectangle().fill(hairline).frame(height: 0.5)
                            segmentedRow(
                                title: "Codec",
                                options: [("H.264", "Best compat"), ("HEVC", "Smaller file")],
                                selected: store.exportConfig.codec.lowercased() == "hevc" ? "HEVC" : "H.264",
                                p: p
                            ) { val in
                                store.haptic(0)
                                withAnimation(.easeOut(duration: 0.15)) {
                                    store.exportConfig.codec = (val == "HEVC") ? "hevc" : "h264"
                                }
                            }
                        }
                    }
                    .padding(14)
                    .background(cardBg)
                    .overlay(RoundedRectangle(cornerRadius: 15).stroke(hairline, lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 15))

                    // File Name Card
                    let resolvedStem = ExportPreflight.sanitizeExportFileName(
                        store.exportConfig.customFileName,
                        fallback: proj?.name ?? "Clypra_Export"
                    )
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            Image(systemName: "pencil")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundColor(p.accentPrimary)
                            Text("File Name")
                                .font(ClypraFont.sans(12.5, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                            Spacer()
                            Text("Saves as \(resolvedStem).mp4")
                                .font(ClypraFont.sans(10.5))
                                .foregroundColor(p.textMuted)
                                .lineLimit(1)
                        }
                        HStack(spacing: 8) {
                            TextField(
                                ExportPreflight.sanitizeExportFileName("", fallback: proj?.name ?? "Clypra_Export"),
                                text: Binding(
                                    get: { store.exportConfig.customFileName },
                                    set: { store.exportConfig.customFileName = String($0.prefix(64)) }
                                )
                            )
                            .font(ClypraFont.sans(13, weight: .medium))
                            .foregroundColor(p.textPrimary)
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                            if !store.exportConfig.customFileName.isEmpty {
                                Button {
                                    store.exportConfig.customFileName = ""
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.system(size: 15))
                                        .foregroundColor(p.textMuted)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Clear file name")
                            }
                            Text(".mp4")
                                .font(ClypraFont.mono(10.5, weight: .semibold))
                                .foregroundColor(p.textMuted)
                                .padding(.horizontal, 6)
                                .padding(.vertical, 3)
                                .background(p.bgCanvas.opacity(0.75))
                                .clipShape(RoundedRectangle(cornerRadius: 6))
                        }
                        .padding(.horizontal, 11)
                        .padding(.vertical, 9)
                        .background(p.surfaceRaised)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(hairline, lineWidth: 0.6))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                    .padding(.horizontal, 13)
                    .padding(.vertical, 11)
                    .background(cardBg)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(hairline, lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 14))

                    // Auto-Save Destination Row
                    HStack(spacing: 11) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 9)
                                .fill(p.success.opacity(0.14))
                                .frame(width: 34, height: 34)
                            Image(systemName: "folder.fill")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundColor(p.success)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Auto-save to Photos › Clypra")
                                .font(ClypraFont.sans(13, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                            Text(effectiveDevice.freeBytes >= 0
                                 ? "\(ExportPreflight.formatBytes(effectiveDevice.freeBytes)) available on device"
                                 : "Saved automatically when export finishes")
                                .font(ClypraFont.sans(11))
                                .foregroundColor(p.textMuted)
                        }
                        Spacer()
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 17))
                            .foregroundColor(p.success)
                    }
                    .padding(.horizontal, 13)
                    .padding(.vertical, 11)
                    .background(cardBg)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(hairline, lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 20)
            }

            // Solid Opaque Sticky Footer CTA
            VStack(spacing: 0) {
                Rectangle().fill(hairline).frame(height: 0.6)
                Button {
                    guard report.canExport else {
                        store.haptic(2)
                        return
                    }
                    store.haptic(1)
                    store.exportProgress = 0
                    store.exportOutputUrl = nil
                    store.exportActualBytes = 0
                    store.exportElapsedSec = 0
                    store.exportStageLabel = "Running pre-flight checks…"
                    store.exportStage = .running
                } label: {
                    HStack(spacing: 8) {
                        ClypraIcon(name: .export, size: 16)
                        Text(report.canExport ? "Export Video" : (report.blockers.first?.title ?? "Cannot Export"))
                            .font(ClypraFont.sans(15, weight: .bold))
                        if report.canExport {
                            Spacer()
                            Text(String(format: "~%.1f MB", estMb))
                                .font(ClypraFont.mono(12, weight: .bold))
                                .padding(.horizontal, 9)
                                .padding(.vertical, 4)
                                .background(p.accentOnPrimary.opacity(0.18))
                                .clipShape(Capsule())
                        }
                    }
                    .foregroundColor(p.accentOnPrimary)
                    .padding(.horizontal, 18)
                    .frame(maxWidth: .infinity)
                    .frame(height: 52)
                    .background(report.canExport ? p.accentPrimary : p.textMuted.opacity(0.35))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 16)
            }
            .background(p.bgCanvas)
        }
    }

    @ViewBuilder
    private func sourceQualityBanner(p: ClypraPalette) -> some View {
        let rec = ExportPreflight.recommend(source: sourceProfile, device: effectiveDevice)
        if let warn = ExportPreflight.upscaleWarning(config: store.exportConfig, source: sourceProfile) {
            HStack(alignment: .center, spacing: 10) {
                Image(systemName: "sparkles")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundColor(p.warning)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Recommended: \(rec.resolution) · \(rec.fps)fps")
                        .font(ClypraFont.sans(12, weight: .bold))
                        .foregroundColor(p.textPrimary)
                    Text(warn)
                        .font(ClypraFont.sans(10.5))
                        .foregroundColor(p.textMuted)
                }
                Spacer(minLength: 4)
                Button {
                    store.haptic(0)
                    withAnimation(.easeOut(duration: 0.16)) {
                        store.exportConfig.resolution = rec.resolution
                        store.exportConfig.fps = rec.fps
                        store.exportConfig.quality = rec.quality
                    }
                } label: {
                    Text("Use \(rec.resolution)")
                        .font(ClypraFont.sans(11, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(p.accentPrimary)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            .padding(11)
            .background(p.warning.opacity(0.10))
            .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.warning.opacity(0.32), lineWidth: 0.7))
            .clipShape(RoundedRectangle(cornerRadius: 12))
        } else if let src = sourceProfile, src.maxShortSidePx > 0 {
            let matchesRec = store.exportConfig.resolution == rec.resolution && store.exportConfig.fps == rec.fps
            HStack(spacing: 8) {
                Image(systemName: "sparkles")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(p.accentPrimary)
                Text(matchesRec ? "Best match for \(src.displayLabel) source" : "Recommended: \(rec.resolution) · \(rec.fps)fps (\(src.displayLabel))")
                    .font(ClypraFont.sans(11.5, weight: .medium))
                    .foregroundColor(p.textPrimary.opacity(0.9))
                Spacer()
                if !matchesRec {
                    Button {
                        store.haptic(0)
                        withAnimation(.easeOut(duration: 0.16)) {
                            store.exportConfig.resolution = rec.resolution
                            store.exportConfig.fps = rec.fps
                            store.exportConfig.quality = rec.quality
                        }
                    } label: {
                        Text("Use \(rec.resolution)")
                            .font(ClypraFont.sans(11, weight: .bold))
                            .foregroundColor(p.accentPrimary)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(p.accentPrimary.opacity(0.10))
            .overlay(RoundedRectangle(cornerRadius: 11).stroke(p.accentPrimary.opacity(0.24), lineWidth: 0.7))
            .clipShape(RoundedRectangle(cornerRadius: 11))
        }
    }

    private func preflightStrip(report: ExportPreflightReport, p: ClypraPalette, hairline: Color) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if report.isClean {
                HStack(spacing: 9) {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 14))
                        .foregroundColor(p.success)
                    Text("Ready · \(report.verifiedAssetCount) asset\(report.verifiedAssetCount == 1 ? "" : "s") verified")
                        .font(ClypraFont.sans(12, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                    Spacer()
                    if report.freeBytes >= 0 {
                        Text("\(ExportPreflight.formatBytes(report.freeBytes)) free")
                            .font(ClypraFont.mono(10.5, weight: .semibold))
                            .foregroundColor(p.success)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(p.success.opacity(0.10))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.success.opacity(0.28), lineWidth: 0.7))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            } else {
                ForEach(report.blockers) { issue in
                    issueBanner(issue: issue, tint: p.danger, icon: "xmark.octagon.fill", p: p)
                }
                ForEach(report.warnings) { issue in
                    issueBanner(issue: issue, tint: p.warning, icon: "exclamationmark.triangle.fill", p: p)
                }
            }
        }
    }

    private func issueBanner(issue: ExportPreflightIssue, tint: Color, icon: String, p: ClypraPalette) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon)
                .font(.system(size: 14))
                .foregroundColor(tint)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(issue.title)
                        .font(ClypraFont.sans(12.5, weight: .bold))
                        .foregroundColor(p.textPrimary)
                    if issue.severity == .block {
                        Text(issue.code.rawValue)
                            .font(ClypraFont.mono(9, weight: .bold))
                            .foregroundColor(tint)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 1.5)
                            .background(tint.opacity(0.14))
                            .clipShape(Capsule())
                    }
                }
                Text(issue.detail)
                    .font(ClypraFont.sans(11))
                    .foregroundColor(p.textMuted)
            }
            Spacer(minLength: 0)
        }
        .padding(11)
        .background(tint.opacity(0.10))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(tint.opacity(0.32), lineWidth: 0.7))
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }

    // MARK: - Phase 2: Exporting

    private func runningStage(p: ClypraPalette) -> some View {
        let hairline = p.isDark ? Color.white.opacity(0.08) : p.borderDefault
        let outSize = VideoExportEngine.resolveRenderSize(
            aspectRatio: proj?.aspectRatio ?? store.defaultAspect,
            resolution: store.exportConfig.resolution
        )
        let codecLabel = store.exportConfig.codec.lowercased() == "hevc" ? "HEVC" : "H.264"
        let totalDur = max(0.5, proj?.totalDurationSec ?? 1.0)

        return TimelineView(.periodic(from: .now, by: 0.25)) { ctx in
            let elapsed = max(0, ctx.date.timeIntervalSince(startedAt))
            let etaText: String = {
                guard store.exportProgress >= 0.10, elapsed >= 0.8 else { return "--:--" }
                let totalEst = elapsed / max(0.05, store.exportProgress)
                return "~\(fmtExportSec(max(0, totalEst - elapsed)))"
            }()
            let speedText: String = {
                guard store.exportProgress >= 0.12, elapsed >= 1.0 else { return "—" }
                let renderedSec = totalDur * store.exportProgress
                return String(format: "%.1f×", renderedSec / elapsed)
            }()

            VStack(spacing: 0) {
                HStack {
                    Text(proj?.name ?? "Exporting")
                        .font(ClypraFont.sans(15, weight: .bold))
                        .foregroundColor(p.textPrimary)
                        .lineLimit(1)
                    Spacer()
                    Text("\(store.exportConfig.resolution) · \(store.exportConfig.fps)fps · \(codecLabel)")
                        .font(ClypraFont.mono(10.5, weight: .semibold))
                        .foregroundColor(p.textMuted)
                }
                .padding(.horizontal, 20)
                .frame(height: 54)

                Spacer()

                VStack(spacing: 24) {
                    // Monumental Circular Progress Ring
                    ZStack {
                        Circle()
                            .stroke(p.accentPrimary.opacity(0.09), lineWidth: 20)
                            .frame(width: 184, height: 184)
                        Circle()
                            .stroke(p.surfaceRaised, lineWidth: 9)
                            .frame(width: 170, height: 170)
                        Circle()
                            .trim(from: 0, to: CGFloat(min(1.0, max(0.02, store.exportProgress))))
                            .stroke(
                                AngularGradient(
                                    gradient: Gradient(colors: [p.accentSoft, p.accentPrimary]),
                                    center: .center
                                ),
                                style: StrokeStyle(lineWidth: 9, lineCap: .round)
                            )
                            .rotationEffect(.degrees(-90))
                            .frame(width: 170, height: 170)
                            .animation(.easeOut(duration: 0.22), value: store.exportProgress)

                        VStack(spacing: 4) {
                            Text("\(Int((store.exportProgress * 100).rounded()))%")
                                .font(ClypraFont.mono(38, weight: .bold))
                                .foregroundColor(p.textPrimary)
                            Text(store.exportStageLabel)
                                .font(ClypraFont.sans(11, weight: .medium))
                                .foregroundColor(p.textMuted)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: 122)
                                .lineLimit(2)
                        }
                    }

                    // 4-Step Live Pipeline Rail
                    HStack(spacing: 6) {
                        stepChip("Preflight", active: pipelineStep == 0, done: pipelineStep > 0, p: p)
                        stepChip("Audio", active: pipelineStep == 1, done: pipelineStep > 1, p: p)
                        stepChip("Render", active: pipelineStep == 2, done: pipelineStep > 2, p: p)
                        stepChip("Verify", active: pipelineStep == 3, done: false, p: p)
                    }

                    // 4-Metric Telemetry Strip
                    HStack(spacing: 0) {
                        metricCell("Elapsed", fmtExportSec(elapsed), p: p)
                        Rectangle().fill(hairline).frame(width: 0.7, height: 28)
                        metricCell("Remaining", etaText, p: p)
                        Rectangle().fill(hairline).frame(width: 0.7, height: 28)
                        metricCell("Output", "\(Int(outSize.width))×\(Int(outSize.height))", p: p)
                        Rectangle().fill(hairline).frame(width: 0.7, height: 28)
                        metricCell("Speed", speedText, p: p)
                    }
                    .padding(.vertical, 14)
                    .background(p.surfaceCard)
                    .overlay(RoundedRectangle(cornerRadius: 15).stroke(hairline, lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 15))
                    .padding(.horizontal, 18)

                    VStack(spacing: 8) {
                        HStack(spacing: 6) {
                            Circle().fill(p.success).frame(width: 6, height: 6)
                            Text("Original media · Screen staying awake")
                                .font(ClypraFont.sans(12, weight: .medium))
                                .foregroundColor(p.textMuted)
                        }
                        if effectiveDevice.isThermalThrottled {
                            HStack(spacing: 6) {
                                Image(systemName: "thermometer.high").font(.system(size: 11)).foregroundColor(p.warning)
                                Text("Device warm · Speed may reduce briefly")
                                    .font(ClypraFont.sans(11.5, weight: .medium))
                                    .foregroundColor(p.warning)
                            }
                        }
                    }
                }

                Spacer()

                Button {
                    if store.exportProgress > 0.12 {
                        confirmCancel = true
                    } else {
                        VideoExportEngine.shared.cancel()
                        store.exportStage = .idle
                        store.exportProgress = 0
                    }
                } label: {
                    Text("Cancel Export")
                        .font(ClypraFont.sans(14, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 48)
                        .background(p.surfaceCard)
                        .overlay(RoundedRectangle(cornerRadius: 13).stroke(hairline, lineWidth: 0.8))
                        .clipShape(RoundedRectangle(cornerRadius: 13))
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 20)
                .padding(.bottom, 22)
            }
        }
    }

    // MARK: - Phase 3: Complete

    private func completeStage(p: ClypraPalette) -> some View {
        let hairline = p.isDark ? Color.white.opacity(0.08) : p.borderDefault
        let outSize = VideoExportEngine.resolveRenderSize(
            aspectRatio: proj?.aspectRatio ?? store.defaultAspect,
            resolution: store.exportConfig.resolution
        )
        let actualMb = Double(store.exportActualBytes) / 1_048_576.0
        let codecLabel = store.exportConfig.codec.lowercased() == "hevc" ? "HEVC" : "H.264"

        return VStack(spacing: 0) {
            HStack {
                Text("Export Complete")
                    .font(ClypraFont.sans(18, weight: .bold))
                    .foregroundColor(p.textPrimary)
                Spacer()
                Button {
                    store.exportStage = .idle
                    store.isExportPresented = false
                } label: {
                    Text("Done")
                        .font(ClypraFont.sans(14, weight: .bold))
                        .foregroundColor(p.accentPrimary)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 18)
            .frame(height: 54)

            ScrollView(showsIndicators: false) {
                VStack(spacing: 16) {
                    // Live Looping Video Preview of the REAL Exported MP4
                    if let url = store.exportOutputUrl {
                        ZStack(alignment: .bottomTrailing) {
                            ExportPreviewPlayerView(url: url, muted: previewMuted)
                                .frame(height: 240)
                                .frame(maxWidth: .infinity)
                                .background(Color.black)
                                .clipShape(RoundedRectangle(cornerRadius: 16))
                                .overlay(RoundedRectangle(cornerRadius: 16).stroke(hairline, lineWidth: 0.8))

                            Button {
                                previewMuted.toggle()
                                store.haptic(0)
                            } label: {
                                Image(systemName: previewMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                                    .font(.system(size: 13, weight: .bold))
                                    .foregroundColor(.white)
                                    .frame(width: 34, height: 34)
                                    .background(Color.black.opacity(0.64))
                                    .clipShape(Circle())
                            }
                            .buttonStyle(.plain)
                            .padding(10)
                            .accessibilityLabel(previewMuted ? "Unmute preview" : "Mute preview")
                        }
                    }

                    // Success Badge & Auto-Save Status
                    VStack(spacing: 8) {
                        HStack(spacing: 8) {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 22))
                                .foregroundColor(p.success)
                                .scaleEffect(checkPopped ? 1.0 : 0.45)
                                .animation(.spring(response: 0.42, dampingFraction: 0.62), value: checkPopped)
                            Text(store.exportOutputUrl?.lastPathComponent ?? proj?.name ?? "Clypra Export")
                                .font(ClypraFont.sans(16, weight: .bold))
                                .foregroundColor(p.textPrimary)
                                .lineLimit(1)
                        }

                        if savingToPhotos {
                            HStack(spacing: 6) {
                                ProgressView().scaleEffect(0.7).tint(p.accentPrimary)
                                Text("Saving to Photos › Clypra…")
                                    .font(ClypraFont.sans(11.5, weight: .semibold))
                            }
                            .foregroundColor(p.accentPrimary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(p.accentPrimary.opacity(0.14))
                            .clipShape(Capsule())
                        } else if let msg = photosSavedMsg {
                            HStack(spacing: 6) {
                                Image(systemName: photosSaved ? "checkmark.circle.fill" : "exclamationmark.circle")
                                    .font(.system(size: 12))
                                Text(msg)
                                    .font(ClypraFont.sans(11.5, weight: .semibold))
                                if !photosSaved, let url = store.exportOutputUrl {
                                    Button("Retry") {
                                        savingToPhotos = true
                                        VideoExportEngine.saveToPhotosLibrary(fileUrl: url) { ok, retryMsg in
                                            savingToPhotos = false
                                            photosSaved = ok
                                            photosSavedMsg = retryMsg
                                            if ok { store.haptic(1) }
                                        }
                                    }
                                    .font(ClypraFont.sans(11.5, weight: .bold))
                                    .foregroundColor(p.accentPrimary)
                                    .buttonStyle(.plain)
                                }
                            }
                            .foregroundColor(photosSaved ? p.success : p.warning)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background((photosSaved ? p.success : p.warning).opacity(0.14))
                            .clipShape(Capsule())
                        }
                    }

                    // 6-Cell Output Spec Grid
                    VStack(spacing: 12) {
                        HStack(spacing: 0) {
                            metricCell("Resolution", "\(Int(outSize.width))×\(Int(outSize.height))", p: p)
                            Rectangle().fill(hairline).frame(width: 0.7, height: 28)
                            metricCell("Frame Rate", "\(store.exportConfig.fps) fps", p: p)
                            Rectangle().fill(hairline).frame(width: 0.7, height: 28)
                            metricCell("Codec", codecLabel, p: p)
                        }
                        Rectangle().fill(hairline).frame(height: 0.5)
                        HStack(spacing: 0) {
                            metricCell("Duration", store.formatTimecode(proj?.totalDurationSec ?? 0), p: p)
                            Rectangle().fill(hairline).frame(width: 0.7, height: 28)
                            metricCell("File Size", String(format: "%.1f MB", actualMb), p: p)
                            Rectangle().fill(hairline).frame(width: 0.7, height: 28)
                            metricCell("Render Time", fmtExportSec(store.exportElapsedSec), p: p)
                        }
                    }
                    .padding(14)
                    .background(p.surfaceCard)
                    .overlay(RoundedRectangle(cornerRadius: 15).stroke(hairline, lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 15))
                }
                .padding(.horizontal, 16)
                .padding(.top, 4)
                .padding(.bottom, 18)
            }

            // Action Footer
            VStack(spacing: 10) {
                Rectangle().fill(hairline).frame(height: 0.6)
                Button {
                    store.haptic(0)
                    if let url = store.exportOutputUrl {
                        PlatformShareHelper.shareItems([url])
                    }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "square.and.arrow.up").font(.system(size: 14, weight: .bold))
                        Text("Share MP4").font(ClypraFont.sans(15, weight: .bold))
                    }
                    .foregroundColor(p.accentOnPrimary)
                    .frame(maxWidth: .infinity)
                    .frame(height: 50)
                    .background(p.accentPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 16)

                HStack(spacing: 10) {
                    Button {
                        store.haptic(0)
                        store.preferredSendMode = "export"
                        store.exportStage = .idle
                        store.isExportPresented = false
                        store.activeSheet = .sendToDesktop
                    } label: {
                        HStack(spacing: 6) {
                            ClypraIcon(name: .launchPhoneTransfer, size: 15)
                            Text("Send to Desktop")
                                .font(ClypraFont.sans(12.5, weight: .semibold))
                        }
                        .foregroundColor(p.textPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .background(p.surfaceCard)
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(hairline, lineWidth: 0.7))
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)

                    Button {
                        store.haptic(0)
                        store.exportStage = .idle
                    } label: {
                        Text("New Export")
                            .font(ClypraFont.sans(12.5, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 44)
                            .background(p.surfaceCard)
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(hairline, lineWidth: 0.7))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
            }
            .background(p.bgCanvas)
        }
    }

    // MARK: - Phase 4: Failed

    private func failedStage(p: ClypraPalette) -> some View {
        let hairline = p.isDark ? Color.white.opacity(0.08) : p.borderDefault
        let code = ExportErrorCode(rawValue: store.exportFailureCode) ?? .unknown

        return VStack(spacing: 0) {
            HStack {
                Text("Export Failed")
                    .font(ClypraFont.sans(18, weight: .bold))
                    .foregroundColor(p.textPrimary)
                Spacer()
                Button {
                    store.exportStage = .idle
                    store.isExportPresented = false
                } label: {
                    ClypraIcon(name: .close, size: 15)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(p.surfaceRaised)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 18)
            .frame(height: 54)

            Spacer()

            VStack(spacing: 18) {
                ZStack {
                    Circle().fill(p.danger.opacity(0.14)).frame(width: 84, height: 84)
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 42))
                        .foregroundColor(p.danger)
                }

                VStack(spacing: 5) {
                    Text("Something stopped the export")
                        .font(ClypraFont.sans(20, weight: .bold))
                        .foregroundColor(p.textPrimary)
                    Text("Your project is completely safe and unchanged.")
                        .font(ClypraFont.sans(13))
                        .foregroundColor(p.textMuted)
                }

                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Text(code.rawValue)
                            .font(ClypraFont.mono(10.5, weight: .bold))
                            .foregroundColor(p.danger)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(p.danger.opacity(0.14))
                            .clipShape(Capsule())
                        Spacer()
                        Button {
                            let report = ExportPreflight.scrubbedDiagnostics(
                                project: proj,
                                config: store.exportConfig,
                                code: code,
                                detail: store.exportFailureReason,
                                device: effectiveDevice
                            )
                            UIPasteboard.general.string = report
                            copiedDiagnostics = true
                            store.haptic(0)
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: copiedDiagnostics ? "checkmark" : "doc.on.doc")
                                    .font(.system(size: 11, weight: .semibold))
                                Text(copiedDiagnostics ? "Copied" : "Copy diagnostics")
                                    .font(ClypraFont.sans(11.5, weight: .semibold))
                            }
                            .foregroundColor(copiedDiagnostics ? p.success : p.accentPrimary)
                        }
                        .buttonStyle(.plain)
                    }

                    Text(store.exportFailureReason)
                        .font(ClypraFont.mono(11.5))
                        .foregroundColor(p.textPrimary.opacity(0.9))
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(14)
                .background(p.danger.opacity(0.08))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.danger.opacity(0.30), lineWidth: 0.7))
                .clipShape(RoundedRectangle(cornerRadius: 14))
                .padding(.horizontal, 20)
            }

            Spacer()

            VStack(spacing: 10) {
                Button {
                    copiedDiagnostics = false
                    store.scenario.exportShouldFail = false
                    switch code {
                    case .lowDiskSpace:
                        store.exportConfig.resolution = "720p"
                        store.exportConfig.quality = "Balanced"
                    case .unsupportedCodec:
                        store.exportConfig.resolution = "1080p"
                        store.exportConfig.fps = 30
                        store.exportConfig.codec = "h264"
                    case .missingMedia, .emptyTimeline:
                        store.exportStage = .idle
                        store.isExportPresented = false
                        return
                    default:
                        break
                    }
                    store.exportProgress = 0
                    store.exportStage = .running
                } label: {
                    Text(code.recommendedAction)
                        .font(ClypraFont.sans(15, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 50)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                }
                .buttonStyle(.plain)

                Button {
                    store.exportStage = .idle
                } label: {
                    Text("Adjust Export Settings")
                        .font(ClypraFont.sans(13.5, weight: .semibold))
                        .foregroundColor(p.textMuted)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .background(p.surfaceCard)
                        .overlay(RoundedRectangle(cornerRadius: 13).stroke(hairline, lineWidth: 0.7))
                        .clipShape(RoundedRectangle(cornerRadius: 13))
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 22)
        }
    }

    // MARK: - Helpers & Export Task

    @MainActor
    private func handleStageChange() async {
        if store.exportStage == .running {
            startedAt = Date()
            photosSaved = false
            photosSavedMsg = nil
            savingToPhotos = false
            checkPopped = false
            copiedDiagnostics = false
            previewMuted = true

            #if DEBUG
            if store.scenario.exportShouldFail {
                try? await Task.sleep(nanoseconds: 350_000_000)
                store.exportFailureCode = ExportErrorCode.muxOrIntegrity.rawValue
                store.exportFailureReason = "Simulated storage/encoder error (debug scenario)."
                store.exportStage = .failed
                return
            }
            #endif

            guard let proj = store.activeProject else {
                store.exportFailureCode = ExportErrorCode.emptyTimeline.rawValue
                store.exportFailureReason = "No active project to export."
                store.exportStage = .failed
                return
            }

            VideoExportEngine.shared.exportProject(
                proj,
                config: store.exportConfig,
                isOnline: store.effectiveIsOnline,
                unavailableEffects: store.catalogRepo.unavailableAppliedItems(for: proj),
                onProgress: { prog, label in
                    store.exportProgress = Double(prog)
                    store.exportStageLabel = label
                },
                onComplete: { url, bytes in
                    store.exportElapsedSec = max(0.1, Date().timeIntervalSince(startedAt))
                    store.exportOutputUrl = url
                    store.exportActualBytes = bytes
                    store.exportProgress = 1.0
                    store.exportStage = .complete
                    store.haptic(1)
                    savingToPhotos = true
                    VideoExportEngine.saveToPhotosLibrary(fileUrl: url) { ok, msg in
                        savingToPhotos = false
                        photosSaved = ok
                        photosSavedMsg = msg
                    }
                },
                onFailure: { reason in
                    store.exportFailureCode = ExportErrorCode.unknown.rawValue
                    store.exportFailureReason = reason
                    store.exportStage = .failed
                },
                onFailureWithCode: { code, reason in
                    store.exportFailureCode = code.rawValue
                    store.exportFailureReason = reason
                    store.exportStage = .failed
                }
            )
        } else if store.exportStage == .complete {
            try? await Task.sleep(nanoseconds: 40_000_000)
            checkPopped = true
        }
    }

    private func summaryBadges(project: Project?) -> [String] {
        guard let proj = project else { return [] }
        var out: [String] = []
        if let lutClip = proj.clips.first(where: { $0.kind == .filter && $0.filterPreset != "None" && !$0.filterPreset.isEmpty })
            ?? proj.clips.first(where: { $0.filterPreset != "None" && !$0.filterPreset.isEmpty }) {
            out.append("LUT: \(friendlyLutLabel(lutClip.filterPreset))")
        }
        let fxCount = proj.clips.filter { ($0.effectKind != "None" && !$0.effectKind.isEmpty) || !($0.bodyEffectKind?.isEmpty ?? true) }.count
        if fxCount > 0 { out.append("FX (\(fxCount))") }
        let textCount = proj.clips.filter { $0.kind == .text }.count
        if textCount > 0 { out.append("Text (\(textCount))") }
        let capCount = proj.clips.filter { $0.kind == .caption }.count
        if capCount > 0 { out.append("Captions (\(capCount))") }
        let kfCount = proj.clips.reduce(0) { $0 + $1.keyframes.count }
        if kfCount > 0 { out.append("Keyframes (\(kfCount))") }
        let mutedCount = proj.tracks.filter { $0.muted }.count
        if mutedCount > 0 { out.append("Muted (\(mutedCount))") }
        return out
    }

    private func segmentedRow(
        title: String,
        options: [(String, String)],
        selected: String,
        p: ClypraPalette,
        onSelect: @escaping (String) -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title)
                .font(ClypraFont.sans(11.5, weight: .semibold))
                .foregroundColor(p.textMuted)
            HStack(spacing: 6) {
                ForEach(options, id: \.0) { opt in
                    let active = opt.0 == selected
                    Button { onSelect(opt.0) } label: {
                        VStack(spacing: 2) {
                            Text(opt.0)
                                .font(ClypraFont.sans(12.5, weight: active ? .bold : .semibold))
                                .foregroundColor(active ? p.accentPrimary : p.textPrimary)
                            Text(opt.1)
                                .font(ClypraFont.sans(9.5, weight: .medium))
                                .foregroundColor(active ? p.accentPrimary.opacity(0.84) : p.textMuted)
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10)
                                .stroke(active ? p.accentPrimary : Color.clear, lineWidth: 1.2)
                        )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func stepChip(_ title: String, active: Bool, done: Bool, p: ClypraPalette) -> some View {
        HStack(spacing: 4) {
            if done {
                Image(systemName: "checkmark").font(.system(size: 8.5, weight: .bold))
            } else if active {
                Circle().fill(p.accentPrimary).frame(width: 5, height: 5)
            }
            Text(title).font(ClypraFont.sans(10.5, weight: active || done ? .bold : .medium))
        }
        .foregroundColor(done ? p.success : (active ? p.accentPrimary : p.textMuted))
        .padding(.horizontal, 9)
        .padding(.vertical, 5)
        .background(done ? p.success.opacity(0.14) : (active ? p.accentPrimary.opacity(0.16) : p.surfaceCard))
        .clipShape(Capsule())
    }

    private func metricCell(_ label: String, _ value: String, p: ClypraPalette) -> some View {
        VStack(spacing: 2) {
            Text(label)
                .font(ClypraFont.sans(10, weight: .medium))
                .foregroundColor(p.textMuted)
            Text(value)
                .font(ClypraFont.mono(12.5, weight: .bold))
                .foregroundColor(p.textPrimary)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
    }
}
