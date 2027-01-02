import SwiftUI

private enum CaptionStyleCategory: String, CaseIterable {
    case plain = "Plain"
    case highlight = "Highlight"
}

/// Mobile caption preset picker and on-device generation flow.
struct CaptionsStudioSheetView: View {
    @ObservedObject var store: PrototypeStore

    @State private var styleCategory: CaptionStyleCategory = .plain
    @State private var selectedSourceClipId: String? = nil

    @State private var selectedBuiltIn: BuiltInCaptionStyle? = nil
    @State private var plainStyles: [PlainCaptionStyle] = []
    @State private var selectedPlain: PlainCaptionStyle? = nil
    @State private var selectedHighlight: CaptionHighlightStyle? = nil
    @State private var highlightStyles: [CaptionHighlightStyle] = []
    @State private var selectedApiItem: CatalogItem? = nil
    @State private var selectedApiRawJson: String? = nil
    @State private var apiItems: [CatalogItem] = []

    @State private var selectedFont: String = "Outfit"
    @State private var activeHex: String = "#FACC15"
    @State private var inactiveHex: String = "#FFFFFF"
    @State private var bgEnabled: Bool = false
    @State private var isUpper: Bool = true
    @State private var fontSizePx: Double = 54
    @State private var applyToAll: Bool = true
    @State private var kineticTemplateJson: String? = nil
    @State private var isBuildingKineticStyle: Bool = false

    @State private var cueInput: String = ""
    @State private var statusBanner: String? = nil
    @State private var didInit: Bool = false
    @State private var showModelManagement: Bool = false
    @ObservedObject private var whisper = WhisperModelManager.shared

    private var captionClips: [Clip] {
        (store.activeProject?.clips ?? []).filter { $0.kind == .caption }.sorted { $0.startTimeSec < $1.startTimeSec }
    }

    private var editingCaption: Clip? {
        guard let c = store.selectedClip, c.kind == .caption else { return nil }
        return c
    }

    private var sourceClips: [Clip] {
        guard let project = store.activeProject else { return [] }
        return project.clips.filter { clip in
            let audioTrack = project.resolvedBinAssets.first(where: { $0.id == clip.mediaAssetId })?.hasAudio
            return (clip.kind == .audio || (clip.kind == .video && audioTrack != false)) &&
                clip.volume > 0 && clip.mediaAssetId?.isEmpty == false
        }
    }

    private var selectedSourceClip: Clip? {
        sourceClips.first { $0.id == selectedSourceClipId }
    }

    private var resolvedStyleJson: String {
        if styleCategory == .highlight, let selectedHighlight { return selectedHighlight.toPresetJson(fontFamily: selectedFont, fontSizePx: fontSizePx) }
        let base: String? = selectedApiRawJson ?? (selectedPlain ?? plainStyles.first)?.toPresetJson(fontFamilyOverride: selectedFont, fontSizeOverride: fontSizePx) ?? selectedBuiltIn?.toPresetJson()
        return SubtitleTools.applyOverrides(
            baseJson: base,
            fontFamily: selectedFont,
            inactiveHex: inactiveHex,
            activeHex: activeHex,
            bgEnabled: bgEnabled,
            uppercase: isUpper,
            fontSizePx: fontSizePx
        )
    }

    private var resolvedStyleLabel: String {
        if kineticTemplateJson != nil { return "Kinetic Intro Pop" }
        if styleCategory == .highlight { return selectedHighlight?.name ?? "Word Highlight" }
        return selectedApiItem?.title ?? selectedPlain?.name ?? plainStyles.first?.name ?? selectedBuiltIn?.name ?? "Classic Yellow"
    }

    private var previewSampleText: String {
        return "Stay sharp"
    }

    private var hasSelectedStyle: Bool {
        if styleCategory == .plain { return selectedPlain != nil || selectedApiItem != nil }
        return selectedHighlight != nil
    }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        VStack(spacing: 12) {
            // Header
            HStack {
                Text(editingCaption != nil ? "Edit Caption" : "Captions Studio")
                    .font(ClypraFont.sans(18, weight: .bold))
                    .foregroundColor(p.textPrimary)
                Spacer()
                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 32, height: 32)
                        .background(glassBg)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }

