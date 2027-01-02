import SwiftUI

struct CatalogBrowserSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var searchText: String = ""
    @State private var selectedCategory: String = "All"
    @State private var detent: PresentationDetent = .medium
    @State private var keepOpenForPreview: Bool = true
    @State private var transitionDurationDraft: Double = 0.6

    private let quickKinds: [(CatalogKind, String)] = [
        (.filter, "Filters"),
        (.videoEffect, "Effects"),
        (.transition, "Transitions"),
        (.sticker, "Stickers"),
        (.textEffect, "Text FX"),
        (.textTemplate, "Templates"),
        (.captionStyle, "Captions"),
        (.audio, "Audio")
    ]

    private var activeClip: Clip? {
        store.selectedClip ?? store.activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .image })
    }

    private func isApplied(_ item: CatalogItem) -> Bool {
        guard let clip = activeClip else { return false }
        switch item.kind {
        case .filter: return clip.filterPreset == item.title || clip.filterPreset == item.id
        case .videoEffect: return clip.effectKind == item.title || clip.effectKind == item.id
        case .bodyEffect: return clip.bodyEffectKind == item.title || clip.bodyEffectKind == item.id
        case .transition: return clip.transitionAfter == item.title || clip.transitionAfter == item.id
        default: return false
        }
    }

    private var supportsLiveAudition: Bool {
        store.activeCatalogKind == .filter || store.activeCatalogKind == .videoEffect || store.activeCatalogKind == .bodyEffect || store.activeCatalogKind == .transition
    }

    var body: some View {
        let _ = store.catalogRevision
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let kind = store.activeCatalogKind
        let result = store.fetchCatalog(kind)
        let categories = ["All"] + Array(Set(result.items.map { $0.category })).sorted()
        let trimmed = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let filtered = result.items.filter { item in
            let catOk = selectedCategory == "All" || item.category == selectedCategory
            if !catOk { return false }
            if trimmed.isEmpty { return true }
            return item.title.lowercased().contains(trimmed)
                || item.category.lowercased().contains(trimmed)
                || (item.renderer?.lowercased().contains(trimmed) ?? false)
                || item.tags.contains(where: { $0.lowercased().contains(trimmed) })
        }
        let isStickerGrid = kind == .sticker
        let columns = isStickerGrid
            ? [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)]
            : [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)]

        VStack(alignment: .leading, spacing: 11) {
            SheetDragHandlePill(palette: p)

            // Header
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(kind.rawValue)
                            .font(ClypraFont.sans(20, weight: .bold))
                            .tracking(-0.4)
                            .foregroundColor(p.textPrimary)
                        Text("\(filtered.count)")
                            .font(ClypraFont.mono(11.5))
                            .foregroundColor(p.textMuted)
                    }
                    statusBadge(result: result, kind: kind, p: p)
                }

                Spacer()

                if RemoteCatalogClient.supportsLiveApi(kind: kind) && store.effectiveIsOnline {
                    Button {
                        Task { await store.refreshCatalog(kind, force: true) }
                    } label: {
                        if store.isFetchingCatalog {
                            ProgressView()
                                .scaleEffect(0.72)
                                .frame(width: 34, height: 34)
                                .background(glassBg)
                                .clipShape(Circle())
                        } else {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 13.5, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                                .frame(width: 34, height: 34)
                                .background(glassBg)
                                .clipShape(Circle())
                        }
                    }
                    .buttonStyle(.plain)
                    .disabled(store.isFetchingCatalog)
                    .accessibilityLabel("Refresh catalog")
                }

                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(glassBg)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Close")
            }

            // Inline Search Field (hidden on focused Transitions sheet)
            if kind != .transition {
            HStack(spacing: 8) {
                ClypraIcon(name: .search, size: 15)
                    .foregroundColor(p.textMuted)
                TextField("Search \(kind.rawValue.lowercased()), tags…", text: $searchText)
                    .font(ClypraFont.sans(13.5))
                    .foregroundColor(p.textPrimary)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                if !searchText.isEmpty {
                    Button { searchText = "" } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 14))
                            .foregroundColor(p.textMuted)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 12)
            .frame(height: 38)
            .background(p.surfaceRaised)
            .clipShape(RoundedRectangle(cornerRadius: 11))

            // Kind Switcher Pills (hidden on focused Transitions sheet)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(quickKinds, id: \.0) { k, lbl in
                        let active = kind == k
                        Button {
                            selectedCategory = "All"
                            searchText = ""
                            store.activeCatalogKind = k
                            store.haptic(0)
                        } label: {
                            Text(lbl)
                                .font(ClypraFont.sans(12, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.bgCanvas : p.textMuted)
                                .padding(.horizontal, 13)
                                .frame(height: 33)
                                .background(active ? p.textPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Dynamic Category Chips + Audition Toggle
            if categories.count > 1 || supportsLiveAudition {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        if supportsLiveAudition {
                            Button {
                                keepOpenForPreview.toggle()
                                store.haptic(0)
                            } label: {
                                HStack(spacing: 4) {
                                    Image(systemName: keepOpenForPreview ? "eye.fill" : "eye.slash")
                                        .font(.system(size: 10, weight: .semibold))
                                    Text(keepOpenForPreview ? "Live" : "Apply & close")
                                        .font(ClypraFont.sans(11, weight: .semibold))
                                }
                                .foregroundColor(keepOpenForPreview ? p.accentPrimary : p.textMuted)
                                .padding(.horizontal, 10)
                                .frame(height: 28)
                                .background(keepOpenForPreview ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                .clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                            .buttonStyle(.plain)
                        }

                        if categories.count > 1 {
                            ForEach(categories, id: \.self) { cat in
                                let active = selectedCategory == cat
                                Button {
                                    selectedCategory = cat
                                } label: {
                                    Text(cat)
                                        .font(ClypraFont.sans(11.5, weight: active ? .semibold : .medium))
                                        .foregroundColor(active ? p.accentPrimary : p.textMuted)
                                        .padding(.horizontal, 11)
                                        .frame(height: 28)
                                        .background(active ? p.accentPrimary.opacity(0.16) : p.surfaceRaised)
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
            }
            }

            // Offline Banner
            if result.isFromOfflineCache, let msg = result.message {
                HStack(spacing: 7) {
                    Image(systemName: "wifi.slash")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(p.warning)
                    Text(msg)
                        .font(ClypraFont.sans(11.5))
                        .foregroundColor(p.textPrimary)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.warning.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }

            // Content Grid
            ScrollView(showsIndicators: false) {
                if store.isFetchingCatalog && !result.hasCachedRemote && filtered.isEmpty {
                    LazyVGrid(columns: columns, spacing: 10) {
                        ForEach(0..<6, id: \.self) { _ in
                            RoundedRectangle(cornerRadius: 12)
                                .fill(p.surfaceRaised)
                                .frame(height: isStickerGrid ? 104 : 100)
                                .opacity(0.65)
                        }
                    }
                } else if filtered.isEmpty {
                    VStack(spacing: 8) {
                        ClypraIcon(name: .search, size: 22)
                            .foregroundColor(p.textMuted)
                        Text("No matches for \"\(searchText)\"")
                            .font(ClypraFont.sans(13.5, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                        Button("Clear filters") {
                            searchText = ""
                            selectedCategory = "All"
                        }
                        .font(ClypraFont.sans(12, weight: .semibold))
                        .foregroundColor(p.accentPrimary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 40)
                } else {
                    LazyVGrid(columns: columns, spacing: 10) {
                        ForEach(filtered) { item in
                            if isStickerGrid {
                                stickerTile(item: item, p: p, isDark: isDark)
                            } else {
                                presetCard(item: item, applied: isApplied(item), p: p)
                            }
                        }
                    }
                    .padding(.bottom, 12)
                }
            }

            if kind == .transition, let appliedTransition = activeClip?.transitionAfter, !appliedTransition.isEmpty {
                let presets: [Double] = [0.3, 0.6, 1.0, 1.5]
                VStack(spacing: 8) {
                    HStack {
                        Text("Duration · \(appliedTransition)")
                            .font(ClypraFont.sans(12.5, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                            .lineLimit(1)
                        Spacer()
                        Text(String(format: "%.1fs", transitionDurationDraft))
                            .font(ClypraFont.sans(12.5, weight: .bold))
                            .foregroundColor(p.accentPrimary)
                    }
                    Slider(
                        value: $transitionDurationDraft,
                        in: 0.2...2.0,
                        step: 0.05,
                        onEditingChanged: { editing in
                            if !editing {
                                store.updateTransitionDuration(transitionDurationDraft)
                            }
                        }
                    )
                    .tint(p.accentPrimary)
                    HStack(spacing: 8) {
                        ForEach(presets, id: \.self) { preset in
                            let selected = abs(transitionDurationDraft - preset) < 0.04
                            Button {
                                transitionDurationDraft = preset
                                store.updateTransitionDuration(preset)
                            } label: {
                                Text(String(format: "%.1fs", preset))
                                    .font(ClypraFont.sans(11.5, weight: .semibold))
                                    .foregroundColor(selected ? Color.black : p.textPrimary)
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 6)
                                    .background(selected ? p.accentPrimary : p.surfaceCard)
                                    .clipShape(Capsule())
                            }
                        }
                    }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(p.surfaceRaised.opacity(0.92))
                .clipShape(RoundedRectangle(cornerRadius: 14))
                .padding(.top, 4)
            }
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 12)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .onAppear {
            detent = supportsLiveAudition ? .medium : .large
            transitionDurationDraft = min(max(activeClip?.transitionDurationSec ?? 0.6, 0.2), 2.0)
        }
        .onChange(of: activeClip?.id) { _, _ in
            transitionDurationDraft = min(max(activeClip?.transitionDurationSec ?? 0.6, 0.2), 2.0)
        }
        .onChange(of: activeClip?.transitionDurationSec) { _, newValue in
            transitionDurationDraft = min(max(newValue ?? 0.6, 0.2), 2.0)
        }
        .task(id: "\(store.activeCatalogKind.rawValue)-\(store.effectiveIsOnline)") {
            selectedCategory = "All"
            if !supportsLiveAudition && detent == .medium {
                detent = .large
            }
            await store.refreshCatalog(store.activeCatalogKind)
        }
    }

    private func statusBadge(result: CatalogFetchResult, kind: CatalogKind, p: ClypraPalette) -> some View {
        let dotColor: Color
        let label: String
        if result.isFromOfflineCache {
            dotColor = p.warning
            label = result.hasCachedRemote ? "Offline · Saved" : "Offline · Built-in"
        } else if result.isLiveApi {
            dotColor = p.success
            label = "Online"
        } else if result.hasCachedRemote {
            dotColor = p.accentPrimary
            label = "Saved"
        } else if RemoteCatalogClient.supportsLiveApi(kind: kind) {
            dotColor = store.isFetchingCatalog ? p.accentPrimary : p.textMuted
            label = store.isFetchingCatalog ? "Syncing Studio…" : "Built-in"
        } else {
            dotColor = p.textMuted
            label = "Studio Presets"
        }
        return HStack(spacing: 5) {
            Circle().fill(dotColor).frame(width: 6, height: 6)
            Text(label)
                .font(ClypraFont.sans(11.5, weight: .semibold))
                .foregroundColor(dotColor)
        }
    }

    private func stickerTile(item: CatalogItem, p: ClypraPalette, isDark: Bool) -> some View {
        let tileBg = isDark ? Color.white.opacity(0.06) : Color.black.opacity(0.04)
        return Button {
            store.applyCatalogItem(item)
            store.haptic(1)
            store.activeSheet = nil
        } label: {
            VStack(spacing: 6) {
                ZStack {
                    RoundedRectangle(cornerRadius: 12)
                        .fill(tileBg)
                    StudioRemoteImage(
                        urlString: item.thumbnailUrl,
                        contentMode: .fit,
                        placeholder: { ProgressView().scaleEffect(0.65) },
                        failure: { stickerFallback(item: item) }
                    )
                    .padding(10)

                    VStack {
                        HStack {
                            if item.animated {
                                Text("LOTTIE")
                                    .font(ClypraFont.mono(8.5))
                                    .fontWeight(.bold)
                                    .foregroundColor(.white)
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 2)
                                    .background(p.accentPrimary.opacity(0.88))
                                    .clipShape(RoundedRectangle(cornerRadius: 4))
                            }
                            Spacer()
                            if item.isFromApi {
                                Circle()
                                    .fill(p.success)
                                    .frame(width: 6, height: 6)
                            }
                        }
                        Spacer()
                    }
                    .padding(6)
                }
                .aspectRatio(1, contentMode: .fit)

                Text(item.title)
                    .font(ClypraFont.sans(11, weight: .semibold))
                    .foregroundColor(p.textPrimary)
                    .lineLimit(1)
            }
        }
        .buttonStyle(.plain)
    }

    private func stickerFallback(item: CatalogItem) -> some View {
        let base = Color(hex: item.colorSeedHex)
        return Circle()
            .fill(base.opacity(0.32))
            .frame(width: 44, height: 44)
            .overlay(
                ClypraIcon(name: .stickersTab, size: 20)
                    .foregroundColor(base.blended(with: .white, fraction: 0.45))
            )
    }

    private func presetCard(item: CatalogItem, applied: Bool, p: ClypraPalette) -> some View {
        let base = Color(hex: item.colorSeedHex)
        let isCached = store.catalogRepo.isCached(item.id)
        let sourceLabel = item.isFromApi ? "API" : (item.isBuiltIn ? "Built-in" : (isCached ? "Cached" : "Cloud"))
        return Button {
            store.applyCatalogItem(item)
            store.haptic(1)
            if !supportsLiveAudition || !keepOpenForPreview {
                store.activeSheet = nil
            }
        } label: {
            ZStack {
                LinearGradient(
                    colors: [
                        base.blended(with: .white, fraction: 0.16),
                        base,
                        base.blended(with: .black, fraction: 0.46)
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 4) {
                        Text(sourceLabel)
                            .font(ClypraFont.sans(9.5, weight: .bold))
                            .foregroundColor(.white.opacity(0.95))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(item.isFromApi ? p.success.opacity(0.72) : Color.black.opacity(0.45))
                            .clipShape(RoundedRectangle(cornerRadius: 5))

                        Spacer(minLength: 4)

                        if applied {
                            Image(systemName: "checkmark.circle.fill")
                                .font(.system(size: 15, weight: .bold))
                                .foregroundColor(p.accentPrimary)
                                .background(Circle().fill(Color.black.opacity(0.55)).padding(1))
                        } else if let badge = item.paramBadge {
                            Text(badge)
                                .font(ClypraFont.mono(9))
                                .foregroundColor(.white.opacity(0.92))
                                .padding(.horizontal, 5)
                                .padding(.vertical, 2)
                                .background(Color.black.opacity(0.42))
                                .clipShape(RoundedRectangle(cornerRadius: 5))
                                .lineLimit(1)
                        }
                    }

                    Spacer()

                    VStack(alignment: .leading, spacing: 1) {
                        Text(item.title)
                            .font(ClypraFont.sans(13.5, weight: .bold))
                            .foregroundColor(.white)
                            .lineLimit(1)
                        HStack(spacing: 4) {
                            Text(item.category)
                                .font(ClypraFont.sans(10.5, weight: .medium))
                                .foregroundColor(.white.opacity(0.78))
                            if let easing = item.easing, !easing.isEmpty {
                                Text("· \(easing)")
                                    .font(ClypraFont.sans(10))
                                    .foregroundColor(.white.opacity(0.66))
                                    .lineLimit(1)
                            }
                        }
                    }
                }
                .padding(11)
            }
            .frame(height: 102)
            .clipShape(RoundedRectangle(cornerRadius: 13))
            .overlay(
                RoundedRectangle(cornerRadius: 13)
                    .strokeBorder(applied ? p.accentPrimary : Color.white.opacity(0.08), lineWidth: applied ? 2.2 : 0.75)
            )
        }
        .buttonStyle(.plain)
    }
}
