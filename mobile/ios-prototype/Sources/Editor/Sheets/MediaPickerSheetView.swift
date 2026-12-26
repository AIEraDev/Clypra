import SwiftUI
import PhotosUI
import UIKit

private enum MediaSheetMode: String, CaseIterable {
    case bin = "Project Bin", recents = "Device Recents"
}

private enum GalleryFilterTab: String, CaseIterable {
    case all = "All", videos = "Videos", photos = "Photos"
}

struct MediaPickerSheetView: View {
    @ObservedObject var store: PrototypeStore
    @Environment(\.scenePhase) private var scenePhase
    @State private var sheetMode: MediaSheetMode = .recents
    @State private var didPickInitialMode = false
    @State private var access: GalleryAccessLevel = DeviceGalleryRepository.shared.currentAccess()
    @State private var items: [DeviceGalleryItem] = []
    @State private var selected: [DeviceGalleryItem] = []
    @State private var activeTab: GalleryFilterTab = .all
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var isLoading = false
    @State private var isImporting = false

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let hairline = isDark ? Color.white.opacity(0.07) : p.borderDefault
        let filtered = items.filter {
            switch activeTab {
            case .all: return true
            case .videos: return $0.isVideo
            case .photos: return !$0.isVideo
            }
        }

        VStack(spacing: 0) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .padding(.top, 10)
                .padding(.bottom, 8)