            categoryTabs(p: p)

            ScrollView(showsIndicators: false) {
                stylesTab(p: p)
                    .padding(.bottom, 12)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .background(isDark ? p.surfaceCard : Color.white)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if editingCaption != nil || hasSelectedStyle {
                actionDock(p: p)
                    .background(isDark ? p.surfaceCard : Color.white)
                    .overlay(alignment: .top) { Rectangle().fill(p.borderDefault.opacity(0.65)).frame(height: 0.75) }
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.easeInOut(duration: 0.18), value: hasSelectedStyle)
        .presentationDetents([.large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .sheet(isPresented: $showModelManagement) {
            CaptionModelManagementSheet(whisper: whisper, palette: p)
                .presentationDetents([.medium, .large])
                .presentationCornerRadius(ClypraRadius.sheet)
        }
        .onAppear {
            if !didInit {
                didInit = true
                if let e = editingCaption {
                    cueInput = e.textContent
                    applyToAll = false
                    if let sj = e.captionStyleJson, let data = sj.data(using: .utf8),
                       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                        if let f = obj["fontFamily"] as? String { selectedFont = f.replacingOccurrences(of: " Variable", with: "") }
                        if let act = (obj["activeColor"] as? String) ?? (obj["captionActiveColor"] as? String) { activeHex = act }
                        if let inc = (obj["inactiveColor"] as? String) ?? (obj["fillColor"] as? String) { inactiveHex = inc }
                        bgEnabled = (obj["backgroundEnabled"] as? Bool) ?? (obj["panelEnabled"] as? Bool) ?? false
                        if let tf = obj["textTransform"] as? String { isUpper = tf == "uppercase" }
                    }
                }
                selectedSourceClipId = (store.selectedClip.flatMap { candidate in
                    sourceClips.contains(where: { $0.id == candidate.id }) ? candidate.id : nil
                })
                let cached = RemoteCatalogClient.loadCache(kind: .captionStyle)
                if !cached.isEmpty { apiItems = cached }
                if let url = Bundle.main.url(forResource: "highlight-v1", withExtension: "json", subdirectory: "caption-presets"),
                   let data = try? Data(contentsOf: url) {
                    highlightStyles = CaptionHighlightStyle.decode(data)
                    if let selectedId = editingCaption?.captionStyleJson.flatMap({ json -> String? in
                        guard let data = json.data(using: .utf8), let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
                        return object["id"] as? String
                    }), let saved = highlightStyles.first(where: { $0.id == selectedId }) {
                        selectedHighlight = saved
                        styleCategory = .highlight
                    }
                }
                if let url = Bundle.main.url(forResource: "plain-v1", withExtension: "json", subdirectory: "caption-presets"),
                   let data = try? Data(contentsOf: url) {
                    plainStyles = PlainCaptionStyle.decode(data)
                    let savedId = editingCaption?.captionStyleJson.flatMap { json -> String? in
                        guard let data = json.data(using: .utf8), let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
                        return object["id"] as? String
                    }
                    if let saved = plainStyles.first(where: { $0.id == savedId }) {
                        selectedPlain = saved
                    }
                }
                if store.scenario.isOnline {
                    Task {
                        if let live = await RemoteCatalogClient.fetchCaptionStyles(), !live.isEmpty {
                            await MainActor.run { apiItems = live }
                        }
                    }
                }
            }
        }
    }

    private func handlePrimaryApply() {
        guard let caption = editingCaption else { return }
        store.updateCaptionCue(
            clipId: caption.id,
            text: cueInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : cueInput,
            styleLabel: resolvedStyleLabel,
            styleJson: resolvedStyleJson,
            applyStyleToAll: false,
            revisionId: selectedApiItem?.revisionId,
            contentHash: selectedApiItem?.contentHash,
            kineticTemplateJson: kineticTemplateJson
        )
        store.activeSheet = nil
    }

    // MARK: - Tab 1: Styles
    private func categoryTabs(p: ClypraPalette) -> some View {
        HStack(spacing: 5) {
            ForEach(CaptionStyleCategory.allCases, id: \.self) { category in
                let active = styleCategory == category
                Button {
                    styleCategory = category
                    store.haptic(0)
                } label: {
                    HStack(spacing: 7) {
                        Image(systemName: category == .plain ? "text.alignleft" : "sparkles")
                            .font(.system(size: 12, weight: .bold))
                        Text(category.rawValue)
                            .font(ClypraFont.sans(13, weight: active ? .bold : .semibold))
                    }
                    .foregroundColor(active ? p.accentOnPrimary : p.textMuted)
                    .frame(maxWidth: .infinity).frame(height: 42)
                    .background {
                        RoundedRectangle(cornerRadius: 12)
                            .fill(active ? LinearGradient(colors: [p.accentPrimary, p.accentPrimary.opacity(0.78)], startPoint: .topLeading, endPoint: .bottomTrailing) : LinearGradient(colors: [p.surfaceRaised, p.surfaceRaised], startPoint: .top, endPoint: .bottom))
                    }
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(active ? p.accentPrimary.opacity(0.85) : p.borderDefault.opacity(0.55), lineWidth: 0.8))
                }.buttonStyle(.plain)
            }
        }
        .padding(4)
        .background(p.surfaceRaised.opacity(0.7))
        .clipShape(RoundedRectangle(cornerRadius: 15))
    }

