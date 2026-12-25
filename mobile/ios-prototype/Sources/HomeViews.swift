import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

private let primaryNavTabs: [HomeTab] = [.edit, .templates, .projects, .settings]

private struct ScrollOffsetPreferenceKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = nextValue() }
}

struct HomeShellView: View {
    @ObservedObject var store: PrototypeStore
    @Namespace private var navNamespace

    var body: some View {
        let p = store.palette

        ZStack(alignment: .bottom) {
            Group {
                switch store.homeTab {
                case .edit: EditStudioHomeView(store: store)
                case .templates: TemplatesHubView(store: store)
                case .projects: ProjectsListView(store: store)
                case .capture: CaptureView(store: store)
                case .settings: SettingsView(store: store)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .scaleEffect(store.showSpotlightSearch && !store.scenario.reduceMotion ? 0.975 : 1.0)
            .blur(radius: store.showSpotlightSearch && !store.scenario.reduceMotion ? 14 : 0)
            .animation(.easeOut(duration: 0.22), value: store.showSpotlightSearch)

            // Solid opaque Floating Glass Island bottom bar (Option A, subtle 3pt shadow)
            if store.homeTab != .capture {
                ClypraFloatingBottomBar(
                    activeTab: store.homeTab,
                    palette: p,
                    reduceMotion: store.scenario.reduceMotion,
                    namespace: navNamespace
                ) { nextTab in
                    if nextTab != store.homeTab {
                        store.haptic(0)
                    }
                    store.homeTab = nextTab
                }
                .padding(.horizontal, 18)
                .padding(.bottom, 0)
            }

            if store.showSpotlightSearch {
                SpotlightSearchOverlay(store: store)
                    .zIndex(50)
            }
        }
        .background(p.bgCanvas.ignoresSafeArea())
        .sheet(isPresented: $store.showNewProjectSheet) { NewProjectSheetView(store: store) }
        .sheet(isPresented: $store.showDebugMenu) { DebugScenarioSheetView(store: store) }
        .sheet(item: $store.activeSheet) { sheet in
            if sheet == .sendToDesktop { SendToDesktopSheetView(store: store) }
        }
    }
}

private struct ClypraFloatingBottomBar: View {
    let activeTab: HomeTab
    let palette: ClypraPalette
    let reduceMotion: Bool
    let namespace: Namespace.ID
    let onSelect: (HomeTab) -> Void

    var body: some View {
        let isDark = palette.isDark
        let islandBg = isDark ? Color(hex: 0x161E27) : Color.white
        let rim = isDark ? Color.white.opacity(0.09) : Color(hex: 0x111827).opacity(0.08)
        let pillBg = palette.accentPrimary.opacity(isDark ? 0.17 : 0.14)

        HStack(spacing: 0) {
            ForEach(primaryNavTabs, id: \.self) { tab in
                let selected = activeTab == tab
                Button {
                    if reduceMotion {
                        onSelect(tab)
                    } else {
                        withAnimation(.spring(response: 0.34, dampingFraction: 0.78)) {
                            onSelect(tab)
                        }
                    }
                } label: {
                    ZStack {
                        if selected {
                            Capsule()
                                .fill(pillBg)
                                .matchedGeometryEffect(id: "navPill", in: namespace)
                        }
                        VStack(spacing: 3) {
                            ClypraIcon(name: tabIcon(tab), size: 20)
                                .foregroundColor(selected ? palette.accentPrimary : palette.textMuted)
                                .scaleEffect(selected && !reduceMotion ? 1.08 : 1.0)
                                .animation(.spring(response: 0.28, dampingFraction: 0.62), value: selected)
                            Text(tabLabel(tab))
                                .font(ClypraFont.sans(10, weight: selected ? .semibold : .medium))
                                .foregroundColor(selected ? palette.textPrimary : palette.textMuted)
                                .lineLimit(1)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    .frame(height: 50)
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(5)
        .frame(height: 60)
        .background(islandBg)
        .clipShape(Capsule())
        .overlay(Capsule().stroke(rim, lineWidth: 0.5))
        .shadow(color: Color.black.opacity(isDark ? 0.32 : 0.10), radius: 3, y: 2)
    }

    private func tabIcon(_ tab: HomeTab) -> ClypraIconName {
        switch tab {
        case .edit: return .scissors
        case .templates: return .launchTemplates
        case .projects: return .folder
        case .capture: return .launchCameraBooth
        case .settings: return .settings
        }
    }

    private func tabLabel(_ tab: HomeTab) -> String {
        switch tab {
        case .edit: return "Edit"
        case .templates: return "Templates"
        case .projects: return "Projects"
        case .capture: return "Capture"
        case .settings: return "Settings"
        }
    }
}

/// Flagship Home v3 — 1:1 parity with Android Samsung S21 build.
struct EditStudioHomeView: View {
    @ObservedObject var store: PrototypeStore
    @State private var scrollOffset: CGFloat = 0
    @State private var searchBtnCenter: CGPoint = .zero

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let heroTop = isDark ? Color(hex: 0x0E4A62) : Color(hex: 0xBCE9F7)
        let heroMid = isDark ? Color(hex: 0x0D2B38) : Color(hex: 0xE0F4FA)
        let glowCol = isDark ? Color(hex: 0x5AB8D4).opacity(0.30) : Color(hex: 0x2A9EC0).opacity(0.24)
        let headerProgress = min(1, max(0, scrollOffset / 24.0))
        let hairline = (isDark ? Color.white : Color.black).opacity(Double(0.08 * headerProgress))

        ZStack(alignment: .top) {
            p.bgCanvas.ignoresSafeArea()

            // Full-bleed atmospheric gradient behind status bar / Dynamic Island
            LinearGradient(
                stops: [
                    .init(color: heroTop, location: 0),
                    .init(color: heroMid, location: 0.48),
                    .init(color: p.bgCanvas, location: 1.0)
                ],
                startPoint: .top,
                endPoint: .bottom
            )
            .frame(height: 300)
            .ignoresSafeArea(edges: .top)

            RadialGradient(
                colors: [glowCol, .clear],
                center: UnitPoint(x: 0.85, y: 0.25),
                startRadius: 10,
                endRadius: 280
            )
            .frame(height: 260)
            .ignoresSafeArea(edges: .top)

            let scrollBase = ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    // Space beneath sticky header (52pt + 12pt)
                    Spacer().frame(height: 64)

                    // Equal-size borderless 12pt Bento Hero Cards (8pt gap)
                    HStack(spacing: 8) {
                        let primaryBg = isDark ? Color(hex: 0xEDF2F4) : Color.white
                        let primaryFg = Color(hex: 0x0B0E12)
                        Button { store.showNewProjectSheet = true } label: {
                            VStack(spacing: 10) {
                                RoundedRectangle(cornerRadius: 8)
                                    .fill(primaryFg)
                                    .frame(width: 36, height: 36)
                                    .overlay(ClypraIcon(name: .launchPlus, size: 19).foregroundColor(.white))
                                Text("New project")
                                    .font(ClypraFont.sans(15, weight: .semibold))
                                    .tracking(-0.2)
                                    .foregroundColor(primaryFg)
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 112)
                            .background(primaryBg)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .shadow(color: .black.opacity(isDark ? 0 : 0.08), radius: 6, y: 2)
                        }
                        .buttonStyle(.plain)

                        let secondaryBg = isDark ? Color.white.opacity(0.08) : Color.white.opacity(0.92)
                        Button {
                            store.createProject(name: "Imported Edit", aspectRatio: store.defaultAspect, openPickerAfter: true)
                        } label: {
                            ZStack(alignment: .topTrailing) {
                                Text("Media")
                                    .font(ClypraFont.sans(9.5, weight: .semibold))
                                    .foregroundColor(p.accentPrimary)
                                    .padding(.horizontal, 6).padding(.vertical, 2)
                                    .background(p.accentPrimary.opacity(isDark ? 0.22 : 0.14))
                                    .clipShape(RoundedRectangle(cornerRadius: 6))
                                    .padding(8)

                                VStack(spacing: 10) {
                                    RoundedRectangle(cornerRadius: 8)
                                        .fill(isDark ? Color.white.opacity(0.12) : Color(hex: 0x0B0E12).opacity(0.07))
                                        .frame(width: 36, height: 36)
                                        .overlay(ClypraIcon(name: .launchImportMedia, size: 18).foregroundColor(p.textPrimary))
                                    Text("Import")
                                        .font(ClypraFont.sans(15, weight: .semibold))
                                        .tracking(-0.2)
                                        .foregroundColor(p.textPrimary)
                                }
                                .frame(maxWidth: .infinity)
                                .frame(height: 112)
                            }
                            .background(secondaryBg)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .shadow(color: .black.opacity(isDark ? 0 : 0.05), radius: 4, y: 2)
                        }
                        .buttonStyle(.plain)
                    }

                    // Borderless Stacked Crash-Draft Banner (Option B, no left border)
                    if let draft = store.projects.first(where: { $0.hasCrashDraft }), !store.crashDraftDismissed {
                        Spacer().frame(height: 14)
                        CrashDraftBannerView(
                            draft: draft,
                            palette: p,
                            onDismiss: {
                                store.crashDraftDismissed = true
                                store.showToast("Draft prompt dismissed")
                            },
                            onResume: {
                                store.crashDraftDismissed = true
                                store.openProject(draft.id)
                            }
                        )
                    }

                    // Cinema Storyboard Recent Rail with Left + Right positioned scroll buttons
                    if !store.projects.isEmpty {
                        Spacer().frame(height: 22)
                        HStack {
                            HStack(spacing: 8) {
                                Text("Recent")
                                    .font(ClypraFont.sans(14, weight: .semibold))
                                    .tracking(-0.15)
                                    .foregroundColor(p.textPrimary)
                                Text(store.projects.count == 1 ? "1 draft" : "\(store.projects.count) drafts")
                                    .font(ClypraFont.sans(11.5))
                                    .foregroundColor(p.textMuted)
                            }
                            Spacer()
                            Button { store.homeTab = .projects } label: {
                                Text("All projects ›")
                                    .font(ClypraFont.sans(12, weight: .medium))
                                    .foregroundColor(p.accentPrimary)
                            }
                        }
                        Spacer().frame(height: 10)
                        RecentStoryboardRail(store: store)
                    }

                    // Studio Bento Tiles (2x4 + full-width To Desktop)
                    Spacer().frame(height: 22)
                    Text("Tools")
                        .font(ClypraFont.sans(14, weight: .semibold))
                        .tracking(-0.15)
                        .foregroundColor(p.textPrimary)
                    Spacer().frame(height: 10)

                    let openOrCreate: (EditorSheet?, CatalogKind?) -> Void = { sheet, kind in
                        if let first = store.projects.first {
                            store.openProject(first.id)
                        } else {
                            store.createProject(name: "Quick Edit", aspectRatio: store.defaultAspect, openPickerAfter: false)
                        }
                        if let k = kind { store.activeCatalogKind = k }
                        if let s = sheet { store.activeSheet = s }
                    }

                    VStack(spacing: 8) {
                        HStack(spacing: 8) {
                            ToolBentoCard(icon: .launchTemplates, label: "Templates", subtitle: "Ready openers", accent: p.accentPrimary, palette: p) { store.homeTab = .templates }
                            ToolBentoCard(icon: .captionsTab, label: "Captions", subtitle: "Auto subtitle", accent: Color(hex: 0xC06CC6), palette: p) { openOrCreate(.captions, nil) }
                        }
                        HStack(spacing: 8) {
                            ToolBentoCard(icon: .launchCameraBooth, label: "Camera", subtitle: "In-app shoot", accent: Color(hex: 0xE26061), palette: p) { store.homeTab = .capture }
                            ToolBentoCard(icon: .effectsTab, label: "Effects", subtitle: "Glow & lens", accent: Color(hex: 0x8B5CF6), palette: p) { openOrCreate(.catalog, .videoEffect) }
                        }
                        HStack(spacing: 8) {
                            ToolBentoCard(icon: .filtersTab, label: "Filters", subtitle: "Color LUTs", accent: Color(hex: 0xD98A36), palette: p) { openOrCreate(.catalog, .filter) }
                            ToolBentoCard(icon: .stickersTab, label: "Stickers", subtitle: "Badges & icons", accent: Color(hex: 0x4FB39A), palette: p) { openOrCreate(.catalog, .sticker) }
                        }
                        HStack(spacing: 8) {
                            ToolBentoCard(icon: .audioTab, label: "Audio", subtitle: "Music & SFX", accent: Color(hex: 0x2EA88C), palette: p) { openOrCreate(.catalog, .audio) }
                            ToolBentoCard(icon: .textTab, label: "Text styles", subtitle: "Titles & FX", accent: Color(hex: 0x3B82F6), palette: p) { openOrCreate(.catalog, .textEffect) }
                        }
                        ToolBentoCard(
                            icon: .launchPhoneTransfer,
                            label: "To Desktop",
                            subtitle: "Send project via LocalSend v2",
                            accent: p.accentPrimary,
                            palette: p,
                            trailingChevron: true
                        ) {
                            store.activeSheet = .sendToDesktop
                        }
                    }

                    Spacer().frame(height: 100)
                }
                .padding(.horizontal, 16)
            }

            if #available(iOS 18.0, *) {
                scrollBase
                    .onScrollGeometryChange(for: CGFloat.self) { geo in
                        geo.contentOffset.y + geo.contentInsets.top
                    } action: { _, newOffset in
                        scrollOffset = max(0, newOffset)
                    }
            } else {
                scrollBase
                    .coordinateSpace(name: "homeScroll")
                    .onPreferenceChange(ScrollOffsetPreferenceKey.self) { val in
                        scrollOffset = val
                    }
            }

            // Sticky top header — transparent at scroll 0, solid opaque on scroll
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    ClypraBrandMarkView(tint: p.textPrimary, height: 28)
                        .frame(height: 36)
                        .contentShape(Rectangle())
                        .onLongPressGesture { store.showDebugMenu = true }

                    Spacer()

                    let glassBg = isDark
                        ? Color.white.opacity(0.11)
                        : Color.white.opacity(0.72).blended(with: Color.black.opacity(0.06), fraction: headerProgress)
                    Button {
                        store.openSpotlight(origin: searchBtnCenter)
                    } label: {
                        ClypraIcon(name: .search, size: 18)
                            .foregroundColor(p.textPrimary)
                            .frame(width: 36, height: 36)
                            .background(glassBg)
                            .clipShape(Circle())
                    }
                    .background(
                        GeometryReader { geo in
                            Color.clear
                                .onAppear {
                                    let f = geo.frame(in: .global)
                                    searchBtnCenter = CGPoint(x: f.midX, y: f.midY)
                                }
                                .onChange(of: geo.frame(in: .global)) { _, f in
                                    searchBtnCenter = CGPoint(x: f.midX, y: f.midY)
                                }
                        }
                    )
                    .accessibilityLabel("Search projects, effects, commands")

                    AnimatedThemeToggleButton(
                        darkTheme: isDark,
                        bg: glassBg,
                        tint: p.textPrimary
                    ) { origin in
                        store.toggleTheme(targetDark: !isDark, origin: origin)
                    }
                }
                .frame(height: 52)
                .padding(.horizontal, 16)

                Rectangle()
                    .fill(hairline)
                    .frame(height: 0.5)
            }
            .frame(maxWidth: .infinity)
            .background(
                p.bgCanvas
                    .opacity(Double(headerProgress))
                    .ignoresSafeArea(edges: .top)
            )
            .zIndex(20)
        }
    }
}

private struct ClypraBrandMarkView: View {
    let tint: Color
    let height: CGFloat

