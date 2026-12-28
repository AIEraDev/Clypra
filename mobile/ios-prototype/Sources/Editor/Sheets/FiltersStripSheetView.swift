import SwiftUI
import UniformTypeIdentifiers
#if canImport(UIKit)
import UIKit
#endif

/// Flagship Option A · Compact Live Strip Filters Sheet (CapCut / Instagram Edits DNA).
/// Keeps ~62% of the viewport open for the live Metal GPU frame with:
/// - Real current-frame thumbnail cards skinned per filter's API `gradingParams`
/// - Inline 0–100% intensity slider blending smoothly on GPU with haptic snaps at 0/50/100%
/// - Category chips (`All`, `★ Saved`, plus live API categories)
/// - Transactional `Reset` / `Apply ✓` footer (dismissing without Apply reverts cleanly)
struct FiltersStripSheetView: View {
    @ObservedObject var store: PrototypeStore

    @State private var selectedCategory: String = "All"
    @State private var frameImage: UIImage? = nil
    @State private var initialFilter: String = "None"
    @State private var initialIntensity: Float = 1.0
    @State private var didApply: Bool = false
    @State private var didSnapshot: Bool = false
    @State private var lastSnapBucket: Int = -1
    @State private var showCubeImporter: Bool = false

    private let builtinLuts: [(id: String, label: String)] = [
        ("builtin:teal-orange", "Teal & Orange"),
        ("builtin:warm-film", "Warm Film"),
        ("builtin:moody-fade", "Moody Fade"),
        ("builtin:noir", "Noir B&W"),
    ]

    private var targetClip: Clip? {
        store.selectedClip ?? store.activeProject?.clips.first(where: { $0.kind == .video || $0.kind == .image })
    }

    private var activeFilterClip: Clip? {
        if let sel = store.selectedClip, sel.kind == .filter { return sel }
        guard let proj = store.activeProject else { return nil }
        return TimelineRules.activeFilterClip(tracks: proj.tracks, clips: proj.clips, at: store.playheadSec)
    }

    private var currentFilterName: String {
        activeFilterClip?.filterPreset ?? targetClip?.filterPreset ?? "None"
    }

    private var currentIntensity: Float {
        activeFilterClip?.effectiveFilterIntensity ?? targetClip?.effectiveFilterIntensity ?? 1.0
    }