    private func stylesTab(p: ClypraPalette) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if styleCategory == .plain {
                let mergedApi = apiItems.filter { api in !plainStyles.contains(where: { $0.id == api.id }) }
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                    ForEach(plainStyles, id: \.id) { style in
                        let active = selectedApiItem == nil && selectedPlain?.id == style.id
                        Button {
                            selectedPlain = active ? nil : style
                            selectedBuiltIn = nil
                            selectedApiItem = nil
                            selectedApiRawJson = nil
                            selectedHighlight = nil
                            kineticTemplateJson = nil
                            if !active {
                                selectedFont = style.fontFamily.replacingOccurrences(of: " Variable", with: "")
                                fontSizePx = style.fontSize
                                inactiveHex = style.fillColor
                                activeHex = style.fillColor
                                bgEnabled = style.backgroundColor != nil
                                isUpper = false
                            }
                            store.haptic(0)
                        } label: {
                            VStack(spacing: 6) {
                                CaptionSwatchView(
                                    text: "Stay sharp",
                                    styleJson: style.toPresetJson(fontFamilyOverride: style.fontFamily, fontSizeOverride: style.fontSize),
                                    activeWordIdx: -1
                                ) {
                                    Text("Stay sharp")
                                        .font(ClypraFont.sans(16, weight: .bold))
                                        .foregroundColor(p.textPrimary.opacity(0.85))
                                        .lineLimit(1)
                                }
                                Text(style.name).font(ClypraFont.sans(11.5, weight: active ? .bold : .medium)).foregroundColor(active ? p.textPrimary : p.textMuted).lineLimit(1)
                            }.frame(maxWidth: .infinity).frame(height: 110).padding(.horizontal, 10)
                                .background(p.surfaceRaised.opacity(active ? 0.92 : 0.55)).clipShape(RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(active ? p.accentPrimary : p.borderDefault.opacity(0.55), lineWidth: active ? 1.6 : 0.75))
                        }.buttonStyle(.plain)
                    }
                    ForEach(mergedApi, id: \.id) { item in
                        let active = selectedApiItem?.id == item.id
                        Button {
                            if active {
                                selectedApiItem = nil
                                selectedApiRawJson = nil
                            } else {
                                selectedApiItem = item
                                selectedPlain = nil
                                selectedHighlight = nil
                                selectedBuiltIn = nil
                                selectedApiRawJson = nil
                                Task {
                                    if let raw = await RemoteCatalogClient.fetchCaptionStyleSpec(id: item.id, revisionId: item.revisionId) {
                                        await MainActor.run {
                                            guard selectedApiItem?.id == item.id else { return }
                                            selectedApiRawJson = raw
                                            if let data = raw.data(using: .utf8),
                                               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                                                if let f = obj["fontFamily"] as? String { selectedFont = f.replacingOccurrences(of: " Variable", with: "") }
                                                if let fs = obj["fontSize"] as? Double, fs > 0 { fontSizePx = fs }
                                                let fill = (obj["fillColor"] as? String) ?? (obj["inactiveColor"] as? String) ?? "#FFFFFF"
                                                inactiveHex = fill
                                                let act = (obj["captionActiveColor"] as? String) ?? (obj["activeColor"] as? String) ?? ""
                                                activeHex = act.isEmpty ? fill : act
                                                bgEnabled = (obj["panelEnabled"] as? Bool) ?? (obj["backgroundEnabled"] as? Bool) ?? false
                                                isUpper = ((obj["textTransform"] as? String) ?? "") != "none"
                                            }
                                        }
                                    }
                                }
                            }
                            store.haptic(0)
                        } label: {
                            VStack(spacing: 6) {
                                RemoteCaptionSwatchView(item: item, text: "Stay sharp") {
                                    Text("Stay sharp")
                                        .font(ClypraFont.sans(16, weight: .bold))
                                        .foregroundColor(p.textPrimary.opacity(0.85))
                                        .lineLimit(1)
                                }
                                Text(item.title).font(ClypraFont.sans(11.5, weight: active ? .bold : .medium)).foregroundColor(active ? p.textPrimary : p.textMuted).lineLimit(1)
                            }.frame(maxWidth: .infinity).frame(height: 110).padding(.horizontal, 10)
                                .background(p.surfaceRaised.opacity(active ? 0.92 : 0.55)).clipShape(RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(active ? p.accentPrimary : p.borderDefault.opacity(0.55), lineWidth: active ? 1.6 : 0.75))
                        }.buttonStyle(.plain)
                    }
                }
            } else {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                    ForEach(highlightStyles) { style in
                        let active = selectedHighlight?.id == style.id
                        Button {
                            selectedHighlight = active ? nil : style
                            selectedPlain = nil
                            selectedApiItem = nil
                            selectedApiRawJson = nil
                            selectedBuiltIn = nil
                            kineticTemplateJson = nil
                            selectedFont = style.fontFamily.replacingOccurrences(of: " Variable", with: "")
                            fontSizePx = 54
                            store.haptic(0)
                        } label: {
                            VStack(spacing: 6) {
                                CaptionSwatchView(
                                    text: "Stay sharp",
                                    styleJson: style.toPresetJson(fontFamily: style.fontFamily, fontSizePx: 54),
                                    activeWordIdx: 1
                                ) {
                                    highlightCardPreview(style)
                                }
                                Text(style.name).font(ClypraFont.sans(11, weight: active ? .bold : .medium)).foregroundColor(active ? p.textPrimary : p.textMuted).lineLimit(1)
                            }.frame(maxWidth: .infinity).frame(height: 122).padding(.horizontal, 10)
                                .background(p.surfaceRaised.opacity(active ? 0.92 : 0.55)).clipShape(RoundedRectangle(cornerRadius: 12))
                                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(active ? p.accentPrimary : p.borderDefault.opacity(0.55), lineWidth: active ? 1.6 : 0.75))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func actionDock(p: ClypraPalette) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            CaptionLivePreviewStage(
                text: previewSampleText,
                styleJson: resolvedStyleJson,
                badgeLabel: resolvedStyleLabel,
                accent: p.accentPrimary,
                isAnimated: styleCategory == .highlight
            )
            if editingCaption == nil {
                HStack(spacing: 8) {
                    HStack(spacing: 8) {
                        Image(systemName: "film").foregroundColor(p.accentPrimary)
                        Text(selectedSourceClip?.name ?? "No audible clip selected")
                            .foregroundColor(selectedSourceClip == nil ? p.textMuted : p.textPrimary)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                    }
                    .font(ClypraFont.sans(12, weight: .medium))
                    .padding(.horizontal, 11).frame(height: 38)
                    .background(p.surfaceRaised).clipShape(RoundedRectangle(cornerRadius: 10))

                    Button {
                        showModelManagement = true
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "slider.horizontal.3").font(.system(size: 11, weight: .semibold))
                            Text(whisper.isInstalled(whisper.selectedModelId) ? whisper.selectedModelId.capitalized : "Models")
                                .font(ClypraFont.sans(11.5, weight: .semibold)).lineLimit(1)
                        }
                        .foregroundColor(p.textPrimary)
                        .padding(.horizontal, 11).frame(height: 38)
                        .background(p.surfaceRaised).clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(p.borderDefault.opacity(0.65), lineWidth: 0.75))
                    }
                    .buttonStyle(.plain)
                }
            }

            HStack(spacing: 8) {
                Button {
                    if editingCaption != nil { handlePrimaryApply() }
                    else if whisper.isInstalled(whisper.selectedModelId) { generateCaptions() }
                    else { showModelManagement = true }
                } label: {
                    HStack(spacing: 7) {
                        if whisper.isTranscribing { ProgressView().tint(p.accentOnPrimary) }
                        else { Image(systemName: editingCaption != nil ? "checkmark" : (whisper.isInstalled(whisper.selectedModelId) ? "waveform.badge.mic" : "slider.horizontal.3" )).font(.system(size: 13, weight: .bold)) }
                        Text(editingCaption != nil ? "Save Caption" : (whisper.isTranscribing ? "Generating captions…" : (whisper.isInstalled(whisper.selectedModelId) ? "Generate captions" : "Manage model")))
                            .font(ClypraFont.sans(13, weight: .bold))
                    }
                    .foregroundColor(p.accentOnPrimary)
                    .frame(maxWidth: .infinity).frame(height: 44)
                    .background(editingCaption != nil || (selectedSourceClip != nil && whisper.isInstalled(whisper.selectedModelId) && !whisper.isTranscribing) ? p.accentPrimary : p.textMuted.opacity(0.38))
                    .clipShape(RoundedRectangle(cornerRadius: 11))
                }
                .buttonStyle(.plain)
                .disabled(editingCaption == nil && whisper.isInstalled(whisper.selectedModelId) && (selectedSourceClip == nil || whisper.isTranscribing))

                if whisper.isTranscribing {
                    Button {
                        whisper.cancelTranscription()
                    } label: {
                        Text("Cancel")
                            .font(ClypraFont.sans(12.5, weight: .bold))
                            .foregroundColor(p.danger)
                            .padding(.horizontal, 14).frame(height: 44)
                            .background(p.surfaceRaised).clipShape(RoundedRectangle(cornerRadius: 11))
                            .overlay(RoundedRectangle(cornerRadius: 11).strokeBorder(p.danger.opacity(0.45), lineWidth: 0.9))
                    }
                    .buttonStyle(.plain)
                }
            }

            if whisper.isDownloading {
                HStack(spacing: 7) {
                    ProgressView().tint(p.accentPrimary)
                    Text(whisper.downloadStatus.isEmpty ? "Downloading speech model…" : whisper.downloadStatus)
                        .font(ClypraFont.sans(10)).foregroundColor(p.textMuted).lineLimit(1)
                    Spacer(minLength: 0)
                    Button("Cancel") { whisper.cancelDownload() }
                        .font(ClypraFont.sans(10, weight: .semibold)).foregroundColor(p.danger).buttonStyle(.plain)
                }
            }
            if let banner = statusBanner, !banner.isEmpty {
                let isErr = banner.hasPrefix("Could not") || banner.hasPrefix("No speech") || banner.hasPrefix("[") || banner == whisper.lastError
                Text(banner).font(ClypraFont.sans(10.5, weight: .medium))
                    .foregroundColor(isErr ? p.danger : p.textMuted)
                    .lineLimit(2)
            } else if let error = whisper.lastError, !error.isEmpty {
                Text(error).font(ClypraFont.sans(10.5, weight: .medium))
                    .foregroundColor(p.danger)
                    .lineLimit(2)
            }
        }
        .padding(.horizontal, 14).padding(.top, 10).padding(.bottom, 8)
    }

    private func generateCaptions() {
        guard let target = selectedSourceClip else {
            statusBanner = "Select a video or audio clip first."
            return
        }
        Task {
            let result = await whisper.transcribe(clip: target)
            switch result {
            case .success(let cues):
                store.importCaptionCues(
                    cues,
                    styleLabel: resolvedStyleLabel,
                    styleJson: resolvedStyleJson,
                    revisionId: selectedApiItem?.revisionId,
                    contentHash: selectedApiItem?.contentHash
                )
                statusBanner = "Generated \(cues.count) captions from \(target.name)."
            case .failure(let error):
                statusBanner = error.localizedDescription
            }
        }
    }

    @ViewBuilder
    private func highlightCardPreview(_ style: CaptionHighlightStyle) -> some View {
        let color = Color(hex: UInt32(style.color.dropFirst(), radix: 16) ?? 0xFFD166)
        let textColor = Color(hex: UInt32((style.textColor ?? "#FFD166").dropFirst(), radix: 16) ?? 0xFFD166)
        HStack(spacing: 5) {
            Text("Stay")
            Text("sharp")
                .foregroundColor(style.kind == "word-color" || style.kind == "glow" ? color : textColor)
                .shadow(color: style.kind == "glow" ? color.opacity(0.9) : .clear, radius: style.kind == "glow" ? 5 : 0)
                .padding(.horizontal, ["pill", "block", "inverted", "outline"].contains(style.kind) ? 4 : 1)
                .padding(.vertical, ["pill", "block", "inverted", "outline"].contains(style.kind) ? 2 : 0)
                .background {
                    if style.kind == "pill" {
                        Capsule().fill(color.opacity(0.85))
                    } else if style.kind == "block" || style.kind == "inverted" {
                        RoundedRectangle(cornerRadius: 4).fill(color)
                    }
                }
                .overlay {
                    if style.kind == "outline" {
                        RoundedRectangle(cornerRadius: 5).stroke(color, lineWidth: 1.8)
                    }
                }
                .overlay(alignment: .bottom) {
                    if style.kind == "marker" {
                        Capsule().fill(color.opacity(0.78)).frame(height: 6).offset(y: 1)
                    } else if style.kind == "underline" || style.kind == "baseline" {
                        Rectangle().fill(color).frame(height: style.kind == "baseline" ? 4 : 2.2).offset(y: 2)
                    } else if style.kind == "double-underline" {
                        VStack(spacing: 2) { Rectangle().fill(color).frame(height: 1.8); Rectangle().fill(color).frame(height: 1.8) }
                            .frame(height: 5).offset(y: 3)
                    }
                }
        }
        .font(ClypraFont.sans(18, weight: .bold))
        .foregroundColor(Color.white)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .frame(maxWidth: .infinity)
    }
}

