import SwiftUI

private enum TextStudioTab: String, CaseIterable {
    case text = "Text"
    case effects = "Effects"
    case templates = "Templates"
}

struct TextSheetView: View {
    @ObservedObject var store: PrototypeStore
    @ObservedObject private var library = TextLibraryStore.shared
    @State private var tab: TextStudioTab = .text
    @State private var scope: String = "all"
    @State private var searchQuery: String = ""
    @State private var selectedFont: String = "Bangers"
    @State private var cacheSizeLabel: String = ""
    @State private var text: String = ""
    @State private var subtitle: String = ""
    @State private var colorHex: UInt32 = 0xFFFFFF
    @State private var bgEnabled: Bool = false
    @State private var fontSize: Float = 22
    @State private var align: String = "center"
    @State private var valign: String = "center"
    @State private var letterSpacing: Float = 0
    @State private var strokeWidth: Float = 0
    @State private var strokeColorHex: UInt32 = 0x000000
    @State private var bgOpacity: Float = 0.74
    @State private var bgRadius: Float = 8
    @State private var showMoreStyle: Bool = false
    @State private var effectStyle: String = "none"
    @State private var isUpper: Bool = false
    @State private var selectedEffectItem: CatalogItem? = nil
    @State private var selectedEffectSpec: TextEffectRenderSpec? = nil
    @State private var selectedTemplateItem: CatalogItem? = nil
    @State private var selectedTemplateRawJson: String? = nil
    @State private var selectedTemplateMeta: TextTemplateMeta? = nil
    @State private var selectedTemplateControls: [String: String] = [:]
    @State private var isHydratingSpec: Bool = false

    @State private var fxCategory: String = "neon"
    @State private var tplCategory: String = "lower-third"
    @State private var fxItems: [CatalogItem] = []
    @State private var tplItems: [CatalogItem] = []
    @State private var isLoadingApi: Bool = false
    @State private var didSeedFromSelection: Bool = false

    private let swatches: [UInt32] = [0xFFFFFF, 0x7CC4E8, 0xFBBF24, 0xF43F5E, 0x34D399, 0xC084FC, 0x0B0E12]
    private struct BuiltInTextPreset: Identifiable {
        let id: String
        let label: String
        let fgHex: UInt32
        let bgPillHex: UInt32?
        let isReset: Bool
    }
    private let quickFx: [BuiltInTextPreset] = [
        BuiltInTextPreset(id: "none", label: "None", fgHex: 0xFFFFFF, bgPillHex: nil, isReset: true),
        BuiltInTextPreset(id: "outline", label: "White Outline", fgHex: 0xFFFFFF, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "outline-light", label: "Dark Outline", fgHex: 0x111827, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "shadow-hard", label: "Drop Shadow", fgHex: 0xFFFFFF, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "shadow-soft", label: "Soft Glow", fgHex: 0xFFFFFF, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "neon", label: "Neon", fgHex: 0xE0F7FF, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "gold", label: "Gold", fgHex: 0xFCD34D, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "retro", label: "Retro 3D", fgHex: 0xFEF08A, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "glitch", label: "Glitch", fgHex: 0xFFFFFF, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "cinema", label: "Cinema", fgHex: 0xF8FAFC, bgPillHex: nil, isReset: false),
        BuiltInTextPreset(id: "pill-dark", label: "Dark Pill", fgHex: 0xFFFFFF, bgPillHex: 0x000000, isReset: false),
        BuiltInTextPreset(id: "pill-yellow", label: "Caption Tag", fgHex: 0x0B0E12, bgPillHex: 0xFACC15, isReset: false)
    ]

    private var editingClip: Clip? {
        guard let c = store.selectedClip, c.kind == .text else { return nil }
        return c
    }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        VStack(spacing: 12) {
            // Generous grabber hit/breathing area
            SheetDragHandlePill(palette: p)

            // Header
            HStack {
                Text(editingClip != nil ? "Edit Text" : "Text Studio")
                    .font(ClypraFont.sans(18, weight: .bold))
                    .foregroundColor(p.textPrimary)
                Spacer()
                if editingClip != nil {
                    Button {
                        store.activeSheet = .animation
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "sparkles").font(.system(size: 11, weight: .bold))
                            Text("Animate").font(ClypraFont.sans(12, weight: .semibold))
                        }
                        .foregroundColor(p.accentPrimary)
                        .padding(.horizontal, 10)
                        .frame(height: 30)
                        .background(p.accentPrimary.opacity(0.14))
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 32, height: 32)
                        .background(glassBg)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
            }

