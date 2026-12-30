import SwiftUI
import UIKit

private enum ExportPreset: String, CaseIterable, Identifiable {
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
        case .draft: return "720p · Fast"
        case .social: return "1080p · Best"
        case .studio4K: return "4K · Master"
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

    func matches(_ config: ExportConfig) -> Bool {
        config.resolution == resolution && config.fps == fps && config.quality == quality
    }
}

private func exportFriendlyFilterLabel(_ raw: String) -> String {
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

private func exportEstimatedBitrateMbps(_ config: ExportConfig) -> Double {
    let base: Double = config.resolution == "4K" ? 32.0 : (config.resolution == "1080p" ? 12.0 : 5.5)
    let fpsMult: Double = config.fps == 60 ? 1.45 : (config.fps == 24 ? 0.9 : 1.0)
    let qMult: Double = config.quality == "Master" ? 1.5 : (config.quality == "Balanced" ? 0.72 : 1.0)
    return base * fpsMult * qMult
}

private func exportFormatDuration(_ sec: Double) -> String {
    let total = max(0, Int(sec.rounded(.down)))
    let m = total / 60
    let s = total % 60
    return String(format: "%02d:%02d", m, s)
}

struct ExportSettingsSheetView: View {
    @ObservedObject var store: PrototypeStore

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA)
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let hairline = isDark ? Color.white.opacity(0.07) : p.borderDefault
        let proj = store.activeProject
        let canExport = (proj?.clips.isEmpty == false)
        let outSize = VideoExportEngine.resolveRenderSize(
            aspectRatio: proj?.aspectRatio ?? store.defaultAspect,
            resolution: store.exportConfig.resolution
        )
        let estMb = VideoExportEngine.estimateSizeMb(project: proj, config: store.exportConfig)
        let estMbps = exportEstimatedBitrateMbps(store.exportConfig)
        let badges = projectSummaryBadges(project: proj)

        VStack(spacing: 0) {
            SheetDragHandlePill(palette: p)

            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 8) {
                        Text("Export Video")
                            .font(ClypraFont.sans(20, weight: .bold))
                            .tracking(-0.4)
                            .foregroundColor(p.textPrimary)
                        Text("H.264 · MP4")
                            .font(ClypraFont.mono(9.5, weight: .bold))
                            .foregroundColor(p.accentPrimary)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 3)
                            .background(p.accentPrimary.opacity(0.14))
                            .clipShape(Capsule())
                    }
                    Text("\(String(Int(outSize.width)))×\(String(Int(outSize.height))) · \(store.exportConfig.fps) fps · \(store.exportConfig.quality)")
                        .font(ClypraFont.sans(12))
                        .foregroundColor(p.textMuted)
                }
                Spacer()
                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 15)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 32, height: 32)
                        .background(glassBg)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 18)
            .padding(.bottom, 12)

            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 10) {
                    // Live Project Summary Card
                    if let proj = proj {
                        HStack(spacing: 12) {
                            let thumbW: CGFloat = proj.aspectRatio == "16:9" || proj.aspectRatio == "21:9" ? 72 : 48
                            let thumbH: CGFloat = proj.aspectRatio == "16:9" || proj.aspectRatio == "21:9" ? 44 : 64
                            ProjectPosterImage(store: store, project: proj, showPlayFallback: true)
                                .frame(width: thumbW, height: thumbH)
                                .clipShape(RoundedRectangle(cornerRadius: 9))
                                .overlay(RoundedRectangle(cornerRadius: 9).stroke(hairline, lineWidth: 0.7))

                            VStack(alignment: .leading, spacing: 4) {
                                Text(proj.name)
                                    .font(ClypraFont.sans(14, weight: .bold))
                                    .foregroundColor(p.textPrimary)
                                    .lineLimit(1)
                                Text("\(proj.aspectRatio) · \(store.formatTimecode(proj.totalDurationSec)) · \(proj.clips.count) clip\(proj.clips.count == 1 ? "" : "s")")
                                    .font(ClypraFont.sans(11.5, weight: .medium))
                                    .foregroundColor(p.textMuted)
                                if !badges.isEmpty {
                                    ScrollView(.horizontal, showsIndicators: false) {
                                        HStack(spacing: 5) {
                                            ForEach(badges, id: \.self) { label in
                                                Text(label)
                                                    .font(ClypraFont.sans(10, weight: .semibold))
                                                    .foregroundColor(p.textPrimary.opacity(0.88))
                                                    .padding(.horizontal, 7)
                                                    .padding(.vertical, 2.5)
                                                    .background(isDark ? Color.white.opacity(0.08) : Color.black.opacity(0.06))
                                                    .clipShape(Capsule())
                                            }
                                        }
                                    }
                                }
                            }
                            Spacer(minLength: 0)
                        }
                        .padding(10)
                        .background(cardBg)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(hairline, lineWidth: 0.7))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                    }

                    // Quick One-Tap Presets
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Quick Preset")
                            .font(ClypraFont.sans(11.5, weight: .semibold))
                            .foregroundColor(p.textMuted)
                            .padding(.horizontal, 2)
                        HStack(spacing: 8) {
                            ForEach(ExportPreset.allCases) { preset in
                                let active = preset.matches(store.exportConfig)
                                Button {
                                    store.haptic(0)
                                    withAnimation(.easeOut(duration: 0.18)) {
                                        store.exportConfig.resolution = preset.resolution
                                        store.exportConfig.fps = preset.fps
                                        store.exportConfig.quality = preset.quality
                                    }
                                } label: {
                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack(spacing: 4) {
                                            Image(systemName: preset.icon)
                                                .font(.system(size: 10, weight: .bold))
                                            Text(preset.title)
                                                .font(ClypraFont.sans(12.5, weight: .bold))
                                        }
                                        .foregroundColor(active ? p.accentPrimary : p.textPrimary)
                                        Text(preset.subtitle)
                                            .font(ClypraFont.sans(10.5, weight: .medium))
                                            .foregroundColor(active ? p.accentPrimary.opacity(0.85) : p.textMuted)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 9)
                                    .background(active ? p.accentPrimary.opacity(0.16) : cardBg)
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 11)
                                            .stroke(active ? p.accentPrimary : hairline, lineWidth: active ? 1.2 : 0.7)
                                    )
                                    .clipShape(RoundedRectangle(cornerRadius: 11))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    if store.scenario.lowBattery {
                        HStack(spacing: 8) {
                            Image(systemName: "exclamationmark.triangle.fill")
                                .font(.system(size: 13))
                                .foregroundColor(p.warning)
                            Text("Battery low (11%). 1080p uses noticeably less power than 4K.")
                                .font(ClypraFont.sans(11.5, weight: .medium))
                                .foregroundColor(p.textPrimary)
                        }
                        .padding(11)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.warning.opacity(0.14))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.warning.opacity(0.35), lineWidth: 0.7))
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                    }

                    // Detailed Controls Card
                    VStack(alignment: .leading, spacing: 10) {
                        segmentedGroup(
                            title: "Resolution",
                            options: [("720p", "HD · Small"), ("1080p", "FHD · Best"), ("4K", "UHD · Crisp")],
                            selected: store.exportConfig.resolution,
                            p: p
                        ) { val in
                            store.haptic(0)
                            withAnimation(.easeOut(duration: 0.16)) { store.exportConfig.resolution = val }
                        }
                        Rectangle().fill(hairline).frame(height: 0.5)
                        segmentedGroup(
                            title: "Frame Rate",
                            options: [("24 fps", "Cinema"), ("30 fps", "Standard"), ("60 fps", "Smooth")],
                            selected: "\(store.exportConfig.fps) fps",
                            p: p
                        ) { val in
                            store.haptic(0)
                            withAnimation(.easeOut(duration: 0.16)) { store.exportConfig.fps = Int(val.prefix(2)) ?? 30 }
                        }
                        Rectangle().fill(hairline).frame(height: 0.5)
                        segmentedGroup(
                            title: "Quality",
                            options: [("Balanced", "Compact"), ("High", "Sharp"), ("Master", "Maximum")],
                            selected: store.exportConfig.quality,
                            p: p
                        ) { val in
                            store.haptic(0)
                            withAnimation(.easeOut(duration: 0.16)) { store.exportConfig.quality = val }
                        }
                    }
                    .padding(12)
                    .background(cardBg)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(hairline, lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 14))

                    // Destination folder confirmation (always auto-saved)
                    HStack(spacing: 10) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 8)
                                .fill(p.success.opacity(0.14))
                                .frame(width: 30, height: 30)
                            Image(systemName: "folder.fill")
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundColor(p.success)
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Auto-saved to Photos › Clypra")
                                .font(ClypraFont.sans(13, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                            Text("Saved automatically when export finishes")
                                .font(ClypraFont.sans(10.5))
                                .foregroundColor(p.textMuted)
                        }
                        Spacer()
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 15))
                            .foregroundColor(p.success)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(cardBg)
                    .overlay(RoundedRectangle(cornerRadius: 13).stroke(hairline, lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 13))

                    // Estimate Summary Strip
                    HStack {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Estimated output")
                                .font(ClypraFont.sans(11, weight: .medium))
                                .foregroundColor(p.textMuted)
                            Text(String(format: "%d×%d · ~%.1f Mbps · Originals only", Int(outSize.width), Int(outSize.height), estMbps))
                                .font(ClypraFont.sans(11))
                                .foregroundColor(p.textPrimary.opacity(0.8))
                        }
                        Spacer()
                        Text(String(format: "~%.1f MB", estMb))
                            .font(ClypraFont.mono(14, weight: .bold))
                            .foregroundColor(p.textPrimary)
                    }
                    .padding(.horizontal, 4)
                    .padding(.top, 2)
                }
                .padding(.horizontal, 18)
                .padding(.bottom, 14)
            }

            // Sticky Primary CTA
            VStack(spacing: 0) {
                Rectangle().fill(hairline).frame(height: 0.5)
                Button {
                    guard canExport else { return }
                    store.haptic(1)
                    store.activeSheet = nil
                    store.exportProgress = 0
                    store.exportOutputUrl = nil
                    store.exportActualBytes = 0
                    store.exportStageLabel = "Preparing timeline…"
                    store.exportStage = .running
                } label: {
                    HStack(spacing: 8) {
                        ClypraIcon(name: .export, size: 16)
                        Text(canExport ? "Export Video" : "Add Clips to Export")
                            .font(ClypraFont.sans(14.5, weight: .bold))
                        if canExport {
                            Spacer()
                            Text(String(format: "~%.1f MB", estMb))
                                .font(ClypraFont.mono(11.5, weight: .bold))
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3.5)
                                .background(p.accentOnPrimary.opacity(0.16))
                                .clipShape(Capsule())
                        }
                    }
                    .foregroundColor(p.accentOnPrimary)
                    .padding(.horizontal, 18)
                    .frame(maxWidth: .infinity)
                    .frame(height: 50)
                    .background(canExport ? p.accentPrimary : p.accentPrimary.opacity(0.45))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
                .buttonStyle(.plain)
                .disabled(!canExport)
                .padding(.horizontal, 18)
                .padding(.top, 12)
                .padding(.bottom, 16)
            }
            .background(isDark ? p.surfaceCard : Color.white)
        }
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(696), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }

    private func projectSummaryBadges(project: Project?) -> [String] {
        guard let proj = project else { return [] }
        var out: [String] = []
        if let lutClip = proj.clips.first(where: { $0.filterPreset != "None" && !$0.filterPreset.isEmpty }) {
            out.append("LUT: \(exportFriendlyFilterLabel(lutClip.filterPreset))")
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

    private func segmentedGroup(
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
                        VStack(spacing: 1.5) {
                            Text(opt.0)
                                .font(ClypraFont.sans(12.5, weight: active ? .bold : .semibold))
                                .foregroundColor(active ? p.accentPrimary : p.textPrimary)
                            Text(opt.1)
                                .font(ClypraFont.sans(9.5, weight: .medium))
                                .foregroundColor(active ? p.accentPrimary.opacity(0.82) : p.textMuted)
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 41)
                        .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceCard)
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
}

struct ExportOverlayView: View {
    @ObservedObject var store: PrototypeStore
    @State private var photosSaved: Bool = false
    @State private var photosSavedMsg: String? = nil
    @State private var savingToPhotos: Bool = false
    @State private var confirmCancel: Bool = false
    @State private var startedAt: Date = Date()
    @State private var checkPopped: Bool = false
    @State private var copiedError: Bool = false

    private var stageStepIndex: Int {
        if store.exportProgress >= 0.99 || store.exportStage == .complete { return 2 }
        if store.exportProgress >= 0.08 { return 1 }
        return 0
    }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let proj = store.activeProject
        let seedColor = Color(hex: proj?.clips.first?.colorSeedHex ?? 0x2B4C7E)
        let cardBg = isDark ? p.surfaceCard.opacity(0.96) : Color.white.opacity(0.98)
        let hairline = isDark ? Color.white.opacity(0.08) : p.borderDefault
        let outSize = VideoExportEngine.resolveRenderSize(
            aspectRatio: proj?.aspectRatio ?? store.defaultAspect,
            resolution: store.exportConfig.resolution
        )

        ZStack {
            // Solid ambient studio backdrop + full hit-testing barrier
            ZStack {
                (isDark ? Color(hex: 0x06080B) : Color(hex: 0xEEF2F7))
                    .opacity(0.96)
                RadialGradient(
                    colors: [
                        (store.exportStage == .complete ? p.success : (store.exportStage == .failed ? p.danger : seedColor)).opacity(isDark ? 0.24 : 0.14),
                        Color.clear
                    ],
                    center: .center,
                    startRadius: 20,
                    endRadius: 340
                )
            }
            .ignoresSafeArea()
            .contentShape(Rectangle())
            .onTapGesture {}
            .highPriorityGesture(DragGesture(minimumDistance: 0))

            VStack(spacing: 18) {
                switch store.exportStage {
                case .running:
                    TimelineView(.periodic(from: .now, by: 0.25)) { ctx in
                        let elapsed = max(0, ctx.date.timeIntervalSince(startedAt))
                        let etaText: String = {
                            guard store.exportProgress >= 0.10, elapsed >= 0.8 else { return "Calculating…" }
                            let totalEst = elapsed / max(0.05, store.exportProgress)
                            let rem = max(0, totalEst - elapsed)
                            return "~\(exportFormatDuration(rem))"
                        }()

                        VStack(spacing: 18) {
                            ZStack {
                                Circle()
                                    .stroke(p.accentPrimary.opacity(0.10), lineWidth: 16)
                                    .frame(width: 132, height: 132)
                                Circle()
                                    .stroke(p.surfaceRaised, lineWidth: 7)
                                    .frame(width: 124, height: 124)
                                Circle()
                                    .trim(from: 0, to: CGFloat(min(1.0, max(0.02, store.exportProgress))))
                                    .stroke(
                                        AngularGradient(
                                            gradient: Gradient(colors: [p.accentSoft, p.accentPrimary]),
                                            center: .center
                                        ),
                                        style: StrokeStyle(lineWidth: 7, lineCap: .round)
                                    )
                                    .rotationEffect(.degrees(-90))
                                    .frame(width: 124, height: 124)
                                    .animation(.easeOut(duration: 0.25), value: store.exportProgress)
                                VStack(spacing: 2) {
                                    Text("\(Int((store.exportProgress * 100).rounded()))%")
                                        .font(ClypraFont.mono(28, weight: .bold))
                                        .foregroundColor(p.textPrimary)
                                    Text("\(store.exportConfig.resolution) · \(store.exportConfig.fps)")
                                        .font(ClypraFont.mono(10, weight: .semibold))
                                        .foregroundColor(p.textMuted)
                                }
                            }

                            VStack(spacing: 5) {
                                Text(store.exportStageLabel)
                                    .font(ClypraFont.sans(17, weight: .bold))
                                    .foregroundColor(p.textPrimary)
                                    .multilineTextAlignment(.center)
                                if let name = proj?.name {
                                    Text(name)
                                        .font(ClypraFont.sans(12, weight: .medium))
                                        .foregroundColor(p.textMuted)
                                        .lineLimit(1)
                                }
                            }

                            // 3-step live pipeline indicator
                            HStack(spacing: 6) {
                                stepPill(title: "Prepare", active: stageStepIndex == 0, done: stageStepIndex > 0, p: p)
                                stepPill(title: "Render", active: stageStepIndex == 1, done: stageStepIndex > 1, p: p)
                                stepPill(title: "Finalize", active: stageStepIndex == 2, done: false, p: p)
                            }

                            // Elapsed / ETA Strip
                            HStack(spacing: 0) {
                                metricBlock(label: "Elapsed", value: exportFormatDuration(elapsed), p: p)
                                Rectangle().fill(hairline).frame(width: 0.7, height: 24)
                                metricBlock(label: "Remaining", value: etaText, p: p)
                                Rectangle().fill(hairline).frame(width: 0.7, height: 24)
                                metricBlock(label: "Output", value: "\(String(Int(outSize.width)))×\(String(Int(outSize.height)))", p: p)
                            }
                            .padding(.vertical, 10)
                            .background(p.surfaceRaised.opacity(isDark ? 0.7 : 0.9))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(hairline, lineWidth: 0.7))
                            .clipShape(RoundedRectangle(cornerRadius: 12))

                            HStack(spacing: 6) {
                                Circle()
                                    .fill(p.success)
                                    .frame(width: 6, height: 6)
                                Text("Original media · keeping screen awake")
                                    .font(ClypraFont.sans(11.5))
                                    .foregroundColor(p.textMuted)
                            }

                            Button {
                                if store.exportProgress > 0.15 {
                                    confirmCancel = true
                                } else {
                                    VideoExportEngine.shared.cancel()
                                    store.exportStage = .idle
                                }
                            } label: {
                                Text("Cancel Export")
                                    .font(ClypraFont.sans(13, weight: .semibold))
                                    .foregroundColor(p.textPrimary.opacity(0.88))
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 44)
                                    .background(p.surfaceRaised)
                                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(hairline, lineWidth: 0.8))
                                    .clipShape(RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                case .complete:
                    let actualMb = Double(store.exportActualBytes) / 1_048_576.0
                    VStack(spacing: 16) {
                        ZStack {
                            Circle()
                                .fill(p.success.opacity(0.14))
                                .frame(width: 78, height: 78)
                                .scaleEffect(checkPopped ? 1.0 : 0.65)
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 52))
                                .foregroundColor(p.success)
                                .scaleEffect(checkPopped ? 1.0 : 0.4)
                        }
                        .animation(.spring(response: 0.42, dampingFraction: 0.62), value: checkPopped)

                        VStack(spacing: 4) {
                            Text("Export Complete")
                                .font(ClypraFont.sans(22, weight: .bold))
                                .tracking(-0.4)
                                .foregroundColor(p.textPrimary)
                            Text(proj?.name ?? "Clypra Export")
                                .font(ClypraFont.sans(12.5, weight: .medium))
                                .foregroundColor(p.textMuted)
                                .lineLimit(1)
                        }

                        // Compact Spec Summary Grid
                        VStack(spacing: 10) {
                            HStack(spacing: 0) {
                                metricBlock(label: "Resolution", value: "\(String(Int(outSize.width)))×\(String(Int(outSize.height)))", p: p)
                                Rectangle().fill(hairline).frame(width: 0.7, height: 26)
                                metricBlock(label: "Frame Rate", value: "\(store.exportConfig.fps) fps", p: p)
                            }
                            Rectangle().fill(hairline).frame(height: 0.5)
                            HStack(spacing: 0) {
                                metricBlock(label: "Duration", value: store.formatTimecode(proj?.totalDurationSec ?? 0), p: p)
                                Rectangle().fill(hairline).frame(width: 0.7, height: 26)
                                metricBlock(label: "File Size", value: String(format: "%.1f MB", actualMb), p: p)
                            }
                        }
                        .padding(12)
                        .background(p.surfaceRaised.opacity(isDark ? 0.75 : 0.95))
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(hairline, lineWidth: 0.7))
                        .clipShape(RoundedRectangle(cornerRadius: 14))

                        if savingToPhotos {
                            HStack(spacing: 6) {
                                ProgressView()
                                    .scaleEffect(0.7)
                                    .tint(p.accentPrimary)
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

                        // Primary Action (already auto-saved to Photos › Clypra)
                        Button {
                            store.haptic(0)
                            if let url = store.exportOutputUrl {
                                PlatformShareHelper.shareItems([url])
                            } else {
                                let title = proj?.name ?? "Clypra Export"
                                PlatformShareHelper.shareItems(["\(title) (\(store.exportConfig.resolution) \(store.exportConfig.fps)fps)"])
                            }
                        } label: {
                            HStack(spacing: 7) {
                                Image(systemName: "square.and.arrow.up")
                                    .font(.system(size: 14, weight: .bold))
                                Text("Share MP4")
                                    .font(ClypraFont.sans(14, weight: .bold))
                            }
                            .foregroundColor(p.accentOnPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 48)
                            .background(p.accentPrimary)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)

                        // Send to Desktop Direct Handoff (LocalSend v2)
                        Button {
                            store.haptic(0)
                            store.preferredSendMode = "export"
                            store.exportStage = .idle
                            store.activeSheet = .sendToDesktop
                        } label: {
                            HStack(spacing: 7) {
                                ClypraIcon(name: .launchPhoneTransfer, size: 15)
                                Text("Send to Desktop (Wi-Fi)")
                                    .font(ClypraFont.sans(12.5, weight: .semibold))
                            }
                            .foregroundColor(p.textPrimary.opacity(0.9))
                            .frame(maxWidth: .infinity)
                            .frame(height: 40)
                            .background(p.surfaceRaised.opacity(0.7))
                            .overlay(RoundedRectangle(cornerRadius: 11).stroke(hairline, lineWidth: 0.7))
                            .clipShape(RoundedRectangle(cornerRadius: 11))
                        }
                        .buttonStyle(.plain)

                        Button {
                            store.exportStage = .idle
                        } label: {
                            Text("Done")
                                .font(ClypraFont.sans(13.5, weight: .semibold))
                                .foregroundColor(p.textMuted)
                                .padding(.vertical, 4)
                        }
                        .buttonStyle(.plain)
                    }

                case .failed:
                    VStack(spacing: 16) {
                        ZStack {
                            Circle()
                                .fill(p.danger.opacity(0.14))
                                .frame(width: 76, height: 76)
                            Image(systemName: "exclamationmark.triangle.fill")
                                .font(.system(size: 40))
                                .foregroundColor(p.danger)
                        }
                        VStack(spacing: 4) {
                            Text("Export Failed")
                                .font(ClypraFont.sans(22, weight: .bold))
                                .foregroundColor(p.textPrimary)
                            Text("Your project is completely safe and unchanged.")
                                .font(ClypraFont.sans(12))
                                .foregroundColor(p.textMuted)
                        }

                        VStack(alignment: .leading, spacing: 8) {
                            Text(store.exportFailureReason)
                                .font(ClypraFont.mono(11, weight: .regular))
                                .foregroundColor(p.textPrimary.opacity(0.9))
                                .multilineTextAlignment(.leading)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            Button {
                                UIPasteboard.general.string = store.exportFailureReason
                                copiedError = true
                                store.haptic(0)
                            } label: {
                                HStack(spacing: 5) {
                                    Image(systemName: copiedError ? "checkmark" : "doc.on.doc")
                                        .font(.system(size: 11, weight: .semibold))
                                    Text(copiedError ? "Error copied" : "Copy error details")
                                        .font(ClypraFont.sans(11, weight: .semibold))
                                }
                                .foregroundColor(copiedError ? p.success : p.accentPrimary)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(12)
                        .background(p.danger.opacity(0.08))
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.danger.opacity(0.28), lineWidth: 0.7))
                        .clipShape(RoundedRectangle(cornerRadius: 12))

                        Button {
                            copiedError = false
                            store.scenario.exportShouldFail = false
                            store.exportConfig.resolution = "1080p"
                            store.exportProgress = 0
                            store.exportStage = .running
                        } label: {
                            Text("Retry at 1080p")
                                .font(ClypraFont.sans(14, weight: .bold))
                                .foregroundColor(p.accentOnPrimary)
                                .frame(maxWidth: .infinity)
                                .frame(height: 46)
                                .background(p.accentPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)

                        HStack(spacing: 10) {
                            Button {
                                store.exportStage = .idle
                                store.activeSheet = .exportSettings
                            } label: {
                                Text("Export Settings")
                                    .font(ClypraFont.sans(13, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 42)
                                    .background(p.surfaceRaised)
                                    .overlay(RoundedRectangle(cornerRadius: 11).stroke(hairline, lineWidth: 0.7))
                                    .clipShape(RoundedRectangle(cornerRadius: 11))
                            }
                            .buttonStyle(.plain)

                            Button {
                                store.exportStage = .idle
                            } label: {
                                Text("Close")
                                    .font(ClypraFont.sans(13, weight: .semibold))
                                    .foregroundColor(p.textMuted)
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 42)
                                    .background(p.surfaceRaised.opacity(0.6))
                                    .overlay(RoundedRectangle(cornerRadius: 11).stroke(hairline, lineWidth: 0.7))
                                    .clipShape(RoundedRectangle(cornerRadius: 11))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                case .idle:
                    EmptyView()
                }
            }
            .padding(22)
            .frame(maxWidth: 360)
            .background(cardBg)
            .overlay(RoundedRectangle(cornerRadius: 24).stroke(hairline, lineWidth: 0.9))
            .clipShape(RoundedRectangle(cornerRadius: 24))
            .shadow(color: Color.black.opacity(isDark ? 0.45 : 0.14), radius: 28, x: 0, y: 12)
            .padding(.horizontal, 22)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .zIndex(999)
        .alert("Cancel export?", isPresented: $confirmCancel) {
            Button("Stop Export", role: .destructive) {
                VideoExportEngine.shared.cancel()
                store.exportStage = .idle
            }
            Button("Keep Exporting", role: .cancel) {}
        } message: {
            Text("Progress (\(Int((store.exportProgress * 100).rounded()))%) will be discarded. Your project stays saved.")
        }
        .task(id: store.exportStage) {
            if store.exportStage == .running {
                startedAt = Date()
                photosSaved = false
                photosSavedMsg = nil
                savingToPhotos = false
                checkPopped = false
                copiedError = false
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
                        store.haptic(1)
                        savingToPhotos = true
                        VideoExportEngine.saveToPhotosLibrary(fileUrl: url) { ok, msg in
                            savingToPhotos = false
                            photosSaved = ok
                            photosSavedMsg = msg
                        }
                    },
                    onFailure: { reason in
                        store.exportFailureReason = reason
                        store.exportStage = .failed
                    }
                )
            } else if store.exportStage == .complete {
                try? await Task.sleep(nanoseconds: 40_000_000)
                checkPopped = true
            }
        }
    }

    private func stepPill(title: String, active: Bool, done: Bool, p: ClypraPalette) -> some View {
        HStack(spacing: 4) {
            if done {
                Image(systemName: "checkmark")
                    .font(.system(size: 8.5, weight: .bold))
            } else if active {
                Circle()
                    .fill(p.accentPrimary)
                    .frame(width: 5, height: 5)
            }
            Text(title)
                .font(ClypraFont.sans(10.5, weight: active || done ? .bold : .medium))
        }
        .foregroundColor(done ? p.success : (active ? p.accentPrimary : p.textMuted))
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(done ? p.success.opacity(0.14) : (active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised.opacity(0.7)))
        .clipShape(Capsule())
    }

    private func metricBlock(label: String, value: String, p: ClypraPalette) -> some View {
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

struct SendToDesktopSheetView: View {
    @ObservedObject var store: PrototypeStore
    @StateObject private var client = LocalSendClient()
    @State private var sendMode: String = "project" // "project" | "export" | "file"
    @State private var manualHost: String = ""
    @State private var didScan: Bool = false
    @State private var showAnyFilePicker: Bool = false
    @State private var pickedFile: LocalSendFileSpec? = nil

    private var payloadFiles: [LocalSendFileSpec] {
        if sendMode == "file" {
            return pickedFile.map { [$0] } ?? []
        }
        if sendMode == "export" {
            return LocalSendClient.latestExportFile().map { [$0] } ?? []
        }
        guard let proj = store.activeProject ?? store.projects.first else { return [] }
        return LocalSendClient.collectProjectFiles(project: proj)
    }

    private var payloadSizeLabel: String {
        let bytes = payloadFiles.reduce(Int64(0)) { $0 + $1.sizeBytes }
        if bytes <= 0 { return "0 MB" }
        return String(format: "%.1f MB", Double(bytes) / 1_048_576.0)
    }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA)
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let files = payloadFiles

        VStack(alignment: .leading, spacing: 12) {
            SheetDragHandlePill(palette: p)

            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Send to Desktop").font(ClypraFont.sans(20, weight: .bold)).tracking(-0.4).foregroundColor(p.textPrimary)
                    Text("LocalSend v2 · Direct Wi-Fi handoff").font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                }
                Spacer()
                Button {
                    client.cancel()
                    store.activeSheet = nil
                } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(glassBg)
                        .clipShape(Circle())
                }
            }

            HStack(spacing: 8) {
                payloadPill(id: "project", title: "Project Bundle", p: p, isDark: isDark)
                payloadPill(id: "export", title: "Latest Export", p: p, isDark: isDark)
                payloadPill(id: "file", title: "Any File", p: p, isDark: isDark)
            }

            HStack {
                Text(files.isEmpty
                     ? (sendMode == "export" ? "No exported MP4 found yet." : (sendMode == "file" ? "Tap Any File to pick a file." : "Project has no files."))
                     : (sendMode == "file" ? "\(files[0].fileName) · \(payloadSizeLabel)" : "\(files.count) file\(files.count == 1 ? "" : "s") · \(payloadSizeLabel)"))
                    .font(ClypraFont.sans(11, weight: .medium))
                    .foregroundColor(p.textMuted)
                Spacer()
                if client.phase == .idle {
                    Button {
                        Task { await client.discoverPeers() }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.clockwise").font(.system(size: 10, weight: .bold))
                            Text("Rescan").font(ClypraFont.sans(11, weight: .semibold))
                        }
                        .foregroundColor(p.accentPrimary)
                    }
                    .buttonStyle(.plain)
                }
            }

            phaseCard(p: p, cardBg: cardBg)

            ScrollView(showsIndicators: false) {
                VStack(spacing: 8) {
                    if client.peers.isEmpty && client.phase == .idle {
                        VStack(spacing: 6) {
                            Text("No Clypra Desktop detected on LAN")
                                .font(ClypraFont.sans(13, weight: .bold)).foregroundColor(p.textPrimary)
                            Text("Open Clypra Desktop on the same Wi-Fi, or enter its IP below.")
                                .font(ClypraFont.sans(11.5)).foregroundColor(p.textMuted).multilineTextAlignment(.center)
                        }
                        .padding(.vertical, 16)
                        .frame(maxWidth: .infinity)
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                    } else {
                        ForEach(client.peers) { peer in
                            peerRow(peer: peer, files: files, p: p, cardBg: cardBg)
                        }
                    }
                }
            }

            HStack(spacing: 8) {
                TextField("192.168.1.25:53317", text: $manualHost)
                    .font(ClypraFont.mono(12))
                    .foregroundColor(p.textPrimary)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .padding(.horizontal, 12).frame(height: 40)
                    .background(cardBg)
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(p.borderDefault.opacity(0.5), lineWidth: 0.7))
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                Button {
                    let raw = manualHost
                    Task { _ = await client.connectManual(raw) }
                } label: {
                    Text("Connect")
                        .font(ClypraFont.sans(12, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 14).frame(height: 40)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
                .disabled(manualHost.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(500)])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .task {
            if !didScan {
                didScan = true
                if store.preferredSendMode != "project" {
                    sendMode = store.preferredSendMode
                    store.preferredSendMode = "project"
                }
                await client.discoverPeers()
            }
        }
        .fileImporter(isPresented: $showAnyFilePicker, allowedContentTypes: [.item], allowsMultipleSelection: false) { result in
            guard case .success(let urls) = result, let url = urls.first else { return }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("localsend_tmp", isDirectory: true)
            try? FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
            let safeName = url.lastPathComponent.isEmpty ? "shared_file" : url.lastPathComponent
            let dest = tmpDir.appendingPathComponent(safeName)
            try? FileManager.default.removeItem(at: dest)
            do {
                try FileManager.default.copyItem(at: url, to: dest)
                let size = ((try? FileManager.default.attributesOfItem(atPath: dest.path))?[.size] as? NSNumber)?.int64Value ?? 0
                if size > 0 {
                    if let prev = pickedFile, prev.fileURL != dest {
                        try? FileManager.default.removeItem(at: prev.fileURL)
                    }
                    pickedFile = LocalSendFileSpec(
                        id: "picked-\(safeName)",
                        fileName: safeName,
                        fileURL: dest,
                        sizeBytes: size,
                        mimeType: LocalSendHelpers.mimeTypeForFileName(safeName)
                    )
                    sendMode = "file"
                } else {
                    try? FileManager.default.removeItem(at: dest)
                }
            } catch {
                try? FileManager.default.removeItem(at: dest)
            }
        }
        .onDisappear {
            if let prev = pickedFile {
                try? FileManager.default.removeItem(at: prev.fileURL)
            }
            client.cancel()
        }
    }

    private func peerRow(peer: LocalSendPeer, files: [LocalSendFileSpec], p: ClypraPalette, cardBg: Color) -> some View {
        Button {
            let toSend = payloadFiles
            Task { await client.sendFiles(toSend, to: peer) }
        } label: {
            HStack(spacing: 12) {
                ZStack {
                    RoundedRectangle(cornerRadius: 10).fill(p.accentPrimary.opacity(0.14)).frame(width: 38, height: 38)
                    Image(systemName: "desktopcomputer").font(.system(size: 16, weight: .semibold)).foregroundColor(p.accentPrimary)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(peer.alias).font(ClypraFont.sans(13.5, weight: .bold)).foregroundColor(p.textPrimary)
                    Text("\(peer.deviceModel ?? "Desktop") · \(peer.ip):\(String(peer.port))")
                        .font(ClypraFont.mono(10.5)).foregroundColor(p.textMuted)
                }
                Spacer()
                Text("Send")
                    .font(ClypraFont.sans(12, weight: .bold))
                    .foregroundColor(p.accentOnPrimary)
                    .padding(.horizontal, 12).frame(height: 30)
                    .background(p.accentPrimary)
                    .clipShape(Capsule())
            }
            .padding(10)
            .background(cardBg)
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(p.borderDefault.opacity(0.5), lineWidth: 0.7))
            .clipShape(RoundedRectangle(cornerRadius: 13))
        }
        .buttonStyle(.plain)
        .disabled(files.isEmpty || client.phase == .waitingApproval)
    }

    private func payloadPill(id: String, title: String, p: ClypraPalette, isDark: Bool) -> some View {
        let on = sendMode == id
        let bg: Color = on ? p.accentPrimary : (isDark ? p.surfaceRaised : Color(hex: 0xF3F6FA))
        let fg: Color = on ? p.accentOnPrimary : p.textPrimary
        return Button {
            if id == "file" {
                showAnyFilePicker = true
            } else {
                sendMode = id
            }
            store.haptic(0)
        } label: {
            Text(title)
                .font(ClypraFont.sans(12, weight: on ? .bold : .medium))
                .foregroundColor(fg)
                .frame(maxWidth: .infinity).frame(height: 36)
                .background(bg)
                .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private func phaseCard(p: ClypraPalette, cardBg: Color) -> some View {
        switch client.phase {
        case .idle:
            EmptyView()
        case .scanning:
            HStack(spacing: 10) {
                ProgressView().scaleEffect(0.8)
                Text("Scanning local Wi-Fi for Clypra Desktop…")
                    .font(ClypraFont.sans(12, weight: .medium)).foregroundColor(p.textPrimary)
                Spacer()
                Button("Stop") { client.cancel() }
                    .font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.textMuted)
            }
            .padding(10).background(cardBg).clipShape(RoundedRectangle(cornerRadius: 10))
        case .waitingApproval:
            HStack(spacing: 10) {
                ProgressView().scaleEffect(0.8)
                Text("Waiting for approval on Desktop…")
                    .font(ClypraFont.sans(12, weight: .medium)).foregroundColor(p.textPrimary)
                Spacer()
                Button("Cancel") { client.cancel() }
                    .font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.danger)
            }
            .padding(10).background(cardBg).clipShape(RoundedRectangle(cornerRadius: 10))
        case .uploading(let progress, let fileName):
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Sending \(fileName)…").font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.textPrimary).lineLimit(1)
                    Spacer()
                    Text("\(Int((progress * 100).rounded()))%").font(ClypraFont.mono(11)).foregroundColor(p.accentPrimary)
                }
                ProgressView(value: progress).tint(p.accentPrimary)
                Button("Cancel") { client.cancel() }
                    .font(ClypraFont.sans(11, weight: .semibold)).foregroundColor(p.danger)
            }
            .padding(10).background(cardBg).clipShape(RoundedRectangle(cornerRadius: 10))
        case .complete(let count):
            HStack(spacing: 8) {
                Image(systemName: "checkmark.circle.fill").foregroundColor(Color(hex: 0x22C55E))
                Text("Sent \(count) file\(count == 1 ? "" : "s") to Clypra Desktop.")
                    .font(ClypraFont.sans(12, weight: .bold)).foregroundColor(p.textPrimary)
                Spacer()
            }
            .padding(10).background(cardBg).clipShape(RoundedRectangle(cornerRadius: 10))
        case .failed(let msg):
            HStack(spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill").foregroundColor(p.danger)
                Text(msg).font(ClypraFont.sans(11.5)).foregroundColor(p.danger).lineLimit(2)
                Spacer()
            }
            .padding(10).background(cardBg).clipShape(RoundedRectangle(cornerRadius: 10))
        }
    }
}