private struct CaptionLivePreviewStage: View {
    let text: String
    let styleJson: String
    let badgeLabel: String
    let accent: Color
    let isAnimated: Bool

    @State private var activeIdx: Int = 0
    @State private var lastImg: UIImage? = nil
    @State private var lastKey: String = ""

    private var words: [String] {
        text.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }
    }

    var body: some View {
        let key = "\(text.hashValue)||\(styleJson.hashValue)||\(isAnimated)"
        let safeIdx = !isAnimated || words.isEmpty ? -1 : (activeIdx % max(1, words.count))
        let display = StudioTextEffectRenderer.shared.cachedCaptionFrame(text: text, styleJson: styleJson, activeWordIdx: safeIdx)
            ?? (lastKey == key ? lastImg : nil)

        ZStack {
            Canvas { ctx, size in
                let c1 = Color(hex: 0x0F1620)
                let c2 = Color(hex: 0x192330)
                ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(c1))
                let tile: CGFloat = 10
                for r in 0..<Int(ceil(size.height / tile)) {
                    for c in 0..<Int(ceil(size.width / tile)) where (r + c) % 2 == 1 {
                        ctx.fill(Path(CGRect(x: CGFloat(c) * tile, y: CGFloat(r) * tile, width: tile, height: tile)), with: .color(c2))
                    }
                }
            }

            VStack(spacing: 0) {
                HStack {
                    Text("CAPTION PREVIEW")
                        .font(ClypraFont.sans(8.5, weight: .bold)).tracking(0.6).foregroundColor(.white.opacity(0.55))
                    Spacer()
                    Text(badgeLabel)
                        .font(ClypraFont.sans(9.5, weight: .semibold)).foregroundColor(accent)
                        .padding(.horizontal, 8).padding(.vertical, 2.5)
                        .background(accent.opacity(0.14)).clipShape(Capsule())
                }
                .padding(.horizontal, 12).padding(.top, 9)

                Spacer()
                if let img = display {
                    Image(uiImage: img)
                        .resizable()
                        .interpolation(.high)
                        .aspectRatio(contentMode: .fit)
                        .frame(maxWidth: .infinity, maxHeight: 74)
                        .padding(.horizontal, 12)
                } else {
                    Text(text)
                        .font(ClypraFont.sans(14, weight: .bold)).foregroundColor(.white.opacity(0.85))
                        .lineLimit(2).multilineTextAlignment(.center).padding(.horizontal, 14)
                }
                Spacer()
            }
        }
        .frame(height: 122)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.white.opacity(0.1), lineWidth: 0.75))
        .task(id: key) {
            lastKey = key
            if !isAnimated {
                activeIdx = 0
                StudioTextEffectRenderer.shared.renderCaptionFrame(
                    text: text, styleJson: styleJson, activeWordIdx: -1,
                    durationMs: 1, persistToDisk: false
                ) { img in
                    if let img, lastKey == key { lastImg = img }
                }
                return
            }
            let count = max(1, words.count)
            while !Task.isCancelled {
                let idx = activeIdx % count
                StudioTextEffectRenderer.shared.renderCaptionFrame(
                    text: text, styleJson: styleJson, activeWordIdx: idx,
                    durationMs: Double(count) * 420.0, persistToDisk: idx == min(1, count - 1)
                ) { img in
                    if let img, lastKey == key { lastImg = img }
                }
                try? await Task.sleep(nanoseconds: 420_000_000)
                activeIdx = (idx + 1) % count
            }
        }
    }
}