    var body: some View {
        #if canImport(UIKit)
        if let path = Bundle.main.path(forResource: "clypra_mark", ofType: "png"),
           let uiImg = UIImage(contentsOfFile: path) {
            Image(uiImage: uiImg)
                .renderingMode(.template)
                .resizable()
                .scaledToFit()
                .foregroundColor(tint)
                .frame(height: height)
        } else {
            fallbackMark
        }
        #else
        fallbackMark
        #endif
    }

    private var fallbackMark: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 3).stroke(tint, lineWidth: 2.2)
                .frame(width: height * 0.95, height: height * 0.62)
                .rotationEffect(.degrees(-8)).offset(x: -height * 0.3, y: -height * 0.08)
            RoundedRectangle(cornerRadius: 3).stroke(tint, lineWidth: 2.2)
                .frame(width: height * 0.95, height: height * 0.62)
                .rotationEffect(.degrees(6.5)).offset(x: height * 0.3, y: height * 0.08)
        }
        .frame(width: height * 1.65, height: height)
    }
}

private struct RecentStoryboardRail: View {
    @ObservedObject var store: PrototypeStore
    @State private var scrollIndex: Int = 0

    var body: some View {
        let p = store.palette
        let items = Array(store.projects.prefix(6))
        let edgeBg = p.isDark ? Color(hex: 0x1A222C).opacity(0.88) : Color.white.opacity(0.90)

        ScrollViewReader { proxy in
            ZStack(alignment: .top) {
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 10) {
                        ForEach(Array(items.enumerated()), id: \.element.id) { idx, proj in
                            StoryboardCard(
                                project: proj,
                                durationLabel: store.formatTimecode(proj.totalDurationSec),
                                palette: p,
                                onOpen: { store.openProject(proj.id) },
                                onDuplicate: { store.duplicateProject(proj) },
                                onSend: { store.activeSheet = .sendToDesktop },
                                onDelete: { store.deleteProject(proj) }
                            )
                            .id(idx)
                        }
                    }
                }

                // Positioned Left & Right edge scroll buttons aligned exactly with the 86pt thumbnails
                HStack {
                    if scrollIndex > 0 {
                        Button {
                            let target = max(0, scrollIndex <= 2 ? 0 : scrollIndex - 1)
                            scrollIndex = target
                            withAnimation(.easeInOut(duration: 0.28)) {
                                proxy.scrollTo(target, anchor: .leading)
                            }
                        } label: {
                            Image(systemName: "chevron.left")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                                .frame(width: 34, height: 86)
                                .background(edgeBg)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                    }
                    Spacer()
                    if items.count > 2 && scrollIndex < items.count - 1 {
                        Button {
                            let target = min(items.count - 1, scrollIndex == 0 ? 2 : scrollIndex + 1)
                            scrollIndex = target
                            withAnimation(.easeInOut(duration: 0.28)) {
                                proxy.scrollTo(target, anchor: .trailing)
                            }
                        } label: {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 14, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                                .frame(width: 34, height: 86)
                                .background(edgeBg)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                    }
                }
                .frame(height: 86)
            }
        }
    }
}