            // Top bar: Close · Recents · Files (PhotosPicker fallback)
            HStack {
                Button { store.activeSheet = nil } label: {
                    ClypraIcon(name: .close, size: 16)
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(glassBg)
                        .clipShape(Circle())
                }
                Spacer()
                VStack(spacing: 1) {
                    Text(store.pendingImportAsOverlay ? "Add Overlay" : "Media")
                        .font(ClypraFont.sans(16, weight: .bold))
                        .foregroundColor(p.textPrimary)
                    let binCount = store.activeProject?.resolvedBinAssets.count ?? 0
                    if sheetMode == .bin {
                        Text("\(binCount) in bin")
                            .font(ClypraFont.sans(11))
                            .foregroundColor(p.textMuted)
                    } else if access == .full || access == .limited {
                        Text("\(filtered.count) items")
                            .font(ClypraFont.sans(11))
                            .foregroundColor(p.textMuted)
                    }
                }
                Spacer()
                PhotosPicker(selection: $photoItems, maxSelectionCount: 12, matching: .any(of: [.videos, .images])) {
                    Text("Files")
                        .font(ClypraFont.sans(13.5, weight: .semibold))
                        .foregroundColor(p.accentPrimary)
                        .frame(minWidth: 44, minHeight: 34)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 10)

            // Top-level mode switcher: Project Bin | Device Recents (desktop MediaTab parity)
            HStack(spacing: 2) {
                let binCount = store.activeProject?.resolvedBinAssets.count ?? 0
                ForEach(MediaSheetMode.allCases, id: \.self) { mode in
                    let active = sheetMode == mode
                    let lbl = mode == .bin ? "Project Bin (\(binCount))" : mode.rawValue
                    Button {
                        withAnimation(.easeInOut(duration: 0.18)) { sheetMode = mode }
                        store.haptic(0)
                    } label: {
                        Text(lbl)
                            .font(ClypraFont.sans(12.5, weight: active ? .bold : .medium))
                            .foregroundColor(active ? p.bgCanvas : p.textMuted)
                            .frame(maxWidth: .infinity).frame(height: 32)
                            .background(active ? p.textPrimary : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3)
            .background(isDark ? p.surfaceRaised : Color(hex: 0xF1F5F9))
            .clipShape(RoundedRectangle(cornerRadius: 11))
            .padding(.horizontal, 16)
            .padding(.bottom, 10)

            if sheetMode == .bin {
                ProjectBinSectionView(store: store) {
                    withAnimation(.easeInOut(duration: 0.18)) { sheetMode = .recents }
                }
            } else {
            // 3-segment switcher (synced with swipeable TabView pager)
            HStack(spacing: 2) {
                ForEach(GalleryFilterTab.allCases, id: \.self) { tab in
                    let active = activeTab == tab
                    Button {
                        withAnimation(.easeInOut(duration: 0.2)) { activeTab = tab }
                    } label: {
                        Text(tab.rawValue)
                            .font(ClypraFont.sans(12.5, weight: active ? .semibold : .medium))
                            .foregroundColor(active ? p.textPrimary : p.textMuted)
                            .frame(maxWidth: .infinity).frame(height: 30)
                            .background(active ? (isDark ? p.surfaceCard : Color.white) : Color.clear)
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3)
            .background(isDark ? p.surfaceRaised : Color(hex: 0xF1F5F9))
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .padding(.horizontal, 16)
            .padding(.bottom, 10)

            // Limited Library Banner
            if access == .limited {
                HStack {
                    Text("Showing selected media only")
                        .font(ClypraFont.sans(12))
                        .foregroundColor(p.textPrimary)
                    Spacer()
                    Button("Manage") {
                        DeviceGalleryRepository.shared.presentLimitedLibraryPicker()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { reload() }
                    }
                    .font(ClypraFont.sans(12, weight: .bold))
                    .foregroundColor(p.accentPrimary)
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(p.warning.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
            }

            // Main Grid / States
            Group {
                if access == .denied {
                    VStack(spacing: 12) {
                        ClypraIcon(name: .launchImportMedia, size: 26)
                            .foregroundColor(p.accentPrimary)
                            .frame(width: 56, height: 56)
                            .background(p.accentPrimary.opacity(0.14))
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                        Text("Allow Gallery Access")
                            .font(ClypraFont.sans(17, weight: .bold))
                            .foregroundColor(p.textPrimary)
                        Text("Allow Photo Library access to browse Recents here, or tap Files to pick with zero permissions.")
                            .font(ClypraFont.sans(12.5))
                            .foregroundColor(p.textMuted)
                            .multilineTextAlignment(.center)
                        PhotosPicker(selection: $photoItems, maxSelectionCount: 12, matching: .any(of: [.videos, .images])) {
                            Text("Open Photos Picker")
                                .font(ClypraFont.sans(13.5, weight: .bold))
                                .foregroundColor(p.accentOnPrimary)
                                .padding(.horizontal, 18).frame(height: 42)
                                .background(p.accentPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                    }
                    .padding(28)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else if isLoading {
                    ProgressView().tint(p.accentPrimary)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    TabView(selection: $activeTab) {
                        ForEach(GalleryFilterTab.allCases, id: \.self) { tab in
                            let pageItems = items.filter {
                                switch tab {
                                case .all: return true
                                case .videos: return $0.isVideo
                                case .photos: return !$0.isVideo
                                }
                            }
                            Group {
                                if pageItems.isEmpty {
                                    VStack(spacing: 8) {
                                        Text("No \(tab.rawValue.lowercased()) found").font(ClypraFont.sans(15, weight: .semibold)).foregroundColor(p.textPrimary)
                                        Text("Add videos or photos, or tap Files above.").font(ClypraFont.sans(12)).foregroundColor(p.textMuted)
                                    }
                                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                                } else {
                                    ScrollView(showsIndicators: false) {
                                        LazyVGrid(
                                            columns: [GridItem(.flexible(), spacing: 4), GridItem(.flexible(), spacing: 4), GridItem(.flexible(), spacing: 4)],
                                            spacing: 4
                                        ) {
                                            ForEach(pageItems) { item in
                                                let orderIdx = selected.firstIndex(of: item)
                                                RealGalleryTileView(item: item, orderNumber: orderIdx.map { $0 + 1 }, palette: p) {
                                                    if let idx = orderIdx {
                                                        selected.remove(at: idx)
                                                    } else {
                                                        selected.append(item)
                                                    }
                                                }
                                            }
                                        }
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 4)
                                    }
                                }
                            }
                            .tag(tab)
                        }
                    }
                    .tabViewStyle(.page(indexDisplayMode: .never))
                }
            }

            // Sticky Bottom Selection Tray
            Rectangle().fill(hairline).frame(height: 0.5)
            HStack(spacing: 10) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        if selected.isEmpty {
                            Text("Tap clips to set drop order")
                                .font(ClypraFont.sans(12.5))
                                .foregroundColor(p.textMuted)
                        } else {
                            ForEach(Array(selected.enumerated()), id: \.element.id) { idx, item in
                                SelectedMiniThumbView(item: item, number: idx + 1, palette: p) {
                                    selected.removeAll { $0.id == item.id }
                                }
                            }
                        }
                    }
                }
                Button {
                    guard !selected.isEmpty, !isImporting else { return }
                    isImporting = true
                    let chosen = selected
                    Task {
                        let assets = await DeviceGalleryRepository.shared.exportAssetsToWorkspace(chosen)
                        await MainActor.run {
                            isImporting = false
                            selected = []
                            if !assets.isEmpty {
                                store.saveAssetsToBin(assets)
                                withAnimation(.easeInOut(duration: 0.18)) { sheetMode = .bin }
                            } else {
                                store.showToast("Could not save selected media")
                            }
                        }
                    }
                } label: {
                    Text("Bin")
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(selected.isEmpty ? p.textMuted : p.textPrimary)
                        .padding(.horizontal, 12).frame(height: 42)
                        .background(p.surfaceRaised)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .disabled(selected.isEmpty || isImporting)
                .buttonStyle(.plain)

                if selected.count == 1, selected[0].isVideo {
                    Button {
                        guard !isImporting else { return }
                        isImporting = true
                        let chosen = selected
                        Task {
                            let assets = await DeviceGalleryRepository.shared.exportAssetsToWorkspace(chosen)
                            await MainActor.run {
                                isImporting = false
                                selected = []
                                if let first = assets.first {
                                    store.saveAssetsToBin([first], showConfirmation: false)
                                    store.sourceRangeAsset = ProjectMediaAsset(
                                        id: first.id, name: first.name, kind: first.kind,
                                        durationSec: first.durationSec, aspectLabel: first.aspectLabel,
                                        colorSeedHex: first.colorSeedHex
                                    )
                                } else {
                                    store.showToast("Could not open clip for trimming")
                                }
                            }
                        }
                    } label: {
                        Text("Trim")
                            .font(ClypraFont.sans(13, weight: .bold))
                            .foregroundColor(p.accentPrimary)
                            .padding(.horizontal, 12).frame(height: 42)
                            .background(p.accentPrimary.opacity(0.15))
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                    .disabled(isImporting)
                    .buttonStyle(.plain)
                }

                Button {
                    guard !selected.isEmpty, !isImporting else { return }
                    isImporting = true
                    let chosen = selected
                    Task {
                        let assets = await DeviceGalleryRepository.shared.exportAssetsToWorkspace(chosen)
                        await MainActor.run {
                            isImporting = false
                            if !assets.isEmpty {
                                store.importMediaAssets(assets, asOverlay: store.pendingImportAsOverlay)
                                store.showToast("Added \(assets.count) clip(s)")
                            } else {
                                store.showToast("Could not import selected media")
                            }
                        }
                    }
                } label: {
                    Text(isImporting ? "Adding…" : (selected.isEmpty ? "Add" : "Add (\(selected.count))"))
                        .font(ClypraFont.sans(13.5, weight: .bold))
                        .foregroundColor(p.accentOnPrimary)
                        .padding(.horizontal, 18).frame(height: 42)
                        .background(selected.isEmpty ? p.surfaceRaised : p.accentPrimary)
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .disabled(selected.isEmpty || isImporting)
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 14)
            .padding(.top, 10)
            .padding(.bottom, 14)
            .background((isDark ? p.surfaceCard : Color.white).ignoresSafeArea(edges: .bottom))
            } // end else (.recents)
        }
        .background(isDark ? p.surfaceCard : Color.white)
        .ignoresSafeArea(edges: .bottom)
        .presentationDetents([.large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .sheet(item: $store.sourceRangeAsset) { asset in
            SourceRangeSheetView(store: store, asset: asset) {
                store.sourceRangeAsset = nil
            }
        }
        .onAppear {
            if !didPickInitialMode {
                didPickInitialMode = true
                sheetMode = (store.activeProject?.resolvedBinAssets.isEmpty == false) ? .bin : .recents
            }
        }
        .task {
            if access == .notDetermined {
                access = await DeviceGalleryRepository.shared.requestAccess()
            }
            reload()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { reload() }
        }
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
                        store.showToast("Imported \(assets.count) file(s)")
                    } else {
                        store.showToast("Could not read selected media")
                    }
                }
            }
        }
    }

    private func reload() {
        access = DeviceGalleryRepository.shared.currentAccess()
        guard access == .full || access == .limited else { return }
        isLoading = true
        items = DeviceGalleryRepository.shared.fetchRecent()
        isLoading = false
    }
}

private struct RealGalleryTileView: View {
    let item: DeviceGalleryItem
    let orderNumber: Int?
    let palette: ClypraPalette
    let onTap: () -> Void
    @State private var thumb: UIImage? = nil

    var body: some View {
        let isSelected = orderNumber != nil
        ZStack {
            Color(hex: 0x1A222C)
            if let img = thumb {
                Image(uiImage: img)
                    .resizable()
                    .scaledToFill()
                    .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
                    .clipped()
            }
            LinearGradient(
                colors: [Color.black.opacity(0.25), .clear, Color.black.opacity(0.45)],
                startPoint: .top,
                endPoint: .bottom
            )
            VStack {
                HStack {
                    Text(item.formatTag)
                        .font(ClypraFont.mono(8.5))
                        .foregroundColor(.white)
                        .padding(.horizontal, 4).padding(.vertical, 1)
                        .background(Color.black.opacity(0.56))
                        .clipShape(RoundedRectangle(cornerRadius: 4))
                    Spacer()
                    ZStack {
                        Circle()
                            .fill(isSelected ? palette.accentPrimary : Color.black.opacity(0.36))
                            .frame(width: 22, height: 22)
                            .overlay(Circle().stroke(isSelected ? Color.clear : Color.white.opacity(0.8), lineWidth: 1.25))
                        if let n = orderNumber {
                            Text("\(n)").font(ClypraFont.sans(11, weight: .bold)).foregroundColor(palette.accentOnPrimary)
                        }
                    }
                }
                Spacer()
                if item.isVideo {
                    HStack {
                        Spacer()
                        Text(DeviceGalleryRepository.formatDuration(item.durationSec))
                            .font(ClypraFont.mono(9))
                            .foregroundColor(.white)
                            .padding(.horizontal, 5).padding(.vertical, 1.5)
                            .background(Color.black.opacity(0.68))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                    }
                }
            }
            .padding(5)
        }
        .aspectRatio(1, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(isSelected ? palette.accentPrimary : Color.clear, lineWidth: 2))
        .onTapGesture(perform: onTap)
        .onAppear {
            DeviceGalleryRepository.shared.requestThumbnail(for: item) { img in
                DispatchQueue.main.async { thumb = img }
            }
        }
    }
}

private struct SelectedMiniThumbView: View {
    let item: DeviceGalleryItem
    let number: Int
    let palette: ClypraPalette
    let onRemove: () -> Void
    @State private var thumb: UIImage? = nil

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Color(hex: 0x1A222C)
            if let img = thumb {
                Image(uiImage: img).resizable().scaledToFill()
            }
            Text("\(number)")
                .font(ClypraFont.sans(8.5, weight: .bold))
                .foregroundColor(palette.accentOnPrimary)
                .padding(.horizontal, 3)
                .background(palette.accentPrimary)
        }
        .frame(width: 40, height: 40)
        .clipShape(RoundedRectangle(cornerRadius: 7))
        .overlay(RoundedRectangle(cornerRadius: 7).stroke(palette.accentPrimary, lineWidth: 1.5))
        .onTapGesture(perform: onRemove)
        .onAppear {
            DeviceGalleryRepository.shared.requestThumbnail(for: item, targetSize: CGSize(width: 96, height: 96)) { img in
                DispatchQueue.main.async { thumb = img }
            }
        }
    }
}
