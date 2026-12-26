import SwiftUI

private enum TextStudioTab: String, CaseIterable {
    case text = "Text"
    case effects = "Effects"
    case templates = "Templates"
}

struct TextSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var tab: TextStudioTab = .text
    @State private var text: String = ""
    @State private var subtitle: String = ""
    @State private var colorHex: UInt32 = 0xFFFFFF
    @State private var bgEnabled: Bool = false
    @State private var fontSize: Float = 22
    @State private var align: String = "center"
    @State private var effectStyle: String = "none"
    @State private var selectedEffectItem: CatalogItem? = nil
    @State private var selectedTemplateItem: CatalogItem? = nil

    @State private var fxCategory: String = "neon"
    @State private var tplCategory: String = "lower-third"
    @State private var fxItems: [CatalogItem] = []
    @State private var tplItems: [CatalogItem] = []
    @State private var isLoadingApi: Bool = false
    @State private var didSeedFromSelection: Bool = false

    private let swatches: [UInt32] = [0xFFFFFF, 0x7CC4E8, 0xFBBF24, 0xF43F5E, 0x34D399, 0xC084FC, 0x0B0E12]
    private let quickFx: [(id: String, label: String, sample: String)] = [
        ("none", "Clean", "Aa"),
        ("neon", "Neon", "NEON"),
        ("gold", "Gold", "GOLD"),
        ("outline", "Outline", "EDGE"),
        ("retro", "Retro", "1986"),
        ("glitch", "Glitch", "SYNC"),
        ("cinema", "Cinema", "FILM")
    ]

    private var editingClip: Clip? {
        guard let c = store.selectedClip, c.kind == .text else { return nil }
        return c
    }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        VStack(spacing: 11) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .padding(.top, 10)

            // Header
            HStack {
                Text(editingClip != nil ? "Edit Text" : "Text Studio")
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

            // Active Tab Body
            switch tab {
            case .text:
                normalTextTab(p: p)
            case .effects:
                effectsTab(p: p, isDark: isDark)
            case .templates:
                templatesTab(p: p, isDark: isDark)
            }

            Spacer(minLength: 0)

            // Footer Actions
            HStack(spacing: 12) {
                Button {
                    effectStyle = "none"
                    colorHex = 0xFFFFFF
                    bgEnabled = false
                    fontSize = 22
                    align = "center"
                    selectedEffectItem = nil
                    selectedTemplateItem = nil
                } label: {
                    Text("Reset")
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(p.textMuted)
                        .padding(.horizontal, 10).frame(height: 40)
                }
                .buttonStyle(.plain)

                Spacer()

                Button {
                    let finalText = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        ? (selectedTemplateItem?.title ?? "Your Title")
                        : text
                    let styleLbl = selectedTemplateItem?.title ?? selectedEffectItem?.title ?? (effectStyle == "none" ? "Plain" : effectStyle.capitalized)
                    store.upsertStyledTextClip(
                        editingClipId: editingClip?.id,
                        text: finalText,
                        subtitle: selectedTemplateItem != nil ? subtitle : "",
                        styleLabel: styleLbl,
                        colorHex: colorHex,
                        bgEnabled: bgEnabled,
                        fontSize: fontSize,
                        align: align,
                        effectStyle: effectStyle,
                        templateId: selectedTemplateItem?.id,
                        revisionId: selectedTemplateItem?.revisionId ?? selectedEffectItem?.revisionId,
                        contentHash: selectedTemplateItem?.contentHash ?? selectedEffectItem?.contentHash
                    )
                } label: {
                    Text(editingClip != nil ? "Save Changes" : (selectedTemplateItem != nil ? "Add Template" : "Add to Timeline"))
                        .font(ClypraFont.sans(13.5, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 18).frame(height: 40)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 4)
            .overlay(alignment: .top) {
                Rectangle().fill(p.textMuted.opacity(0.14)).frame(height: 0.75)
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.medium, .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .onAppear {
            if !didSeedFromSelection {
                didSeedFromSelection = true
                if let c = editingClip {
                    text = c.textContent
                    subtitle = c.textSubtitle ?? ""
                    colorHex = c.textColorHex ?? 0xFFFFFF
                    bgEnabled = c.textBgEnabled ?? false
                    fontSize = c.textFontSize ?? 22
                    align = c.textAlign ?? "center"
                    effectStyle = c.textEffectStyle ?? "none"
                }
            }
        }
        .task(id: "\(tab.rawValue)-\(fxCategory)-\(tplCategory)") {
            if tab == .effects {
                let cached = RemoteCatalogClient.loadTextCache(isTemplate: false, category: fxCategory)
                if !cached.isEmpty { fxItems = cached }
                guard store.scenario.isOnline else { return }
                isLoadingApi = fxItems.isEmpty
                if let live = await RemoteCatalogClient.fetchTextCatalog(isTemplate: false, category: fxCategory), !live.isEmpty {
                    fxItems = live
                }
                isLoadingApi = false
            } else if tab == .templates {
                let cached = RemoteCatalogClient.loadTextCache(isTemplate: true, category: tplCategory)
                if !cached.isEmpty { tplItems = cached }
                guard store.scenario.isOnline else { return }
                isLoadingApi = tplItems.isEmpty
                if let live = await RemoteCatalogClient.fetchTextCatalog(isTemplate: true, category: tplCategory), !live.isEmpty {
                    tplItems = live
                }
                isLoadingApi = false
            }
        }
    }

    private func normalTextTab(p: ClypraPalette) -> some View {
        VStack(alignment: .leading, spacing: 11) {
            TextField("Type title or label…", text: $text)
                .font(ClypraFont.sans(14, weight: .semibold))
                .foregroundColor(p.textPrimary)
                .padding(.horizontal, 12).frame(height: 40)
                .background(p.surfaceRaised)
                .clipShape(RoundedRectangle(cornerRadius: 10))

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
                HStack(spacing: 7) {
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
                                    Circle().strokeBorder(active ? p.accentPrimary : Color.white.opacity(0.28), lineWidth: active ? 2.5 : 1)
                                )
                                .scaleEffect(active ? 1.1 : 1.0)
                        }
                        .buttonStyle(.plain)
                    }
                }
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

            // Quick built-in visual styles
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(quickFx, id: \.id) { fx in
                        let active = effectStyle == fx.id && selectedTemplateItem == nil
                        Button {
                            selectedTemplateItem = nil
                            effectStyle = fx.id
                            store.haptic(0)
                        } label: {
                            Text(fx.label)
                                .font(ClypraFont.sans(11.5, weight: active ? .bold : .medium))
                                .foregroundColor(active ? p.accentOnPrimary : p.textPrimary)
                                .padding(.horizontal, 12).frame(height: 30)
                                .background(active ? p.accentPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }

    private func liveTextPreviewStage(p: ClypraPalette) -> some View {
        let styleId = effectStyle.lowercased()
        let isTemplate = selectedTemplateItem != nil
        let isPlaceholder = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let displayText = isPlaceholder ? "Your Title" : text
        let fgColor = styleId == "gold"
            ? Color(hex: 0xFCD34D)
            : Color(hex: colorHex).opacity(isPlaceholder ? 0.55 : 1.0)
        let fontSz = CGFloat(max(12, min(32, fontSize * 0.8)))
        let tracking: CGFloat = styleId == "cinema" ? 2.4 : 0
        let hAlign: HorizontalAlignment = align == "left" ? .leading : (align == "right" ? .trailing : .center)
        let mAlign: TextAlignment = align == "left" ? .leading : (align == "right" ? .trailing : .center)
        let frameAlign: Alignment = align == "left" ? .leading : (align == "right" ? .trailing : .center)
        let badgeLabel = (tab == .templates ? selectedTemplateItem?.title : nil)
            ?? (tab == .effects ? selectedEffectItem?.title : nil)
            ?? selectedTemplateItem?.title
            ?? selectedEffectItem?.title
            ?? (quickFx.first(where: { $0.id == styleId })?.label ?? "Clean")
        let activeRemoteItem: CatalogItem? = {
            if tab == .effects { return selectedEffectItem }
            if tab == .templates { return selectedTemplateItem }
            return nil
        }()
        let useLightBackdrop = (colorHex == 0x0B0E12 && !bgEnabled && !isTemplate && styleId != "gold" && activeRemoteItem == nil)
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
                .minimumScaleFactor(0.6)
                .multilineTextAlignment(mAlign)
            } else {
                Text(displayText)
                    .font(ClypraFont.sans(fontSz, weight: styleId == "outline" ? .heavy : .bold))
                    .tracking(tracking)
                    .foregroundColor(fgColor)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                    .multilineTextAlignment(mAlign)
                    .shadow(
                        color: styleId == "neon"
                            ? Color(hex: 0x7CC4E8).opacity(0.95)
                            : (styleId == "gold"
                                ? Color(hex: 0xF59E0B).opacity(0.75)
                                : (styleId == "retro"
                                    ? Color(hex: 0xE11D48)
                                    : (styleId == "outline" ? .black : Color.black.opacity(useLightBackdrop ? 0.16 : 0.55)))),
                        radius: styleId == "neon" ? 10 : (styleId == "retro" ? 0 : (styleId == "gold" ? 5 : 2)),
                        x: styleId == "retro" ? 3 : (styleId == "outline" ? 1.5 : 0),
                        y: styleId == "retro" ? 3 : (styleId == "outline" ? 1.5 : (styleId == "neon" ? 0 : 2))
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

        return ZStack {
            // Subtle studio stage backdrop (switches lighter when user selects dark ink without Pill BG)
            LinearGradient(
                colors: useLightBackdrop
                    ? [Color(hex: 0xCBD5E1), Color(hex: 0x94A3B8)]
                    : [Color(hex: 0x0B1220), Color(hex: 0x162234)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            // Subtle center guide crosshair
            Rectangle()
                .fill((useLightBackdrop ? Color.black : Color.white).opacity(0.06))
                .frame(height: 0.75)
            Rectangle()
                .fill((useLightBackdrop ? Color.black : Color.white).opacity(0.06))
                .frame(width: 0.75)

            // Corner badges
            VStack {
                HStack {
                    Text(stageLabel)
                        .font(ClypraFont.sans(8.5, weight: .bold))
                        .tracking(0.6)
                        .foregroundColor((useLightBackdrop ? Color.black : Color.white).opacity(0.55))
                    Spacer()
                    Text(badgeLabel)
                        .font(ClypraFont.sans(9.5, weight: .semibold))
                        .foregroundColor(useLightBackdrop ? Color.black.opacity(0.8) : p.accentPrimary)
                        .padding(.horizontal, 7).padding(.vertical, 2)
                        .background((useLightBackdrop ? Color.black : p.accentPrimary).opacity(0.14))
                        .clipShape(Capsule())
                        .lineLimit(1)
                }
                Spacer()
            }
            .padding(.horizontal, 10)
            .padding(.top, 7)

            // Preview element: remote rendered thumbnail on Effects/Templates when selected, otherwise live styled text
            if let remote = activeRemoteItem, let urlStr = remote.thumbnailUrl, let url = URL(string: urlStr) {
                HStack(spacing: 10) {
                    AsyncImage(url: url) { phase in
                        if case .success(let img) = phase {
                            img.resizable()
                                .scaledToFit()
                                .frame(maxHeight: 54)
                                .clipShape(RoundedRectangle(cornerRadius: 6))
                        } else {
                            ProgressView().scaleEffect(0.75)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    if tab == .templates && (!subtitle.isEmpty || !text.trimmingCharacters(in: .whitespaces).isEmpty) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(displayText)
                                .font(ClypraFont.sans(12, weight: .bold))
                                .foregroundColor(.white)
                                .lineLimit(1)
                            if !subtitle.isEmpty {
                                Text(subtitle)
                                    .font(ClypraFont.sans(10, weight: .medium))
                                    .foregroundColor(.white.opacity(0.72))
                                    .lineLimit(1)
                            }
                        }
                        .padding(.horizontal, 8).padding(.vertical, 5)
                        .background(Color.black.opacity(0.45))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                        .frame(maxWidth: 120, alignment: .leading)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 16)
            } else {
                Group {
                    if isTemplate {
                        HStack(spacing: 8) {
                            RoundedRectangle(cornerRadius: 2)
                                .fill(styleId == "gold" ? Color(hex: 0xFBBF24) : p.accentPrimary)
                                .frame(width: 3.5, height: subtitle.isEmpty ? 20 : 32)
                            content
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Color.black.opacity(0.72))
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.white.opacity(0.16), lineWidth: 0.75))
                    } else if bgEnabled {
                        content
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(Color.black.opacity(0.68))
                            .clipShape(RoundedRectangle(cornerRadius: 7))
                    } else {
                        content
                    }
                }
                .frame(maxWidth: .infinity, alignment: frameAlign)
                .padding(.horizontal, 14)
                .padding(.top, 14)
            }
        }
        .frame(height: 84)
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

    private func effectsTab(p: ClypraPalette, isDark: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                HStack(spacing: 5) {
                    Circle().fill(store.scenario.isOnline ? p.success : p.warning).frame(width: 6, height: 6)
                    Text(store.scenario.isOnline ? "Live Studio Effects" : "Offline Cache")
                        .font(ClypraFont.sans(11, weight: .semibold))
                        .foregroundColor(store.scenario.isOnline ? p.success : p.warning)
                }
                Spacer()
                if isLoadingApi { ProgressView().scaleEffect(0.7) }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(RemoteCatalogClient.textEffectCategories, id: \.id) { cat in
                        let active = fxCategory == cat.id
                        Button { fxCategory = cat.id } label: {
                            Text(cat.label)
                                .font(ClypraFont.sans(11.5, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.accentPrimary : p.textMuted)
                                .padding(.horizontal, 11).frame(height: 28)
                                .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            ScrollView(showsIndicators: false) {
                if fxItems.isEmpty && !isLoadingApi {
                    Text("No effects in this category yet.")
                        .font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                        .frame(maxWidth: .infinity).padding(.vertical, 28)
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)], spacing: 8) {
                        ForEach(fxItems) { item in
                            let on = selectedEffectItem?.id == item.id
                            Button {
                                selectedEffectItem = item
                                selectedTemplateItem = nil
                                effectStyle = mapCategoryToLocalEffect(fxCategory)
                                if text.trimmingCharacters(in: .whitespaces).isEmpty { text = item.title }
                                store.haptic(0)
                            } label: {
                                VStack(spacing: 4) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 10)
                                            .fill(Color(hex: item.colorSeedHex).opacity(0.45))
                                        if let urlStr = item.thumbnailUrl, let url = URL(string: urlStr) {
                                            AsyncImage(url: url) { phase in
                                                if case .success(let img) = phase {
                                                    img.resizable().scaledToFit().padding(4)
                                                } else {
                                                    Text("Aa").font(ClypraFont.sans(16, weight: .bold)).foregroundColor(.white.opacity(0.8))
                                                }
                                            }
                                        } else {
                                            Text("Aa").font(ClypraFont.sans(16, weight: .bold)).foregroundColor(.white.opacity(0.8))
                                        }
                                    }
                                    .frame(height: 58)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10)
                                            .strokeBorder(on ? p.accentPrimary : Color.white.opacity(0.1), lineWidth: on ? 2.2 : 0.75)
                                    )
                                    Text(item.title)
                                        .font(ClypraFont.sans(9.5, weight: on ? .bold : .medium))
                                        .foregroundColor(on ? p.accentPrimary : p.textPrimary)
                                        .lineLimit(1)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .frame(maxHeight: 168)
        }
    }

    private func templatesTab(p: ClypraPalette, isDark: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                HStack(spacing: 5) {
                    Circle().fill(store.scenario.isOnline ? p.success : p.warning).frame(width: 6, height: 6)
                    Text(store.scenario.isOnline ? "Live Studio Templates" : "Offline Cache")
                        .font(ClypraFont.sans(11, weight: .semibold))
                        .foregroundColor(store.scenario.isOnline ? p.success : p.warning)
                }
                Spacer()
                if isLoadingApi { ProgressView().scaleEffect(0.7) }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(RemoteCatalogClient.textTemplateCategories, id: \.id) { cat in
                        let active = tplCategory == cat.id
                        Button { tplCategory = cat.id } label: {
                            Text(cat.label)
                                .font(ClypraFont.sans(11.5, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.accentPrimary : p.textMuted)
                                .padding(.horizontal, 11).frame(height: 28)
                                .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            ScrollView(showsIndicators: false) {
                if tplItems.isEmpty && !isLoadingApi {
                    Text("No templates in this category yet.")
                        .font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                        .frame(maxWidth: .infinity).padding(.vertical, 28)
                } else {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 9), GridItem(.flexible(), spacing: 9)], spacing: 9) {
                        ForEach(tplItems) { item in
                            let on = selectedTemplateItem?.id == item.id
                            Button {
                                selectedTemplateItem = item
                                selectedEffectItem = nil
                                effectStyle = "none"
                                if text.trimmingCharacters(in: .whitespaces).isEmpty { text = item.title }
                                if subtitle.isEmpty { subtitle = item.category }
                                store.haptic(0)
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 10)
                                            .fill(Color(hex: item.colorSeedHex).opacity(0.55))
                                        if let urlStr = item.thumbnailUrl, let url = URL(string: urlStr) {
                                            AsyncImage(url: url) { phase in
                                                if case .success(let img) = phase {
                                                    img.resizable().scaledToFit().padding(4)
                                                } else {
                                                    ClypraIcon(name: .launchTemplates, size: 18).foregroundColor(.white.opacity(0.75))
                                                }
                                            }
                                        }
                                    }
                                    .frame(height: 76)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 10)
                                            .strokeBorder(on ? p.accentPrimary : Color.white.opacity(0.1), lineWidth: on ? 2.2 : 0.75)
                                    )
                                    Text(item.title)
                                        .font(ClypraFont.sans(10.5, weight: on ? .bold : .semibold))
                                        .foregroundColor(on ? p.accentPrimary : p.textPrimary)
                                        .lineLimit(1)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .frame(maxHeight: 168)
        }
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
        }.padding(ClypraSpacing.lg).presentationDetents([.medium]).presentationCornerRadius(ClypraRadius.sheet)
    }
}