private struct StoryboardCard: View {
    let project: Project
    let durationLabel: String
    let palette: ClypraPalette
    let onOpen: () -> Void
    let onDuplicate: () -> Void
    let onSend: () -> Void
    let onDelete: () -> Void

    var body: some View {
        let base = Color(hex: project.clips.first?.colorSeedHex ?? 0x2B3540)
        VStack(alignment: .leading, spacing: 6) {
            ZStack {
                LinearGradient(
                    colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.44)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                ClypraIcon(name: .play, size: 22).foregroundColor(.white.opacity(0.24))

                if project.missingAssetCount > 0 {
                    VStack {
                        HStack {
                            Spacer()
                            Image(systemName: "exclamationmark.triangle")
                                .font(.system(size: 11, weight: .semibold))
                                .foregroundColor(palette.warning)
                                .padding(4)
                                .background(Color.black.opacity(0.65))
                                .clipShape(RoundedRectangle(cornerRadius: 5))
                        }
                        Spacer()
                    }
                    .padding(6)
                }

                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Text(durationLabel)
                            .font(ClypraFont.mono(9.5))
                            .foregroundColor(.white)
                            .padding(.horizontal, 5).padding(.vertical, 2)
                            .background(Color.black.opacity(0.74))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                    }
                }
                .padding(6)
            }
            .frame(width: 152, height: 86)
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .onTapGesture(perform: onOpen)

            HStack(alignment: .top, spacing: 4) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(project.name)
                        .font(ClypraFont.sans(12.5, weight: .semibold))
                        .foregroundColor(palette.textPrimary)
                        .lineLimit(1)
                    Text("\(project.aspectRatio) · \(project.updatedAtLabel)")
                        .font(ClypraFont.sans(11))
                        .foregroundColor(palette.textMuted)
                        .lineLimit(1)
                }
                .onTapGesture(perform: onOpen)
                Spacer(minLength: 0)
                Menu {
                    Button("Open", action: onOpen)
                    Button("Duplicate", action: onDuplicate)
                    Button("Send to Desktop", action: onSend)
                    Button("Delete", role: .destructive, action: onDelete)
                } label: {
                    ClypraIcon(name: .more, size: 15)
                        .foregroundColor(palette.textMuted)
                        .frame(width: 24, height: 24)
                }
            }
            .padding(.leading, 2)
        }
        .frame(width: 152)
    }
}

private struct CrashDraftBannerView: View {
    let draft: Project
    let palette: ClypraPalette
    let onDismiss: () -> Void
    let onResume: () -> Void

