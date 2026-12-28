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
    @Namespace private var modeAnim
    @Namespace private var filterAnim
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
        let sheetBg = isDark ? p.surfaceCard : Color.white
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)
        let controlBg = isDark ? Color.white.opacity(0.06) : Color(hex: 0xF1F5F9)
        let activePillBg = isDark ? Color.white.opacity(0.13) : Color.white
        let hairline = isDark ? Color.white.opacity(0.07) : p.borderDefault
        let hairlineStrong = isDark ? Color.white.opacity(0.10) : p.borderDefault
        let videosCount = items.filter { $0.isVideo }.count
        let photosCount = items.count - videosCount
        let filteredCount: Int = {
            switch activeTab {
            case .all: return items.count
            case .videos: return videosCount
            case .photos: return photosCount
            }
        }()
        let binCount = store.activeProject?.resolvedBinAssets.count ?? 0

        VStack(spacing: 0) {
            Capsule()
                .fill(p.textMuted.opacity(0.32))
                .frame(width: 36, height: 4)
                .padding(.top, 10)
                .padding(.bottom, 10)

            // Unified flagship header: Circular Close · Title + subtitle · Pill Files button
            ZStack {
                HStack {
                    Button { store.activeSheet = nil } label: {
                        ClypraIcon(name: .close, size: 15)
                            .foregroundColor(p.textPrimary)
                            .frame(width: 34, height: 34)
                            .background(glassBg)
                            .clipShape(Circle())
                            .overlay(Circle().stroke(hairline, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                    Spacer()
                    PhotosPicker(selection: $photoItems, maxSelectionCount: 12, matching: .any(of: [.videos, .images])) {
                        HStack(spacing: 5) {
                            ClypraIcon(name: .folder, size: 13.5)
                                .foregroundColor(p.accentPrimary)
                            Text("Files")
                                .font(ClypraFont.sans(12.5, weight: .semibold))
                                .foregroundColor(p.textPrimary)
                        }
                        .padding(.horizontal, 12)
                        .frame(height: 34)
                        .background(controlBg)
                        .clipShape(Capsule())
                        .overlay(Capsule().stroke(hairlineStrong, lineWidth: 0.5))
                    }
                    .buttonStyle(.plain)
                }

                VStack(spacing: 1) {
                    Text(store.pendingImportAsOverlay ? "Add Overlay" : "Media")
                        .font(ClypraFont.sans(16.5, weight: .bold))
                        .tracking(-0.2)
                        .foregroundColor(p.textPrimary)
                    let subtitle: String = {
                        if sheetMode == .bin {
                            return "\(binCount) \(binCount == 1 ? "asset" : "assets") in bin"
                        } else if access == .full || access == .limited {
                            return "\(filteredCount) \(filteredCount == 1 ? "item" : "items")"
                        }
                        return "Library & files"
                    }()
                    Text(subtitle)
                        .font(ClypraFont.sans(11.5))
                        .foregroundColor(p.textMuted)
                }
            }
            .frame(height: 44)
            .padding(.horizontal, 16)
            .padding(.bottom, 12)

            // Primary Mode Switcher with calm sliding matchedGeometryEffect pill
            HStack(spacing: 0) {
                ForEach(MediaSheetMode.allCases, id: \.self) { mode in
                    let active = sheetMode == mode
                    Button {
                        withAnimation(.spring(response: 0.28, dampingFraction: 0.86)) {
                            sheetMode = mode
                        }
                        store.haptic(0)
                    } label: {
                        HStack(spacing: 6) {
                            Text(mode.rawValue)
                                .font(ClypraFont.sans(13, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.textPrimary : p.textMuted)
                            if mode == .bin {
                                Text("\(binCount)")
                                    .font(ClypraFont.sans(10.5, weight: .bold))
                                    .monospacedDigit()
                                    .foregroundColor(active ? p.accentPrimary : p.textMuted)
                                    .padding(.horizontal, 5.5)
                                    .padding(.vertical, 1.5)
                                    .background(active ? p.accentPrimary.opacity(0.18) : (isDark ? Color.white.opacity(0.07) : Color.black.opacity(0.06)))
                                    .clipShape(RoundedRectangle(cornerRadius: 6))
                            }
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 35)
                        .background {
                            if active {
                                RoundedRectangle(cornerRadius: 9.5)
                                    .fill(activePillBg)
                                    .overlay(
                                        RoundedRectangle(cornerRadius: 9.5)
                                            .stroke(isDark ? Color.white.opacity(0.12) : Color.clear, lineWidth: 0.5)
                                    )
                                    .shadow(color: isDark ? .clear : Color.black.opacity(0.06), radius: 2, y: 1)
                                    .matchedGeometryEffect(id: "modeIndicator", in: modeAnim)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(3.5)
            .frame(height: 42)
            .background(controlBg)
            .clipShape(RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(hairline, lineWidth: 0.5))
            .padding(.horizontal, 16)
            .padding(.bottom, 14)

            Group {
                if sheetMode == .bin {
                    ProjectBinSectionView(store: store) {
                        withAnimation(.spring(response: 0.28, dampingFraction: 0.86)) {
                            sheetMode = .recents
                        }
                    }
                    .transition(.opacity.combined(with: .offset(x: -14)))
                } else {
                    VStack(spacing: 0) {
                        // Calm underline filter strip (no stacked double-pill clutter)
                        HStack(spacing: 0) {
                            ForEach(GalleryFilterTab.allCases, id: \.self) { tab in
                                let active = activeTab == tab
                                let count = tab == .all ? items.count : (tab == .videos ? videosCount : photosCount)
                                Button {
                                    withAnimation(.spring(response: 0.26, dampingFraction: 0.85)) {
                                        activeTab = tab
                                    }
                                } label: {
                                    VStack(spacing: 0) {
                                        HStack(spacing: 4) {
                                            Text(tab.rawValue)
                                                .font(ClypraFont.sans(13, weight: active ? .semibold : .medium))
                                                .foregroundColor(active ? p.textPrimary : p.textMuted)
                                            if (access == .full || access == .limited) && !items.isEmpty {
                                                Text("\(count)")
                                                    .font(ClypraFont.sans(11, weight: .medium))
                                                    .monospacedDigit()
                                                    .foregroundColor(active ? p.accentPrimary : p.textMuted.opacity(0.65))
                                            }
                                        }
                                        .frame(maxWidth: .infinity)
                                        .frame(height: 36)

                                        ZStack(alignment: .bottom) {
                                            Rectangle().fill(hairline).frame(height: 0.5)
                                            if active {
                                                Capsule()
                                                    .fill(p.accentPrimary)
                                                    .frame(height: 2.5)
                                                    .padding(.horizontal, 20)
                                                    .matchedGeometryEffect(id: "filterUnderline", in: filterAnim)
                                            }
                                        }
                                        .frame(height: 2.5)
                                    }
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 16)

                        // Limited Library Banner
                        if access == .limited {
                            HStack {
                                Text("Showing selected media only")
                                    .font(ClypraFont.sans(11.5))
                                    .foregroundColor(p.textPrimary)
                                Spacer()
                                Button("Manage") {
                                    DeviceGalleryRepository.shared.presentLimitedLibraryPicker()
                                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { reload() }
                                }
                                .font(ClypraFont.sans(12, weight: .bold))
                                .foregroundColor(p.accentPrimary)
                            }
                            .padding(.horizontal, 12).padding(.vertical, 10)
                            .background(p.warning.opacity(0.12))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.warning.opacity(0.28), lineWidth: 0.5))
                            .padding(.horizontal, 16)
                            .padding(.top, 12)
                        }

                        // Main Grid / Card-Framed States
                        Group {
                            if access == .denied {
                                VStack {
                                    VStack(spacing: 0) {
                                        ClypraIcon(name: .launchImportMedia, size: 26)
                                            .foregroundColor(p.accentPrimary)
                                            .frame(width: 60, height: 60)
                                            .background(p.accentPrimary.opacity(0.12))
                                            .clipShape(RoundedRectangle(cornerRadius: 18))
                                            .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.accentPrimary.opacity(0.22), lineWidth: 1))
                                        Text("Allow Gallery Access")
                                            .font(ClypraFont.sans(17.5, weight: .bold))
                                            .tracking(-0.2)
                                            .foregroundColor(p.textPrimary)
                                            .padding(.top, 18)
                                        Text("Allow Photo Library access to browse Recents here, or tap Open Files to pick with zero permissions.")
                                            .font(ClypraFont.sans(13))
                                            .lineSpacing(4)
                                            .foregroundColor(p.textMuted)
                                            .multilineTextAlignment(.center)
                                            .padding(.top, 8)
                                        PhotosPicker(selection: $photoItems, maxSelectionCount: 12, matching: .any(of: [.videos, .images])) {
                                            Text("Open Files")
                                                .font(ClypraFont.sans(13.5, weight: .bold))
                                                .foregroundColor(p.accentOnPrimary)
                                                .frame(maxWidth: .infinity)
                                                .frame(height: 44)
                                                .background(p.accentPrimary)
                                                .clipShape(RoundedRectangle(cornerRadius: 12))
                                        }
                                        .buttonStyle(.plain)
                                        .padding(.top, 22)
                                    }
                                    .padding(.horizontal, 24)
                                    .padding(.vertical, 28)
                                    .frame(maxWidth: 340)
                                    .background(isDark ? Color.white.opacity(0.04) : Color(hex: 0xF8FAFC))
                                    .clipShape(RoundedRectangle(cornerRadius: 20))
                                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(hairlineStrong, lineWidth: 0.5))
                                }
                                .padding(.horizontal, 24)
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
                                                VStack {
                                                    VStack(spacing: 8) {
                                                        Text("No \(tab.rawValue.lowercased()) found")
                                                            .font(ClypraFont.sans(15.5, weight: .semibold))
                                                            .foregroundColor(p.textPrimary)
                                                        Text("Add videos or photos, or tap Files above.")
                                                            .font(ClypraFont.sans(12.5))
                                                            .foregroundColor(p.textMuted)
                                                            .multilineTextAlignment(.center)
                                                    }
                                                    .padding(24)
                                                    .frame(maxWidth: 320)
                                                    .background(isDark ? Color.white.opacity(0.04) : Color(hex: 0xF8FAFC))
                                                    .clipShape(RoundedRectangle(cornerRadius: 20))
                                                    .overlay(RoundedRectangle(cornerRadius: 20).stroke(hairlineStrong, lineWidth: 0.5))
                                                }
                                                .padding(.horizontal, 24)
                                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                            } else {
                                                ScrollView(showsIndicators: false) {
                                                    LazyVGrid(
                                                        columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)],
                                                        spacing: 6
                                                    ) {
                                                        ForEach(pageItems) { item in
                                                            let orderIdx = selected.firstIndex(of: item)
                                                            RealGalleryTileView(item: item, orderNumber: orderIdx.map { $0 + 1 }, palette: p) {
                                                                withAnimation(.spring(response: 0.22, dampingFraction: 0.72)) {
                                                                    if let idx = orderIdx {
                                                                        selected.remove(at: idx)
                                                                    } else {
                                                                        selected.append(item)
                                                                    }
                                                                }
                                                            }
                                                        }
                                                    }
                                                    .padding(.horizontal, 16)
                                                    .padding(.vertical, 12)
                                                }
                                            }
                                        }
                                        .tag(tab)
                                    }
                                }
                                .tabViewStyle(.page(indexDisplayMode: .never))
                            }
                        }

                        // Sticky Bottom Selection Tray (uniform 42pt heights, 11pt radius, consistent contrast)
                        Rectangle().fill(hairline).frame(height: 0.5)
                        let hasSel = !selected.isEmpty && !isImporting
                        HStack(spacing: 8) {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 6) {
                                    if selected.isEmpty {
                                        Text("Tap clips to set drop order")
                                            .font(ClypraFont.sans(12.5))
                                            .foregroundColor(p.textMuted)
                                    } else {
                                        ForEach(Array(selected.enumerated()), id: \.element.id) { idx, item in
                                            SelectedMiniThumbView(item: item, number: idx + 1, palette: p) {
                                                withAnimation(.spring(response: 0.22, dampingFraction: 0.75)) {
                                                    selected.removeAll { $0.id == item.id }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            Button {
                                guard hasSel else { return }
                                isImporting = true
                                let chosen = selected
                                Task {
                                    let assets = await DeviceGalleryRepository.shared.exportAssetsToWorkspace(chosen)
                                    await MainActor.run {
                                        isImporting = false
                                        selected = []
                                        if !assets.isEmpty {
                                            store.saveAssetsToBin(assets)
                                            withAnimation(.spring(response: 0.28, dampingFraction: 0.86)) { sheetMode = .bin }
                                        } else {
                                            store.showToast("Could not save selected media")
                                        }
                                    }
                                }
                            } label: {
                                Text("Bin")
                                    .font(ClypraFont.sans(13, weight: .semibold))
                                    .foregroundColor(hasSel ? p.textPrimary : p.textMuted.opacity(0.55))
                                    .padding(.horizontal, 14).frame(height: 42)
                                    .background(controlBg)
                                    .clipShape(RoundedRectangle(cornerRadius: 11))
                                    .overlay(RoundedRectangle(cornerRadius: 11).stroke(hairlineStrong, lineWidth: 0.5))
                            }
                            .disabled(!hasSel)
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
                                        .padding(.horizontal, 14).frame(height: 42)
                                        .background(p.accentPrimary.opacity(0.14))
                                        .clipShape(RoundedRectangle(cornerRadius: 11))
                                        .overlay(RoundedRectangle(cornerRadius: 11).stroke(p.accentPrimary.opacity(0.3), lineWidth: 0.5))
                                }
                                .disabled(isImporting)
                                .buttonStyle(.plain)
                                .transition(.opacity.combined(with: .scale(scale: 0.92)))
                            }

                            Button {
                                guard hasSel else { return }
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
                                    .foregroundColor(hasSel ? p.accentOnPrimary : p.textMuted.opacity(0.55))
                                    .padding(.horizontal, 18).frame(height: 42)
                                    .background(hasSel ? p.accentPrimary : controlBg)
                                    .clipShape(RoundedRectangle(cornerRadius: 11))
                                    .overlay(RoundedRectangle(cornerRadius: 11).stroke(hasSel ? Color.clear : hairline, lineWidth: 0.5))
                            }
                            .disabled(!hasSel)
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 16)
                        .padding(.top, 12)
                        .padding(.bottom, 16)
                        .background(sheetBg.ignoresSafeArea(edges: .bottom))
                    }
                    .transition(.opacity.combined(with: .offset(x: 14)))
                }
            }
        }
        .background(sheetBg)
        .ignoresSafeArea(edges: .bottom)
        .presentationDetents([.large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .sheet(item: $store.sourceRangeAsset) { asset in
            SourceRangeSheetView(store: store, asset: asset) {
                store.sourceRangeAsset = nil
            }
        }
        .sheet(item: $store.pendingLongVideoImport) { pending in
            LongVideoImportSheetView(store: store, pending: pending)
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
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(isSelected ? palette.accentPrimary : Color.clear, lineWidth: 2))
        .scaleEffect(isSelected ? 0.96 : 1.0)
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

/// Option A — Smart Long-Video Import Warning + Trim-on-Import Sheet (1:1 parity with Android `LongVideoImportModalSheet`).
struct LongVideoImportSheetView: View {
    @ObservedObject var store: PrototypeStore
    let pending: PrototypeStore.PendingLongVideoImport

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let accent = pending.isBlockedExtreme ? p.danger : p.warning
        let controlBg = isDark ? Color.white.opacity(0.06) : Color(hex: 0xF1F5F9)
        let hairline = isDark ? Color.white.opacity(0.09) : p.borderDefault

        VStack(spacing: 0) {
            Capsule()
                .fill(p.textMuted.opacity(0.32))
                .frame(width: 36, height: 4)
                .padding(.top, 10)
                .padding(.bottom, 12)

            ScrollView(showsIndicators: false) {
                VStack(spacing: 14) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 16)
                            .fill(accent.opacity(0.14))
                            .frame(width: 54, height: 54)
                            .overlay(
                                RoundedRectangle(cornerRadius: 16)
                                    .stroke(accent.opacity(0.28), lineWidth: 1)
                            )
                        Image(systemName: pending.isBlockedExtreme ? "exclamationmark.triangle.fill" : "clock.badge.exclamationmark")
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundColor(accent)
                    }

                    VStack(spacing: 6) {
                        Text(pending.isBlockedExtreme ? "Video exceeds 60 min" : "Long video detected")
                            .font(ClypraFont.sans(18, weight: .bold))
                            .tracking(-0.3)
                            .foregroundColor(p.textPrimary)
                        Text(pending.reason)
                            .font(ClypraFont.sans(13))
                            .lineSpacing(3)
                            .foregroundColor(p.textMuted)
                            .multilineTextAlignment(.center)
                    }
                    .padding(.horizontal, 6)

                    // Clip summary pill
                    HStack(spacing: 10) {
                        ClypraIcon(name: .video, size: 16)
                            .foregroundColor(p.accentPrimary)
                        Text(pending.asset.name)
                            .font(ClypraFont.sans(13, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                            .lineLimit(1)
                        Spacer(minLength: 4)
                        Text(store.formatTimecode(pending.asset.durationSec))
                            .font(ClypraFont.mono(11.5, weight: .bold))
                            .foregroundColor(accent)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 10)
                    .background(isDark ? Color.white.opacity(0.04) : Color(hex: 0xF8FAFC))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(hairline, lineWidth: 0.6))
                    .clipShape(RoundedRectangle(cornerRadius: 12))

                    VStack(spacing: 9) {
                        Button {
                            store.haptic(0)
                            store.trimPendingLongImport()
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "scissors")
                                    .font(.system(size: 13.5, weight: .bold))
                                Text("Trim on Import")
                                    .font(ClypraFont.sans(14, weight: .bold))
                            }
                            .foregroundColor(p.accentOnPrimary)
                            .frame(maxWidth: .infinity)
                            .frame(height: 46)
                            .background(p.accentPrimary)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)

                        if !pending.isBlockedExtreme {
                            Button {
                                store.haptic(0)
                                store.importPendingLongImportWithProxy()
                            } label: {
                                Text("Import Full + Enable Proxy")
                                    .font(ClypraFont.sans(13.5, weight: .semibold))
                                    .foregroundColor(p.textPrimary)
                                    .frame(maxWidth: .infinity)
                                    .frame(height: 44)
                                    .background(controlBg)
                                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(hairline, lineWidth: 0.6))
                                    .clipShape(RoundedRectangle(cornerRadius: 12))
                            }
                            .buttonStyle(.plain)
                        }

                        Button {
                            store.dismissPendingLongImport()
                        } label: {
                            Text("Cancel")
                                .font(ClypraFont.sans(13, weight: .medium))
                                .foregroundColor(p.textMuted)
                                .frame(maxWidth: .infinity)
                                .frame(height: 36)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.top, 4)
                }
                .padding(.bottom, 16)
            }
        }
        .padding(.horizontal, 18)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(pending.isBlockedExtreme ? 330 : 386), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
    }
}
