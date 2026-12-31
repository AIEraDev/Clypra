import SwiftUI
import UniformTypeIdentifiers

private enum CaptionStudioTab: String, CaseIterable {
    case styles = "Styles"
    case importTab = "Import"
    case cues = "Cues"
}

/// Flagship 3-tab Captions & Subtitles Studio (exact `@clypra-studio/engine/captions` parity):
/// - Always-visible live looping word-highlight preview stage on transparency checkerboard
/// - Tab 1 (`Styles`): 6 built-in presets + 14 live Studio API styles, 21 bundled fonts,
///   active/base color swatches, box pill toggle, uppercase toggle, and "Apply to all captions"
/// - Tab 2 (`Import`): Quick add cue at playhead, real `.srt`/`.vtt` file picker, paste script
///   auto-splitter, SRT export/copy, and honest on-device auto-transcription status
/// - Tab 3 (`Cues`): Chronological cue manager with jump-to-playhead, inline edit, split,
///   merge with next, delete, and global timing shift (`-0.5s` / `-0.1s` / `+0.1s` / `+0.5s`)
struct CaptionsStudioSheetView: View {
    @ObservedObject var store: PrototypeStore

    @State private var tab: CaptionStudioTab = .styles
    @State private var styleScope: String = "all" // "all" | "builtin" | "studio"
    @State private var selectedTag: String = "all"
    @State private var searchQuery: String = ""
    @State private var cueWordsPerCue: Int = 5

    @State private var selectedBuiltIn: BuiltInCaptionStyle? = SubtitleTools.builtInStyles.first
    @State private var selectedApiItem: CatalogItem? = nil
    @State private var selectedApiRawJson: String? = nil
    @State private var apiItems: [CatalogItem] = []
    @State private var isLoadingApi: Bool = false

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
    @State private var scriptInput: String = ""
    @State private var replaceExisting: Bool = false
    @State private var showFileImporter: Bool = false
    @State private var statusBanner: String? = nil
    @State private var didInit: Bool = false
    @ObservedObject private var whisper = WhisperModelManager.shared

    private let activeSwatches = ["#FACC15", "#A3E635", "#22D3EE", "#F43F5E", "#7CC4E8", "#FBBF24", "#C084FC", "#FFFFFF"]
    private let baseSwatches = ["#FFFFFF", "#F8FAFC", "#FEF3C7", "#E2E8F0", "#0B0E12"]

    private var captionClips: [Clip] {
        (store.activeProject?.clips ?? []).filter { $0.kind == .caption }.sorted { $0.startTimeSec < $1.startTimeSec }
    }

    private var editingCaption: Clip? {
        guard let c = store.selectedClip, c.kind == .caption else { return nil }
        return c
    }

    private var hasAudioOrVideo: Bool {
        (store.activeProject?.clips ?? []).contains { $0.kind == .video || $0.kind == .audio }
    }

    private var resolvedStyleJson: String {
        let base: String? = selectedApiRawJson ?? selectedBuiltIn?.toPresetJson()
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
        return selectedApiItem?.title ?? selectedBuiltIn?.name ?? "Karaoke Pop"
    }