    var body: some View {
        let base = Color(hex: draft.clips.first?.colorSeedHex ?? 0x2B4A62)
        let bg = palette.isDark ? palette.surfaceRaised : palette.surfaceCard
        let dismissBg = palette.isDark ? Color.white.opacity(0.08) : palette.surfaceRaised

        VStack(spacing: 10) {
            HStack(spacing: 12) {
                RoundedRectangle(cornerRadius: 8)
                    .fill(LinearGradient(colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.42)], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 40, height: 40)
                    .overlay(ClypraIcon(name: .video, size: 17).foregroundColor(.white.opacity(0.85)))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Autosaved draft ready")
                        .font(ClypraFont.sans(14, weight: .semibold))
                        .foregroundColor(palette.textPrimary)
                        .lineLimit(1)
                    Text("\(draft.name) · \(draft.updatedAtLabel)")
                        .font(ClypraFont.sans(12))
                        .foregroundColor(palette.textMuted)
                        .lineLimit(1)
                }
                Spacer()
            }
            HStack(spacing: 8) {
                Button(action: onDismiss) {
                    Text("Dismiss")
                        .font(ClypraFont.sans(13, weight: .medium))
                        .foregroundColor(palette.textPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 38)
                        .background(dismissBg)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)

                Button(action: onResume) {
                    Text("Resume editing")
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(palette.accentOnPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 38)
                        .background(palette.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(12)
        .background(bg)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .shadow(color: .black.opacity(palette.isDark ? 0 : 0.06), radius: 5, y: 2)
    }
}

private struct ToolBentoCard: View {
    let icon: ClypraIconName
    let label: String
    let subtitle: String
    let accent: Color
    let palette: ClypraPalette
    var trailingChevron: Bool = false
    let action: () -> Void

    var body: some View {
        let isDark = palette.isDark
        Button(action: action) {
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 10)
                    .fill(accent.opacity(isDark ? 0.15 : 0.12))
                    .frame(width: 38, height: 38)
                    .overlay(ClypraIcon(name: icon, size: 18).foregroundColor(accent))
                VStack(alignment: .leading, spacing: 1) {
                    Text(label)
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(palette.textPrimary)
                        .lineLimit(1)
                    Text(subtitle)
                        .font(ClypraFont.sans(11))
                        .foregroundColor(palette.textMuted)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                if trailingChevron {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundColor(palette.textMuted)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 12)
            .background(isDark ? palette.surfaceCard : Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .shadow(color: .black.opacity(isDark ? 0 : 0.04), radius: 3, y: 1)
        }
        .buttonStyle(.plain)
    }
}

struct TemplatesHubView: View {
    @ObservedObject var store: PrototypeStore
    @State private var selectedKind: CatalogKind = .textTemplate
    @State private var searchBtnCenter: CGPoint = .zero

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let kinds: [(CatalogKind, String)] = [
            (.textTemplate, "Templates"),
            (.textEffect, "Text FX"),
            (.captionStyle, "Captions"),
            (.sticker, "Stickers"),
            (.filter, "Filters"),
            (.videoEffect, "Effects"),
            (.transition, "Transitions"),
            (.audio, "Audio")
        ]
        let res = store.catalogRepo.fetch(selectedKind, isOnline: store.scenario.isOnline)
        let useItem: (CatalogItem) -> Void = { item in
            if let first = store.projects.first { store.openProject(first.id) }
            else { store.createProject(name: item.title, aspectRatio: store.defaultAspect, openPickerAfter: false) }
            store.applyCatalogItem(item)
        }

        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Templates")
                    .font(ClypraFont.sans(22, weight: .bold))
                    .tracking(-0.5)
                    .foregroundColor(p.textPrimary)
                Text("\(res.items.count)")
                    .font(ClypraFont.sans(12, weight: .medium))
                    .foregroundColor(p.textMuted)
                    .padding(.leading, 2)
                Spacer()
                if res.isFromOfflineCache {
                    Text("Offline")
                        .font(ClypraFont.sans(10.5, weight: .semibold))
                        .foregroundColor(p.warning)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(p.warning.opacity(0.14))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                        .padding(.trailing, 4)
                }
                Button { store.openSpotlight(origin: searchBtnCenter) } label: {
                    ClypraIcon(name: .search, size: 18)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 36, height: 36)
                        .background(isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.05))
                        .clipShape(Circle())
                }
                .background(GeometryReader { geo in
                    Color.clear.onAppear { let f = geo.frame(in: .global); searchBtnCenter = CGPoint(x: f.midX, y: f.midY) }
                })
            }
            .frame(height: 52)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(kinds, id: \.0) { kind, label in
                        let active = selectedKind == kind
                        Button { selectedKind = kind } label: {
                            Text(label)
                                .font(ClypraFont.sans(12.5, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.bgCanvas : p.textMuted)
                                .padding(.horizontal, 14).frame(height: 34)
                                .background(active ? p.textPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(.top, 4)
            .padding(.bottom, 14)

            ScrollView(showsIndicators: false) {
                VStack(spacing: 10) {
                    // Featured hero template banner
                    if let featured = res.items.first {
                        let base = Color(hex: featured.colorSeedHex)
                        Button { useItem(featured) } label: {
                            ZStack(alignment: .bottomLeading) {
                                LinearGradient(
                                    colors: [base.blended(with: p.accentPrimary, fraction: 0.25), base.blended(with: .black, fraction: 0.48)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                                VStack(alignment: .leading) {
                                    Text("FEATURED · \(featured.kind.rawValue.uppercased())")
                                        .font(ClypraFont.sans(9.5, weight: .bold))
                                        .tracking(0.6)
                                        .foregroundColor(.white)
                                        .padding(.horizontal, 7).padding(.vertical, 2)
                                        .background(Color.white.opacity(0.18))
                                        .clipShape(RoundedRectangle(cornerRadius: 6))
                                    Spacer()
                                    HStack(alignment: .bottom) {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(featured.title)
                                                .font(ClypraFont.sans(20, weight: .bold))
                                                .tracking(-0.4)
                                                .foregroundColor(.white)
                                                .lineLimit(1)
                                            Text("\(featured.category) · \(featured.revisionId)")
                                                .font(ClypraFont.sans(11.5))
                                                .foregroundColor(.white.opacity(0.78))
                                        }
                                        Spacer()
                                        Text("Use")
                                            .font(ClypraFont.sans(12, weight: .semibold))
                                            .foregroundColor(Color(hex: 0x0B0E12))
                                            .padding(.horizontal, 14).padding(.vertical, 7)
                                            .background(Color.white)
                                            .clipShape(RoundedRectangle(cornerRadius: 9))
                                    }
                                }
                                .padding(16)
                            }
                            .frame(height: 138)
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                        .buttonStyle(.plain)
                    }

                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                        ForEach(res.items) { item in
                            TemplateGridCardView(
                                item: item,
                                cached: item.isBuiltIn || store.catalogRepo.isCached(item.id),
                                palette: p
                            ) {
                                useItem(item)
                            }
                        }
                    }
                }
                .padding(.bottom, 100)
            }
        }
        .padding(.horizontal, 16)
        .background(p.bgCanvas.ignoresSafeArea())
    }
}

private struct TemplateGridCardView: View {
    let item: CatalogItem
    let cached: Bool
    let palette: ClypraPalette
    let action: () -> Void

    var body: some View {
        let isDark = palette.isDark
        let base = Color(hex: item.colorSeedHex)
        Button(action: action) {
            VStack(spacing: 0) {
                ZStack {
                    LinearGradient(
                        colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.44)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )

                    switch item.kind {
                    case .captionStyle:
                        Text("Hello world")
                            .font(ClypraFont.sans(13, weight: .bold))
                            .foregroundColor(.white)
                            .padding(.horizontal, 10).padding(.vertical, 5)
                            .background(Color.black.opacity(0.65))
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                    case .audio:
                        HStack(spacing: 4) {
                            ForEach([14, 28, 20, 38, 24, 32, 16], id: \.self) { h in
                                Capsule().fill(Color.white.opacity(0.88)).frame(width: 4, height: CGFloat(h))
                            }
                        }
                    case .filter:
                        ZStack {
                            HStack(spacing: 0) {
                                base.blended(with: .gray, fraction: 0.45)
                                base.blended(with: Color(hex: 0x5AB8D4), fraction: 0.25)
                            }
                            Rectangle().fill(Color.white.opacity(0.85)).frame(width: 1.5)
                        }
                    case .sticker, .videoEffect, .transition:
                        let icon: ClypraIconName = item.kind == .sticker ? .stickersTab : (item.kind == .transition ? .transitionsTab : .effectsTab)
                        RoundedRectangle(cornerRadius: 14)
                            .fill(Color.white.opacity(0.16))
                            .frame(width: 48, height: 48)
                            .overlay(ClypraIcon(name: icon, size: 22).foregroundColor(.white))
                    default:
                        Text(item.title)
                            .font(ClypraFont.sans(15, weight: .bold))
                            .foregroundColor(.white)
                            .multilineTextAlignment(.center)
                            .lineLimit(2)
                            .padding(10)
                    }

                    VStack {
                        HStack {
                            Spacer()
                            Circle()
                                .fill(cached ? palette.success : Color.white.opacity(0.45))
                                .frame(width: 7, height: 7)
                        }
                        Spacer()
                        if let dur = item.durationSec {
                            HStack {
                                Spacer()
                                Text(dur < 1 ? "\(dur)s" : "\(Int(dur))s")
                                    .font(ClypraFont.mono(9.5))
                                    .foregroundColor(.white)
                                    .padding(.horizontal, 5).padding(.vertical, 1)
                                    .background(Color.black.opacity(0.72))
                                    .clipShape(RoundedRectangle(cornerRadius: 4))
                            }
                        }
                    }
                    .padding(6)
                }
                .frame(height: 106)
                .clipped()

                HStack {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(item.title).font(ClypraFont.sans(12.5, weight: .semibold)).foregroundColor(palette.textPrimary).lineLimit(1)
                        Text("\(item.category) · \(item.revisionId)").font(ClypraFont.sans(10.5)).foregroundColor(palette.textMuted).lineLimit(1)
                    }
                    Spacer()
                    Text("Use")
                        .font(ClypraFont.sans(11, weight: .semibold))
                        .foregroundColor(palette.accentPrimary)
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(palette.accentPrimary.opacity(0.14))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                }
                .padding(.horizontal, 10).padding(.vertical, 9)
            }
            .background(isDark ? palette.surfaceCard : Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .shadow(color: .black.opacity(isDark ? 0 : 0.04), radius: 3, y: 1)
        }
        .buttonStyle(.plain)
    }
}

private enum ProjectFilterOption: String, CaseIterable {
    case all = "All", vertical = "9:16", wide = "16:9", missing = "Missing"
}

struct ProjectsListView: View {
    @ObservedObject var store: PrototypeStore
    @State private var searchBtnCenter: CGPoint = .zero
    @State private var isGridView = false
    @State private var sortByName = false
    @State private var filter: ProjectFilterOption = .all

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.05)

        let filtered: [Project] = {
            let base = store.projects.filter { pr in
                switch filter {
                case .all: return true
                case .vertical: return pr.aspectRatio == "9:16"
                case .wide: return pr.aspectRatio == "16:9"
                case .missing: return pr.missingAssetCount > 0
                }
            }
            return sortByName ? base.sorted { $0.name.lowercased() < $1.name.lowercased() } : base
        }()
        let totalDur = store.projects.reduce(0.0) { $0 + $1.totalDurationSec }
        let missingTotal = store.projects.reduce(0) { $0 + $1.missingAssetCount }

        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 7) {
                Text("Projects")
                    .font(ClypraFont.sans(22, weight: .bold))
                    .tracking(-0.5)
                    .foregroundColor(p.textPrimary)
                Spacer()
                Button { store.openSpotlight(origin: searchBtnCenter) } label: {
                    ClypraIcon(name: .search, size: 18).foregroundColor(p.textPrimary)
                        .frame(width: 36, height: 36).background(glassBg).clipShape(Circle())
                }
                .background(GeometryReader { geo in
                    Color.clear.onAppear { let f = geo.frame(in: .global); searchBtnCenter = CGPoint(x: f.midX, y: f.midY) }
                })
                Button { isGridView.toggle() } label: {
                    Image(systemName: isGridView ? "list.bullet" : "square.grid.2x2")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                        .frame(width: 36, height: 36).background(glassBg).clipShape(Circle())
                }
                Button { store.showNewProjectSheet = true } label: {
                    ClypraIcon(name: .launchPlus, size: 18).foregroundColor(p.accentOnPrimary)
                        .frame(width: 36, height: 36).background(p.accentPrimary).clipShape(Circle())
                }
            }
            .frame(height: 52)

