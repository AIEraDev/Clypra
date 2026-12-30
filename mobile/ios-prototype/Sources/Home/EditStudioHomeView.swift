import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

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

                        let secondaryBg = isDark ? Color.white.opacity(0.08) : Color.white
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
                            nowEpochMs: store.nowEpochMs,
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

                    // Cinema Storyboard Recent Rail (with calm flagship empty card when no drafts exist yet)
                    Spacer().frame(height: 22)
                    HStack {
                        HStack(spacing: 8) {
                            Text("Recent")
                                .font(ClypraFont.sans(14, weight: .semibold))
                                .tracking(-0.15)
                                .foregroundColor(p.textPrimary)
                            Text(store.projects.isEmpty ? "0 drafts" : (store.projects.count == 1 ? "1 draft" : "\(store.projects.count) drafts"))
                                .font(ClypraFont.sans(11.5))
                                .foregroundColor(p.textMuted)
                        }
                        Spacer()
                        if !store.projects.isEmpty {
                            Button { store.homeTab = .projects } label: {
                                Text("All projects ›")
                                    .font(ClypraFont.sans(12, weight: .medium))
                                    .foregroundColor(p.accentPrimary)
                            }
                        }
                    }
                    Spacer().frame(height: 10)
                    if store.projects.isEmpty {
                        Button { store.showNewProjectSheet = true } label: {
                            HStack(spacing: 12) {
                                ZStack {
                                    RoundedRectangle(cornerRadius: 12)
                                        .fill(p.accentPrimary.opacity(0.12))
                                        .frame(width: 44, height: 44)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 12)
                                                .stroke(p.accentPrimary.opacity(0.20), lineWidth: 0.75)
                                        )
                                    ClypraIcon(name: .folder, size: 20)
                                        .foregroundColor(p.accentPrimary)
                                }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text("No drafts yet")
                                        .font(ClypraFont.sans(13.5, weight: .semibold))
                                        .foregroundColor(p.textPrimary)
                                    Text("Edits save here automatically.")
                                        .font(ClypraFont.sans(11.5))
                                        .foregroundColor(p.textMuted)
                                        .lineLimit(1)
                                }
                                Spacer(minLength: 4)
                                Text("Start")
                                    .font(ClypraFont.sans(12, weight: .semibold))
                                    .foregroundColor(p.accentPrimary)
                                    .padding(.horizontal, 12)
                                    .frame(height: 30)
                                    .background(p.accentPrimary.opacity(0.14))
                                    .clipShape(Capsule())
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 14)
                            .background(isDark ? Color.white.opacity(0.04) : Color.white)
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                            .overlay(
                                RoundedRectangle(cornerRadius: 14)
                                    .stroke(isDark ? Color.white.opacity(0.08) : p.borderDefault, lineWidth: 0.5)
                            )
                        }
                        .buttonStyle(.plain)
                    } else {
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
                            ToolBentoCard(icon: .launchTemplates, label: "Library", subtitle: "FX & assets", accent: p.accentPrimary, palette: p) { store.homeTab = .templates }
                            ToolBentoCard(icon: .captionsTab, label: "Captions", subtitle: "Auto subtitle", accent: Color(hex: 0xC06CC6), palette: p) { openOrCreate(.captions, nil) }
                        }
                        HStack(spacing: 8) {
                            ToolBentoCard(icon: .launchCameraBooth, label: "Camera", subtitle: "In-app shoot", accent: Color(hex: 0xE26061), palette: p) { store.homeTab = .capture }
                            ToolBentoCard(icon: .effectsTab, label: "Effects", subtitle: "Glow & lens", accent: Color(hex: 0x8B5CF6), palette: p) { openOrCreate(.catalog, .videoEffect) }
                        }
                        HStack(spacing: 8) {
                            ToolBentoCard(icon: .filtersTab, label: "Filters", subtitle: "Color LUTs", accent: Color(hex: 0xD98A36), palette: p) { openOrCreate(.filters, .filter) }
                            ToolBentoCard(icon: .stickersTab, label: "Stickers", subtitle: "Badges & icons", accent: Color(hex: 0x4FB39A), palette: p) { openOrCreate(.catalog, .sticker) }
                        }
                        HStack(spacing: 8) {
                            ToolBentoCard(icon: .audioTab, label: "Audio", subtitle: "Music & VO", accent: Color(hex: 0x2EA88C), palette: p) { openOrCreate(.audio, nil) }
                            ToolBentoCard(icon: .textTab, label: "Text styles", subtitle: "Titles & FX", accent: Color(hex: 0x3B82F6), palette: p) {
                                openOrCreate(.text, nil)
                                store.preferredTextStudioTab = "effects"
                            }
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


private struct RecentStoryboardRail: View {
    @ObservedObject var store: PrototypeStore
    @State private var scrollIndex: Int = 0

    var body: some View {
        let p = store.palette
        let items = Array(filterAndSortProjects(store.projects, filter: .all, sortByName: false).prefix(6))
        let edgeBg = p.isDark ? Color(hex: 0x1A222C).opacity(0.88) : Color.white.opacity(0.90)

        ScrollViewReader { proxy in
            ZStack(alignment: .top) {
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 10) {
                        ForEach(items) { proj in
                            StoryboardCard(
                                store: store,
                                project: proj,
                                durationLabel: store.formatTimecode(proj.totalDurationSec),
                                palette: p,
                                onOpen: { store.openProject(proj.id) },
                                onDuplicate: { store.duplicateProject(proj) },
                                onSend: { store.activeSheet = .sendToDesktop },
                                onDelete: { store.projectMenuTarget = proj }
                            )
                        }
                    }
                }

                // Positioned Left & Right edge scroll buttons aligned cleanly above duration badge (matching Android)
                HStack {
                    if scrollIndex > 0 {
                        Button {
                            let target = max(0, scrollIndex <= 2 ? 0 : scrollIndex - 1)
                            scrollIndex = target
                            withAnimation(.easeInOut(duration: 0.28)) {
                                proxy.scrollTo(items[target].id, anchor: .leading)
                            }
                        } label: {
                            Image(systemName: "chevron.left")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                                .frame(width: 30, height: 46)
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
                                proxy.scrollTo(items[target].id, anchor: .trailing)
                            }
                        } label: {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                                .frame(width: 30, height: 46)
                                .background(edgeBg)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                    }
                }
                .padding(.top, 18)
                .frame(height: 86, alignment: .top)
            }
        }
    }
}

private struct StoryboardCard: View {
    @ObservedObject var store: PrototypeStore
    let project: Project
    let durationLabel: String
    let palette: ClypraPalette
    let onOpen: () -> Void
    let onDuplicate: () -> Void
    let onSend: () -> Void
    let onDelete: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ZStack {
                ProjectPosterImage(store: store, project: project)
                    .frame(width: 152, height: 86)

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
                    Text("\(project.aspectRatio) · \(project.displayUpdatedAt(nowEpochMs: store.nowEpochMs))")
                        .font(ClypraFont.sans(11))
                        .foregroundColor(palette.textMuted)
                        .lineLimit(1)
                }
                .onTapGesture(perform: onOpen)
                Spacer(minLength: 0)
                Button(action: onDelete) {
                    ClypraIcon(name: .more, size: 15)
                        .foregroundColor(palette.textMuted)
                        .frame(width: 28, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            .padding(.leading, 2)
        }
        .frame(width: 152)
    }
}

private struct CrashDraftBannerView: View {
    let draft: Project
    let nowEpochMs: Int64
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
                    Text("\(draft.name) · \(draft.displayUpdatedAt(nowEpochMs: nowEpochMs))")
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