    private var previewSampleText: String {
        let typed = cueInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if !typed.isEmpty { return typed }
        if let e = editingCaption, !e.textContent.isEmpty { return e.textContent }
        if let first = captionClips.first, !first.textContent.isEmpty { return first.textContent }
        return "Watch every word light up"
    }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        VStack(spacing: 12) {
            SheetDragHandlePill(palette: p)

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

            // Segmented tabs: Styles | Import | Cues (N)
            HStack(spacing: 2) {
                ForEach(CaptionStudioTab.allCases, id: \.self) { t in
                    let active = tab == t
                    let title = t == .cues ? "Cues (\(captionClips.count))" : t.rawValue
                    Button {
                        withAnimation(.easeInOut(duration: 0.16)) { tab = t }
                        store.haptic(0)
                    } label: {
                        Text(title)
                            .font(ClypraFont.sans(12.5, weight: active ? .bold : .medium))
                            .foregroundColor(active ? p.bgCanvas : p.textMuted)
                            .frame(maxWidth: .infinity).frame(height: 31)
                            .background(active ? p.textPrimary : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3)
            .background(isDark ? p.surfaceRaised : Color(hex: 0xF1F5F9))
            .clipShape(RoundedRectangle(cornerRadius: 10))

            // Always-visible Live Word-Highlight Stage
            CaptionLivePreviewStage(
                text: previewSampleText,
                styleJson: resolvedStyleJson,
                badgeLabel: resolvedStyleLabel,
                accent: p.accentPrimary
            )

            // Scroll-safe active tab
            ScrollView(showsIndicators: false) {
                switch tab {
                case .styles:
                    stylesTab(p: p)
                case .importTab:
                    importTab(p: p)
                case .cues:
                    cuesTab(p: p)
                }
            }

            // Footer
            Rectangle().fill(p.textMuted.opacity(0.14)).frame(height: 0.75)
            HStack(spacing: 10) {
                Button {
                    selectedBuiltIn = SubtitleTools.builtInStyles.first
                    selectedApiItem = nil
                    selectedApiRawJson = nil
                    kineticTemplateJson = nil
                    selectedFont = "Outfit"
                    activeHex = "#FACC15"
                    inactiveHex = "#FFFFFF"
                    bgEnabled = false
                    isUpper = true
                    fontSizePx = 54
                    store.haptic(0)
                } label: {
                    Text("Reset")
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(p.textMuted)
                        .padding(.horizontal, 10).frame(height: 40)
                }
                .buttonStyle(.plain)

                Spacer()

                if !captionClips.isEmpty && tab == .styles {
                    Button {
                        applyToAll.toggle()
                        store.haptic(0)
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: applyToAll ? "checkmark.circle.fill" : "circle")
                                .font(.system(size: 13))
                            Text("All (\(captionClips.count))")
                                .font(ClypraFont.sans(11.5, weight: .semibold))
                        }
                        .foregroundColor(applyToAll ? p.accentPrimary : p.textMuted)
                        .padding(.horizontal, 10).frame(height: 36)
                        .background(applyToAll ? p.accentPrimary.opacity(0.14) : p.surfaceRaised)
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }

                Button {
                    handlePrimaryApply()
                } label: {
                    Text(primaryButtonLabel)
                        .font(ClypraFont.sans(13.5, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 18).frame(height: 40)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 2)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 16)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(600), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .fileImporter(
            isPresented: $showFileImporter,
            allowedContentTypes: [.plainText, UTType(filenameExtension: "srt") ?? .plainText, UTType(filenameExtension: "vtt") ?? .plainText],
            allowsMultipleSelection: false
        ) { result in
            guard case .success(let urls) = result, let url = urls.first else { return }
            let access = url.startAccessingSecurityScopedResource()
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            guard let raw = try? String(contentsOf: url, encoding: .utf8) else {
                statusBanner = "Could not read subtitle file."
                return
            }
            let parsed = SubtitleTools.parseSubtitles(raw)
            if parsed.isEmpty {
                statusBanner = "No valid SRT/VTT cues found."
                return
            }
            store.importCaptionCues(
                parsed,
                styleLabel: resolvedStyleLabel,
                styleJson: resolvedStyleJson,
                revisionId: selectedApiItem?.revisionId,
                contentHash: selectedApiItem?.contentHash,
                replaceExisting: replaceExisting,
                kineticTemplateJson: kineticTemplateJson
            )
            statusBanner = "Imported \(parsed.count) cues from \(url.lastPathComponent)."
            tab = .cues
        }
        .onAppear {
            if !didInit {
                didInit = true
                if let e = editingCaption {
                    cueInput = e.textContent
                    applyToAll = false
                    tab = .styles
                    if let sj = e.captionStyleJson, let data = sj.data(using: .utf8),
                       let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                        if let f = obj["fontFamily"] as? String { selectedFont = f.replacingOccurrences(of: " Variable", with: "") }
                        if let act = (obj["activeColor"] as? String) ?? (obj["captionActiveColor"] as? String) { activeHex = act }
                        if let inc = (obj["inactiveColor"] as? String) ?? (obj["fillColor"] as? String) { inactiveHex = inc }
                        bgEnabled = (obj["backgroundEnabled"] as? Bool) ?? (obj["panelEnabled"] as? Bool) ?? false
                        if let tf = obj["textTransform"] as? String { isUpper = tf == "uppercase" }
                    }
                } else if captionClips.isEmpty {
                    tab = .importTab
                }
                let cached = RemoteCatalogClient.loadCache(kind: .captionStyle)
                if !cached.isEmpty { apiItems = cached }
            }
        }
        .task {
            guard store.scenario.isOnline else { return }
            isLoadingApi = apiItems.isEmpty
            if let live = await RemoteCatalogClient.fetchCaptionStyles(), !live.isEmpty {
                apiItems = live
            }
            isLoadingApi = false
        }
    }

    private var primaryButtonLabel: String {
        if tab == .importTab {
            if !scriptInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Generate Cues" }
            return "Add Cue"
        }
        if editingCaption != nil && !applyToAll { return "Save Caption" }
        if !captionClips.isEmpty && applyToAll { return "Apply to All" }
        return cueInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "Done" : "Add Caption"
    }

    private func handlePrimaryApply() {
        if tab == .importTab {
            let script = scriptInput.trimmingCharacters(in: .whitespacesAndNewlines)
            if !script.isEmpty {
                let maxChars = cueWordsPerCue <= 3 ? 22 : (cueWordsPerCue <= 5 ? 34 : 52)
                let cues = SubtitleTools.splitScriptIntoCues(
                    script,
                    startSec: store.playheadSec,
                    wordsPerCue: cueWordsPerCue,
                    maxCharsPerCue: maxChars
                )
                if !cues.isEmpty {
                    store.importCaptionCues(cues, styleLabel: resolvedStyleLabel, styleJson: resolvedStyleJson, revisionId: selectedApiItem?.revisionId, contentHash: selectedApiItem?.contentHash, replaceExisting: replaceExisting, kineticTemplateJson: kineticTemplateJson)
                    scriptInput = ""
                    tab = .cues
                }
                return
            }
            let single = cueInput.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !single.isEmpty else { store.activeSheet = nil; return }
            let cue = SubtitleCue(id: "manual", startSec: store.playheadSec, endSec: store.playheadSec + 2.8, text: single)
            store.importCaptionCues([cue], styleLabel: resolvedStyleLabel, styleJson: resolvedStyleJson, revisionId: selectedApiItem?.revisionId, contentHash: selectedApiItem?.contentHash, replaceExisting: false, kineticTemplateJson: kineticTemplateJson)
            cueInput = ""
            store.activeSheet = nil
            return
        }

        if let e = editingCaption {
            store.updateCaptionCue(
                clipId: e.id,
                text: cueInput.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : cueInput,
                styleLabel: resolvedStyleLabel,
                styleJson: resolvedStyleJson,
                applyStyleToAll: applyToAll,
                revisionId: selectedApiItem?.revisionId,
                contentHash: selectedApiItem?.contentHash,
                kineticTemplateJson: kineticTemplateJson
            )
            store.activeSheet = nil
            return
        }

        if !captionClips.isEmpty && applyToAll {
            store.updateCaptionCue(
                clipId: nil,
                text: nil,
                styleLabel: resolvedStyleLabel,
                styleJson: resolvedStyleJson,
                applyStyleToAll: true,
                revisionId: selectedApiItem?.revisionId,
                contentHash: selectedApiItem?.contentHash,
                kineticTemplateJson: kineticTemplateJson
            )
            store.activeSheet = nil
            return
        }

        let single = cueInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if !single.isEmpty {
            let cue = SubtitleCue(id: "manual", startSec: store.playheadSec, endSec: store.playheadSec + 2.8, text: single)
            store.importCaptionCues([cue], styleLabel: resolvedStyleLabel, styleJson: resolvedStyleJson, revisionId: selectedApiItem?.revisionId, contentHash: selectedApiItem?.contentHash, replaceExisting: false, kineticTemplateJson: kineticTemplateJson)
        }
        store.activeSheet = nil
    }

    // MARK: - Tab 1: Styles
    private func stylesTab(p: ClypraPalette) -> some View {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        // ID-deduplicated merge: API presets override matching built-in IDs cleanly.
        let apiIds = Set(apiItems.map { $0.id })
        let mergedBuiltInCount = SubtitleTools.builtInStyles.filter { !apiIds.contains($0.id) }.count
        let totalMergedCount = mergedBuiltInCount + apiItems.count
        let dynamicTags = SubtitleTools.deriveFilterTags(builtIns: SubtitleTools.builtInStyles, apiItems: apiItems, limit: 12)

        let filteredBuiltIn = SubtitleTools.builtInStyles.filter { style in
            !apiIds.contains(style.id) &&
            (styleScope == "all" || styleScope == "builtin") &&
            (selectedTag == "all" || style.tags.contains(selectedTag)) &&
            (q.isEmpty ||
                style.name.lowercased().contains(q) ||
                style.description.lowercased().contains(q) ||
                style.fontFamily.lowercased().contains(q) ||
                style.tags.contains { $0.contains(q) })
        }
        let filteredApi = apiItems.filter { item in
            (styleScope == "all" || styleScope == "studio") &&
            (selectedTag == "all" || item.tags.contains(selectedTag)) &&
            (q.isEmpty ||
                item.title.lowercased().contains(q) ||
                (item.renderer?.lowercased().contains(q) ?? false) ||
                item.tags.contains { $0.contains(q) })
        }

        return VStack(alignment: .leading, spacing: 8) {
            Button {
                guard !isBuildingKineticStyle else { return }
                isBuildingKineticStyle = true
                StudioTextEffectRenderer.shared.exportIntroPopTemplate { json in
                    DispatchQueue.main.async {
                        isBuildingKineticStyle = false
                        if let json, !json.isEmpty {
                            kineticTemplateJson = json
                            selectedApiItem = nil
                            selectedBuiltIn = nil
                            selectedApiRawJson = nil
                        } else {
                            statusBanner = "Kinetic style is unavailable right now."
                        }
                    }
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "sparkles")
                    Text(isBuildingKineticStyle ? "Preparing Kinetic Intro Pop…" : "Use Kinetic Intro Pop")
                    Spacer()
                    if kineticTemplateJson != nil { Image(systemName: "checkmark.circle.fill") }
                }
                .font(ClypraFont.sans(12, weight: .semibold))
                .foregroundColor(p.accentPrimary)
                .padding(.horizontal, 11).frame(height: 34)
                .background(p.accentPrimary.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 9))
            }
            .buttonStyle(.plain)
            .disabled(isBuildingKineticStyle)

            // Search bar (scales seamlessly to 100+ API + built-in styles)
            HStack(spacing: 7) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(p.textMuted)
                TextField("Search \(totalMergedCount) caption styles…", text: $searchQuery)
                    .font(ClypraFont.sans(12))
                    .foregroundColor(p.textPrimary)
                    .autocorrectionDisabled()
                if !searchQuery.isEmpty {
                    Button { searchQuery = "" } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 13))
                            .foregroundColor(p.textMuted)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 10)
            .frame(height: 32)
            .background(p.surfaceRaised)
            .clipShape(RoundedRectangle(cornerRadius: 9))