            Text("\(store.projects.count == 1 ? "1 draft" : "\(store.projects.count) drafts") · \(store.formatTimecode(totalDur)) total\(missingTotal > 0 ? " · \(missingTotal) missing" : "")")
                .font(ClypraFont.sans(11.5))
                .foregroundColor(p.textMuted)
                .padding(.bottom, 10)

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(ProjectFilterOption.allCases, id: \.self) { f in
                        let active = filter == f
                        Button { filter = f } label: {
                            Text(f.rawValue)
                                .font(ClypraFont.sans(12, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.bgCanvas : p.textMuted)
                                .padding(.horizontal, 13).frame(height: 32)
                                .background(active ? p.textPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    Button { sortByName.toggle() } label: {
                        Text(sortByName ? "A–Z" : "Recent")
                            .font(ClypraFont.sans(11.5, weight: .semibold))
                            .foregroundColor(p.accentPrimary)
                            .padding(.horizontal, 12).frame(height: 32)
                            .background(p.surfaceRaised)
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.bottom, 12)

            ScrollView(showsIndicators: false) {
                if filtered.isEmpty {
                    VStack(spacing: 8) {
                        ClypraIcon(name: .folder, size: 30).foregroundColor(p.textMuted)
                        Text(filter == .all ? "No projects yet" : "No matching projects")
                            .font(ClypraFont.sans(15, weight: .semibold)).foregroundColor(p.textPrimary)
                        Button(filter == .all ? "New Project" : "Show all") {
                            if filter != .all { filter = .all } else { store.showNewProjectSheet = true }
                        }
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 16).frame(height: 38)
                        .background(p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                    .frame(maxWidth: .infinity)
                    .padding(24)
                    .background(isDark ? p.surfaceCard : Color.white)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                } else if isGridView {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 12) {
                        ForEach(filtered) { proj in
                            let base = Color(hex: proj.clips.first?.colorSeedHex ?? 0x2B3540)
                            VStack(alignment: .leading, spacing: 6) {
                                ZStack {
                                    RoundedRectangle(cornerRadius: 10)
                                        .fill(LinearGradient(colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.44)], startPoint: .topLeading, endPoint: .bottomTrailing))
                                        .frame(height: 98)
                                        .overlay(ClypraIcon(name: .play, size: 22).foregroundColor(.white.opacity(0.24)))
                                    if proj.missingAssetCount > 0 {
                                        VStack {
                                            HStack {
                                                Spacer()
                                                Image(systemName: "exclamationmark.triangle")
                                                    .font(.system(size: 11, weight: .semibold))
                                                    .foregroundColor(p.warning)
                                                    .padding(4)
                                                    .background(Color.black.opacity(0.65))
                                                    .clipShape(RoundedRectangle(cornerRadius: 5))
                                            }
                                            Spacer()
                                        }
                                        .padding(6)
                                    }
                                    VStack {
                                        Spacer()
                                        HStack {
                                            Spacer()
                                            Text(store.formatTimecode(proj.totalDurationSec))
                                                .font(ClypraFont.mono(9.5)).foregroundColor(.white)
                                                .padding(.horizontal, 5).padding(.vertical, 2)
                                                .background(Color.black.opacity(0.74))
                                                .clipShape(RoundedRectangle(cornerRadius: 4))
                                        }
                                    }
                                    .padding(6)
                                }
                                HStack(alignment: .top) {
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(proj.name).font(ClypraFont.sans(13, weight: .semibold)).foregroundColor(p.textPrimary).lineLimit(1)
                                        Text("\(proj.aspectRatio) · \(proj.tracks.count == 1 ? "1 track" : "\(proj.tracks.count) tracks") · \(proj.updatedAtLabel)").font(ClypraFont.sans(11)).foregroundColor(p.textMuted).lineLimit(1)
                                    }
                                    Spacer(minLength: 0)
                                    Menu {
                                        Button("Open") { store.openProject(proj.id) }
                                        Button("Duplicate") { store.duplicateProject(proj) }
                                        Button("Delete", role: .destructive) { store.deleteProject(proj) }
                                    } label: {
                                        ClypraIcon(name: .more, size: 15).foregroundColor(p.textMuted).frame(width: 24, height: 24)
                                    }
                                }
                            }
                            .onTapGesture { store.openProject(proj.id) }
                        }
                    }
                    .padding(.bottom, 100)
                } else {
                    LazyVStack(spacing: 8) {
                        ForEach(filtered) { proj in
                            let base = Color(hex: proj.clips.first?.colorSeedHex ?? 0x2B3540)
                            HStack(spacing: 12) {
                                ZStack(alignment: .bottomTrailing) {
                                    RoundedRectangle(cornerRadius: 8)
                                        .fill(LinearGradient(colors: [base.blended(with: .white, fraction: 0.12), base.blended(with: .black, fraction: 0.38)], startPoint: .topLeading, endPoint: .bottomTrailing))
                                        .frame(width: 84, height: 52)
                                    Text(store.formatTimecode(proj.totalDurationSec))
                                        .font(ClypraFont.mono(9.5)).foregroundColor(.white)
                                        .padding(.horizontal, 4).padding(.vertical, 1)
                                        .background(Color.black.opacity(0.72))
                                        .clipShape(RoundedRectangle(cornerRadius: 4))
                                        .padding(4)
                                }
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(proj.name).font(ClypraFont.sans(14.5, weight: .semibold)).foregroundColor(p.textPrimary).lineLimit(1)
                                    Text("\(proj.aspectRatio) · \(proj.tracks.count == 1 ? "1 track" : "\(proj.tracks.count) tracks") · \(proj.updatedAtLabel)")
                                        .font(ClypraFont.sans(11.5)).foregroundColor(p.textMuted).lineLimit(1)
                                    if proj.missingAssetCount > 0 {
                                        Text("\(proj.missingAssetCount) missing clip")
                                            .font(ClypraFont.sans(10.5, weight: .medium)).foregroundColor(p.warning)
                                            .padding(.horizontal, 6).padding(.vertical, 2)
                                            .background(p.warning.opacity(0.12))
                                            .clipShape(RoundedRectangle(cornerRadius: 5))
                                    }
                                }
                                Spacer()
                                Menu {
                                    Button("Open") { store.openProject(proj.id) }
                                    Button("Duplicate") { store.duplicateProject(proj) }
                                    Button("Send to Desktop") { store.activeSheet = .sendToDesktop }
                                    Button("Delete", role: .destructive) { store.deleteProject(proj) }
                                } label: {
                                    ClypraIcon(name: .more, size: 17).foregroundColor(p.textMuted).frame(width: 36, height: 36)
                                }
                            }
                            .padding(10)
                            .background(isDark ? p.surfaceCard : Color.white)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .shadow(color: .black.opacity(isDark ? 0 : 0.04), radius: 3, y: 1)
                            .onTapGesture { store.openProject(proj.id) }
                        }
                    }
                    .padding(.bottom, 100)
                }
            }
        }
        .padding(.horizontal, 16)
        .background(p.bgCanvas.ignoresSafeArea())
    }
}

