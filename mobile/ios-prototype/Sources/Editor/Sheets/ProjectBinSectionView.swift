import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// Flagship per-project Media Bin grid (desktop `MediaTab.tsx` parity).
/// Shows persistent project assets with `IN USE · N×` / `MISSING` badges,
/// search filtering, quick `+` full-add button, tap-to-cut-range, and `•••` lifecycle menu.
struct ProjectBinSectionView: View {
    @ObservedObject var store: PrototypeStore
    let onImportFromDevice: () -> Void
    @State private var searchText: String = ""
    @State private var renameTarget: ProjectMediaAsset? = nil
    @State private var renameText: String = ""

    var body: some View {
        let p = store.palette
        let allAssets = store.activeProject?.resolvedBinAssets ?? []
        let missingCount = allAssets.filter { $0.isMissing }.count
        let q = searchText.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let filtered = allAssets.filter { q.isEmpty || $0.name.lowercased().contains(q) }

        VStack(spacing: 10) {
            // Search bar
            HStack(spacing: 8) {
                ClypraIcon(name: .search, size: 15)
                    .foregroundColor(p.textMuted)
                TextField("Search project media…", text: $searchText)
                    .font(ClypraFont.sans(13))
                    .foregroundColor(p.textPrimary)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                if !searchText.isEmpty {
                    Button { searchText = "" } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 13))
                            .foregroundColor(p.textMuted)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 12)
            .frame(height: 36)
            .background(p.surfaceRaised)
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .padding(.horizontal, 16)

            // Missing asset alert banner
            if missingCount > 0 {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12))
                        .foregroundColor(p.warning)
                    Text("\(missingCount) missing asset\(missingCount == 1 ? "" : "s") in this project")
                        .font(ClypraFont.sans(12, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                    Spacer()
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(p.warning.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: 10))
                .padding(.horizontal, 16)
            }

            if filtered.isEmpty {
                VStack(spacing: 10) {
                    ClypraIcon(name: .folder, size: 28)
                        .foregroundColor(p.textMuted)
                    Text(allAssets.isEmpty ? "Project Bin is empty" : "No matching media")
                        .font(ClypraFont.sans(15, weight: .semibold))
                        .foregroundColor(p.textPrimary)
                    Text(allAssets.isEmpty
                         ? "Import videos or photos to reuse them and cut ranges anytime."
                         : "Try a different search term.")
                        .font(ClypraFont.sans(12))
                        .foregroundColor(p.textMuted)
                        .multilineTextAlignment(.center)
                    if allAssets.isEmpty {
                        Button { onImportFromDevice() } label: {
                            Text("Browse Device Recents")
                                .font(ClypraFont.sans(13, weight: .bold))
                                .foregroundColor(p.accentOnPrimary)
                                .padding(.horizontal, 16)
                                .frame(height: 38)
                                .background(p.accentPrimary)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 4)
                    }
                }
                .padding(32)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollView(showsIndicators: false) {
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                        ForEach(filtered) { asset in
                            BinAssetCardView(
                                asset: asset,
                                usageCount: store.assetUsageCount(asset.id),
                                palette: p,
                                onOpenRange: { store.sourceRangeAsset = asset },
                                onQuickAddFull: {
                                    store.addAssetRangeToTimeline(
                                        asset,
                                        inSec: 0,
                                        outSec: asset.durationSec,
                                        asOverlay: store.pendingImportAsOverlay
                                    )
                                },
                                onAddOverlay: {
                                    store.addAssetRangeToTimeline(
                                        asset,
                                        inSec: 0,
                                        outSec: asset.durationSec,
                                        asOverlay: true
                                    )
                                },
                                onRename: {
                                    renameTarget = asset
                                    renameText = asset.name
                                },
                                onDelete: {
                                    store.removeBinAsset(asset.id)
                                }
                            )
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 16)
                }
            }
        }
        .alert(
            "Rename Media",
            isPresented: Binding(
                get: { renameTarget != nil },
                set: { if !$0 { renameTarget = nil } }
            )
        ) {
            TextField("Asset name", text: $renameText)
            Button("Save") {
                if let target = renameTarget {
                    store.renameBinAsset(target.id, newName: renameText)
                }
                renameTarget = nil
            }
            Button("Cancel", role: .cancel) { renameTarget = nil }
        }
    }
}

private struct BinAssetCardView: View {
    let asset: ProjectMediaAsset
    let usageCount: Int
    let palette: ClypraPalette
    let onOpenRange: () -> Void
    let onQuickAddFull: () -> Void
    let onAddOverlay: () -> Void
    let onRename: () -> Void
    let onDelete: () -> Void