@MainActor
private struct CaptionModelManagementSheet: View {
    @ObservedObject var whisper: WhisperModelManager
    let palette: ClypraPalette

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                Image(systemName: "waveform.badge.mic")
                    .font(.system(size: 19, weight: .semibold))
                    .foregroundColor(palette.accentPrimary)
                    .frame(width: 42, height: 42)
                    .background(palette.accentPrimary.opacity(0.14), in: RoundedRectangle(cornerRadius: 13))
                VStack(alignment: .leading, spacing: 3) {
                    Text("Caption models").font(ClypraFont.sans(18, weight: .bold)).foregroundColor(palette.textPrimary)
                    Text("Download a speech model to generate captions on this device.")
                        .font(ClypraFont.sans(11)).foregroundColor(palette.textMuted)
                }
                Spacer(minLength: 4)
                Button { dismiss() } label: {
                    ClypraIcon(name: .close, size: 15).foregroundColor(palette.textPrimary)
                        .frame(width: 32, height: 32).background(palette.surfaceRaised, in: Circle())
                }.buttonStyle(.plain)
            }

            ForEach(WhisperModelCatalog.models) { model in
                let installed = whisper.isInstalled(model.id)
                let selected = whisper.selectedModelId == model.id
                let isDownloadingThis = whisper.isDownloading && selected
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 10) {
                        Button {
                            guard !whisper.isDownloading else { return }
                            whisper.selectedModelId = model.id
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                    .font(.system(size: 18, weight: .semibold))
                                    .foregroundColor(selected ? palette.accentPrimary : palette.textMuted)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(model.label).font(ClypraFont.sans(14, weight: .bold)).foregroundColor(palette.textPrimary)
                                    Text(model.subtitle).font(ClypraFont.sans(10)).foregroundColor(palette.textMuted)
                                }
                            }
                        }.buttonStyle(.plain)
                        Spacer(minLength: 5)
                        if installed {
                            Button {
                                whisper.selectedModelId = model.id
                                dismiss()
                            } label: {
                                Text(selected ? "Selected" : "Use")
                                    .font(ClypraFont.sans(11, weight: .bold))
                                    .foregroundColor(selected ? palette.accentOnPrimary : palette.accentPrimary)
                                    .padding(.horizontal, 13).frame(height: 34)
                                    .background(selected ? palette.accentPrimary : palette.accentPrimary.opacity(0.12), in: Capsule())
                            }.buttonStyle(.plain)
                        } else if isDownloadingThis {
                            Button("Cancel") { whisper.cancelDownload() }
                                .font(ClypraFont.sans(11, weight: .bold)).foregroundColor(palette.danger)
                                .buttonStyle(.plain)
                        } else {
                            Button {
                                whisper.selectedModelId = model.id
                                whisper.startDownload(modelId: model.id)
                            } label: {
                                Label("Download", systemImage: "arrow.down.circle")
                                    .font(ClypraFont.sans(11, weight: .bold))
                                    .foregroundColor(palette.accentOnPrimary)
                                    .padding(.horizontal, 12).frame(height: 34)
                                    .background(palette.accentPrimary, in: Capsule())
                            }.buttonStyle(.plain).disabled(whisper.isDownloading)
                        }
                    }
                    if isDownloadingThis {
                        ProgressView(value: whisper.downloadProgress)
                            .tint(palette.accentPrimary)
                        Text(whisper.downloadStatus.isEmpty ? "Preparing download…" : whisper.downloadStatus)
                            .font(ClypraFont.sans(10)).foregroundColor(palette.textMuted)
                    }
                }
                .padding(13)
                .background(palette.surfaceRaised.opacity(0.7), in: RoundedRectangle(cornerRadius: 13))
                .overlay(RoundedRectangle(cornerRadius: 13).stroke(palette.borderDefault.opacity(0.65), lineWidth: 0.8))
            }

            if let error = whisper.lastError, !error.isEmpty {
                Text(error).font(ClypraFont.sans(11)).foregroundColor(palette.danger)
            }
            Spacer(minLength: 0)
        }
        .padding(18)
        .padding(.top, 8)
        .background(palette.surfaceCard.ignoresSafeArea())
        .onAppear { whisper.refreshInstalled() }
    }
}