    var body: some View {
        let _ = store.catalogRevision
        let p = store.palette
        let isDark = p.isDark
        let result = store.fetchCatalog(.filter)

        // Ensure "None" / "Original" is always first
        let orderedItems: [CatalogItem] = {
            let noneItem = result.items.first(where: { $0.title == "None" || $0.id == "flt-none" })
                ?? CatalogItem(id: "flt-none", kind: .filter, category: "Core", title: "Original", revisionId: "rev-1", contentHash: "sha256:fl00", colorSeedHex: 0x27313B, isBuiltIn: true)
            let rest = result.items.filter { $0.title != "None" && $0.id != "flt-none" }
            return [noneItem] + rest
        }()

        let apiCategories = Array(Set(orderedItems.dropFirst().map { $0.category })).sorted()
        let chips = ["All", "★ Saved"] + apiCategories

        let visibleItems = orderedItems.filter { item in
            let isNone = item.title == "None" || item.id == "flt-none"
            if selectedCategory == "All" { return true }
            if selectedCategory == "★ Saved" { return isNone || store.favoriteFilterIds.contains(item.id) }
            return isNone || item.category == selectedCategory
        }

        let isNeutral = currentFilterName == "None" || currentFilterName.isEmpty
        let intensityPct = Int((currentIntensity * 100).rounded())

        VStack(spacing: 11) {
            // Grabber
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .padding(.top, 10)

            // Inline Intensity Slider (dimmed when Original)
            if targetClip == nil {
                HStack(spacing: 8) {
                    Image(systemName: "info.circle.fill").foregroundColor(p.accentPrimary)
                    Text("Import a video or image clip to preview & apply filters.")
                        .font(ClypraFont.sans(12)).foregroundColor(p.textPrimary)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.accentPrimary.opacity(0.12))
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }
            HStack(spacing: 10) {
                Text("Intensity")
                    .font(ClypraFont.sans(11.5, weight: .semibold))
                    .foregroundColor(p.textMuted)
                    .frame(width: 54, alignment: .leading)

                Slider(
                    value: Binding(
                        get: { Double(currentIntensity) },
                        set: { newVal in
                            let f = Float(newVal)
                            let pct = Int((f * 100).rounded())
                            let bucket = pct == 0 ? 0 : (abs(pct - 50) <= 1 ? 50 : (pct == 100 ? 100 : -1))
                            if bucket != -1 && bucket != lastSnapBucket {
                                store.haptic(0)
                            }
                            lastSnapBucket = bucket
                            store.applyFilterClip(preset: currentFilterName, intensity: f, recordHistory: false)
                        }
                    ),
                    in: 0.0...1.0
                )
                .tint(p.accentPrimary)
                .disabled(isNeutral)

                Text("\(intensityPct)%")
                    .font(ClypraFont.mono(11.5))
                    .foregroundColor(isNeutral ? p.textMuted : p.accentPrimary)
                    .frame(width: 38, alignment: .trailing)
            }
            .opacity(isNeutral ? 0.38 : 1.0)

            // Real 3D .cube LUT chips + custom .cube importer (GPU trilinear WGSL)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(builtinLuts, id: \.id) { lut in
                        let active = currentFilterName == lut.id
                        Button {
                            store.applyFilterClip(preset: lut.id, intensity: active ? currentIntensity : 1.0, recordHistory: false)
                            store.haptic(0)
                        } label: {
                            Text(lut.label)
                                .font(ClypraFont.sans(11, weight: active ? .bold : .semibold))
                                .foregroundColor(active ? p.accentOnPrimary : p.accentPrimary)
                                .padding(.horizontal, 10)
                                .frame(height: 26)
                                .background(active ? p.accentPrimary : p.accentPrimary.opacity(0.14))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                    Button {
                        showCubeImporter = true
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "plus").font(.system(size: 10, weight: .bold))
                            Text(".cube LUT").font(ClypraFont.sans(11, weight: .semibold))
                        }
                        .foregroundColor(p.textPrimary)
                        .padding(.horizontal, 10)
                        .frame(height: 26)
                        .background(p.surfaceRaised)
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
            .fileImporter(
                isPresented: $showCubeImporter,
                allowedContentTypes: [UTType.data, UTType.plainText],
                allowsMultipleSelection: false
            ) { res in
                guard case .success(let urls) = res, let url = urls.first else { return }
                let scoped = url.startAccessingSecurityScopedResource()
                defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                guard url.pathExtension.lowercased() == "cube" else {
                    store.toast = ToastMessage(text: "Select a valid .cube LUT file.", canUndo: false)
                    return
                }
                let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                let lutDir = docs.appendingPathComponent("luts", isDirectory: true)
                try? FileManager.default.createDirectory(at: lutDir, withIntermediateDirectories: true)
                let dest = lutDir.appendingPathComponent("\(UUID().uuidString.prefix(8))_\(url.lastPathComponent)")
                do {
                    let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
                    let sz = (attrs[.size] as? Int64) ?? 0
                    guard sz > 0 && sz <= 8 * 1024 * 1024 else {
                        store.toast = ToastMessage(text: "LUT file must be under 8 MB.", canUndo: false)
                        return
                    }
                    try FileManager.default.copyItem(at: url, to: dest)
                    store.applyFilterClip(preset: dest.path, intensity: 1.0, recordHistory: false)
                    store.toast = ToastMessage(text: "Applied \(url.deletingPathExtension().lastPathComponent)", canUndo: false)
                } catch {
                    store.toast = ToastMessage(text: "Could not import .cube file.", canUndo: false)
                }
            }

            // Category chips (All, ★ Saved, live API categories)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(chips, id: \.self) { chip in
                        let active = selectedCategory == chip
                        Button {
                            selectedCategory = chip
                            store.haptic(0)
                        } label: {
                            Text(chip)
                                .font(ClypraFont.sans(11.5, weight: active ? .semibold : .medium))
                                .foregroundColor(active ? p.bgCanvas : p.textMuted)
                                .padding(.horizontal, 12)
                                .frame(height: 28)
                                .background(active ? p.textPrimary : p.surfaceRaised)
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Real-frame horizontal live thumbnail rail
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 9) {
                    ForEach(visibleItems) { item in
                        let isNone = item.title == "None" || item.id == "flt-none"
                        let active = isNone
                            ? isNeutral
                            : (currentFilterName == item.title || currentFilterName == item.id)
                        let isFav = store.favoriteFilterIds.contains(item.id)
                        filterThumbnailTile(
                            item: item,
                            displayTitle: isNone ? "Original" : item.title,
                            isNone: isNone,
                            active: active,
                            isFav: isFav,
                            p: p
                        )
                    }
                }
                .padding(.vertical, 2)
            }

            // Dual-action sticky footer
            HStack(spacing: 12) {
                Button {
                    store.applyFilterClip(
                        preset: "None",
                        intensity: 1.0,
                        recordHistory: false
                    )
                    store.haptic(0)
                } label: {
                    Text("Reset")
                        .font(ClypraFont.sans(13, weight: .semibold))
                        .foregroundColor(p.textMuted)
                        .padding(.horizontal, 12)
                        .frame(height: 36)
                }
                .buttonStyle(.plain)

                Spacer()

                // Compact live API status + manual refresh
                HStack(spacing: 5) {
                    let dotColor: Color = result.isFromOfflineCache
                        ? p.warning
                        : (result.isLiveApi ? p.success : (result.hasCachedRemote ? p.accentPrimary : p.textMuted))
                    let statusText = result.isFromOfflineCache
                        ? "Offline"
                        : (result.isLiveApi ? "Online" : (result.hasCachedRemote ? "Saved" : (store.isFetchingCatalog ? "Syncing…" : "Built-in")))
                    Circle().fill(dotColor).frame(width: 6, height: 6)
                    Text(statusText)
                        .font(ClypraFont.sans(11, weight: .semibold))
                        .foregroundColor(dotColor)
                    if store.scenario.isOnline {
                        Button {
                            Task { await store.refreshCatalog(.filter, force: true) }
                        } label: {
                            Image(systemName: "arrow.clockwise")
                                .font(.system(size: 10.5, weight: .semibold))
                                .foregroundColor(p.textMuted)
                                .padding(4)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Refresh filters")
                    }
                }

                Spacer()

                Button {
                    let finalFilter = currentFilterName
                    let finalIntensity = currentIntensity
                    didApply = true
                    // Restore initial momentarily so undo command captures the exact before→after delta
                    store.applyFilterClip(
                        preset: initialFilter,
                        intensity: initialIntensity,
                        recordHistory: false
                    )
                    if finalFilter != initialFilter || abs(finalIntensity - initialIntensity) > 0.005 {
                        store.applyFilterClip(
                            preset: finalFilter,
                            intensity: finalIntensity,
                            recordHistory: true
                        )
                    }
                    store.haptic(1)
                    store.activeSheet = nil
                } label: {
                    HStack(spacing: 5) {
                        Text("Apply")
                        Image(systemName: "checkmark")
                            .font(.system(size: 11.5, weight: .bold))
                    }
                    .font(ClypraFont.sans(13, weight: .bold))
                    .foregroundColor(p.accentOnPrimary)
                    .padding(.horizontal, 16)
                    .frame(height: 36)
                    .background(p.accentPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                }
                .buttonStyle(.plain)
            }
            .padding(.top, 4)
            .overlay(alignment: .top) {
                Rectangle().fill(p.textMuted.opacity(0.14)).frame(height: 0.75)
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 10)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.height(276), .large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .presentationBackgroundInteraction(.enabled(upThrough: .height(276)))
        .onAppear {
            if !didSnapshot {
                initialFilter = currentFilterName
                initialIntensity = currentIntensity
                didSnapshot = true
            }
        }
        .onDisappear {
            store.isComparingOriginal = false
            if !didApply && didSnapshot {
                store.applyFilterClip(
                    preset: initialFilter,
                    intensity: initialIntensity,
                    recordHistory: false
                )
            }
        }
        .task(id: targetClip?.id) {
            await store.refreshCatalog(.filter)
            loadCurrentFrameThumbnail()
        }
    }

    private func filterThumbnailTile(
        item: CatalogItem,
        displayTitle: String,
        isNone: Bool,
        active: Bool,
        isFav: Bool,
        p: ClypraPalette
    ) -> some View {
        let base = Color(hex: item.colorSeedHex)
        let con = item.params["contrast"] ?? 1.0
        let sat: Double = (item.params["grayscale"] ?? 0.0) > 0.5 ? 0.0 : (item.params["saturation"] ?? 1.0)
        let sepia = item.params["sepia"] ?? 0.0
        let temp = item.params["temperature"] ?? 0.0

        return Button {
            store.applyFilterClip(
                preset: isNone ? "None" : item.title,
                intensity: isNone ? 1.0 : (currentFilterName == "None" ? 0.85 : currentIntensity),
                recordHistory: false
            )
            store.haptic(0)
        } label: {
            VStack(spacing: 5) {
                ZStack {
                    if let img = frameImage {
                        Image(uiImage: img)
                            .resizable()
                            .scaledToFill()
                            .frame(width: 64, height: 70)
                            .clipped()
                            .contrast(isNone ? 1.0 : con)
                            .saturation(isNone ? 1.0 : sat)
                            .overlay(
                                Color(red: 0.72, green: 0.52, blue: 0.28)
                                    .opacity(isNone ? 0 : min(0.45, sepia * 0.55))
                                    .blendMode(.color)
                            )
                            .overlay(
                                (temp >= 0 ? Color(red: 1.0, green: 0.65, blue: 0.25) : Color(red: 0.2, green: 0.55, blue: 0.95))
                                    .opacity(isNone ? 0 : min(0.28, abs(temp) * 0.8))
                                    .blendMode(.softLight)
                            )
                    } else {
                        LinearGradient(
                            colors: [
                                base.blended(with: .white, fraction: 0.16),
                                base,
                                base.blended(with: .black, fraction: 0.45)
                            ],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    }

                    // Top-left live API dot & top-right ★ favorite toggle
                    VStack {
                        HStack(spacing: 0) {
                            if item.isFromApi {
                                Circle()
                                    .fill(p.success)
                                    .frame(width: 6, height: 6)
                                    .shadow(color: .black.opacity(0.6), radius: 2)
                            }
                            Spacer()
                            if !isNone {
                                Image(systemName: isFav ? "star.fill" : "star")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundColor(isFav ? Color(hex: 0xFCD34D) : .white.opacity(0.85))
                                    .padding(4)
                                    .background(Color.black.opacity(0.42))
                                    .clipShape(Circle())
                                    .onTapGesture {
                                        store.toggleFavoriteFilter(item.id)
                                    }
                            }
                        }
                        .padding(4)
                        Spacer()
                    }
                }
                .frame(width: 64, height: 70)
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .overlay(
                    RoundedRectangle(cornerRadius: 12)
                        .strokeBorder(active ? p.accentPrimary : Color.white.opacity(0.12), lineWidth: active ? 2.2 : 0.75)
                )
                .scaleEffect(active ? 1.04 : 1.0)
                .animation(.spring(response: 0.22, dampingFraction: 0.78), value: active)

                Text(displayTitle)
                    .font(ClypraFont.sans(10.5, weight: active ? .bold : .semibold))
                    .foregroundColor(active ? p.accentPrimary : p.textMuted)
                    .lineLimit(1)
                    .frame(width: 66)
            }
        }
        .buttonStyle(.plain)
    }

    private func loadCurrentFrameThumbnail() {
        guard let clip = targetClip,
              let path = clip.mediaAssetId,
              path.hasPrefix("/") else { return }
        if clip.kind == .image {
            Task.detached(priority: .userInitiated) {
                guard let ui = StudioThumbnailLoader.loadDownsampledLocalImage(path: path, maxDim: 256) else { return }
                await MainActor.run { self.frameImage = ui }
            }
            return
        }
        let localTime = max(0, store.playheadSec - clip.startTimeSec + clip.trimStartSec)
        Task.detached(priority: .userInitiated) {
            guard let res = ClypraEngineHost.extractThumbnailRgba(path: path, timeSecs: localTime, maxHeight: 128) else { return }
            let colorSpace = CGColorSpaceCreateDeviceRGB()
            let bitmapInfo = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue)
            guard let provider = CGDataProvider(data: res.data as CFData),
                  let cg = CGImage(
                    width: res.width,
                    height: res.height,
                    bitsPerComponent: 8,
                    bitsPerPixel: 32,
                    bytesPerRow: res.width * 4,
                    space: colorSpace,
                    bitmapInfo: bitmapInfo,
                    provider: provider,
                    decode: nil,
                    shouldInterpolate: true,
                    intent: .defaultIntent
                  ) else { return }
            let ui = UIImage(cgImage: cg)
            await MainActor.run {
                self.frameImage = ui
            }
        }
    }
}
