import SwiftUI

struct CatalogBrowserSheetView: View {
    @ObservedObject var store: PrototypeStore
    let quickKinds: [(CatalogKind, String)] = [
        (.filter, "Filters"), (.videoEffect, "FX"), (.transition, "Trans"),
        (.sticker, "Stick"), (.textTemplate, "Tmpl"), (.captionStyle, "Cap")
    ]

    var body: some View {
        let p = store.palette
        let result = store.fetchCatalog(store.activeCatalogKind)
        VStack(alignment: .leading, spacing: ClypraSpacing.md) {
            HStack {
                Text(store.activeCatalogKind.rawValue).font(.headline).foregroundColor(p.textPrimary)
                Spacer()
                Text(result.isFromOfflineCache ? "Offline Cache" : "Live Catalog")
                    .font(.caption2.bold())
                    .foregroundColor(result.isFromOfflineCache ? p.warning : p.success)
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: ClypraSpacing.xs) {
                    ForEach(quickKinds, id: \.0) { kind, lbl in
                        Button(lbl) { store.activeCatalogKind = kind }
                            .buttonStyle(.bordered)
                            .tint(store.activeCatalogKind == kind ? p.accentPrimary : p.textMuted)
                    }
                }
            }
            if result.isFromOfflineCache, let msg = result.message {
                Text(msg).font(.caption).foregroundColor(p.warning)
            }
            ScrollView {
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                    ForEach(result.items) { item in
                        Button {
                            store.applyCatalogItem(item)
                            store.activeSheet = nil
                        } label: {
                            ZStack(alignment: .bottomLeading) {
                                Color(hex: item.colorSeedHex).frame(height: 68).cornerRadius(8)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(item.isBuiltIn ? "Built-in" : (store.catalogRepo.isCached(item.id) ? "Cached · \(item.revisionId)" : "Cloud · \(item.revisionId)"))
                                        .font(.caption2).foregroundColor(.white.opacity(0.85))
                                    Text(item.title).font(.caption.bold()).foregroundColor(.white).lineLimit(1)
                                }.padding(8)
                            }
                        }
                    }
                }
            }
        }
        .padding(ClypraSpacing.lg)
        .presentationDetents([.medium, .large])
    }
}