            // Source Scope + AA / Box quick toggles
            HStack(spacing: 5) {
                ForEach([("all", "All (\(totalMergedCount))"), ("builtin", "Built-in (\(SubtitleTools.builtInStyles.count))"), ("studio", "Studio (\(apiItems.count))")], id: \.0) { id, label in
                    let on = styleScope == id
                    Button { styleScope = id; store.haptic(0) } label: {
                        Text(label)
                            .font(ClypraFont.sans(10.5, weight: on ? .bold : .medium))
                            .foregroundColor(on ? p.accentOnPrimary : p.textMuted)
                            .lineLimit(1)
                            .padding(.horizontal, 9).frame(height: 26)
                            .background(on ? p.accentPrimary : p.surfaceRaised)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
                Spacer()
                Button { isUpper.toggle(); store.haptic(0) } label: {
                    Text(isUpper ? "AA" : "Aa")
                        .font(ClypraFont.sans(11, weight: .bold))
                        .foregroundColor(isUpper ? p.accentPrimary : p.textMuted)
                        .padding(.horizontal, 8).frame(height: 26)
                        .background(isUpper ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 7))
                }
                .buttonStyle(.plain)
                Button { bgEnabled.toggle(); store.haptic(0) } label: {
                    Text("Box")
                        .font(ClypraFont.sans(11, weight: .semibold))
                        .foregroundColor(bgEnabled ? p.accentOnPrimary : p.textMuted)
                        .padding(.horizontal, 8).frame(height: 26)
                        .background(bgEnabled ? p.accentPrimary : p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 7))
                }
                .buttonStyle(.plain)
            }