private struct CaptionSwatchView<Placeholder: View>: View {
    let text: String
    let styleJson: String
    let activeWordIdx: Int
    @ViewBuilder let placeholder: () -> Placeholder
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let img = image {
                Image(uiImage: img)
                    .resizable()
                    .interpolation(.high)
                    .aspectRatio(contentMode: .fit)
                    .frame(maxWidth: .infinity, maxHeight: 58)
            } else {
                placeholder().frame(maxWidth: .infinity, maxHeight: 58)
            }
        }
        .task(id: "\(text.hashValue)||\(styleJson.hashValue)||\(activeWordIdx)") {
            if let cached = StudioTextEffectRenderer.shared.cachedCaptionFrame(
                text: text, styleJson: styleJson, activeWordIdx: activeWordIdx
            ) {
                self.image = cached
                return
            }
            StudioTextEffectRenderer.shared.renderCaptionFrame(
                text: text,
                styleJson: styleJson,
                activeWordIdx: activeWordIdx,
                durationMs: 840,
                persistToDisk: true
            ) { rendered in
                if let rendered { self.image = rendered }
            }
        }
    }
}

private struct RemoteCaptionSwatchView<Placeholder: View>: View {
    let item: CatalogItem
    let text: String
    @ViewBuilder let placeholder: () -> Placeholder
    @State private var rawJson: String?

    var body: some View {
        Group {
            if let json = rawJson {
                CaptionSwatchView(text: text, styleJson: json, activeWordIdx: -1, placeholder: placeholder)
            } else {
                placeholder().frame(maxWidth: .infinity, maxHeight: 58)
            }
        }
        .task(id: "\(item.id)||\(item.revisionId)") {
            let loaded = await RemoteCatalogClient.fetchCaptionStyleSpec(id: item.id, revisionId: item.revisionId)
            if let loaded { self.rawJson = loaded }
        }
    }
}