struct CaptureView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        let p = store.palette
        ZStack {
            p.bgPreview.ignoresSafeArea()
            VStack {
                HStack {
                    Button { store.homeTab = .edit } label: {
                        Image(systemName: "chevron.left").foregroundColor(.white).frame(width: 40, height: 40)
                    }
                    Text("Capture (\(store.defaultAspect))").font(ClypraFont.sans(15, weight: .semibold)).foregroundColor(.white)
                    Spacer()
                }
                Spacer()
                RoundedRectangle(cornerRadius: 16)
                    .stroke(Color.white.opacity(0.22), lineWidth: 1)
                    .frame(width: 240, height: 340)
                    .overlay(Text("Mock Camera Viewfinder").font(ClypraFont.sans(13)).foregroundColor(.white.opacity(0.55)))
                Spacer()
                Button {
                    store.createProject(name: "Camera Take", aspectRatio: store.defaultAspect, openPickerAfter: false)
                    store.importMediaAssets([DummyFixtures.mediaLibrary[0]], asOverlay: false)
                } label: {
                    Circle().fill(p.danger).frame(width: 64, height: 64)
                }
                .padding(.bottom, 24)
            }
            .padding(16)
        }
    }
}

struct SettingsView: View {
    @ObservedObject var store: PrototypeStore
    @State private var testBtnCenter: CGPoint = .zero
    @State private var searchBtnCenter: CGPoint = .zero
    @State private var cachedCount: Int = 0
    @State private var scrollOffset: CGFloat = 0

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardBg = isDark ? p.surfaceCard : Color.white
        let hairline = isDark ? Color.white.opacity(0.065) : p.borderDefault
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let showStickyBar = scrollOffset > 20

        let draftMb = Double(store.projects.count) * 4.8
        let cacheMb = Double(cachedCount) * 1.4
        let proxyMb = store.proxyEditingEnabled ? Double(store.projects.count) * 6.2 : 0.0
        let totalMb = max(draftMb + cacheMb + proxyMb, 0.1)

