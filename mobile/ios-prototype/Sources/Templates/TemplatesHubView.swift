import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

struct TemplatesHubView: View {
    @ObservedObject var store: PrototypeStore
    @State private var selectedKind: CatalogKind = .textTemplate
    @State private var previewItem: CatalogItem? = nil
    @State private var searchBtnCenter: CGPoint = .zero

    var body: some View {
        let _ = store.catalogRevision
        let p = store.palette
        let isDark = p.isDark
        let kinds: [(CatalogKind, String)] = [
            (.textTemplate, "Templates"),
            (.textEffect, "Text FX"),
            (.captionStyle, "Captions"),
            (.textAnimation, "Text Anim"),
            (.mediaAnimation, "Clip Anim"),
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
                Text("Library")
                    .font(ClypraFont.sans(22, weight: .bold))
                    .tracking(-0.5)
                    .foregroundColor(p.textPrimary)
                if store.isFetchingCatalog {
                    ProgressView()
                        .scaleEffect(0.68)
                        .tint(p.accentPrimary)
                        .padding(.leading, 4)
                } else {
                    Text("\(res.items.count)")
                        .font(ClypraFont.sans(12, weight: .medium))
                        .foregroundColor(p.textMuted)
                        .padding(.leading, 2)
                }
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
                    // Featured hero template banner with live remote preview
                    if let featured = res.items.first {
                        let base = Color(hex: featured.colorSeedHex)
                        Button { previewItem = featured } label: {
                            ZStack(alignment: .bottomLeading) {
                                LinearGradient(
                                    colors: [base.blended(with: p.accentPrimary, fraction: 0.25), base.blended(with: .black, fraction: 0.56)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                                if let thumb = featured.thumbnailUrl, !thumb.isEmpty {
                                    StudioRemoteImage(
                                        urlString: thumb,
                                        contentMode: .fit,
                                        placeholder: { Color.clear },
                                        failure: { Color.clear }
                                    )
                                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                                    .padding(.horizontal, 16)
                                    .padding(.top, 30)
                                    .padding(.bottom, 54)
                                }
                                LinearGradient(
                                    colors: [Color.black.opacity(0.06), Color.black.opacity(0.20), Color.black.opacity(0.84)],
                                    startPoint: .top,
                                    endPoint: .bottom
                                )
                                VStack(alignment: .leading) {
                                    Text("FEATURED · \(featured.kind.rawValue.uppercased())")
                                        .font(ClypraFont.sans(9.5, weight: .bold))
                                        .tracking(0.6)
                                        .foregroundColor(.white)
                                        .padding(.horizontal, 7).padding(.vertical, 2)
                                        .background(Color.black.opacity(0.45))
                                        .clipShape(RoundedRectangle(cornerRadius: 6))
                                    Spacer()
                                    HStack(alignment: .bottom) {
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(featured.title)
                                                .font(ClypraFont.sans(20, weight: .bold))
                                                .tracking(-0.4)
                                                .foregroundColor(.white)
                                                .lineLimit(1)
                                            Text(featured.isFromApi ? "\(featured.category) · Online" : "\(featured.category) · Built-in")
                                                .font(ClypraFont.sans(11.5))
                                                .foregroundColor(.white.opacity(0.82))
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
                            .frame(height: 176)
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                        .buttonStyle(.plain)
                    }

                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                        ForEach(res.items) { item in
                            TemplateGridCardView(
                                item: item,
                                cached: item.isBuiltIn || store.catalogRepo.isCached(item.id),
                                palette: p,
                                onPreview: { previewItem = item },
                                onUse: { useItem(item) }
                            )
                        }
                    }
                }
                .padding(.bottom, 100)
            }
        }
        .padding(.horizontal, 16)
        .background(p.bgCanvas.ignoresSafeArea())
        .task(id: selectedKind) {
            await store.refreshCatalog(selectedKind)
        }
        .sheet(item: $previewItem) { item in
            LibraryItemPreviewSheetView(
                item: item,
                cached: item.isBuiltIn || store.catalogRepo.isCached(item.id),
                palette: p,
                onUse: {
                    previewItem = nil
                    useItem(item)
                },
                onClose: { previewItem = nil }
            )
            .presentationDetents([.height(430)])
            .presentationDragIndicator(.hidden)
            .presentationCornerRadius(ClypraRadius.sheet)
        }
    }
}

private struct LibraryItemPreviewSheetView: View {
    let item: CatalogItem
    let cached: Bool
    let palette: ClypraPalette
    let onUse: () -> Void
    let onClose: () -> Void

    var body: some View {
        let base = Color(hex: item.colorSeedHex)
        let hasThumb = !(item.thumbnailUrl?.isEmpty ?? true)
        let sortedParams = item.params.keys.sorted().prefix(4).map { ($0, item.params[$0] ?? 0) }
        VStack(spacing: 0) {
            SheetDragHandlePill(palette: palette)
            VStack(alignment: .leading, spacing: 14) {
                ZStack {
                    LinearGradient(
                        colors: [
                            Color(hex: 0x0F151D).blended(with: base, fraction: 0.18),
                            Color(hex: 0x0A0E14)
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    if hasThumb {
                        StudioRemoteImage(
                            urlString: item.thumbnailUrl,
                            contentMode: .fit,
                            placeholder: { ProgressView().tint(palette.accentPrimary) },
                            failure: { Text(item.title).font(ClypraFont.sans(18, weight: .bold)).foregroundColor(.white).multilineTextAlignment(.center).padding() }
                        )
                        .padding(16)
                    } else {
                        Text(item.title)
                            .font(ClypraFont.sans(22, weight: .bold))
                            .foregroundColor(.white)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 18)
                    }
                }
                .frame(maxWidth: .infinity)
                .frame(height: 176)
                .clipShape(RoundedRectangle(cornerRadius: 14))

                VStack(alignment: .leading, spacing: 6) {
                    Text(item.title)
                        .font(ClypraFont.sans(18, weight: .bold))
                        .foregroundColor(palette.textPrimary)
                        .lineLimit(2)
                    HStack(spacing: 6) {
                        pill(item.kind.rawValue, palette.accentPrimary.opacity(0.14), palette.accentPrimary)
                        pill(item.category, palette.surfaceRaised, palette.textMuted)
                        pill(item.isFromApi ? "Online" : "Built-in", cached ? palette.success.opacity(0.14) : palette.surfaceRaised, cached ? palette.success : palette.textMuted)
                        if let dur = item.durationSec {
                            pill(dur < 1 ? "\(dur)s" : "\(Int(dur))s", palette.surfaceRaised, palette.textMuted)
                        }
                    }
                    if !sortedParams.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(sortedParams, id: \.0) { k, v in
                                    pill("\(k.replacingOccurrences(of: "_", with: " ").capitalized): \(String(format: "%.2f", v))", palette.surfaceRaised, palette.textMuted)
                                }
                            }
                        }
                    }
                }

                Spacer(minLength: 0)

                HStack(spacing: 10) {
                    Button(action: onClose) {
                        Text("Close")
                            .font(ClypraFont.sans(14, weight: .semibold))
                            .foregroundColor(palette.textPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 46)
                            .background(palette.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)

                    Button(action: onUse) {
                        Text("Use in Project")
                            .font(ClypraFont.sans(14, weight: .semibold))
                            .foregroundColor(palette.accentOnPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 46)
                            .background(palette.accentPrimary)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 18)
            .padding(.bottom, 16)
        }
        .background(palette.isDark ? palette.surfaceCard : Color.white)
    }

    private func pill(_ text: String, _ bg: Color, _ fg: Color) -> some View {
        Text(text)
            .font(ClypraFont.sans(10.5, weight: .semibold))
            .foregroundColor(fg)
            .padding(.horizontal, 8)
            .padding(.vertical, 3.5)
            .background(bg)
            .clipShape(Capsule())
    }
}

private struct TemplateGridCardView: View {
    let item: CatalogItem
    let cached: Bool
    let palette: ClypraPalette
    let onPreview: () -> Void
    let onUse: () -> Void

    var body: some View {
        let isDark = palette.isDark
        let base = Color(hex: item.colorSeedHex)
        let hasThumb = !(item.thumbnailUrl?.isEmpty ?? true)
        VStack(spacing: 0) {
                ZStack {
                    if hasThumb {
                        LinearGradient(
                            colors: [
                                Color(hex: 0x0F151D).blended(with: base, fraction: 0.14),
                                Color(hex: 0x0A0E14)
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                        StudioRemoteImage(
                            urlString: item.thumbnailUrl,
                            contentMode: .fit,
                            placeholder: {
                                fallbackArtwork(base: base)
                                    .opacity(0.42)
                            },
                            failure: {
                                fallbackArtwork(base: base)
                            }
                        )
                        .padding(8)
                    } else {
                        LinearGradient(
                            colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.44)],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                        fallbackArtwork(base: base)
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
                        Text(item.isFromApi ? "\(item.category) · Online" : "\(item.category) · Built-in").font(ClypraFont.sans(10.5)).foregroundColor(palette.textMuted).lineLimit(1)
                    }
                    Spacer()
                    Button(action: onUse) {
                        Text("Use")
                            .font(ClypraFont.sans(11, weight: .semibold))
                            .foregroundColor(palette.accentPrimary)
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(palette.accentPrimary.opacity(0.14))
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 10).padding(.vertical, 9)
            }
            .background(isDark ? palette.surfaceCard : Color.white)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .shadow(color: .black.opacity(isDark ? 0 : 0.04), radius: 3, y: 1)
            .contentShape(RoundedRectangle(cornerRadius: 12))
            .onTapGesture(perform: onPreview)
    }

    @ViewBuilder
    private func fallbackArtwork(base: Color) -> some View {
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
    }
}
