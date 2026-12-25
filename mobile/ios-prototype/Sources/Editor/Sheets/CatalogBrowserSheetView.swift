import SwiftUI

struct CatalogBrowserSheetView: View {
    @ObservedObject var store: PrototypeStore
    let quickKinds: [(CatalogKind, String)] = [
        (.filter, "Filters"), (.videoEffect, "Effects"), (.transition, "Transitions"),
        (.sticker, "Stickers"), (.textTemplate, "Templates"), (.captionStyle, "Captions")
    ]

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let result = store.fetchCatalog(store.activeCatalogKind)

        VStack(alignment: .leading, spacing: 12) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .frame(maxWidth: .infinity)
                .padding(.top, 10)

            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(store.activeCatalogKind.rawValue)
                        .font(ClypraFont.sans(20, weight: .bold))
                        .tracking(-0.4)
                        .foregroundColor(p.textPrimary)
                    HStack(spacing: 5) {
                        Circle()
                            .fill(result.isFromOfflineCache ? p.warning : p.success)
                            .frame(width: 6, height: 6)
                        Text(result.isFromOfflineCache ? "Offline Cache" : "Live Catalog")
                            .font(ClypraFont.sans(11.5, weight: .semibold))
                            .foregroundColor(result.isFromOfflineCache ? p.warning : p.success)
                    }
                }
                Spacer()
                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(glassBg)
                        .clipShape(Circle())
                }
            }

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 7) {
                    ForEach(quickKinds, id: \.0) { kind, lbl in
                        let active = store.activeCatalogKind == kind
                        Button { store.activeCatalogKind = kind } label: {
                            Text(lbl)
                                .font(ClypraFont.sans(12, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.bgCanvas : p.textMuted)
                                .padding(.horizontal, 14).frame(height: 34)
                                .background(active ? p.textPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            if result.isFromOfflineCache, let msg = result.message {
                Text(msg)
                    .font(ClypraFont.sans(11.5))
                    .foregroundColor(p.textPrimary)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(p.warning.opacity(0.14))
                    .clipShape(RoundedRectangle(cornerRadius: 10))
            }

            ScrollView(showsIndicators: false) {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                    ForEach(result.items) { item in
                        let base = Color(hex: item.colorSeedHex)
                        Button {
                            store.applyCatalogItem(item)
                            store.activeSheet = nil
                        } label: {
                            ZStack {
                                LinearGradient(
                                    colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.42)],
                                    startPoint: .topLeading,
                                    endPoint: .bottomTrailing
                                )
                                VStack(alignment: .leading) {
                                    HStack {
                                        Text(item.isBuiltIn ? "Built-in" : (store.catalogRepo.isCached(item.id) ? "Cached" : "Cloud"))
                                            .font(ClypraFont.sans(9.5, weight: .semibold))
                                            .foregroundColor(.white.opacity(0.92))
                                            .padding(.horizontal, 6).padding(.vertical, 2)
                                            .background(Color.black.opacity(0.48))
                                            .clipShape(RoundedRectangle(cornerRadius: 5))
                                        Spacer()
                                    }
                                    Spacer()
                                    Text(item.title)
                                        .font(ClypraFont.sans(13, weight: .bold))
                                        .foregroundColor(.white)
                                        .lineLimit(1)
                                }
                                .padding(11)
                            }
                            .frame(height: 92)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
        .padding(.horizontal, 18)
        .padding(.bottom, 16)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.large, .medium])
        .presentationDragIndicator(.hidden)
    }
}
