import SwiftUI

private enum SpotlightScope: String, CaseIterable {
    case all = "All"
    case projects = "Projects"
    case templates = "Templates"
    case fx = "FX & Media"
    case commands = "Commands"
}

private struct SpotlightCommand: Identifiable {
    let id: String
    let trigger: String
    let title: String
    let subtitle: String
    let icon: ClypraIconName
    let action: () -> Void
}

private enum SpotlightEntry: Identifiable {
    case project(Project, String)
    case catalog(CatalogItem, Bool)
    case command(SpotlightCommand)

    var id: String {
        switch self {
        case .project(let p, _): return "p-\(p.id)"
        case .catalog(let c, _): return "c-\(c.id)"
        case .command(let cmd): return "cmd-\(cmd.id)"
        }
    }

    var section: String {
        switch self {
        case .project: return "PROJECTS"
        case .catalog: return "CATALOG"
        case .command: return "COMMANDS"
        }
    }
}

/// Flagship universal Spotlight Search & Command Palette (iOS SwiftUI parity).
struct SpotlightSearchOverlay: View {
    @ObservedObject var store: PrototypeStore
    @State private var query: String = ""
    @State private var scope: SpotlightScope = .all
    @State private var enterProgress: CGFloat = 0
    @State private var rimAngle: Double = 0
    @FocusState private var isFocused: Bool

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let cardSurface = isDark ? Color(hex: 0x131922).opacity(0.96) : Color.white.opacity(0.96)
        let hairline = isDark ? Color.white.opacity(0.08) : p.borderDefault
        let scrim = (isDark ? Color(hex: 0x06090D) : Color(hex: 0xF0F4F8)).opacity(Double((isDark ? 0.80 : 0.86) * enterProgress))