            // Dynamic Tag/Category filter chips auto-derived from Built-in + Live API catalog
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 5) {
                    ForEach(["all"] + dynamicTags, id: \.self) { tag in
                        let on = selectedTag == tag
                        let label = tag == "all" ? "All tags" : tag.capitalized
                        Button { selectedTag = tag; store.haptic(0) } label: {
                            Text(label)
                                .font(ClypraFont.sans(10, weight: on ? .bold : .medium))
                                .foregroundColor(on ? p.accentPrimary : p.textMuted)
                                .padding(.horizontal, 9).frame(height: 23)
                                .background(on ? p.accentPrimary.opacity(0.16) : p.surfaceRaised.opacity(0.7))
                                .clipShape(Capsule())
                                .overlay(Capsule().strokeBorder(on ? p.accentPrimary.opacity(0.5) : .clear, lineWidth: 1))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Style cards grid (Built-in + live Studio)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                ForEach(filteredBuiltIn) { style in
                    let on = selectedApiItem == nil && selectedBuiltIn?.id == style.id
                    Button {
                        selectedBuiltIn = style
                        selectedApiItem = nil
                        selectedApiRawJson = nil
                        kineticTemplateJson = nil
                        selectedFont = style.fontFamily
                        activeHex = style.activeHex
                        inactiveHex = style.inactiveHex
                        bgEnabled = style.bgEnabled
                        isUpper = style.uppercase
                        store.haptic(0)
                    } label: {
                        VStack(spacing: 4) {
                            HStack(spacing: 2) {
                                Text(style.uppercase ? "HI" : "Hi")
                                    .foregroundColor(Color(hex: style.previewColorHex))
                                Text(style.uppercase ? "POP" : "Pop")
                                    .foregroundColor(Color(hex: style.activePreviewHex))
                            }
                            .font(ClypraFont.sans(11, weight: .black))
                            .padding(.horizontal, style.hasPill ? 7 : 2)
                            .padding(.vertical, style.hasPill ? 3 : 0)
                            .background(style.hasPill ? Color.black.opacity(0.76) : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 5))
                            Text(style.name)
                                .font(ClypraFont.sans(9.5, weight: on ? .bold : .medium))
                                .foregroundColor(on ? p.textPrimary : p.textMuted)
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity).frame(height: 54)
                        .background(p.surfaceRaised.opacity(on ? 0.92 : 0.55))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(on ? p.accentPrimary : p.borderDefault.opacity(0.55), lineWidth: on ? 1.6 : 0.75))
                    }
                    .buttonStyle(.plain)
                }

                ForEach(filteredApi) { item in
                    let on = selectedApiItem?.id == item.id
                    Button {
                        selectedApiItem = item
                        selectedBuiltIn = nil
                        kineticTemplateJson = nil
                        store.haptic(0)
                        Task {
                            if let raw = await RemoteCatalogClient.fetchCaptionStyleSpec(id: item.id, revisionId: item.revisionId) {
                                await MainActor.run {
                                    selectedApiRawJson = raw
                                    if let d = raw.data(using: .utf8),
                                       let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any] {
                                        if let f = obj["fontFamily"] as? String { selectedFont = f.replacingOccurrences(of: " Variable", with: "") }
                                        if let fill = obj["fillColor"] as? String { inactiveHex = fill }
                                        if let act = (obj["captionActiveColor"] as? String) ?? (obj["activeColor"] as? String) { activeHex = act }
                                        bgEnabled = (obj["panelEnabled"] as? Bool) ?? false
                                    }
                                }
                            }
                        }
                    } label: {
                        VStack(spacing: 3) {
                            if let thumb = item.thumbnailUrl, !thumb.isEmpty {
                                StudioRemoteImage(
                                    urlString: thumb,
                                    contentMode: .fit,
                                    placeholder: { Color.white.opacity(0.05) },
                                    failure: { Text("Aa").font(ClypraFont.sans(11, weight: .bold)).foregroundColor(p.textMuted) }
                                )
                                .frame(height: 26)
                            } else {
                                Text("Aa").font(ClypraFont.sans(12, weight: .bold)).foregroundColor(p.textPrimary)
                            }
                            Text(item.title)
                                .font(ClypraFont.sans(9, weight: on ? .bold : .medium))
                                .foregroundColor(on ? p.textPrimary : p.textMuted)
                                .lineLimit(1)
                        }
                        .padding(.horizontal, 4)
                        .frame(maxWidth: .infinity).frame(height: 54)
                        .background(p.surfaceRaised.opacity(on ? 0.92 : 0.55))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(on ? p.accentPrimary : p.borderDefault.opacity(0.55), lineWidth: on ? 1.6 : 0.75))
                    }
                    .buttonStyle(.plain)
                }
            }

            if isLoadingApi && apiItems.isEmpty {
                Text("Loading Studio caption styles…")
                    .font(ClypraFont.sans(10.5)).foregroundColor(p.textMuted)
            }

            // Active word highlight color
            VStack(alignment: .leading, spacing: 5) {
                Text("ACTIVE WORD HIGHLIGHT")
                    .font(ClypraFont.sans(9.5, weight: .bold)).tracking(0.6).foregroundColor(p.textMuted)
                HStack(spacing: 6) {
                    ForEach(activeSwatches, id: \.self) { hex in
                        let hexVal = UInt32(hex.dropFirst(), radix: 16) ?? 0xFACC15
                        let on = activeHex.uppercased() == hex.uppercased()
                        Button { activeHex = hex; store.haptic(0) } label: {
                            Circle().fill(Color(hex: hexVal)).frame(width: 22, height: 22)
                                .overlay(Circle().strokeBorder(on ? p.accentPrimary : Color.white.opacity(0.28), lineWidth: on ? 1.8 : 0.75))
                                .frame(width: 26, height: 26)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Font family strip (21 bundled local fonts)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(BundledTextFonts.families, id: \.self) { fam in
                        let on = selectedFont.lowercased() == fam.lowercased()
                        Button { selectedFont = fam; store.haptic(0) } label: {
                            Text(fam)
                                .font(ClypraFont.sans(10.5, weight: on ? .bold : .medium))
                                .foregroundColor(on ? p.accentOnPrimary : p.textPrimary)
                                .padding(.horizontal, 10).frame(height: 26)
                                .background(on ? p.accentPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    // MARK: - Tab 2: Import / Add
    private func importTab(p: ClypraPalette) -> some View {
        VStack(alignment: .leading, spacing: 11) {
            if let banner = statusBanner {
                Text(banner)
                    .font(ClypraFont.sans(11.5, weight: .semibold))
                    .foregroundColor(p.accentPrimary)
                    .padding(.horizontal, 10).padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.accentPrimary.opacity(0.12))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
            }

            // Quick single cue at playhead
            VStack(alignment: .leading, spacing: 5) {
                Text("ADD CUE AT \(SubtitleTools.formatShortTime(store.playheadSec))")
                    .font(ClypraFont.sans(9.5, weight: .bold)).tracking(0.6).foregroundColor(p.textMuted)
                TextField("Type spoken line…", text: $cueInput)
                    .font(ClypraFont.sans(13.5, weight: .medium))
                    .foregroundColor(p.textPrimary)
                    .padding(.horizontal, 12).frame(height: 40)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }

            // Import SRT/VTT + Export SRT row
            HStack(spacing: 8) {
                Button {
                    showFileImporter = true
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "doc.badge.plus").font(.system(size: 13, weight: .semibold))
                        Text("Import .SRT / .VTT").font(ClypraFont.sans(12, weight: .bold))
                    }
                    .foregroundColor(p.textPrimary)
                    .frame(maxWidth: .infinity).frame(height: 38)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)

                if !captionClips.isEmpty {
                    Button {
                        let srt = SubtitleTools.serialize(clips: captionClips, vtt: false)
                        UIPasteboard.general.string = srt
                        statusBanner = "Copied \(captionClips.count) cues as SRT."
                        store.haptic(1)
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "doc.on.doc").font(.system(size: 12, weight: .semibold))
                            Text("Copy SRT").font(ClypraFont.sans(12, weight: .semibold))
                        }
                        .foregroundColor(p.accentPrimary)
                        .padding(.horizontal, 12).frame(height: 38)
                        .background(p.accentPrimary.opacity(0.14))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                    .buttonStyle(.plain)
                }
            }

            // Paste Script / Timed SRT auto-splitter
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text("PASTE SCRIPT OR SRT/VTT")
                        .font(ClypraFont.sans(9.5, weight: .bold)).tracking(0.6).foregroundColor(p.textMuted)
                    Spacer()
                    HStack(spacing: 3) {
                        ForEach([(3, "3w"), (5, "5w"), (8, "8w")], id: \.0) { w, lbl in
                            let on = cueWordsPerCue == w
                            Button { cueWordsPerCue = w; store.haptic(0) } label: {
                                Text(lbl)
                                    .font(ClypraFont.sans(9.5, weight: on ? .bold : .medium))
                                    .foregroundColor(on ? p.accentOnPrimary : p.textMuted)
                                    .padding(.horizontal, 6).frame(height: 20)
                                    .background(on ? p.accentPrimary : p.surfaceRaised)
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    if !captionClips.isEmpty {
                        Button { replaceExisting.toggle() } label: {
                            Text(replaceExisting ? "Replace ✓" : "Append")
                                .font(ClypraFont.sans(10, weight: .semibold))
                                .foregroundColor(replaceExisting ? p.warning : p.textMuted)
                        }
                        .buttonStyle(.plain)
                    }
                }
                TextEditor(text: $scriptInput)
                    .font(ClypraFont.sans(12.5))
                    .foregroundColor(p.textPrimary)
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .frame(height: 82)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }

            // Real On-Device Whisper Auto-Transcribe Card (downloadable model, zero app bloat)
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Image(systemName: "waveform.badge.magnifyingglass")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundColor(p.accentPrimary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Auto-Transcribe (On-Device Whisper)")
                            .font(ClypraFont.sans(12, weight: .bold)).foregroundColor(p.textPrimary)
                        Text(whisper.isInstalled(whisper.selectedModelId)
                             ? "Model ready locally (\(whisper.installedBytesLabel(for: whisper.selectedModelId) ?? "GGML")) · works offline."
                             : "Downloads once from Hugging Face · runs 100% on device.")
                            .font(ClypraFont.sans(10.5)).foregroundColor(p.textMuted)
                    }
                    Spacer()
                    if whisper.isInstalled(whisper.selectedModelId) {
                        Button {
                            whisper.deleteModel(id: whisper.selectedModelId)
                        } label: {
                            Image(systemName: "trash").font(.system(size: 12)).foregroundColor(p.textMuted)
                                .frame(width: 28, height: 28)
                                .background(p.surfaceRaised.opacity(0.6))
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)
                    }
                }

                // Model tier pills (Tiny 75 MB vs Base 142 MB)
                HStack(spacing: 6) {
                    ForEach(WhisperModelCatalog.models) { spec in
                        whisperModelPill(spec: spec, p: p)
                    }
                    Spacer()
                }

                if whisper.isDownloading {
                    VStack(alignment: .leading, spacing: 5) {
                        ProgressView(value: whisper.downloadProgress)
                            .tint(p.accentPrimary)
                        HStack {
                            Text(whisper.downloadStatus.isEmpty ? "Downloading model…" : whisper.downloadStatus)
                                .font(ClypraFont.mono(10)).foregroundColor(p.textMuted)
                            Spacer()
                            Button("Cancel") { whisper.cancelDownload() }
                                .font(ClypraFont.sans(10.5, weight: .semibold)).foregroundColor(p.danger)
                                .buttonStyle(.plain)
                        }
                    }
                } else if whisper.isTranscribing {
                    HStack(spacing: 8) {
                        ProgressView().scaleEffect(0.75)
                        Text("Transcribing audio on device…")
                            .font(ClypraFont.sans(11.5, weight: .medium)).foregroundColor(p.textPrimary.opacity(0.8))
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 4)
                } else if whisper.isInstalled(whisper.selectedModelId) {
                    Button {
                        guard let target = (store.selectedClip.flatMap { ($0.kind == .video || $0.kind == .audio) ? $0 : nil })
                            ?? store.activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .audio }) else {
                            statusBanner = "Add a video or audio clip first."
                            return
                        }
                        Task {
                            let res = await whisper.transcribe(clip: target)
                            switch res {
                            case .success(let cues):
                                store.importCaptionCues(
                                    cues,
                                    styleLabel: resolvedStyleLabel,
                                    styleJson: resolvedStyleJson,
                                    revisionId: selectedApiItem?.revisionId,
                                    contentHash: selectedApiItem?.contentHash,
                                    replaceExisting: replaceExisting
                                )
                                statusBanner = "Generated \(cues.count) cues from \(target.name)."
                                tab = .cues
                            case .failure(let err):
                                statusBanner = err.localizedDescription
                            }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "sparkles").font(.system(size: 12, weight: .bold))
                            Text(hasAudioOrVideo ? "Auto-Transcribe Clip" : "Add Video or Audio First")
                                .font(ClypraFont.sans(12, weight: .bold))
                        }
                        .foregroundColor(hasAudioOrVideo ? p.accentOnPrimary : p.textMuted)
                        .frame(maxWidth: .infinity).frame(height: 36)
                        .background(hasAudioOrVideo ? p.accentPrimary : p.surfaceRaised.opacity(0.6))
                        .clipShape(RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)
                    .disabled(!hasAudioOrVideo)
                } else {
                    Button {
                        whisper.startDownload(modelId: whisper.selectedModelId)
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "arrow.down.circle.fill").font(.system(size: 13))
                            Text("Download \(whisper.selectedModelId.capitalized) Model (~\(WhisperModelCatalog.spec(for: whisper.selectedModelId)?.approxMB ?? 75) MB)")
                                .font(ClypraFont.sans(12, weight: .bold))
                        }
                        .foregroundColor(p.accentOnPrimary)
                        .frame(maxWidth: .infinity).frame(height: 36)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)
                }

                if let err = whisper.lastError, !err.isEmpty {
                    Text(err).font(ClypraFont.sans(10.5)).foregroundColor(p.danger).lineLimit(2)
                }
            }
            .padding(11)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(p.surfaceRaised.opacity(0.75))
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(p.borderDefault.opacity(0.4), lineWidth: 0.7))
        }
    }

    private func whisperModelPill(spec: WhisperModelSpec, p: ClypraPalette) -> some View {
        let sel = whisper.selectedModelId == spec.id
        let ok = whisper.isInstalled(spec.id)
        let titleText = spec.id.capitalized + " · " + String(spec.approxMB) + " MB"
        let fg: Color = sel ? p.accentOnPrimary : p.textPrimary.opacity(0.8)
        let bg: Color = sel ? p.accentPrimary : p.surfaceRaised.opacity(0.65)
        let iconColor: Color = sel ? p.accentOnPrimary : Color(hex: 0x22C55E)
        return Button {
            whisper.selectedModelId = spec.id
            store.haptic(0)
        } label: {
            HStack(spacing: 4) {
                if ok {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 10))
                        .foregroundColor(iconColor)
                }
                Text(titleText)
                    .font(ClypraFont.sans(10.5, weight: sel ? .bold : .medium))
            }
            .foregroundColor(fg)
            .padding(.horizontal, 10)
            .frame(height: 26)
            .background(bg)
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(whisper.isDownloading || whisper.isTranscribing)
    }

    // MARK: - Tab 3: Cues Manager
    private func cuesTab(p: ClypraPalette) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            // Timing nudge toolbar
            HStack(spacing: 6) {
                Text("SYNC ALL")
                    .font(ClypraFont.sans(9.5, weight: .bold)).tracking(0.6).foregroundColor(p.textMuted)
                Spacer()
                ForEach([(-0.5, "-0.5s"), (-0.1, "-0.1s"), (0.1, "+0.1s"), (0.5, "+0.5s")], id: \.1) { delta, label in
                    Button {
                        store.shiftAllCaptions(deltaSec: delta)
                    } label: {
                        Text(label)
                            .font(ClypraFont.mono(10))
                            .foregroundColor(p.textPrimary)
                            .padding(.horizontal, 8).frame(height: 25)
                            .background(p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                    }
                    .buttonStyle(.plain)
                }
            }

            if captionClips.isEmpty {
                VStack(spacing: 6) {
                    Text("No captions yet")
                        .font(ClypraFont.sans(13, weight: .bold)).foregroundColor(p.textPrimary)
                    Text("Import an .SRT/.VTT file or paste a script in the Import tab.")
                        .font(ClypraFont.sans(11.5)).foregroundColor(p.textMuted)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity).padding(.vertical, 32)
            } else {
                ForEach(captionClips) { cue in
                    let isActive = store.selectedClipId == cue.id
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 6) {
                            Button {
                                store.playheadSec = cue.startTimeSec
                                store.selectedClipId = cue.id
                                cueInput = cue.textContent
                                store.haptic(0)
                            } label: {
                                Text("\(SubtitleTools.formatShortTime(cue.startTimeSec)) → \(SubtitleTools.formatShortTime(cue.startTimeSec + cue.durationSec))")
                                    .font(ClypraFont.mono(9.5))
                                    .foregroundColor(isActive ? p.accentOnPrimary : p.accentPrimary)
                                    .padding(.horizontal, 7).padding(.vertical, 3)
                                    .background(isActive ? p.accentPrimary : p.accentPrimary.opacity(0.14))
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                            Spacer()
                            Button { store.splitCaptionCue(clipId: cue.id) } label: {
                                Text("Split").font(ClypraFont.sans(10, weight: .semibold)).foregroundColor(p.textMuted)
                                    .padding(.horizontal, 6).padding(.vertical, 3).background(Color.white.opacity(0.06)).clipShape(RoundedRectangle(cornerRadius: 5))
                            }
                            .buttonStyle(.plain)
                            Button { store.mergeCaptionWithNext(clipId: cue.id) } label: {
                                Text("Merge").font(ClypraFont.sans(10, weight: .semibold)).foregroundColor(p.textMuted)
                                    .padding(.horizontal, 6).padding(.vertical, 3).background(Color.white.opacity(0.06)).clipShape(RoundedRectangle(cornerRadius: 5))
                            }
                            .buttonStyle(.plain)
                            Button { store.deleteCaptionCue(clipId: cue.id) } label: {
                                Image(systemName: "trash").font(.system(size: 11)).foregroundColor(p.danger)
                                    .padding(4)
                            }
                            .buttonStyle(.plain)
                        }
                        TextField("Cue text", text: Binding(
                            get: { cue.textContent },
                            set: { nextVal in
                                store.updateCaptionCue(clipId: cue.id, text: nextVal, styleLabel: nil, styleJson: nil, applyStyleToAll: false)
                            }
                        ))
                        .font(ClypraFont.sans(12.5, weight: .medium))
                        .foregroundColor(p.textPrimary)
                    }
                    .padding(10)
                    .background(p.surfaceRaised.opacity(isActive ? 0.95 : 0.65))
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(isActive ? p.accentPrimary : p.borderDefault.opacity(0.4), lineWidth: isActive ? 1.4 : 0.7))
                }
            }
        }
    }
}

/// Live looping word-by-word highlight preview stage powered by `@clypra-studio/engine/captions`.
private struct CaptionLivePreviewStage: View {
    let text: String
    let styleJson: String
    let badgeLabel: String
    let accent: Color

    @State private var activeIdx: Int = 0
    @State private var lastImg: UIImage? = nil
    @State private var lastKey: String = ""

    private var words: [String] {
        text.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }
    }

    var body: some View {
        let key = "\(text.hashValue)||\(styleJson.hashValue)"
        let safeIdx = words.isEmpty ? -1 : (activeIdx % max(1, words.count))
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
