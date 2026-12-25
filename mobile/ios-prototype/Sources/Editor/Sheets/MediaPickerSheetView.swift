import SwiftUI
import PhotosUI

struct MediaPickerSheetView: View {
    @ObservedObject var store: PrototypeStore
    @State private var selectedIds: [String] = []
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var isImporting = false

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: ClypraSpacing.md) {
            Text(store.pendingImportAsOverlay ? "Add Overlay Media" : "Import Media")
                .font(ClypraFont.sans(17, weight: .bold))
                .foregroundColor(p.textPrimary)

            if !store.scenario.permissionsGranted {
                VStack(spacing: ClypraSpacing.sm) {
                    Text("Photo Library Access Denied").font(ClypraFont.sans(14, weight: .bold)).foregroundColor(p.warning)
                    Button("Allow Access") { store.scenario.permissionsGranted = true }.buttonStyle(.borderedProminent)
                }.frame(maxWidth: .infinity).padding()
            } else {
                PhotosPicker(
                    selection: $photoItems,
                    maxSelectionCount: 8,
                    matching: .any(of: [.videos, .images])
                ) {
                    HStack(spacing: 8) {
                        ClypraIcon(name: .launchImportMedia, size: 18)
                        Text(isImporting ? "Importing to Rust workspace…" : "Pick Real Media from Photos")
                            .font(ClypraFont.sans(13.5, weight: .semibold))
                    }
                    .foregroundColor(p.accentOnPrimary)
                    .frame(maxWidth: .infinity, minHeight: 46)
                    .background(p.accentPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .disabled(isImporting)
                .onChange(of: photoItems) { _, newItems in
                    guard !newItems.isEmpty else { return }
                    isImporting = true
                    Task {
                        let assets = await RealMediaImporter.importItems(newItems)
                        await MainActor.run {
                            isImporting = false
                            photoItems = []
                            if !assets.isEmpty {
                                store.importMediaAssets(assets, asOverlay: store.pendingImportAsOverlay)
                                store.showToast("Imported \(assets.count) real file(s) for Rust engine")
                            } else {
                                store.showToast("Could not read selected media")
                            }
                        }
                    }
                }

                Text("Sample Library")
                    .font(ClypraFont.sans(11.5, weight: .semibold))
                    .foregroundColor(p.textMuted)

                ScrollView {
                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible()), GridItem(.flexible())], spacing: 8) {
                        ForEach(DummyFixtures.mediaLibrary) { asset in
                            let sel = selectedIds.contains(asset.id)
                            ZStack(alignment: .bottomLeading) {
                                Color(hex: asset.colorSeedHex).frame(height: 76).clipShape(RoundedRectangle(cornerRadius: 8))
                                Text(asset.name).font(ClypraFont.sans(10)).foregroundColor(.white).lineLimit(2).padding(6)
                            }
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(sel ? p.accentPrimary : Color.clear, lineWidth: 2))
                            .onTapGesture {
                                if sel { selectedIds.removeAll { $0 == asset.id } } else { selectedIds.append(asset.id) }
                            }
                        }
                    }
                }
                Button("Add \(selectedIds.count) Sample Item(s)") {
                    let chosen = DummyFixtures.mediaLibrary.filter { selectedIds.contains($0.id) }
                    store.importMediaAssets(chosen, asOverlay: store.pendingImportAsOverlay)
                }
                .disabled(selectedIds.isEmpty)
                .frame(maxWidth: .infinity, minHeight: 48)
                .buttonStyle(.borderedProminent).tint(p.accentPrimary)
            }
        }
        .padding(ClypraSpacing.lg)
        .background(p.surfaceCard)
        .presentationDetents([.medium, .large])
    }
}
