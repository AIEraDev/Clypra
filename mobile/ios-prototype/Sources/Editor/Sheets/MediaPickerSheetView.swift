import SwiftUI

struct MediaPickerSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var selectedIds: [String] = []

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: ClypraSpacing.md) {
            Text(store.pendingImportAsOverlay ? "Add Overlay Media" : "Import Media").font(.headline).foregroundColor(p.textPrimary)
            if !store.scenario.permissionsGranted {
                VStack(spacing: ClypraSpacing.sm) {
                    Text("Photo Library Access Denied").font(.subheadline.bold()).foregroundColor(p.warning)
                    Button("Allow Access") { store.scenario.permissionsGranted = true }.buttonStyle(.borderedProminent)
                }.frame(maxWidth: .infinity).padding()
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                        ForEach(DummyFixtures.mediaLibrary) { asset in
                            let sel = selectedIds.contains(asset.id)
                            ZStack(alignment: .bottomLeading) {
                                Color(hex: asset.colorSeedHex).frame(height: 76).cornerRadius(8)
                                Text(asset.name).font(.caption2).foregroundColor(.white).lineLimit(2).padding(6)
                            }
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(sel ? p.accentPrimary : Color.clear, lineWidth: 2))
                            .onTapGesture {
                                if sel { selectedIds.removeAll { $0 == asset.id } } else { selectedIds.append(asset.id) }
                            }
                        }
                    }
                }
                Button("Add \(selectedIds.count) Item(s)") {
                    let chosen = DummyFixtures.mediaLibrary.filter { selectedIds.contains($0.id) }
                    store.importMediaAssets(chosen, asOverlay: store.pendingImportAsOverlay)
                }
                .disabled(selectedIds.isEmpty)
                .frame(maxWidth: .infinity, minHeight: 48)
                .buttonStyle(.borderedProminent).tint(p.accentPrimary)
            }
        }
        .padding(ClypraSpacing.lg)
        .presentationDetents([.medium, .large])
    }
}