        ZStack(alignment: .top) {
            let settingsScrollBase = ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 18) {
                    Spacer().frame(height: 46)

                    // 1. Studio Workspace Hero Card
                    VStack(spacing: 0) {
                        HStack(spacing: 12) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 12)
                                    .fill(LinearGradient(colors: [Color(hex: 0x151C24), Color(hex: 0x0B0E12)], startPoint: .topLeading, endPoint: .bottomTrailing))
                                    .frame(width: 44, height: 44)
                                ClypraBrandMarkView(tint: p.accentPrimary, height: 18)
                            }
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 7) {
                                    Text("Clypra Studio")
                                        .font(ClypraFont.sans(15.5, weight: .bold))
                                        .foregroundColor(p.textPrimary)
                                    HStack(spacing: 4) {
                                        Circle()
                                            .fill(store.scenario.isOnline ? Color(hex: 0x22C55E) : p.warning)
                                            .frame(width: 5, height: 5)
                                        Text(store.scenario.isOnline ? "Online" : "Offline")
                                            .font(ClypraFont.sans(10, weight: .semibold))
                                            .foregroundColor(store.scenario.isOnline ? Color(hex: 0x22C55E) : p.warning)
                                    }
                                    .padding(.horizontal, 6).padding(.vertical, 2)
                                    .background((store.scenario.isOnline ? Color(hex: 0x22C55E) : p.warning).opacity(0.14))
                                    .clipShape(RoundedRectangle(cornerRadius: 6))
                                }
                                Text("\(store.projects.count) drafts · \(cachedCount) cached · \(store.defaultAspect) · \(store.defaultFps) fps")
                                    .font(ClypraFont.sans(11.5))
                                    .foregroundColor(p.textMuted)
                                    .lineLimit(1)
                            }
                            Spacer()
                        }
                        .padding(.horizontal, 16).padding(.vertical, 14)

                        Rectangle().fill(hairline).frame(height: 0.5).padding(.horizontal, 16)

                        Button { store.activeSheet = .sendToDesktop } label: {
                            HStack(spacing: 12) {
                                iconTile(.launchPhoneTransfer, tint: p.accentPrimary)
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("Send & Pair with Desktop")
                                        .font(ClypraFont.sans(13.5, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                    Text("Continue timeline edits on Mac or Windows")
                                        .font(ClypraFont.sans(11))
                                        .foregroundColor(p.textMuted)
                                }
                                Spacer()
                                Image(systemName: "chevron.right")
                                    .font(.system(size: 12, weight: .semibold))
                                    .foregroundColor(p.textMuted)
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)
                        }
                        .buttonStyle(.plain)
                    }
                    .background(cardBg)
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                    .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    .background(
                        GeometryReader { geo in
                            Color.clear.preference(
                                key: ScrollOffsetPreferenceKey.self,
                                value: max(0, -geo.frame(in: .named("settingsScroll")).minY)
                            )
                        }
                    )

                    // 2. APPEARANCE
                    VStack(alignment: .leading, spacing: 7) {
                        sectionLabel("APPEARANCE", p)
                        VStack(spacing: 0) {
                            HStack(spacing: 10) {
                                themePreviewTile(title: "Dark", isPreviewDark: true, selected: store.darkTheme, p: p) {
                                    store.toggleTheme(targetDark: true, origin: testBtnCenter)
                                }
                                themePreviewTile(title: "Light", isPreviewDark: false, selected: !store.darkTheme, p: p) {
                                    store.toggleTheme(targetDark: false, origin: testBtnCenter)
                                }
                            }
                            .padding(.horizontal, 14).padding(.vertical, 14)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 16)

                            VStack(alignment: .leading, spacing: 10) {
                                HStack(spacing: 12) {
                                    iconTile(isDark ? .themeDark : .themeLight, tint: p.accentPrimary)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text("Theme Transition")
                                            .font(ClypraFont.sans(14, weight: .semibold))
                                            .foregroundColor(p.textPrimary)
                                        Text(store.themeTransitionStyle == .random && store.lastPlayedThemeTransition != nil
                                             ? "Last: \(store.lastPlayedThemeTransition!.displayName)"
                                             : store.themeTransitionStyle.description)
                                            .font(ClypraFont.sans(11))
                                            .foregroundColor(p.textMuted)
                                            .lineLimit(1)
                                    }
                                    Spacer()
                                    Button { store.toggleTheme(origin: testBtnCenter) } label: {
                                        Text("Test")
                                            .font(ClypraFont.sans(11.5, weight: .semibold))
                                            .foregroundColor(p.accentOnPrimary)
                                            .padding(.horizontal, 12).frame(height: 30)
                                            .background(p.accentPrimary)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                    .background(GeometryReader { geo in
                                        Color.clear.onAppear { let f = geo.frame(in: .global); testBtnCenter = CGPoint(x: f.midX, y: f.midY) }
                                    })
                                }
                                LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                                    ForEach(ThemeTransitionStyle.allCases) { style in
                                        let active = store.themeTransitionStyle == style
                                        Button {
                                            store.themeTransitionStyle = style
                                            store.toggleTheme(origin: testBtnCenter)
                                        } label: {
                                            Text(style.shortLabel)
                                                .font(ClypraFont.sans(11.5, weight: active ? .semibold : .medium))
                                                .foregroundColor(active ? p.accentPrimary : p.textPrimary.opacity(0.85))
                                                .frame(maxWidth: .infinity).frame(height: 32)
                                                .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            HStack(spacing: 12) {
                                iconTile(.play, tint: Color(hex: 0x38BDF8))
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("Launch Splash")
                                        .font(ClypraFont.sans(14, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                    Text("Cinema Frame Splice · GPU cyan aurora")
                                        .font(ClypraFont.sans(11))
                                        .foregroundColor(p.textMuted)
                                }
                                Spacer()
                                Button { store.splashReplayTrigger += 1 } label: {
                                    Text("Replay")
                                        .font(ClypraFont.sans(11.5, weight: .semibold))
                                        .foregroundColor(p.accentPrimary)
                                        .padding(.horizontal, 12).frame(height: 30)
                                        .background(p.surfaceRaised)
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                }
                                .buttonStyle(.plain)
                            }
                            .padding(.horizontal, 16).padding(.vertical, 11)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            groupedToggleRow(.layers, tint: Color(hex: 0xA78BFA), title: "Reduce Motion", sub: "Replace springs with calm fades", isOn: $store.scenario.reduceMotion, p: p)
                        }
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    }

                    // 3. EDITING & PLAYBACK
                    VStack(alignment: .leading, spacing: 7) {
                        sectionLabel("EDITING & PLAYBACK", p)
                        VStack(spacing: 0) {
                            VStack(alignment: .leading, spacing: 8) {
                                Text("Default Aspect Ratio")
                                    .font(ClypraFont.sans(14, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                HStack(spacing: 6) {
                                    ForEach([
                                        ("9:16", ClypraIconName.ratioVertical),
                                        ("16:9", ClypraIconName.ratioWidescreen),
                                        ("1:1", ClypraIconName.ratioSquare),
                                        ("21:9", ClypraIconName.ratioUltrawide)
                                    ], id: \.0) { ratio, icon in
                                        let sel = store.defaultAspect == ratio
                                        Button { store.defaultAspect = ratio } label: {
                                            VStack(spacing: 2) {
                                                ClypraIcon(name: icon, size: 14)
                                                    .foregroundColor(sel ? p.accentPrimary : p.textMuted)
                                                Text(ratio)
                                                    .font(ClypraFont.sans(11, weight: sel ? .semibold : .medium))
                                                    .foregroundColor(sel ? p.accentPrimary : p.textPrimary.opacity(0.85))
                                            }
                                            .frame(maxWidth: .infinity).frame(height: 42)
                                            .background(sel ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 16)

                            VStack(alignment: .leading, spacing: 8) {
                                Text("Default Frame Rate")
                                    .font(ClypraFont.sans(14, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                HStack(spacing: 6) {
                                    ForEach([24, 30, 60], id: \.self) { fps in
                                        let sel = store.defaultFps == fps
                                        Button { store.defaultFps = fps } label: {
                                            Text("\(fps) fps")
                                                .font(ClypraFont.sans(12, weight: sel ? .semibold : .medium))
                                                .foregroundColor(sel ? p.accentPrimary : p.textPrimary.opacity(0.85))
                                                .frame(maxWidth: .infinity).frame(height: 34)
                                                .background(sel ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 16)

                            VStack(alignment: .leading, spacing: 8) {
                                Text("Preview Quality")
                                    .font(ClypraFont.sans(14, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                HStack(spacing: 6) {
                                    ForEach(["Full", "High", "Med", "Low"], id: \.self) { q in
                                        let sel = store.previewQuality == q
                                        Button { store.previewQuality = q } label: {
                                            Text(q)
                                                .font(ClypraFont.sans(11.5, weight: sel ? .semibold : .medium))
                                                .foregroundColor(sel ? p.accentPrimary : p.textPrimary.opacity(0.85))
                                                .frame(maxWidth: .infinity).frame(height: 32)
                                                .background(sel ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                                .clipShape(RoundedRectangle(cornerRadius: 8))
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 16)

                            groupedToggleRow(.video, tint: Color(hex: 0x34D399), title: "Proxy Editing", sub: "Generate 720p playback proxies automatically", isOn: $store.proxyEditingEnabled, p: p)
                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)
                            groupedToggleRow(.folder, tint: Color(hex: 0x60A5FA), title: "Auto-Save Drafts", sub: "Keep timeline recovery snapshots updated", isOn: $store.autoSaveEnabled, p: p)
                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)
                            groupedToggleRow(.scissors, tint: p.accentPrimary, title: "Magnetic Snap", sub: "Snap clips to playhead and adjacent edges", isOn: $store.scenario.magneticSnapEnabled, p: p)
                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)
                            groupedToggleRow(.settings, tint: Color(hex: 0xF59E0B), title: "Haptic Feedback", sub: "Subtle detent on snap, split, trim, and drop", isOn: $store.scenario.hapticsEnabled, p: p)
                        }
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    }

                    // 4. NETWORK & STORAGE
                    VStack(alignment: .leading, spacing: 7) {
                        sectionLabel("NETWORK & STORAGE", p)
                        VStack(spacing: 0) {
                            groupedToggleRow(.launchTemplates, tint: Color(hex: 0x22C55E), title: "Online Mode", sub: "Fetch live captions, FX, and templates", isOn: $store.scenario.isOnline, p: p)
                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            VStack(alignment: .leading, spacing: 10) {
                                HStack {
                                    Text("Storage & Cache")
                                        .font(ClypraFont.sans(14, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                    Spacer()
                                    Text(String(format: "%.1f MB", totalMb))
                                        .font(ClypraFont.mono(11.5))
                                        .foregroundColor(p.textMuted)
                                }
                                GeometryReader { geo in
                                    let w = max(geo.size.width - 4, 1)
                                    HStack(spacing: 2) {
                                        Rectangle()
                                            .fill(p.accentPrimary)
                                            .frame(width: w * CGFloat(max(draftMb / totalMb, 0.08)))
                                        if cacheMb > 0.01 {
                                            Rectangle()
                                                .fill(Color(hex: 0x34D399))
                                                .frame(width: w * CGFloat(max(cacheMb / totalMb, 0.05)))
                                        }
                                        if proxyMb > 0.01 {
                                            Rectangle()
                                                .fill(Color(hex: 0xF59E0B))
                                                .frame(maxWidth: .infinity)
                                        }
                                        Spacer(minLength: 0)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .frame(height: 7)
                                .background(p.surfaceRaised)
                                .clipShape(Capsule())

                                HStack(spacing: 12) {
                                    legendDot(p.accentPrimary, "Drafts", p)
                                    legendDot(Color(hex: 0x34D399), "Cache (\(cachedCount))", p)
                                    if store.proxyEditingEnabled {
                                        legendDot(Color(hex: 0xF59E0B), "Proxies", p)
                                    }
                                    Spacer()
                                    Button {
                                        let cleared = store.catalogRepo.clearCache()
                                        cachedCount = store.catalogRepo.cachedCount
                                        store.showToast("Cleared \(cleared) cached items")
                                    } label: {
                                        Text("Clear")
                                            .font(ClypraFont.sans(11.5, weight: .semibold))
                                            .foregroundColor(cachedCount > 0 ? p.textPrimary : p.textMuted)
                                            .padding(.horizontal, 12).frame(height: 30)
                                            .background(p.surfaceRaised)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                    .disabled(cachedCount == 0)
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(.horizontal, 16).padding(.vertical, 14)
                        }
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    }

                    // 5. ABOUT & DIAGNOSTICS
                    VStack(alignment: .leading, spacing: 7) {
                        sectionLabel("ABOUT", p)
                        VStack(spacing: 0) {
                            HStack(spacing: 12) {
                                ZStack {
                                    RoundedRectangle(cornerRadius: 8).fill(p.surfaceRaised).frame(width: 30, height: 30)
                                    ClypraBrandMarkView(tint: p.textPrimary, height: 12)
                                }
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("Clypra Mobile").font(ClypraFont.sans(14, weight: .semibold)).foregroundColor(p.textPrimary)
                                    Text("Native SwiftUI · Prototype").font(ClypraFont.sans(11)).foregroundColor(p.textMuted)
                                }
                                Spacer()
                                Text("v0.3.0").font(ClypraFont.mono(11.5)).foregroundColor(p.textMuted)
                            }
                            .padding(.horizontal, 16).padding(.vertical, 12)
                            .contentShape(Rectangle())
                            .onTapGesture { store.showToast("Clypra Mobile v0.3.0 is up to date") }
                            .onLongPressGesture { store.showDebugMenu = true }

                            Rectangle().fill(hairline).frame(height: 0.5).padding(.leading, 58)

                            Button { store.showDebugMenu = true } label: {
                                HStack(spacing: 12) {
                                    ZStack {
                                        RoundedRectangle(cornerRadius: 8).fill(p.textMuted.opacity(0.14)).frame(width: 30, height: 30)
                                        Image(systemName: "ant").font(.system(size: 14)).foregroundColor(p.textMuted)
                                    }
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text("Debug Scenarios").font(ClypraFont.sans(14, weight: .semibold)).foregroundColor(p.textPrimary)
                                        Text("Fixtures, offline, errors & frame-time HUD").font(ClypraFont.sans(11)).foregroundColor(p.textMuted)
                                    }
                                    Spacer()
                                    Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundColor(p.textMuted)
                                }
                                .padding(.horizontal, 16).padding(.vertical, 12)
                            }
                            .buttonStyle(.plain)
                        }
                        .background(cardBg)
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                        .shadow(color: .black.opacity(isDark ? 0 : 0.045), radius: 3, y: 1)
                    }

                    Spacer().frame(height: 100)
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
            }

            if #available(iOS 18.0, *) {
                settingsScrollBase
                    .onScrollGeometryChange(for: CGFloat.self) { geo in
                        max(0, geo.contentOffset.y + geo.contentInsets.top)
                    } action: { _, newVal in
                        scrollOffset = newVal
                    }
            } else {
                settingsScrollBase
                    .coordinateSpace(name: "settingsScroll")
                    .onPreferenceChange(ScrollOffsetPreferenceKey.self) { val in
                        scrollOffset = max(0, val)
                    }
            }

            // Solid-opaque sticky header
            VStack(spacing: 0) {
                HStack {
                    Text("Settings")
                        .font(ClypraFont.sans(22, weight: .bold))
                        .tracking(-0.5)
                        .foregroundColor(p.textPrimary)
                    Spacer()
                    Button { store.openSpotlight(origin: searchBtnCenter) } label: {
                        ClypraIcon(name: .search, size: 18)
                            .foregroundColor(p.textPrimary)
                            .frame(width: 36, height: 36)
                            .background(glassBg)
                            .clipShape(Circle())
                    }
                    .background(GeometryReader { geo in
                        Color.clear.onAppear { let f = geo.frame(in: .global); searchBtnCenter = CGPoint(x: f.midX, y: f.midY) }
                    })
                }
                .padding(.horizontal, 16)
                .frame(height: 52)
                if showStickyBar {
                    Rectangle().fill(hairline).frame(height: 0.5)
                }
            }
            .background(
                (showStickyBar ? p.bgCanvas : Color.clear)
                    .ignoresSafeArea(edges: .top)
            )
        }
        .background(p.bgCanvas.ignoresSafeArea())
        .onAppear { cachedCount = store.catalogRepo.cachedCount }
    }

    private func sectionLabel(_ text: String, _ p: ClypraPalette) -> some View {
        Text(text)
            .font(ClypraFont.sans(10.5, weight: .semibold))
            .tracking(0.9)
            .foregroundColor(p.textMuted)
            .padding(.leading, 6)
    }

    private func iconTile(_ name: ClypraIconName, tint: Color) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 8)
                .fill(tint.opacity(0.14))
                .frame(width: 30, height: 30)
            ClypraIcon(name: name, size: 16).foregroundColor(tint)
        }
    }

    private func legendDot(_ color: Color, _ label: String, _ p: ClypraPalette) -> some View {
        HStack(spacing: 5) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(label).font(ClypraFont.sans(11)).foregroundColor(p.textMuted)
        }
    }

    private func themePreviewTile(title: String, isPreviewDark: Bool, selected: Bool, p: ClypraPalette, action: @escaping () -> Void) -> some View {
        let canvasBg = isPreviewDark ? Color(hex: 0x0E1319) : Color(hex: 0xF3F6FA)
        let barBg = isPreviewDark ? Color(hex: 0x1A222C) : Color.white
        let trackMuted = isPreviewDark ? Color(hex: 0x283444) : Color(hex: 0xD9E2EC)

        return Button(action: action) {
            VStack(spacing: 5) {
                RoundedRectangle(cornerRadius: 5)
                    .fill(barBg)
                    .overlay(
                        HStack(spacing: 4) {
                            RoundedRectangle(cornerRadius: 2).fill(p.accentPrimary.opacity(0.75)).frame(width: 18, height: 6)
                            RoundedRectangle(cornerRadius: 2).fill(trackMuted).frame(width: 12, height: 6)
                            Spacer()
                        }
                        .padding(.leading, 6)
                    )
                HStack(spacing: 3) {
                    RoundedRectangle(cornerRadius: 2).fill(p.accentPrimary.opacity(0.65)).frame(height: 7)
                    RoundedRectangle(cornerRadius: 2).fill(trackMuted).frame(width: 44, height: 7)
                }
                HStack {
                    Text(title)
                        .font(ClypraFont.sans(11.5, weight: .semibold))
                        .foregroundColor(isPreviewDark ? .white : Color(hex: 0x0F172A))
                    Spacer()
                    if selected {
                        Image(systemName: "checkmark")
                            .font(.system(size: 9, weight: .bold))
                            .foregroundColor(p.accentOnPrimary)
                            .frame(width: 16, height: 16)
                            .background(p.accentPrimary)
                            .clipShape(Circle())
                    }
                }
            }
            .padding(8)
            .frame(maxWidth: .infinity).frame(height: 82)
            .background(canvasBg)
            .clipShape(RoundedRectangle(cornerRadius: 11))
            .overlay(
                RoundedRectangle(cornerRadius: 11)
                    .stroke(selected ? p.accentPrimary : p.borderDefault, lineWidth: selected ? 1.5 : 0.75)
            )
        }
        .buttonStyle(.plain)
    }

    private func groupedToggleRow(_ icon: ClypraIconName, tint: Color, title: String, sub: String, isOn: Binding<Bool>, p: ClypraPalette) -> some View {
        Toggle(isOn: isOn) {
            HStack(spacing: 12) {
                iconTile(icon, tint: tint)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(ClypraFont.sans(14, weight: .semibold)).foregroundColor(p.textPrimary)
                    Text(sub).font(ClypraFont.sans(11)).foregroundColor(p.textMuted).lineLimit(1)
                }
            }
        }
        .tint(p.accentPrimary)
        .padding(.horizontal, 16).padding(.vertical, 10)
    }
}

struct NewProjectSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var name = ""
    @State private var aspect = "9:16"
    let presets: [(String, String, ClypraIconName)] = [
        ("9:16", "Reels", .ratioVertical),
        ("16:9", "YouTube", .ratioWidescreen),
        ("1:1", "Square", .ratioSquare),
        ("21:9", "Cinema", .ratioUltrawide)
    ]

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: 12) {
            Text("New Project").font(ClypraFont.sans(18, weight: .bold)).foregroundColor(p.textPrimary)
            TextField("Project name (optional)", text: $name).textFieldStyle(.roundedBorder)
            HStack(spacing: 8) {
                ForEach(presets, id: \.0) { ratio, label, icon in
                    let sel = aspect == ratio
                    Button { aspect = ratio } label: {
                        VStack(spacing: 4) {
                            ClypraIcon(name: icon, size: 18).foregroundColor(sel ? p.accentPrimary : p.textMuted)
                            Text(ratio).font(ClypraFont.sans(12, weight: .bold)).foregroundColor(sel ? p.accentPrimary : p.textPrimary)
                            Text(label).font(ClypraFont.sans(10)).foregroundColor(p.textMuted)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 10)
                        .background(sel ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(sel ? p.accentPrimary : p.borderDefault, lineWidth: sel ? 1 : 0.5))
                    }
                }
            }
            HStack(spacing: 10) {
                Button("Blank Canvas") { store.createProject(name: name, aspectRatio: aspect, openPickerAfter: false) }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.bordered)
                Button("Pick Media") { store.createProject(name: name, aspectRatio: aspect, openPickerAfter: true) }
                    .frame(maxWidth: .infinity, minHeight: 48).buttonStyle(.borderedProminent).tint(p.accentPrimary)
            }
            Spacer()
        }
        .padding(18)
        .background(p.surfaceCard)
        .presentationDetents([.medium])
    }
}

struct DebugScenarioSheetView: View {
    @ObservedObject var store: PrototypeStore
    var body: some View {
        Form {
            Section("Fixtures") {
                HStack {
                    Button("Empty") { store.loadDebugFixture("empty") }.buttonStyle(.bordered)
                    Button("Short") { store.loadDebugFixture("short") }.buttonStyle(.bordered)
                    Button("Large 5T") { store.loadDebugFixture("long") }.buttonStyle(.bordered)
                }
            }
            Section("Force States") {
                Toggle("Force Export Failure", isOn: $store.scenario.exportShouldFail)
                Toggle("Permissions Granted", isOn: $store.scenario.permissionsGranted)
                Toggle("Limited Photo Access", isOn: $store.scenario.limitedPhotoAccess)
                Toggle("Online / Wi-Fi", isOn: $store.scenario.isOnline)
                Toggle("Low Battery (11%)", isOn: $store.scenario.lowBattery)
                Toggle("Frame-Time HUD", isOn: $store.scenario.showFrameHud)
            }
        }
        .presentationDetents([.medium, .large])
    }
}