            // Segmented Tabs: Text | Effects | Templates
            HStack(spacing: 2) {
                ForEach(TextStudioTab.allCases, id: \.self) { t in
                    let active = tab == t
                    Button {
                        withAnimation(.easeInOut(duration: 0.16)) { tab = t }
                        store.haptic(0)
                    } label: {
                        Text(t.rawValue)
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

            // Always-visible Live Preview Stage across Text | Effects | Templates
            liveTextPreviewStage(p: p)

            // Active Tab Body (scroll-safe inside detent so header & footer never clip)
            ScrollView(showsIndicators: false) {
                switch tab {
                case .text:
                    normalTextTab(p: p)
                case .effects:
                    effectsTab(p: p, isDark: isDark)
                case .templates:
                    templatesTab(p: p, isDark: isDark)
                }
            }

            // Footer Actions
            Rectangle()
                .fill(p.textMuted.opacity(0.14))
                .frame(height: 0.75)
                .padding(.top, 4)

            HStack(spacing: 12) {
                Button {
                    effectStyle = "none"
                    colorHex = 0xFFFFFF
                    bgEnabled = false
                    fontSize = 22
                    align = "center"
                    isUpper = false
                    selectedEffectItem = nil
                    selectedEffectSpec = nil
                    selectedTemplateItem = nil
                    selectedTemplateRawJson = nil
                    selectedTemplateMeta = nil
                    selectedTemplateControls = [:]
                } label: {
                    Text("Reset")
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(p.textMuted)
                        .padding(.horizontal, 10).frame(height: 40)
                }
                .buttonStyle(.plain)

                Spacer()

                Button {
                    if let fx = selectedEffectItem, selectedTemplateItem == nil {
                        Task {
                            isHydratingSpec = true
                            let spec = await ensureSpec(fx: fx, cat: fxCategory)
                            let finalRaw = spec?.rawJson.map { TextLibraryStore.overrideFontInRawJson($0, fontFamily: selectedFont) }
                            var finalSpec = spec
                            finalSpec?.rawJson = finalRaw
                            library.recordRecent(item: fx, isTemplate: false, category: fxCategory, rawJson: finalRaw)
                            let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                            let fallback = (finalSpec?.sampleText.isEmpty == false ? finalSpec!.sampleText : fx.title)
                            let rawText = typed.isEmpty ? fallback : typed
                            let finalText = (isUpper || effectStyle == "cinema") ? rawText.uppercased() : rawText
                            await MainActor.run {
                                store.upsertStyledTextClip(
                                    editingClipId: editingClip?.id,
                                    text: finalText,
                                    subtitle: "",
                                    styleLabel: fx.title,
                                    colorHex: finalSpec?.gradientStartHex ?? finalSpec?.fillHex ?? colorHex,
                                    bgEnabled: finalSpec?.panelEnabled ?? false,
                                    fontSize: fontSize,
                                    align: align,
                                    effectStyle: finalSpec != nil ? "api-spec" : effectStyle,
                                    templateId: nil,
                                    textEffectSpecJson: finalSpec?.toJsonString(),
                                    revisionId: fx.revisionId,
                                    contentHash: fx.contentHash
                                )
                            }
                        }
                        return
                    }
                    // Preserve existing API effect spec when editing copy/font on a reopened effect clip.
                    if let existingSpec = selectedEffectSpec, selectedTemplateItem == nil, let editing = editingClip {
                        let finalRaw = existingSpec.rawJson.map { TextLibraryStore.overrideFontInRawJson($0, fontFamily: selectedFont) }
                        var updatedSpec = existingSpec
                        updatedSpec.rawJson = finalRaw
                        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                        let fallback = (updatedSpec.sampleText.isEmpty == false ? updatedSpec.sampleText : editing.textContent)
                        let rawText = typed.isEmpty ? fallback : typed
                        let finalText = (isUpper || effectStyle == "cinema") ? rawText.uppercased() : rawText
                        store.upsertStyledTextClip(
                            editingClipId: editing.id,
                            text: finalText,
                            subtitle: "",
                            styleLabel: editing.name,
                            colorHex: updatedSpec.gradientStartHex ?? updatedSpec.fillHex,
                            bgEnabled: updatedSpec.panelEnabled,
                            fontSize: fontSize,
                            align: align,
                            effectStyle: "api-spec",
                            templateId: nil,
                            textEffectSpecJson: updatedSpec.toJsonString(),
                            revisionId: editing.catalogRevisionId,
                            contentHash: editing.catalogContentHash
                        )
                        return
                    }
                    let existingTplId = (editingClip?.textTemplateId?.isEmpty == false) ? editingClip?.textTemplateId : nil
                    let effectiveTplId = selectedTemplateItem?.id ?? existingTplId
                    if let tplId = effectiveTplId {
                        Task {
                            isHydratingSpec = true
                            let rawTpl: String? = await {
                                if let cur = selectedTemplateRawJson, !cur.isEmpty { return cur }
                                if let item = selectedTemplateItem {
                                    return await ensureTemplateSpec(item: item, cat: tplCategory)
                                }
                                return editingClip?.textTemplateSpecJson
                            }()
                            isHydratingSpec = false
                            let meta = TextTemplateMeta.parse(rawJson: rawTpl)
                            var merged = selectedTemplateControls
                            if let m = meta {
                                for c in m.controls where merged[c.id] == nil {
                                    merged[c.id] = c.defaultValue
                                }
                            }
                            let ctrlJson = TextTemplateMeta.encodeControls(merged)
                            let firstText = meta?.controls.first(where: { $0.type == "text" }).flatMap { merged[$0.id] }
                            let rawHeadline = (firstText?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
                                ? firstText!
                                : (text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? (selectedTemplateItem?.title ?? editingClip?.textContent ?? "Template") : text)
                            let subText = meta?.controls.filter({ $0.type == "text" }).dropFirst().first.flatMap { merged[$0.id] } ?? subtitle
                            if let item = selectedTemplateItem {
                                library.recordRecent(item: item, isTemplate: true, category: tplCategory, rawJson: rawTpl)
                            }
                            await MainActor.run {
                                store.upsertStyledTextClip(
                                    editingClipId: editingClip?.id,
                                    text: rawHeadline,
                                    subtitle: subText,
                                    styleLabel: selectedTemplateItem?.title ?? editingClip?.name ?? "Template",
                                    colorHex: colorHex,
                                    bgEnabled: bgEnabled,
                                    fontSize: fontSize,
                                    align: align,
                                    effectStyle: "none",
                                    templateId: tplId,
                                    textTemplateSpecJson: rawTpl,
                                    textTemplateControlsJson: ctrlJson,
                                    textEffectSpecJson: nil,
                                    revisionId: selectedTemplateItem?.revisionId ?? editingClip?.catalogRevisionId,
                                    contentHash: selectedTemplateItem?.contentHash ?? editingClip?.catalogContentHash,
                                    durationSecOverride: editingClip == nil ? meta?.durationSec : nil
                                )
                            }
                        }
                        return
                    }
                    let rawText = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        ? (editingClip?.textContent ?? "Your Title")
                        : text
                    let finalText = (isUpper || effectStyle == "cinema") ? rawText.uppercased() : rawText
                    let styleLbl = quickFx.first(where: { $0.id == effectStyle })?.label ?? "Plain"
                    store.upsertStyledTextClip(
                        editingClipId: editingClip?.id,
                        text: finalText,
                        subtitle: "",
                        styleLabel: styleLbl,
                        colorHex: colorHex,
                        bgEnabled: bgEnabled,
                        fontSize: fontSize,
                        align: align,
                        valign: valign,
                        letterSpacing: letterSpacing,
                        strokeWidth: strokeWidth,
                        strokeColorHex: strokeColorHex,
                        bgOpacity: bgOpacity,
                        bgRadius: bgRadius,
                        effectStyle: effectStyle,
                        templateId: nil,
                        textEffectSpecJson: nil,
                        revisionId: editingClip?.catalogRevisionId,
                        contentHash: editingClip?.catalogContentHash
                    )
                } label: {
                    Text(isHydratingSpec ? "Loading..." : (editingClip != nil ? "Save Changes" : (selectedTemplateItem != nil ? "Add Template" : "Add to Timeline")))
                        .font(ClypraFont.sans(13.5, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 18).frame(height: 40)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 4)
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 16)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(660), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .onAppear {
            cacheSizeLabel = library.renderCacheSizeFormatted()
            if !didSeedFromSelection {
                didSeedFromSelection = true
                if let c = editingClip {
                    text = c.textContent
                    subtitle = c.textSubtitle ?? ""
                    colorHex = c.textColorHex ?? 0xFFFFFF
                    bgEnabled = c.textBgEnabled ?? false
                    fontSize = c.textFontSize ?? 22
                    align = c.textAlign ?? "center"
                    valign = c.textValign ?? "center"
                    letterSpacing = c.textLetterSpacing ?? 0
                    strokeWidth = c.textStrokeWidth ?? 0
                    strokeColorHex = c.textStrokeColorHex ?? 0x000000
                    bgOpacity = c.textBgOpacity ?? 0.74
                    bgRadius = c.textBgRadius ?? 8
                    if (letterSpacing != 0 || strokeWidth > 0 || bgEnabled) { showMoreStyle = true }
                    effectStyle = c.textEffectStyle ?? "none"
                    if let spec = TextEffectRenderSpec.fromJsonString(c.textEffectSpecJson) {
                        selectedEffectSpec = spec
                        if let f = TextLibraryStore.extractFontFromRawJson(spec.rawJson) {
                            selectedFont = f
                        }
                    }
                    if let tplId = c.textTemplateId, !tplId.isEmpty {
                        tab = .templates
                        if let rawTpl = c.textTemplateSpecJson, let meta = TextTemplateMeta.parse(rawJson: rawTpl) {
                            selectedTemplateRawJson = rawTpl
                            selectedTemplateMeta = meta
                            var seeded = TextTemplateMeta.decodeControls(c.textTemplateControlsJson)
                            for ctrl in meta.controls where seeded[ctrl.id] == nil {
                                seeded[ctrl.id] = ctrl.defaultValue
                            }
                            selectedTemplateControls = seeded
                        }
                    } else if (c.textEffectSpecJson?.isEmpty == false) || c.textEffectStyle == "api-spec" {
                        tab = .effects
                    } else {
                        tab = .text
                    }
                } else if let pref = store.preferredTextStudioTab {
                    switch pref {
                    case "effects": tab = .effects
                    case "templates": tab = .templates
                    default: tab = .text
                    }
                    store.preferredTextStudioTab = nil
                }
            }
        }
        .task(id: "\(tab.rawValue)-\(fxCategory)-\(tplCategory)-\(store.effectiveIsOnline)") {
            if tab == .effects {
                let cached = RemoteCatalogClient.loadTextCache(isTemplate: false, category: fxCategory)
                if !cached.isEmpty {
                    fxItems = cached
                    isLoadingApi = false
                } else {
                    fxItems = []
                    guard store.scenario.isOnline else { isLoadingApi = false; return }
                    isLoadingApi = true
                }
                guard store.scenario.isOnline else { return }
                if let live = await RemoteCatalogClient.fetchTextCatalog(isTemplate: false, category: fxCategory), !live.isEmpty {
                    fxItems = live
                }
                isLoadingApi = false
            } else if tab == .templates {
                let cached = RemoteCatalogClient.loadTextCache(isTemplate: true, category: tplCategory)
                if !cached.isEmpty {
                    tplItems = cached
                    isLoadingApi = false
                } else {
                    tplItems = []
                    guard store.scenario.isOnline else { isLoadingApi = false; return }
                    isLoadingApi = true
                }
                guard store.scenario.isOnline else { return }
                if let live = await RemoteCatalogClient.fetchTextCatalog(isTemplate: true, category: tplCategory), !live.isEmpty {
                    tplItems = live
                }
                isLoadingApi = false
            }
        }
    }

    private func normalTextTab(p: ClypraPalette) -> some View {
        ScrollView(showsIndicators: false) {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                TextField("Type title or label…", text: $text)
                    .font(ClypraFont.sans(14, weight: .semibold))
                    .foregroundColor(p.textPrimary)
                    .padding(.horizontal, 12).frame(height: 40)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                Button {
                    isUpper.toggle()
                    store.haptic(0)
                } label: {
                    Text(isUpper ? "AA" : "Aa")
                        .font(ClypraFont.sans(12.5, weight: .bold))
                        .foregroundColor(isUpper ? p.accentPrimary : p.textPrimary)
                        .frame(width: 40, height: 40)
                        .background(isUpper ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(
                            RoundedRectangle(cornerRadius: 10)
                                .strokeBorder(isUpper ? p.accentPrimary.opacity(0.55) : Color.clear, lineWidth: 1)
                        )
                }
                .buttonStyle(.plain)
            }

            if selectedTemplateItem != nil || !subtitle.isEmpty {
                TextField("Subtitle (for lower third / card)", text: $subtitle)
                    .font(ClypraFont.sans(13))
                    .foregroundColor(p.textPrimary)
                    .padding(.horizontal, 12).frame(height: 36)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }

            // Color swatches + Pill BG toggle
            HStack(spacing: 8) {
                HStack(spacing: 4) {
                    ForEach(swatches, id: \.self) { hex in
                        let active = colorHex == hex
                        Button {
                            colorHex = hex
                            store.haptic(0)
                        } label: {
                            Circle()
                                .fill(Color(hex: hex))
                                .frame(width: 24, height: 24)
                                .overlay(
                                    Circle().strokeBorder(active ? p.accentPrimary : Color.white.opacity(0.28), lineWidth: active ? 1.75 : 0.75)
                                )
                                .scaleEffect(active ? 1.04 : 1.0)
                                .frame(width: 28, height: 28)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.vertical, 2)
                Spacer()
                Button {
                    bgEnabled.toggle()
                    store.haptic(0)
                } label: {
                    Text("Pill BG")
                        .font(ClypraFont.sans(11.5, weight: .semibold))
                        .foregroundColor(bgEnabled ? p.accentOnPrimary : p.textPrimary)
                        .padding(.horizontal, 10).frame(height: 28)
                        .background(bgEnabled ? p.accentPrimary : p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
            }

            // Font size slider + Alignment
            HStack(spacing: 8) {
                Text("Size").font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(p.textMuted)
                Slider(value: Binding(get: { Double(fontSize) }, set: { fontSize = Float($0) }), in: 14...40)
                    .tint(p.accentPrimary)
                Text("\(Int(fontSize))pt").font(ClypraFont.mono(11)).foregroundColor(p.textMuted).frame(width: 34, alignment: .trailing)

                HStack(spacing: 2) {
                    ForEach([("left", "text.alignleft"), ("center", "text.aligncenter"), ("right", "text.alignright")], id: \.0) { id, icon in
                        let on = align == id
                        Button { align = id } label: {
                            Image(systemName: icon)
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundColor(on ? p.accentPrimary : p.textMuted)
                                .frame(width: 26, height: 26)
                                .background(on ? p.accentPrimary.opacity(0.16) : Color.clear)
                                .clipShape(RoundedRectangle(cornerRadius: 6))
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(2)
                .background(p.surfaceRaised)
                .clipShape(RoundedRectangle(cornerRadius: 8))
            }

            // 21 Bundled Local Fonts (exact desktop BUNDLED_FONT_ASSETS, 0ms offline)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(BundledTextFonts.families, id: \.self) { fam in
                        let active = selectedFont == fam
                        Button {
                            selectedFont = fam
                            store.haptic(0)
                        } label: {
                            Text(fam)
                                .font(ClypraFont.sans(10.5, weight: active ? .bold : .medium))
                                .foregroundColor(active ? p.accentOnPrimary : p.textPrimary)
                                .padding(.horizontal, 10).frame(height: 26)
                                .background(active ? p.accentPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Expandable Desktop Style Properties (Spacing, Stroke, BG Opacity/Radius, Vertical Align)
            VStack(alignment: .leading, spacing: 7) {
                Button {
                    withAnimation(.easeInOut(duration: 0.16)) { showMoreStyle.toggle() }
                    store.haptic(0)
                } label: {
                    HStack(spacing: 6) {
                        Text("STYLE & OUTLINE")
                            .font(ClypraFont.sans(10, weight: .bold))
                            .tracking(0.8)
                            .foregroundColor(p.textMuted)
                        Spacer()
                        Text(showMoreStyle ? "Hide" : "Spacing · Stroke · BG")
                            .font(ClypraFont.sans(10.5, weight: .semibold))
                            .foregroundColor(p.accentPrimary)
                        Image(systemName: showMoreStyle ? "chevron.up" : "chevron.down")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundColor(p.accentPrimary)
                    }
                }
                .buttonStyle(.plain)

                if showMoreStyle {
                    VStack(spacing: 8) {
                        HStack(spacing: 8) {
                            Text("Track").font(ClypraFont.sans(11, weight: .semibold)).foregroundColor(p.textMuted).frame(width: 44, alignment: .leading)
                            Slider(value: Binding(get: { Double(letterSpacing) }, set: { letterSpacing = Float($0) }), in: -2...12)
                                .tint(p.accentPrimary)
                            Text(String(format: "%.1f", letterSpacing)).font(ClypraFont.mono(10.5)).foregroundColor(p.textMuted).frame(width: 34, alignment: .trailing)
                        }
                        HStack(spacing: 8) {
                            Text("Stroke").font(ClypraFont.sans(11, weight: .semibold)).foregroundColor(p.textMuted).frame(width: 44, alignment: .leading)
                            Slider(value: Binding(get: { Double(strokeWidth) }, set: { strokeWidth = Float($0) }), in: 0...8)
                                .tint(p.accentPrimary)
                            HStack(spacing: 4) {
                                ForEach([UInt32(0x000000), 0xFFFFFF, 0x7CC4E8, 0xF43F5E], id: \.self) { sh in
                                    Circle()
                                        .fill(Color(hex: sh))
                                        .frame(width: 16, height: 16)
                                        .overlay(Circle().strokeBorder(strokeColorHex == sh ? p.accentPrimary : Color.white.opacity(0.3), lineWidth: strokeColorHex == sh ? 1.8 : 0.75))
                                        .onTapGesture { strokeColorHex = sh; store.haptic(0) }
                                }
                            }
                        }
                        if bgEnabled {
                            HStack(spacing: 8) {
                                Text("BG α").font(ClypraFont.sans(11, weight: .semibold)).foregroundColor(p.textMuted).frame(width: 44, alignment: .leading)
                                Slider(value: Binding(get: { Double(bgOpacity) }, set: { bgOpacity = Float($0) }), in: 0.1...1.0)
                                    .tint(p.accentPrimary)
                                Text("\(Int((bgOpacity * 100).rounded()))%").font(ClypraFont.mono(10.5)).foregroundColor(p.textMuted).frame(width: 34, alignment: .trailing)
                            }
                            HStack(spacing: 8) {
                                Text("Radius").font(ClypraFont.sans(11, weight: .semibold)).foregroundColor(p.textMuted).frame(width: 44, alignment: .leading)
                                Slider(value: Binding(get: { Double(bgRadius) }, set: { bgRadius = Float($0) }), in: 0...24)
                                    .tint(p.accentPrimary)
                                Text("\(Int(bgRadius.rounded()))").font(ClypraFont.mono(10.5)).foregroundColor(p.textMuted).frame(width: 34, alignment: .trailing)
                            }
                        }
                        HStack(spacing: 8) {
                            Text("V-Align").font(ClypraFont.sans(11, weight: .semibold)).foregroundColor(p.textMuted).frame(width: 44, alignment: .leading)
                            HStack(spacing: 4) {
                                ForEach([("top", "Top"), ("center", "Mid"), ("bottom", "Bot")], id: \.0) { vid, label in
                                    let on = valign == vid
                                    Button { valign = vid; store.haptic(0) } label: {
                                        Text(label)
                                            .font(ClypraFont.sans(11, weight: on ? .semibold : .medium))
                                            .foregroundColor(on ? p.accentPrimary : p.textMuted)
                                            .frame(maxWidth: .infinity).frame(height: 26)
                                            .background(on ? p.accentPrimary.opacity(0.16) : p.bgCanvas.opacity(0.5))
                                            .clipShape(RoundedRectangle(cornerRadius: 6))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                    .padding(10)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                }
            }

            // Desktop-parity Preset Style 6×2 Visual "Aa" Gallery
            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Text("PRESET STYLE")
                        .font(ClypraFont.sans(10, weight: .bold))
                        .tracking(0.8)
                        .foregroundColor(p.textMuted)
                    Spacer()
                    Text("\(quickFx.count) built-in")
                        .font(ClypraFont.sans(10.5, weight: .semibold))
                        .foregroundColor(p.accentPrimary)
                }

                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 6), spacing: 6) {
                    ForEach(quickFx) { fx in
                        let active = effectStyle == fx.id && selectedTemplateItem == nil
                        let isDarkSwatch = !fx.isReset && fx.bgPillHex == nil && fx.id != "outline-light"
                        Button {
                            selectedTemplateItem = nil
                            selectedEffectItem = nil
                            effectStyle = fx.id
                            if fx.isReset {
                                colorHex = 0xFFFFFF
                                bgEnabled = false
                            } else {
                                colorHex = fx.fgHex
                                bgEnabled = fx.bgPillHex != nil
                            }
                            store.haptic(0)
                        } label: {
                            ZStack {
                                if fx.isReset {
                                    Image(systemName: "nosign")
                                        .font(.system(size: 15, weight: .semibold))
                                        .foregroundColor(p.textMuted)
                                } else {
                                    styledGlyphSample(styleId: fx.id, fgHex: fx.fgHex, bgPillHex: fx.bgPillHex)
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 50)
                            .background(
                                isDarkSwatch
                                    ? (active ? Color(hex: 0x162936) : Color(hex: 0x141B24))
                                    : (active ? p.surfaceRaised.blended(with: p.accentPrimary, fraction: 0.14) : p.surfaceRaised)
                            )
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .strokeBorder(active ? p.accentPrimary : p.borderDefault.opacity(0.65), lineWidth: active ? 1.8 : 0.75)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(.top, 2)
        }
        }
    }

    @ViewBuilder
    private func styledGlyphSample(styleId: String, fgHex: UInt32, bgPillHex: UInt32?) -> some View {
        let fg = Color(hex: fgHex)
        let label: some View = Group {
            if styleId == "outline" {
                MultiPassStrokedText(text: "Aa", font: ClypraFont.sans(14, weight: .heavy), fill: fg, strokeColor: .black, width: 1.5)
            } else if styleId == "outline-light" {
                MultiPassStrokedText(text: "Aa", font: ClypraFont.sans(14, weight: .heavy), fill: fg, strokeColor: .white, width: 1.5)
            } else if styleId == "gold" {
                MultiPassStrokedText(text: "Aa", font: ClypraFont.sans(14, weight: .heavy), fill: fg, strokeColor: Color(hex: 0xB45309), width: 1.2)
            } else if styleId == "glitch" {
                ZStack {
                    Text("Aa").font(ClypraFont.sans(14, weight: .heavy)).foregroundColor(Color(hex: 0x22D3EE).opacity(0.85)).offset(x: -1.5, y: -0.4)
                    Text("Aa").font(ClypraFont.sans(14, weight: .heavy)).foregroundColor(Color(hex: 0xF43F5E).opacity(0.85)).offset(x: 1.5, y: 0.4)
                    Text("Aa").font(ClypraFont.sans(14, weight: .heavy)).foregroundColor(fg)
                }
            } else {
                Text(styleId == "cinema" ? "AA" : "Aa")
                    .font(ClypraFont.sans(styleId == "cinema" ? 11.5 : 14, weight: .heavy))
                    .tracking(styleId == "cinema" ? 1.8 : 0)
                    .foregroundColor(fg)
                    .shadow(
                        color: styleId == "neon" ? Color(hex: 0x7CC4E8)
                            : (styleId == "retro" ? Color(hex: 0xE11D48)
                            : (styleId == "shadow-hard" ? Color(hex: 0x000000)
                            : (styleId == "shadow-soft" ? Color.white.opacity(0.75) : .clear))),
                        radius: styleId == "neon" ? 5 : (styleId == "shadow-soft" ? 5 : 0),
                        x: (styleId == "retro" || styleId == "shadow-hard") ? 2.4 : 0,
                        y: (styleId == "retro" || styleId == "shadow-hard") ? 2.4 : 0
                    )
            }
        }
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: true)
        if let pill = bgPillHex {
            label
                .padding(.horizontal, 7)
                .padding(.vertical, 3.5)
                .background(Color(hex: pill).opacity(pill == 0 ? 0.78 : 1.0))
                .clipShape(RoundedRectangle(cornerRadius: 5))
        } else {
            label
        }
    }

    private func liveTextPreviewStage(p: ClypraPalette) -> some View {
        let styleId = effectStyle.lowercased()
        let isTemplate = selectedTemplateItem != nil
        let isPlaceholder = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let rawDisplay = isPlaceholder ? "Your Title" : text
        let displayText = (isUpper || styleId == "cinema") ? rawDisplay.uppercased() : rawDisplay
        let fgColor: Color = {
            if styleId == "gold" { return Color(hex: 0xFCD34D) }
            if styleId == "pill-yellow" { return Color(hex: 0x0B0E12) }
            return Color(hex: colorHex)
        }()
        let fontSz = CGFloat(max(12, min(26, fontSize * 0.62)))
        let tracking: CGFloat = styleId == "cinema" ? 2.6 : 0
        let hAlign: HorizontalAlignment = align == "left" ? .leading : (align == "right" ? .trailing : .center)
        let mAlign: TextAlignment = align == "left" ? .leading : (align == "right" ? .trailing : .center)
        let frameAlign: Alignment = align == "left" ? .leading : (align == "right" ? .trailing : .center)
        let editingSpecName: String? = {
            guard let c = editingClip else { return nil }
            let hasSpec = !(c.textTemplateSpecJson ?? "").isEmpty || !(c.textEffectSpecJson ?? "").isEmpty
            return hasSpec ? c.name : nil
        }()
        let badgeLabel: String = {
            if tab == .templates, let t = selectedTemplateItem?.title { return t }
            if tab == .effects, let t = selectedEffectItem?.title { return t }
            if let t = selectedTemplateItem?.title { return t }
            if let t = selectedEffectItem?.title { return t }
            if let t = editingSpecName { return t }
            return quickFx.first(where: { $0.id == styleId })?.label ?? "Clean"
        }()
        let activeRemoteItem: CatalogItem? = {
            if tab == .effects { return selectedEffectItem }
            if tab == .templates { return selectedTemplateItem }
            return nil
        }()
        let useLightBackdrop = (colorHex == 0x0B0E12 && !bgEnabled && styleId != "pill-yellow" && !isTemplate && styleId != "gold" && styleId != "outline-light" && activeRemoteItem == nil)
        let stageLabel = tab == .effects
            ? "EFFECT PREVIEW"
            : (tab == .templates ? "TEMPLATE PREVIEW" : "LIVE PREVIEW")

        let content = VStack(alignment: hAlign, spacing: 2) {
            if styleId == "glitch" {
                ZStack {
                    Text(displayText)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(Color(hex: 0x22D3EE).opacity(0.85))
                        .offset(x: -2, y: -0.5)
                    Text(displayText)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(Color(hex: 0xF43F5E).opacity(0.85))
                        .offset(x: 2, y: 0.5)
                    Text(displayText)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(fgColor)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.68)
                .multilineTextAlignment(mAlign)
            } else if styleId == "outline" {
                MultiPassStrokedText(text: displayText, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: .black, width: 1.8, tracking: tracking)
                    .lineLimit(3).minimumScaleFactor(0.68).multilineTextAlignment(mAlign)
            } else if styleId == "outline-light" {
                MultiPassStrokedText(text: displayText, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: .white, width: 1.8, tracking: tracking)
                    .lineLimit(3).minimumScaleFactor(0.68).multilineTextAlignment(mAlign)
            } else if styleId == "gold" {
                MultiPassStrokedText(text: displayText, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: Color(hex: 0xB45309), width: 1.5, tracking: tracking)
                    .shadow(color: Color(hex: 0xF59E0B).opacity(0.55), radius: 6, y: 2)
                    .lineLimit(3).minimumScaleFactor(0.68).multilineTextAlignment(mAlign)
            } else {
                Text(displayText)
                    .font(ClypraFont.sans(fontSz, weight: .bold))
                    .tracking(tracking)
                    .foregroundColor(fgColor)
                    .lineLimit(3)
                    .minimumScaleFactor(0.68)
                    .multilineTextAlignment(mAlign)
                    .shadow(
                        color: styleId == "neon"
                            ? Color(hex: 0x7CC4E8).opacity(0.95)
                            : (styleId == "retro"
                                ? Color(hex: 0xE11D48)
                                : (styleId == "shadow-hard"
                                    ? .black
                                    : (styleId == "shadow-soft"
                                        ? Color.white.opacity(0.72)
                                        : ((styleId == "pill-yellow" || styleId == "pill-dark") ? .clear : Color.black.opacity(useLightBackdrop ? 0.16 : 0.45))))),
                        radius: styleId == "neon" ? 10 : ((styleId == "retro" || styleId == "shadow-hard") ? 0 : (styleId == "shadow-soft" ? 8 : 2)),
                        x: (styleId == "retro" || styleId == "shadow-hard") ? 2.5 : 0,
                        y: (styleId == "retro" || styleId == "shadow-hard") ? 2.5 : ((styleId == "neon" || styleId == "shadow-soft") ? 0 : 2)
                    )
                    .shadow(
                        color: styleId == "neon" ? Color(hex: 0xA855F7).opacity(0.7) : .clear,
                        radius: styleId == "neon" ? 16 : 0
                    )
            }
            if !subtitle.isEmpty {
                Text(subtitle)
                    .font(ClypraFont.sans(10.5, weight: .medium))
                    .foregroundColor(useLightBackdrop ? Color.black.opacity(0.68) : Color.white.opacity(0.8))
                    .lineLimit(1)
                    .multilineTextAlignment(mAlign)
            }
        }

        return VStack(spacing: 0) {
            // Dedicated header strip so badges NEVER collide with preview text/cards
            HStack {
                Text(stageLabel)
                    .font(ClypraFont.sans(8.5, weight: .bold))
                    .tracking(0.6)
                    .foregroundColor((useLightBackdrop ? Color.black : Color.white).opacity(0.55))
                Spacer()
                Text(badgeLabel)
                    .font(ClypraFont.sans(9.5, weight: .semibold))
                    .foregroundColor(useLightBackdrop ? Color.black.opacity(0.8) : p.accentPrimary)
                    .padding(.horizontal, 8).padding(.vertical, 2.5)
                    .background((useLightBackdrop ? Color.black : p.accentPrimary).opacity(0.14))
                    .clipShape(Capsule())
                    .lineLimit(1)
            }
            .padding(.horizontal, 12)
            .padding(.top, 9)
            .padding(.bottom, 4)

            // Dedicated centered stage area — live @clypra-studio/engine animated template or effect PNG!
            ZStack {
                if let rawTpl = selectedTemplateRawJson, !rawTpl.isEmpty, (tab == .templates || selectedTemplateItem != nil || (editingClip?.textTemplateSpecJson?.isEmpty == false)) {
                    let ctrlJson = TextTemplateMeta.encodeControls(selectedTemplateControls) ?? "{}"
                    let dur = selectedTemplateMeta?.durationSec ?? 4.0
                    let heroT = selectedTemplateMeta?.heroTimeSec ?? min(1.2, max(0.35, dur * 0.45))
                    StageEngineTemplatePreview(
                        rawJson: rawTpl,
                        controlsJson: ctrlJson,
                        durationSec: dur,
                        heroTimeSec: heroT,
                        accent: p.accentPrimary
                    )
                    .padding(.horizontal, 10)
                } else if let rawBase = selectedEffectSpec?.rawJson, selectedTemplateItem == nil && tab != .templates {
                    let liveRaw = TextLibraryStore.overrideFontInRawJson(rawBase, fontFamily: selectedFont)
                    let liveTxt = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        ? (selectedEffectSpec?.sampleText.isEmpty == false ? selectedEffectSpec!.sampleText : "CLYPRA")
                        : text
                    StageEngineEffectPreview(rawJson: liveRaw, text: isUpper ? liveTxt.uppercased() : liveTxt)
                        .padding(.horizontal, 12)
                } else if let remote = activeRemoteItem, let urlStr = remote.thumbnailUrl, !urlStr.isEmpty {
                    StudioRemoteImage(
                        urlString: urlStr,
                        contentMode: .fit,
                        placeholder: { ProgressView().scaleEffect(0.75) },
                        failure: {
                            if isTemplate {
                                ClypraIcon(name: .launchTemplates, size: 22)
                                    .foregroundColor(p.textMuted)
                            } else {
                                Text("Aa")
                                    .font(ClypraFont.sans(18, weight: .bold))
                                    .foregroundColor(p.textMuted)
                            }
                        }
                    )
                    .frame(maxWidth: .infinity, maxHeight: 96)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .padding(.horizontal, 14)
                } else {
                    Group {
                        if isTemplate {
                            HStack(spacing: 8) {
                                RoundedRectangle(cornerRadius: 2)
                                    .fill(styleId == "gold" ? Color(hex: 0xFBBF24) : p.accentPrimary)
                                    .frame(width: 3.5, height: subtitle.isEmpty ? 20 : 34)
                                content
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7)
                            .background(Color.black.opacity(0.72))
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.white.opacity(0.16), lineWidth: 0.75))
                        } else if bgEnabled || styleId == "pill-dark" || styleId == "pill-yellow" {
                            content
                                .padding(.horizontal, 12)
                                .padding(.vertical, 6)
                                .background(styleId == "pill-yellow" ? Color(hex: 0xFACC15) : Color.black.opacity(0.74))
                                .clipShape(RoundedRectangle(cornerRadius: 7))
                        } else {
                            content
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: frameAlign)
                    .padding(.horizontal, 14)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.bottom, 8)
        }
        .frame(height: 148)
        .background(
            PreviewCheckerboardBackground(isLight: useLightBackdrop)
        )
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .stroke(Color.white.opacity(0.1), lineWidth: 0.75)
        )
        .animation(.easeOut(duration: 0.14), value: styleId)
        .animation(.easeOut(duration: 0.12), value: bgEnabled)
        .animation(.easeOut(duration: 0.12), value: align)
        .animation(.easeOut(duration: 0.14), value: tab)
    }

    private func ensureSpec(fx: CatalogItem, cat: String) async -> TextEffectRenderSpec? {
        if let hit = selectedEffectSpec, selectedEffectItem?.id == fx.id {
            return hit
        }
        if let savedRaw = library.rawJson(for: fx.id) {
            return TextEffectRenderSpec(rawJson: savedRaw)
        }
        let fetched = await RemoteCatalogClient.fetchTextEffectSpec(category: cat, id: fx.id, revisionId: fx.revisionId)
        isHydratingSpec = false
        return fetched
    }

    private func ensureTemplateSpec(item: CatalogItem, cat: String) async -> String? {
        if let hit = selectedTemplateRawJson, selectedTemplateItem?.id == item.id {
            return hit
        }
        if let savedRaw = library.rawJson(for: item.id), TextTemplateMeta.parse(rawJson: savedRaw) != nil {
            return savedRaw
        }
        return await RemoteCatalogClient.fetchTextTemplateSpec(category: cat, id: item.id, revisionId: item.revisionId)
    }

    private func filteredCatalog(source: [CatalogItem], isTemplate: Bool) -> [CatalogItem] {
        let base: [CatalogItem]
        switch scope {
        case "saved":
            base = library.saved.filter { $0.isTemplate == isTemplate }.map { $0.item }
        case "recent":
            base = library.recent.filter { $0.isTemplate == isTemplate }.map { $0.item }
        case "offline":
            let savedOffline = library.saved.filter { $0.isTemplate == isTemplate && library.isOffline($0.id) }.map { $0.item }
            let liveOffline = source.filter { library.isOffline($0.id) }
            var seen = Set<String>()
            base = (savedOffline + liveOffline).filter { seen.insert($0.id).inserted }
        default:
            base = source
        }
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return base }
        return base.filter { item in
            item.title.lowercased().contains(q)
                || item.category.lowercased().contains(q)
                || (item.renderer?.lowercased().contains(q) ?? false)
                || item.tags.contains(where: { $0.lowercased().contains(q) })
        }
    }

    private func libraryScopeAndSearchBar(p: ClypraPalette, isTemplate: Bool) -> some View {
        let savedCount = library.saved.filter { $0.isTemplate == isTemplate }.count
        return VStack(spacing: 6) {
            HStack(spacing: 6) {
                ForEach([
                    ("all", "All"),
                    ("saved", "★ Saved (\(savedCount))"),
                    ("recent", "Recent"),
                    ("offline", "↓ Offline")
                ], id: \.0) { id, label in
                    let on = scope == id
                    Button { scope = id; store.haptic(0) } label: {
                        Text(label)
                            .font(ClypraFont.sans(10.5, weight: on ? .bold : .medium))
                            .foregroundColor(on ? p.accentOnPrimary : p.textMuted)
                            .padding(.horizontal, 9).frame(height: 24)
                            .background(on ? p.accentPrimary : p.surfaceRaised)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
                Spacer()
                Button {
                    library.clearRenderCache()
                    cacheSizeLabel = library.renderCacheSizeFormatted()
                    store.showToast("Cleared PNG cache")
                } label: {
                    Text(cacheSizeLabel.isEmpty ? "0 KB" : cacheSizeLabel)
                        .font(ClypraFont.mono(9.5))
                        .foregroundColor(p.textMuted)
                        .padding(.horizontal, 7).frame(height: 22)
                        .background(p.surfaceRaised)
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }

            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").font(.system(size: 11)).foregroundColor(p.textMuted)
                TextField(isTemplate ? "Search templates, tags…" : "Search effects, tags, fonts…", text: $searchQuery)
                    .font(ClypraFont.sans(12)).foregroundColor(p.textPrimary)
                if !searchQuery.isEmpty {
                    Button { searchQuery = "" } label: {
                        Image(systemName: "xmark.circle.fill").font(.system(size: 12)).foregroundColor(p.textMuted)
                    }.buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 10).frame(height: 30)
            .background(p.surfaceRaised)
            .clipShape(RoundedRectangle(cornerRadius: 8))
        }
    }

    private func effectsTab(p: ClypraPalette, isDark: Bool) -> some View {
        let visibleItems = filteredCatalog(source: fxItems, isTemplate: false)
        return VStack(alignment: .leading, spacing: 7) {
            libraryScopeAndSearchBar(p: p, isTemplate: false)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(RemoteCatalogClient.textEffectCategories, id: \.id) { cat in
                        let active = fxCategory == cat.id
                        Button { scope = "all"; fxCategory = cat.id } label: {
                            Text(cat.label)
                                .font(ClypraFont.sans(11, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.accentPrimary : p.textMuted)
                                .padding(.horizontal, 10).frame(height: 26)
                                .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            ScrollView(showsIndicators: false) {
                if isLoadingApi && fxItems.isEmpty && scope == "all" {
                    TextCardGridSkeleton(p: p)
                } else if visibleItems.isEmpty {
                    Text(scope == "saved" ? "Tap ★ on any effect to save it offline." : "No matching effects in \(scope).")
                        .font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                        .frame(maxWidth: .infinity).padding(.vertical, 28)
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                        ForEach(visibleItems) { item in
                            let on = selectedEffectItem?.id == item.id
                            DesktopCatalogCard(
                                item: item,
                                selected: on,
                                isTemplate: false,
                                isSaved: library.isSaved(item.id),
                                isOffline: library.isOffline(item.id),
                                palette: p,
                                onToggleSave: {
                                    let cat = fxCategory
                                    Task {
                                        var raw = library.rawJson(for: item.id)
                                            ?? (selectedEffectItem?.id == item.id ? selectedEffectSpec?.rawJson : nil)
                                        if raw == nil {
                                            let fetched = await RemoteCatalogClient.fetchTextEffectSpec(category: cat, id: item.id, revisionId: item.revisionId)
                                            raw = fetched?.rawJson
                                        }
                                        await MainActor.run {
                                            library.toggleSaved(item: item, isTemplate: false, category: cat, rawJson: raw, customFont: selectedFont, customColor: colorHex)
                                            store.haptic(0)
                                        }
                                    }
                                },
                                onSelect: {
                                    selectedEffectItem = item
                                    selectedEffectSpec = nil
                                    selectedTemplateItem = nil
                                    effectStyle = mapCategoryToLocalEffect(fxCategory)
                                    store.haptic(0)
                                    let cat = fxCategory
                                    if let cachedRaw = library.rawJson(for: item.id) {
                                        let sp = TextEffectRenderSpec(rawJson: cachedRaw)
                                        selectedEffectSpec = sp
                                        library.recordRecent(item: item, isTemplate: false, category: cat, rawJson: cachedRaw)
                                        return
                                    }
                                    Task {
                                        if let spec = await RemoteCatalogClient.fetchTextEffectSpec(category: cat, id: item.id, revisionId: item.revisionId) {
                                            await MainActor.run {
                                                if selectedEffectItem?.id == item.id {
                                                    selectedEffectSpec = spec
                                                    colorHex = spec.gradientStartHex ?? spec.fillHex
                                                    // Non-destructive swap: only fill sampleText if text field is empty & not editing
                                                    if editingClip == nil && text.trimmingCharacters(in: .whitespaces).isEmpty && !spec.sampleText.isEmpty {
                                                        text = spec.sampleText
                                                    }
                                                }
                                                library.recordRecent(item: item, isTemplate: false, category: cat, rawJson: spec.rawJson)
                                            }
                                        }
                                    }
                                },
                                onQuickAdd: {
                                    let cat = fxCategory
                                    Task {
                                        let spec = await ensureSpec(fx: item, cat: cat)
                                        let finalRaw = spec?.rawJson.map { TextLibraryStore.overrideFontInRawJson($0, fontFamily: selectedFont) }
                                        var finalSpec = spec
                                        finalSpec?.rawJson = finalRaw
                                        library.recordRecent(item: item, isTemplate: false, category: cat, rawJson: finalRaw)
                                        let typed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                                        let fallback = (finalSpec?.sampleText.isEmpty == false ? finalSpec!.sampleText : item.title)
                                        let finalText = typed.isEmpty ? fallback : typed
                                        await MainActor.run {
                                            store.upsertStyledTextClip(
                                                editingClipId: editingClip?.id,
                                                text: finalText,
                                                subtitle: "",
                                                styleLabel: item.title,
                                                colorHex: finalSpec?.gradientStartHex ?? finalSpec?.fillHex ?? colorHex,
                                                bgEnabled: finalSpec?.panelEnabled ?? false,
                                                fontSize: fontSize,
                                                align: align,
                                                effectStyle: finalSpec != nil ? "api-spec" : mapCategoryToLocalEffect(cat),
                                                templateId: nil,
                                                textEffectSpecJson: finalSpec?.toJsonString(),
                                                revisionId: item.revisionId,
                                                contentHash: item.contentHash
                                            )
                                        }
                                    }
                                }
                            )
                        }
                    }
                }
            }
            .frame(height: 186)
        }
    }

    private func templatesTab(p: ClypraPalette, isDark: Bool) -> some View {
        let visibleItems = filteredCatalog(source: tplItems, isTemplate: true)
        return VStack(alignment: .leading, spacing: 7) {
            libraryScopeAndSearchBar(p: p, isTemplate: true)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(RemoteCatalogClient.textTemplateCategories, id: \.id) { cat in
                        let active = tplCategory == cat.id
                        Button { scope = "all"; tplCategory = cat.id } label: {
                            Text(cat.label)
                                .font(ClypraFont.sans(11, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.accentPrimary : p.textMuted)
                                .padding(.horizontal, 10).frame(height: 26)
                                .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if let meta = selectedTemplateMeta, !meta.controls.isEmpty {
                templateControlsEditor(meta: meta, p: p)
            }

            ScrollView(showsIndicators: false) {
                if isLoadingApi && tplItems.isEmpty && scope == "all" {
                    TextCardGridSkeleton(p: p)
                } else if visibleItems.isEmpty {
                    Text(scope == "saved" ? "Tap ★ on any template to save it offline." : "No matching templates in \(scope).")
                        .font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                        .frame(maxWidth: .infinity).padding(.vertical, 28)
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                        ForEach(visibleItems) { item in
                            let on = selectedTemplateItem?.id == item.id
                            DesktopCatalogCard(
                                item: item,
                                selected: on,
                                isTemplate: true,
                                isSaved: library.isSaved(item.id),
                                isOffline: library.isOffline(item.id),
                                palette: p,
                                onToggleSave: {
                                    let pinnedRaw = (on ? selectedTemplateRawJson : nil) ?? library.rawJson(for: item.id)
                                    library.toggleSaved(item: item, isTemplate: true, category: tplCategory, rawJson: pinnedRaw, customFont: selectedFont, customColor: colorHex)
                                    store.haptic(0)
                                },
                                onSelect: {
                                    selectedTemplateItem = item
                                    selectedEffectItem = nil
                                    selectedEffectSpec = nil
                                    effectStyle = "none"
                                    store.haptic(0)
                                    Task {
                                        isHydratingSpec = true
                                        let rawTpl = await ensureTemplateSpec(item: item, cat: tplCategory)
                                        await MainActor.run {
                                            isHydratingSpec = false
                                            selectedTemplateRawJson = rawTpl
                                            if let meta = TextTemplateMeta.parse(rawJson: rawTpl) {
                                                selectedTemplateMeta = meta
                                                var defaults: [String: String] = [:]
                                                for c in meta.controls { defaults[c.id] = c.defaultValue }
                                                selectedTemplateControls = defaults
                                                if let firstTxt = meta.controls.first(where: { $0.type == "text" }) {
                                                    text = firstTxt.defaultValue
                                                }
                                                if let secondTxt = meta.controls.filter({ $0.type == "text" }).dropFirst().first {
                                                    subtitle = secondTxt.defaultValue
                                                }
                                            }
                                            library.recordRecent(item: item, isTemplate: true, category: tplCategory, rawJson: rawTpl)
                                        }
                                    }
                                },
                                onQuickAdd: {
                                    Task {
                                        isHydratingSpec = true
                                        let rawTpl = await ensureTemplateSpec(item: item, cat: tplCategory)
                                        let meta = TextTemplateMeta.parse(rawJson: rawTpl)
                                        var defaults: [String: String] = [:]
                                        if let m = meta {
                                            for c in m.controls { defaults[c.id] = c.defaultValue }
                                        }
                                        let ctrlJson = TextTemplateMeta.encodeControls(defaults)
                                        let headline = meta?.controls.first(where: { $0.type == "text" })?.defaultValue
                                            ?? (text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? item.title : text)
                                        let sub = meta?.controls.filter({ $0.type == "text" }).dropFirst().first?.defaultValue ?? item.category
                                        library.recordRecent(item: item, isTemplate: true, category: tplCategory, rawJson: rawTpl)
                                        await MainActor.run {
                                            isHydratingSpec = false
                                            store.upsertStyledTextClip(
                                                editingClipId: editingClip?.id,
                                                text: headline,
                                                subtitle: sub,
                                                styleLabel: item.title,
                                                colorHex: colorHex,
                                                bgEnabled: bgEnabled,
                                                fontSize: fontSize,
                                                align: align,
                                                effectStyle: "none",
                                                templateId: item.id,
                                                textTemplateSpecJson: rawTpl,
                                                textTemplateControlsJson: ctrlJson,
                                                revisionId: item.revisionId,
                                                contentHash: item.contentHash,
                                                durationSecOverride: editingClip == nil ? meta?.durationSec : nil
                                            )
                                        }
                                    }
                                }
                            )
                        }
                    }
                }
            }
            .frame(height: 186)
        }
    }

    @ViewBuilder
    private func templateControlsEditor(meta: TextTemplateMeta, p: ClypraPalette) -> some View {
        let textCtrls = meta.controls.filter { $0.type == "text" }
        let colorCtrls = meta.controls.filter { $0.type == "color" }
        let paletteSwatches = ["#FFFFFF", "#00E5FF", "#FACC15", "#F43F5E", "#34D399", "#C084FC", "#F59E0B", "#0B1020"]

        VStack(alignment: .leading, spacing: 6) {
            if !textCtrls.isEmpty {
                ForEach(textCtrls.prefix(3)) { ctrl in
                    HStack(spacing: 8) {
                        Text(ctrl.label)
                            .font(ClypraFont.sans(10.5, weight: .semibold))
                            .foregroundColor(p.textMuted)
                            .frame(width: 68, alignment: .leading)
                            .lineLimit(1)
                        TextField(ctrl.defaultValue, text: Binding(
                            get: { selectedTemplateControls[ctrl.id] ?? ctrl.defaultValue },
                            set: { val in
                                var next = selectedTemplateControls
                                next[ctrl.id] = val
                                selectedTemplateControls = next
                            }
                        ))
                        .font(ClypraFont.sans(12, weight: .medium))
                        .foregroundColor(p.textPrimary)
                        .padding(.horizontal, 10).frame(height: 30)
                        .background(p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
            if !colorCtrls.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) {
                        ForEach(colorCtrls.prefix(3)) { ctrl in
                            let current = (selectedTemplateControls[ctrl.id] ?? ctrl.defaultValue).uppercased()
                            HStack(spacing: 4) {
                                Text(ctrl.label)
                                    .font(ClypraFont.sans(9.5, weight: .semibold))
                                    .foregroundColor(p.textMuted)
                                ForEach(paletteSwatches.prefix(5), id: \.self) { hexStr in
                                    let hexVal = UInt32(hexStr.dropFirst(), radix: 16) ?? 0xFFFFFF
                                    let active = current == hexStr.uppercased()
                                    Button {
                                        var next = selectedTemplateControls
                                        next[ctrl.id] = hexStr
                                        selectedTemplateControls = next
                                        store.haptic(0)
                                    } label: {
                                        Circle()
                                            .fill(Color(hex: hexVal))
                                            .frame(width: 18, height: 18)
                                            .overlay(Circle().strokeBorder(active ? p.accentPrimary : Color.white.opacity(0.28), lineWidth: active ? 1.8 : 0.7))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(.horizontal, 7).padding(.vertical, 4)
                            .background(p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                        }
                    }
                }
            }
        }
        .padding(.vertical, 2)
    }

    private func mapCategoryToLocalEffect(_ cat: String) -> String {
        switch cat {
        case "neon": return "neon"
        case "glitch": return "glitch"
        case "retro": return "retro"
        case "outline": return "outline"
        case "metallic", "gradient", "3d": return "gold"
        case "cinematic": return "cinema"
        default: return "none"
        }
    }
}

/// Live looping animated preview for `@clypra-studio/engine` text templates inside Text Studio.
private struct StageEngineTemplatePreview: View {
    let rawJson: String
    let controlsJson: String
    let durationSec: Double
    let heroTimeSec: Double
    let accent: Color

    @State private var playhead: Double = 0
    @State private var playing: Bool = true
    @State private var lastImg: UIImage? = nil
    @State private var lastKey: String = ""

    var body: some View {
        let dur = max(0.5, durationSec)
        let key = "\(rawJson.hashValue)||\(controlsJson.hashValue)"
        let qTime = StudioTextEffectRenderer.quantizeTemplateTime(playhead, durationSec: dur)
        let display = StudioTextEffectRenderer.shared.cachedTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: qTime, durationSec: dur)
            ?? (lastKey == key ? lastImg : nil)
            ?? StudioTextEffectRenderer.shared.cachedTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: heroTimeSec, durationSec: dur)

        VStack(spacing: 4) {
            ZStack {
                if let img = display {
                    Image(uiImage: img)
                        .resizable()
                        .interpolation(.high)
                        .aspectRatio(contentMode: .fit)
                        .frame(maxWidth: .infinity, maxHeight: 84)
                } else {
                    ProgressView().scaleEffect(0.75)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: 86)
            .contentShape(Rectangle())
            .onTapGesture {
                playing.toggle()
            }

            HStack(spacing: 6) {
                Button {
                    playing.toggle()
                } label: {
                    Image(systemName: playing ? "pause.fill" : "play.fill")
                        .font(.system(size: 8.5, weight: .bold))
                        .foregroundColor(.white)
                        .frame(width: 18, height: 18)
                        .background(Color.black.opacity(0.55))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)

                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(Color.white.opacity(0.18)).frame(height: 3)
                        Capsule().fill(accent).frame(width: max(4, geo.size.width * CGFloat(min(1, max(0, playhead / dur)))), height: 3)
                    }
                    .frame(maxHeight: .infinity)
                }
                .frame(height: 12)

                Text(String(format: "%.1fs / %.1fs", playhead, dur))
                    .font(ClypraFont.mono(8.5))
                    .foregroundColor(.white.opacity(0.75))
            }
            .padding(.horizontal, 6)
        }
        .task(id: rawJson.hashValue) {
            playhead = heroTimeSec
            playing = true
        }
        .task(id: key) {
            lastKey = key
            let renderT = playhead < 0.25 ? heroTimeSec : playhead
            StudioTextEffectRenderer.shared.renderTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: renderT, durationSec: dur, persistToDisk: abs(renderT - heroTimeSec) < 0.08) { img in
                if let img, lastKey == key { lastImg = img }
            }
            if abs(renderT - heroTimeSec) >= 0.08 {
                StudioTextEffectRenderer.shared.renderTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: heroTimeSec, durationSec: dur, persistToDisk: true) { _ in }
            }
        }
        .task(id: "\(key)||\(playing)") {
            guard playing else { return }
            let step = 0.055
            while !Task.isCancelled && playing {
                let q = StudioTextEffectRenderer.quantizeTemplateTime(playhead, durationSec: dur)
                if let hit = StudioTextEffectRenderer.shared.cachedTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: q, durationSec: dur) {
                    lastKey = key
                    lastImg = hit
                } else {
                    StudioTextEffectRenderer.shared.renderTemplateFrame(rawJson: rawJson, controlsJson: controlsJson, timeSec: q, durationSec: dur) { rendered in
                        if let rendered, lastKey == key { lastImg = rendered }
                    }
                }
                StudioTextEffectRenderer.shared.prefetchTemplateFrames(rawJson: rawJson, controlsJson: controlsJson, fromTime: q, durationSec: dur, stepSec: 0.05, count: 4)
                try? await Task.sleep(nanoseconds: UInt64(step * 1_000_000_000))
                let next = playhead + step
                playhead = next >= dur ? 0 : next
            }
        }
    }
}

/// Hardware-accelerated transparency checkerboard matching NLE preview stages.
private struct PreviewCheckerboardBackground: View {
    let isLight: Bool
    var tileSize: CGFloat = 10

    var body: some View {
        Canvas { ctx, size in
            let c1 = isLight ? Color(hex: 0xE2E8F0) : Color(hex: 0x0F1620)
            let c2 = isLight ? Color(hex: 0xCBD5E1) : Color(hex: 0x192330)
            ctx.fill(Path(CGRect(origin: .zero, size: size)), with: .color(c1))
            let cols = Int(ceil(size.width / tileSize))
            let rows = Int(ceil(size.height / tileSize))
            for r in 0..<rows {
                for c in 0..<cols where (r + c) % 2 == 1 {
                    let rect = CGRect(x: CGFloat(c) * tileSize, y: CGFloat(r) * tileSize, width: tileSize, height: tileSize)
                    ctx.fill(Path(rect), with: .color(c2))
                }
            }
        }
    }
}

/// Crisp 8-direction multi-pass outline stroke so text edges stay razor-sharp
/// over bright or dark video frames (matching desktop WebkitTextStroke).
struct MultiPassStrokedText: View {
    let text: String
    let font: Font
    let fill: Color
    let strokeColor: Color
    var width: CGFloat = 1.8
    var tracking: CGFloat = 0

    var body: some View {
        let diag = width * 0.71
        ZStack {
            Text(text).font(font).tracking(tracking).foregroundColor(strokeColor).offset(x: -width, y: 0)
            Text(text).font(font).tracking(tracking).foregroundColor(strokeColor).offset(x: width, y: 0)
            Text(text).font(font).tracking(tracking).foregroundColor(strokeColor).offset(x: 0, y: -width)
            Text(text).font(font).tracking(tracking).foregroundColor(strokeColor).offset(x: 0, y: width)
            Text(text).font(font).tracking(tracking).foregroundColor(strokeColor).offset(x: -diag, y: -diag)
            Text(text).font(font).tracking(tracking).foregroundColor(strokeColor).offset(x: diag, y: -diag)
            Text(text).font(font).tracking(tracking).foregroundColor(strokeColor).offset(x: -diag, y: diag)
            Text(text).font(font).tracking(tracking).foregroundColor(strokeColor).offset(x: diag, y: diag)
            Text(text).font(font).tracking(tracking).foregroundColor(fill)
        }
    }
}

private struct CardShimmerView: View {
    let palette: ClypraPalette
    var delay: Double = 0
    var cornerRadius: CGFloat = 12
    @State private var phase: CGFloat = -1.2

    var body: some View {
        let base = palette.surfaceRaised
        let highlight = palette.isDark ? Color.white.opacity(0.11) : Color.white.opacity(0.75)
        GeometryReader { geo in
            base
                .overlay(
                    LinearGradient(
                        colors: [.clear, highlight, .clear],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    .frame(width: geo.size.width * 0.9)
                    .offset(x: phase * geo.size.width * 1.4)
                )
        }
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius))
        .onAppear {
            withAnimation(
                .linear(duration: 1.25)
                    .repeatForever(autoreverses: false)
                    .delay(delay)
            ) {
                phase = 1.2
            }
        }
    }
}

private struct TextCardGridSkeleton: View {
    let p: ClypraPalette

    var body: some View {
        LazyVGrid(
            columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)],
            spacing: 6
        ) {
            ForEach(0..<9, id: \.self) { i in
                CardShimmerView(palette: p, delay: Double(i) * 0.045, cornerRadius: 12)
                    .aspectRatio(1, contentMode: .fit)
            }
        }
    }
}

/// Exact desktop parity card mirroring `EffectCard.tsx` and `TemplateCard.tsx`:
/// square `rounded-xl` surface, centered PNG with drop shadow, and footer row
/// inside the card with truncated label + 18pt circular `+` quick-add action.
/// Live `@clypra-studio/engine` raster preview inside Text Studio stage (uses 21 local 0ms fonts).
private struct StageEngineEffectPreview: View {
    let rawJson: String
    let text: String
    @State private var image: UIImage? = nil

    var body: some View {
        let display = image ?? StudioTextEffectRenderer.shared.cached(rawJson: rawJson, text: text)
        Group {
            if let img = display {
                Image(uiImage: img)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: 96)
            } else {
                ProgressView().scaleEffect(0.75)
            }
        }
        .task(id: "\(text)||\(rawJson.hashValue)") {
            if let hit = StudioTextEffectRenderer.shared.cached(rawJson: rawJson, text: text) {
                self.image = hit
                return
            }
            StudioTextEffectRenderer.shared.render(rawJson: rawJson, text: text) { rendered in
                self.image = rendered
            }
        }
    }
}

private struct DesktopCatalogCard: View {
    let item: CatalogItem
    let selected: Bool
    let isTemplate: Bool
    var isSaved: Bool = false
    var isOffline: Bool = false
    let palette: ClypraPalette
    var onToggleSave: (() -> Void)? = nil
    let onSelect: () -> Void
    let onQuickAdd: () -> Void

    var body: some View {
        VStack(spacing: 3) {
            ZStack {
                StudioRemoteImage(
                    urlString: item.thumbnailUrl,
                    contentMode: .fit,
                    placeholder: { CardShimmerView(palette: palette, cornerRadius: 8) },
                    failure: {
                        if isTemplate {
                            ClypraIcon(name: .launchTemplates, size: 18)
                                .foregroundColor(palette.textMuted)
                        } else {
                            Text("Aa")
                                .font(ClypraFont.sans(15, weight: .bold))
                                .foregroundColor(palette.textMuted)
                        }
                    }
                )
                .shadow(color: .black.opacity(0.45), radius: 4, x: 0, y: 2)
                .padding(2)

                // Top-left ★ bookmark toggle + Top-right ↓ offline indicator
                VStack {
                    HStack {
                        if let onToggleSave = onToggleSave {
                            Button(action: onToggleSave) {
                                Image(systemName: isSaved ? "star.fill" : "star")
                                    .font(.system(size: 8.5, weight: .bold))
                                    .foregroundColor(isSaved ? Color(hex: 0xFCD34D) : palette.textMuted.opacity(0.75))
                                    .frame(width: 18, height: 18)
                                    .background(Color.black.opacity(0.42))
                                    .clipShape(Circle())
                            }
                            .buttonStyle(.plain)
                        }
                        Spacer()
                        if isOffline {
                            Image(systemName: "arrow.down.circle.fill")
                                .font(.system(size: 10))
                                .foregroundColor(palette.success)
                                .background(Circle().fill(Color.black.opacity(0.55)))
                        }
                    }
                    Spacer()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(hex: palette.isDark ? 0x0E141C : 0x141B24))
            .clipShape(RoundedRectangle(cornerRadius: 8))

            HStack(spacing: 4) {
                Text(item.title)
                    .font(ClypraFont.sans(9, weight: selected ? .semibold : .medium))
                    .foregroundColor(selected ? palette.textPrimary : palette.textMuted)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, alignment: .leading)

                Button(action: onQuickAdd) {
                    Image(systemName: "plus")
                        .font(.system(size: 9.5, weight: .bold))
                        .foregroundColor(selected ? palette.accentOnPrimary : palette.textMuted)
                        .frame(width: 18, height: 18)
                        .background(selected ? palette.accentPrimary : palette.surfaceCard.opacity(0.7))
                        .clipShape(Circle())
                        .overlay(
                            Circle()
                                .strokeBorder(selected ? palette.accentPrimary : palette.borderDefault.opacity(0.7), lineWidth: 0.75)
                        )
                }
                .buttonStyle(.plain)
            }
        }
        .padding(6)
        .aspectRatio(1, contentMode: .fit)
        .background(palette.surfaceRaised.opacity(selected ? 0.85 : 0.45))
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(selected ? palette.accentPrimary : palette.borderDefault.opacity(0.5), lineWidth: selected ? 1.5 : 0.75)
        )
        .contentShape(RoundedRectangle(cornerRadius: 12))
        .onTapGesture(perform: onSelect)
    }
}

struct CaptionsSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        CaptionsStudioSheetView(store: store)
    }
}