        let (results, elapsedMs) = computeResultsWithTiming()
        let cleanHighlight = query.trimmingCharacters(in: .whitespaces)
            .replacingOccurrences(of: "^[>#]", with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
        let effectiveScope: SpotlightScope = query.trimmingCharacters(in: .whitespaces).hasPrefix(">") ? .commands : scope

        ZStack(alignment: .top) {
            scrim
                .ignoresSafeArea()
                .onTapGesture { dismiss() }

            VStack(spacing: 10) {
                // Morphing pill with Arc-style sweeping cyan rim glow
                HStack(spacing: 10) {
                    ClypraIcon(name: .search, size: 18)
                        .foregroundColor(p.accentPrimary)
                    TextField("Search projects, FX, or type > command", text: $query)
                        .font(ClypraFont.sans(14.5, weight: .medium))
                        .foregroundColor(p.textPrimary)
                        .submitLabel(.search)
                        .focused($isFocused)
                        .onSubmit {
                            if let first = results.first { activate(first) }
                        }
                    if !query.isEmpty {
                        Button {
                            query = ""
                            store.haptic(0)
                        } label: {
                            ClypraIcon(name: .close, size: 12)
                                .foregroundColor(p.textMuted)
                                .frame(width: 24, height: 24)
                                .background(p.surfaceRaised)
                                .clipShape(Circle())
                        }
                    }
                    Button("Cancel") { dismiss() }
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(p.accentPrimary)
                }
                .padding(.horizontal, 14)
                .frame(height: 52)
                .background(cardSurface)
                .clipShape(RoundedRectangle(cornerRadius: 16))
                .overlay(
                    RoundedRectangle(cornerRadius: 16)
                        .stroke(
                            AngularGradient(
                                colors: [p.accentPrimary, p.accentSoft, p.accentPrimary.opacity(0.18), p.accentPrimary],
                                center: .center,
                                angle: .degrees(rimAngle)
                            ),
                            lineWidth: 1.25
                        )
                )
                .shadow(color: Color.black.opacity(isDark ? 0.35 : 0.12), radius: 14, y: 6)
                .scaleEffect(0.88 + 0.12 * enterProgress, anchor: UnitPoint(x: 0.85, y: 0.2))
                .offset(y: (1 - enterProgress) * -14)
                .opacity(Double(enterProgress))

                // Scope pills
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(SpotlightScope.allCases, id: \.self) { s in
                            let active = effectiveScope == s
                            Button {
                                scope = s
                                if query.hasPrefix(">") && s != .commands { query = "" }
                            } label: {
                                Text(s.rawValue)
                                    .font(ClypraFont.sans(11.5, weight: active ? .semibold : .medium))
                                    .foregroundColor(active ? p.accentOnPrimary : p.textPrimary.opacity(0.82))
                                    .padding(.horizontal, 12)
                                    .frame(height: 30)
                                    .background(active ? p.accentPrimary : cardSurface)
                                    .clipShape(Capsule())
                                    .overlay(Capsule().stroke(active ? p.accentPrimary : hairline, lineWidth: 0.5))
                            }
                        }
                        Text("\(results.count) · \(String(format: "%.1f", elapsedMs))ms")
                            .font(ClypraFont.mono(10))
                            .monospacedDigit()
                            .foregroundColor(p.textMuted)
                            .padding(.leading, 4)
                    }
                }
                .opacity(Double(enterProgress))

                // Results card
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if query.isEmpty && scope == .all {
                            if !store.recentSearches.isEmpty {
                                miniHeader("RECENT SEARCHES", p)
                                ScrollView(.horizontal, showsIndicators: false) {
                                    HStack(spacing: 6) {
                                        ForEach(store.recentSearches, id: \.self) { term in
                                            chipButton(term, isCmd: false, p: p, hairline: hairline) { query = term }
                                        }
                                    }
                                    .padding(.horizontal, 12).padding(.vertical, 4)
                                }
                            }
                            miniHeader("TRY & COMMANDS", p)
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 6) {
                                    ForEach(["Glow", "Captions", "LUT", "9:16", ">theme", ">new 9:16"], id: \.self) { c in
                                        chipButton(c, isCmd: c.hasPrefix(">") || c.hasPrefix("#"), p: p, hairline: hairline) { query = c }
                                    }
                                }
                                .padding(.horizontal, 12).padding(.vertical, 4)
                            }
                            Divider().background(hairline).padding(.horizontal, 12).padding(.vertical, 6)
                        }

                        if results.isEmpty {
                            VStack(spacing: 6) {
                                ClypraIcon(name: .search, size: 26).foregroundColor(p.textMuted)
                                Text("No matches for \"\(query)\"")
                                    .font(ClypraFont.sans(14, weight: .semibold)).foregroundColor(p.textPrimary)
                                Text("Try >theme, >new 9:16, or a filter name.")
                                    .font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 32)
                        } else {
                            let grouped = Dictionary(grouping: results, by: { $0.section })
                            ForEach(["PROJECTS", "CATALOG", "COMMANDS"], id: \.self) { section in
                                if let items = grouped[section], !items.isEmpty {
                                    miniHeader(section, p)
                                    ForEach(items) { entry in
                                        resultRow(entry, highlight: cleanHighlight, p: p)
                                            .onTapGesture { activate(entry) }
                                    }
                                }
                            }
                        }
                    }
                    .padding(.vertical, 8)
                }
                .background(cardSurface)
                .clipShape(RoundedRectangle(cornerRadius: 18))
                .overlay(RoundedRectangle(cornerRadius: 18).stroke(hairline, lineWidth: 0.5))
                .shadow(color: Color.black.opacity(isDark ? 0.30 : 0.10), radius: 14, y: 8)
                .frame(maxHeight: 460)
                .offset(y: (1 - enterProgress) * 18)
                .opacity(Double(enterProgress))
            }
            .padding(.horizontal, 14)
            .padding(.top, 8)
        }
        .onAppear {
            store.haptic(0)
            if store.scenario.reduceMotion {
                withAnimation(.easeOut(duration: 0.12)) { enterProgress = 1 }
            } else {
                withAnimation(.spring(response: 0.34, dampingFraction: 0.84)) { enterProgress = 1 }
                withAnimation(.linear(duration: 3.6).repeatForever(autoreverses: false)) { rimAngle = 360 }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) { isFocused = true }
        }
    }

    private func dismiss() {
        isFocused = false
        store.showSpotlightSearch = false
    }

    private func activate(_ entry: SpotlightEntry) {
        let trimmed = query.trimmingCharacters(in: .whitespaces)
        if trimmed.count >= 2 { store.recordSearchQuery(trimmed) }
        switch entry {
        case .project(let proj, _):
            dismiss()
            store.openProject(proj.id)
        case .catalog(let item, _):
            dismiss()
            if let first = store.projects.first {
                store.openProject(first.id)
            } else {
                store.createProject(name: item.title, aspectRatio: store.defaultAspect, openPickerAfter: false)
            }
            store.applyCatalogItem(item)
        case .command(let cmd):
            cmd.action()
        }
    }

    private func allCommands() -> [SpotlightCommand] {
        [
            SpotlightCommand(id: "new_9_16", trigger: ">new 9:16", title: "New Vertical Reel (9:16)", subtitle: "Create a blank 1080×1920 project", icon: .ratioVertical) {
                store.createProject(name: "New Reel", aspectRatio: "9:16", openPickerAfter: false); dismiss()
            },
            SpotlightCommand(id: "new_16_9", trigger: ">new 16:9", title: "New Widescreen Video (16:9)", subtitle: "Create a blank 1920×1080 project", icon: .ratioWidescreen) {
                store.createProject(name: "New Video", aspectRatio: "16:9", openPickerAfter: false); dismiss()
            },
            SpotlightCommand(id: "new_1_1", trigger: ">new 1:1", title: "New Square Post (1:1)", subtitle: "Create a blank 1080×1080 project", icon: .ratioSquare) {
                store.createProject(name: "New Square", aspectRatio: "1:1", openPickerAfter: false); dismiss()
            },
            SpotlightCommand(id: "theme", trigger: ">theme", title: "Toggle \(store.darkTheme ? "Light" : "Dark") Mode", subtitle: "Runs active transition (\(store.themeTransitionStyle.shortLabel))", icon: store.darkTheme ? .themeLight : .themeDark) {
                let origin = store.spotlightOrigin
                dismiss()
                store.toggleTheme(targetDark: !store.darkTheme, origin: origin)
            },
            SpotlightCommand(id: "splash", trigger: ">splash", title: "Replay Launch Splash", subtitle: "Cinema Frame Splice launch intro", icon: .play) {
                dismiss()
                store.splashReplayTrigger += 1
            },
            SpotlightCommand(id: "captions", trigger: ">captions", title: "Auto-Captions", subtitle: "Open Captions sheet on latest project", icon: .captionsTab) {
                if let first = store.projects.first { store.openProject(first.id) }
                else { store.createProject(name: "Quick Captions", aspectRatio: store.defaultAspect, openPickerAfter: false) }
                store.activeSheet = .captions
                dismiss()
            },
            SpotlightCommand(id: "camera", trigger: ">camera", title: "Open Camera Capture", subtitle: "Record clips directly into Clypra", icon: .launchCameraBooth) {
                store.homeTab = .capture; dismiss()
            },
            SpotlightCommand(id: "desktop", trigger: ">desktop", title: "Send to Desktop", subtitle: "Local LAN handoff to Clypra Desktop", icon: .launchPhoneTransfer) {
                store.activeSheet = .sendToDesktop; dismiss()
            },
            SpotlightCommand(id: "settings", trigger: ">settings", title: "Open Settings", subtitle: "Theme transitions, splash, haptics & snap", icon: .settings) {
                store.homeTab = .settings; dismiss()
            }
        ]
    }

    private func computeResultsWithTiming() -> ([SpotlightEntry], Double) {
        let start = CFAbsoluteTimeGetCurrent()
        let items = computeResults()
        let ms = max(0.1, (CFAbsoluteTimeGetCurrent() - start) * 1000.0)
        return (items, ms)
    }

    private func computeResults() -> [SpotlightEntry] {
        let lower = query.trimmingCharacters(in: .whitespaces).lowercased()
        let cmds = allCommands()
        var out: [SpotlightEntry] = []

        if lower.hasPrefix(">") {
            let cmdQuery = String(lower.dropFirst()).trimmingCharacters(in: .whitespaces)
            for c in cmds where cmdQuery.isEmpty || fuzzy(c.trigger.lowercased(), cmdQuery) || fuzzy(c.title.lowercased(), cmdQuery) {
                out.append(.command(c))
            }
        } else if lower.hasPrefix("#") {
            let tag = String(lower.dropFirst()).trimmingCharacters(in: .whitespaces)
            let apiCatalog = store.catalogRepo.allCachedApiItems()
            for pr in store.projects where tag.isEmpty || (tag == "missing" && pr.missingAssetCount > 0) || pr.aspectRatio.lowercased().contains(tag) || pr.name.lowercased().contains(tag) {
                out.append(.project(pr, store.formatTimecode(pr.totalDurationSec)))
            }
            for item in apiCatalog where tag.isEmpty || (tag == "cached" && store.catalogRepo.isCached(item.id)) || item.category.lowercased().contains(tag) || item.kind.rawValue.lowercased().contains(tag) || item.title.lowercased().contains(tag) {
                out.append(.catalog(item, store.catalogRepo.isCached(item.id)))
            }
        } else {
            let apiCatalog = store.catalogRepo.allCachedApiItems()
            if scope == .all || scope == .projects {
                for pr in store.projects where lower.isEmpty || fuzzy(pr.name.lowercased(), lower) || pr.aspectRatio.lowercased().contains(lower) {
                    out.append(.project(pr, store.formatTimecode(pr.totalDurationSec)))
                }
            }
            if scope == .all || scope == .templates {
                for item in apiCatalog where [.textTemplate, .textEffect, .captionStyle].contains(item.kind) && (lower.isEmpty || fuzzy(item.title.lowercased(), lower) || item.category.lowercased().contains(lower)) {
                    out.append(.catalog(item, store.catalogRepo.isCached(item.id)))
                }
            }
            if scope == .all || scope == .fx {
                for item in apiCatalog where ![.textTemplate, .textEffect, .captionStyle].contains(item.kind) && (lower.isEmpty || fuzzy(item.title.lowercased(), lower) || item.category.lowercased().contains(lower)) {
                    out.append(.catalog(item, store.catalogRepo.isCached(item.id)))
                }
            }
            if scope == .commands || (scope == .all && !lower.isEmpty) {
                for c in cmds where lower.isEmpty || fuzzy(c.title.lowercased(), lower) || c.trigger.lowercased().contains(lower) {
                    out.append(.command(c))
                }
            }
        }
        return Array(out.prefix(24))
    }

    private func fuzzy(_ hay: String, _ needle: String) -> Bool {
        if needle.isEmpty || hay.contains(needle) { return true }
        var idx = needle.startIndex
        for ch in hay where ch == needle[idx] {
            idx = needle.index(after: idx)
            if idx == needle.endIndex { return true }
        }
        return false
    }

    private func miniHeader(_ title: String, _ p: ClypraPalette) -> some View {
        Text(title)
            .font(ClypraFont.sans(10, weight: .semibold))
            .tracking(0.8)
            .foregroundColor(p.textMuted)
            .padding(.horizontal, 14)
            .padding(.top, 8)
            .padding(.bottom, 4)
    }

    private func chipButton(_ label: String, isCmd: Bool, p: ClypraPalette, hairline: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(isCmd ? ClypraFont.mono(11.5, weight: .medium) : ClypraFont.sans(11.5, weight: .medium))
                .foregroundColor(isCmd ? p.accentPrimary : p.textPrimary.opacity(0.88))
                .padding(.horizontal, 10)
                .frame(height: 30)
                .background(isCmd ? p.accentPrimary.opacity(0.12) : p.surfaceRaised)
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(isCmd ? p.accentPrimary.opacity(0.35) : hairline, lineWidth: 0.5))
        }
    }

    private func resultRow(_ entry: SpotlightEntry, highlight: String, p: ClypraPalette) -> some View {
        HStack(spacing: 12) {
            switch entry {
            case .project(let pr, let dur):
                let base = Color(hex: pr.clips.first?.colorSeedHex ?? 0x2B3540)
                RoundedRectangle(cornerRadius: 7)
                    .fill(LinearGradient(colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.42)], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 44, height: 34)
                    .overlay(ClypraIcon(name: .scissors, size: 13).foregroundColor(.white.opacity(0.9)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(highlightedText(pr.name, highlight, p.accentPrimary, p.textPrimary))
                        .font(ClypraFont.sans(13.5, weight: .semibold)).lineLimit(1)
                    Text("\(pr.aspectRatio) · \(dur) · \(pr.displayUpdatedAt(nowEpochMs: store.nowEpochMs))")
                        .font(ClypraFont.sans(11)).foregroundColor(p.textMuted)
                }
                Spacer()

            case .catalog(let item, _):
                let base = Color(hex: item.colorSeedHex)
                RoundedRectangle(cornerRadius: 9)
                    .fill(LinearGradient(colors: [base.blended(with: .white, fraction: 0.16), base.blended(with: .black, fraction: 0.35)], startPoint: .topLeading, endPoint: .bottomTrailing))
                    .frame(width: 36, height: 36)
                    .overlay(ClypraIcon(name: catalogIcon(item.kind), size: 16).foregroundColor(.white))
                VStack(alignment: .leading, spacing: 1) {
                    Text(highlightedText(item.title, highlight, p.accentPrimary, p.textPrimary))
                        .font(ClypraFont.sans(13.5, weight: .semibold)).lineLimit(1)
                    Text("\(item.kind.rawValue) · \(item.category)")
                        .font(ClypraFont.sans(11)).foregroundColor(p.textMuted)
                }
                Spacer()

            case .command(let cmd):
                RoundedRectangle(cornerRadius: 9)
                    .fill(p.accentPrimary.opacity(0.14))
                    .frame(width: 36, height: 36)
                    .overlay(ClypraIcon(name: cmd.icon, size: 16).foregroundColor(p.accentPrimary))
                VStack(alignment: .leading, spacing: 1) {
                    Text(highlightedText(cmd.title, highlight, p.accentPrimary, p.textPrimary))
                        .font(ClypraFont.sans(13.5, weight: .semibold)).lineLimit(1)
                    Text(cmd.subtitle)
                        .font(ClypraFont.sans(11)).foregroundColor(p.textMuted).lineLimit(1)
                }
                Spacer()
                Text(cmd.trigger)
                    .font(ClypraFont.mono(9.5))
                    .foregroundColor(p.accentPrimary)
                    .padding(.horizontal, 6).padding(.vertical, 2)
                    .background(p.surfaceRaised)
                    .clipShape(RoundedRectangle(cornerRadius: 5))
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
        .contentShape(Rectangle())
    }

    private func catalogIcon(_ kind: CatalogKind) -> ClypraIconName {
        switch kind {
        case .textTemplate: return .launchTemplates
        case .textEffect: return .textTab
        case .captionStyle: return .captionsTab
        case .textAnimation, .mediaAnimation: return .layers
        case .sticker: return .stickersTab
        case .filter: return .filtersTab
        case .videoEffect, .bodyEffect: return .effectsTab
        case .transition: return .transitionsTab
        case .audio: return .audioTab
        case .stockClip: return .video
        }
    }

    private func highlightedText(_ text: String, _ query: String, _ accent: Color, _ base: Color) -> AttributedString {
        var attr = AttributedString(text)
        attr.foregroundColor = base
        guard !query.isEmpty else { return attr }
        if let range = attr.range(of: query, options: .caseInsensitive) {
            attr[range].foregroundColor = accent
            attr[range].inlinePresentationIntent = .stronglyEmphasized
        }
        return attr
    }
}