    @State private var thumb: UIImage? = nil

    var body: some View {
        let base = Color(hex: asset.colorSeedHex)
        let badgeText = asset.isMissing ? "MISSING" : (usageCount > 0 ? "IN USE · \(usageCount)×" : "UNUSED")
        let badgeBg = asset.isMissing ? palette.warning : (usageCount > 0 ? palette.success.opacity(0.88) : Color.black.opacity(0.56))
        let badgeFg = asset.isMissing ? Color(hex: 0x0B0E12) : Color.white

        VStack(alignment: .leading, spacing: 0) {
            ZStack {
                if let img = thumb {
                    Image(uiImage: img)
                        .resizable()
                        .scaledToFill()
                } else {
                    LinearGradient(
                        colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.45)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    ClypraIcon(name: asset.kind == .video ? .video : (asset.kind == .image ? .layers : .audioTab), size: 20)
                        .foregroundColor(.white.opacity(0.55))
                }

                VStack {
                    HStack {
                        Text(badgeText)
                            .font(ClypraFont.sans(8.5, weight: .bold))
                            .foregroundColor(badgeFg)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 2)
                            .background(badgeBg)
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                        Spacer()
                    }
                    Spacer()
                    HStack {
                        Text(formatDur(asset.durationSec))
                            .font(ClypraFont.mono(9))
                            .foregroundColor(.white)
                            .padding(.horizontal, 5)
                            .padding(.vertical, 2)
                            .background(Color.black.opacity(0.65))
                            .clipShape(RoundedRectangle(cornerRadius: 4))
                        Spacer()
                        Button(action: onQuickAddFull) {
                            ClypraIcon(name: .launchPlus, size: 12)
                                .foregroundColor(.white)
                                .frame(width: 24, height: 24)
                                .background(Color.black.opacity(0.68))
                                .clipShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Quick add full clip")
                    }
                }
                .padding(6)
            }
            .frame(height: 98)
            .clipped()

            HStack(spacing: 4) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(asset.name)
                        .font(ClypraFont.sans(11.5, weight: .semibold))
                        .foregroundColor(palette.textPrimary)
                        .lineLimit(1)
                    Text("\(asset.kind.rawValue.capitalized) · \(asset.aspectLabel)")
                        .font(ClypraFont.sans(9.5))
                        .foregroundColor(palette.textMuted)
                        .lineLimit(1)
                }
                Spacer(minLength: 2)
                Menu {
                    Button { onOpenRange() } label: {
                        Label("Cut Range", systemImage: "scissors")
                    }
                    Button { onQuickAddFull() } label: {
                        Label("Add Full Clip", systemImage: "plus")
                    }
                    if asset.kind != .audio {
                        Button { onAddOverlay() } label: {
                            Label("Add as Overlay", systemImage: "square.stack")
                        }
                    }
                    Button { onRename() } label: {
                        Label("Rename", systemImage: "pencil")
                    }
                    Button(role: .destructive) { onDelete() } label: {
                        Label("Remove from Bin", systemImage: "trash")
                    }
                } label: {
                    ClypraIcon(name: .more, size: 14)
                        .foregroundColor(palette.textMuted)
                        .frame(width: 24, height: 24)
                }
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 7)
        }
        .background(palette.surfaceRaised)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(asset.isMissing ? palette.warning.opacity(0.6) : Color.white.opacity(0.06), lineWidth: asset.isMissing ? 1.2 : 0.6)
        )
        .contentShape(RoundedRectangle(cornerRadius: 12))
        .onTapGesture(perform: onOpenRange)
        .task(id: asset.id) {
            guard asset.id.hasPrefix("/") else { return }
            if asset.kind == .image {
                let path = asset.id
                Task.detached(priority: .utility) {
                    let img = UIImage(contentsOfFile: path)
                    await MainActor.run { self.thumb = img }
                }
            } else if asset.kind == .video {
                let path = asset.id
                Task.detached(priority: .utility) {
                    guard let raw = ClypraEngineHost.extractThumbnailRgba(path: path, timeSecs: 0.2, maxHeight: 120),
                          let provider = CGDataProvider(data: raw.data as CFData),
                          let cg = CGImage(
                            width: raw.width, height: raw.height,
                            bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: raw.width * 4,
                            space: CGColorSpaceCreateDeviceRGB(),
                            bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                            provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent
                          ) else { return }
                    let ui = UIImage(cgImage: cg)
                    await MainActor.run { self.thumb = ui }
                }
            }
        }
    }

    private func formatDur(_ sec: Double) -> String {
        let s = max(0, Int(sec.rounded()))
        return String(format: "%02d:%02d", s / 60, s % 60)
    }
}
