import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

/// Flagship Source Preview & Range Cut-Out Sheet (desktop `SourcePreview.tsx` parity).
/// Lets users scrub a Project Bin asset, drag `In` / `Out` handles over its real filmstrip,
/// and drop only the exact selected range onto the timeline (as Main clip or Overlay).
struct SourceRangeSheetView: View {
    @ObservedObject var store: PrototypeStore
    let asset: ProjectMediaAsset
    let onDismiss: () -> Void

    @State private var inSec: Double = 0
    @State private var outSec: Double = 1
    @State private var scrubSec: Double = 0
    @State private var previewImage: UIImage? = nil
    @State private var stripImages: [Int: UIImage] = [:]
    @State private var isPlayingPreview: Bool = false
    @State private var initialized: Bool = false

    private var safeDuration: Double { max(0.3, asset.durationSec) }
    private var spanSec: Double { max(0.3, outSec - inSec) }
    private var isVideo: Bool { asset.kind == .video }
    private var isImage: Bool { asset.kind == .image }

    var body: some View {
        let p = store.palette
        let isDark = p.isDark
        let glassBg = isDark ? Color.white.opacity(0.09) : Color.black.opacity(0.055)

        VStack(spacing: 14) {
            Capsule()
                .fill(p.textMuted.opacity(0.35))
                .frame(width: 36, height: 4)
                .padding(.top, 10)

            // Header
            HStack(spacing: 10) {
                Button { onDismiss() } label: {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundColor(p.textPrimary)
                        .frame(width: 34, height: 34)
                        .background(glassBg)
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)

                VStack(spacing: 1) {
                    Text("Cut Range")
                        .font(ClypraFont.sans(16, weight: .bold))
                        .foregroundColor(p.textPrimary)
                    Text(asset.name)
                        .font(ClypraFont.sans(11))
                        .foregroundColor(p.textMuted)
                        .lineLimit(1)
                }
                .frame(maxWidth: .infinity)

                Text(store.formatPreciseTimecode(spanSec))
                    .font(ClypraFont.mono(11))
                    .foregroundColor(p.accentPrimary)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)
                    .background(p.accentPrimary.opacity(0.14))
                    .clipShape(Capsule())
            }

            ScrollView(showsIndicators: false) {
                VStack(spacing: 14) {
            // Source Monitor
            ZStack {
                Color(hex: 0x0A0D12)
                if let img = previewImage {
                    Image(uiImage: img)
                        .resizable()
                        .scaledToFit()
                } else {
                    let base = Color(hex: asset.colorSeedHex)
                    LinearGradient(
                        colors: [base.blended(with: .white, fraction: 0.14), base.blended(with: .black, fraction: 0.48)],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                    ClypraIcon(name: isVideo ? .video : (isImage ? .layers : .audioTab), size: 32)
                        .foregroundColor(.white.opacity(0.5))
                }

                if isVideo {
                    Button {
                        isPlayingPreview.toggle()
                        store.haptic(0)
                    } label: {
                        ClypraIcon(name: isPlayingPreview ? .pause : .play, size: 20)
                            .foregroundColor(.white)
                            .frame(width: 48, height: 48)
                            .background(Color.black.opacity(0.55))
                            .overlay(Circle().stroke(Color.white.opacity(0.24), lineWidth: 1))
                            .clipShape(Circle())
                    }
                    .buttonStyle(.plain)
                }

                // Bottom IN / PLAY / OUT readout
                VStack {
                    Spacer()
                    HStack {
                        Text("IN \(store.formatPreciseTimecode(inSec))")
                            .font(ClypraFont.mono(10))
                            .foregroundColor(.white)
                            .padding(.horizontal, 7).padding(.vertical, 3)
                            .background(Color.black.opacity(0.66))
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                        Spacer()
                        Text(store.formatPreciseTimecode(scrubSec))
                            .font(ClypraFont.mono(10.5))
                            .foregroundColor(p.accentPrimary)
                            .padding(.horizontal, 8).padding(.vertical, 3)
                            .background(Color.black.opacity(0.72))
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                        Spacer()
                        Text("OUT \(store.formatPreciseTimecode(outSec))")
                            .font(ClypraFont.mono(10))
                            .foregroundColor(.white)
                            .padding(.horizontal, 7).padding(.vertical, 3)
                            .background(Color.black.opacity(0.66))
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                    }
                    .padding(10)
                }
            }
            .frame(maxWidth: .infinity)
            .frame(height: 290)
            .clipShape(RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.1), lineWidth: 0.75))

            // Dual-Handle Filmstrip Range Scrubber
            if !isImage {
                GeometryReader { geo in
                    let w = max(1, geo.size.width)
                    let inFrac = CGFloat(inSec / safeDuration)
                    let outFrac = CGFloat(outSec / safeDuration)
                    let playFrac = CGFloat(scrubSec / safeDuration)
                    let tileCount = 8

                    ZStack(alignment: .leading) {
                        // Dimmed background filmstrip
                        HStack(spacing: 0) {
                            ForEach(0..<tileCount, id: \.self) { idx in
                                Group {
                                    if let img = stripImages[idx] {
                                        Image(uiImage: img).resizable().scaledToFill()
                                    } else {
                                        Color(hex: asset.colorSeedHex).opacity(0.55)
                                    }
                                }
                                .frame(width: w / CGFloat(tileCount), height: 56)
                                .clipped()
                            }
                        }
                        .opacity(0.32)

                        // Active selected range highlight
                        let rangeLeft = inFrac * w
                        let rangeWidth = max(24, (outFrac - inFrac) * w)
                        Rectangle()
                            .fill(Color.clear)
                            .frame(width: rangeWidth, height: 56)
                            .overlay(
                                RoundedRectangle(cornerRadius: 8)
                                    .strokeBorder(p.accentPrimary, lineWidth: 2.5)
                            )
                            .offset(x: rangeLeft)

                        // Live playhead bar
                        Rectangle()
                            .fill(Color.white)
                            .frame(width: 2.5, height: 62)
                            .shadow(color: .black.opacity(0.6), radius: 2)
                            .offset(x: max(0, min(w - 2.5, playFrac * w)))

                        // IN handle (wide 28pt touch target)
                        rangeHandle(p: p, isLeft: true)
                            .offset(x: max(0, rangeLeft - 14))
                            .gesture(
                                DragGesture().onChanged { val in
                                    isPlayingPreview = false
                                    let sec = Double(val.location.x / w) * safeDuration
                                    let next = max(0, min(outSec - 0.3, sec))
                                    inSec = next
                                    scrubSec = next
                                }
                            )

                        // OUT handle (wide 28pt touch target)
                        rangeHandle(p: p, isLeft: false)
                            .offset(x: min(w - 28, (outFrac * w) - 14))
                            .gesture(
                                DragGesture().onChanged { val in
                                    isPlayingPreview = false
                                    let sec = Double(val.location.x / w) * safeDuration
                                    let next = min(safeDuration, max(inSec + 0.3, sec))
                                    outSec = next
                                    scrubSec = next
                                }
                            )
                    }
                    .frame(height: 58)
                    .background(Color.black.opacity(0.45))
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    .contentShape(Rectangle())
                    .onTapGesture { loc in
                        isPlayingPreview = false
                        let sec = max(0, min(safeDuration, Double(loc.x / w) * safeDuration))
                        scrubSec = sec
                    }
                }
                .frame(height: 58)

                // Mark In / Out / Full controls
                HStack(spacing: 8) {
                    Button {
                        inSec = max(0, min(outSec - 0.3, scrubSec))
                        store.haptic(0)
                    } label: {
                        Text("Set In [")
                            .font(ClypraFont.sans(12, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                            .frame(maxWidth: .infinity).frame(height: 36)
                            .background(p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)

                    Button {
                        outSec = min(safeDuration, max(inSec + 0.3, scrubSec))
                        store.haptic(0)
                    } label: {
                        Text("Set Out ]")
                            .font(ClypraFont.sans(12, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                            .frame(maxWidth: .infinity).frame(height: 36)
                            .background(p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)

                    Button {
                        inSec = 0
                        outSec = safeDuration
                        scrubSec = 0
                        store.haptic(0)
                    } label: {
                        Text("Full")
                            .font(ClypraFont.sans(12, weight: .semibold))
                            .foregroundColor(p.accentPrimary)
                            .padding(.horizontal, 16).frame(height: 36)
                            .background(p.accentPrimary.opacity(0.14))
                            .clipShape(RoundedRectangle(cornerRadius: 9))
                    }
                    .buttonStyle(.plain)
                }
            }
                }
                .padding(.bottom, 6)
            }

            // Primary Actions
            HStack(spacing: 10) {
                if asset.kind != .audio {
                    Button {
                        store.addAssetRangeToTimeline(asset, inSec: inSec, outSec: outSec, asOverlay: true)
                    } label: {
                        Text("Overlay")
                            .font(ClypraFont.sans(13.5, weight: .semibold))
                            .foregroundColor(p.textPrimary)
                            .padding(.horizontal, 18).frame(height: 46)
                            .background(p.surfaceRaised)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    .buttonStyle(.plain)
                }

                Button {
                    store.addAssetRangeToTimeline(asset, inSec: inSec, outSec: outSec, asOverlay: store.pendingImportAsOverlay)
                } label: {
                    HStack(spacing: 6) {
                        ClypraIcon(name: .launchPlus, size: 15)
                        Text(isImage ? "Add Photo" : "Add Range · \(store.formatPreciseTimecode(spanSec))")
                    }
                    .font(ClypraFont.sans(14, weight: .bold))
                    .foregroundColor(p.accentOnPrimary)
                    .frame(maxWidth: .infinity).frame(height: 46)
                    .background(p.accentPrimary)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 16)
        .background(isDark ? p.surfaceCard : Color.white)
        .presentationDetents([.large])
        .presentationCornerRadius(ClypraRadius.sheet)
        .presentationDragIndicator(.hidden)
        .onAppear {
            if !initialized {
                inSec = 0
                outSec = safeDuration
                scrubSec = 0
                initialized = true
                loadInitialMedia()
            }
        }
        .task(id: Int((scrubSec * 4).rounded())) {
            guard isVideo, asset.id.hasPrefix("/") else { return }
            loadVideoFrame(at: scrubSec)
        }
        .task(id: isPlayingPreview) {
            guard isPlayingPreview else { return }
            while isPlayingPreview && !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 120_000_000)
                let next = scrubSec + 0.12
                scrubSec = next >= outSec ? inSec : next
            }
        }
    }

    private func rangeHandle(p: ClypraPalette, isLeft: Bool) -> some View {
        ZStack {
            Color.clear
            RoundedRectangle(cornerRadius: 5)
                .fill(p.accentPrimary)
                .frame(width: 12, height: 58)
                .overlay(
                    Capsule()
                        .fill(p.accentOnPrimary.opacity(0.65))
                        .frame(width: 2.5, height: 20)
                )
        }
        .frame(width: 28, height: 58)
        .contentShape(Rectangle())
    }

    private func loadInitialMedia() {
        guard asset.id.hasPrefix("/") else { return }
        if isImage {
            Task.detached(priority: .userInitiated) {
                let img = UIImage(contentsOfFile: asset.id)
                await MainActor.run { self.previewImage = img }
            }
            return
        }
        if isVideo {
            let dur = safeDuration
            let path = asset.id
            loadVideoFrame(at: 0)
            Task.detached(priority: .utility) {
                for idx in 0..<8 {
                    let t = (dur * (Double(idx) + 0.5)) / 8.0
                    if let ui = Self.decodeUiImage(path: path, timeSec: t, maxHeight: 96) {
                        await MainActor.run { stripImages[idx] = ui }
                    }
                }
            }
        }
    }

    private func loadVideoFrame(at timeSec: Double) {
        let path = asset.id
        Task.detached(priority: .userInitiated) {
            if let ui = Self.decodeUiImage(path: path, timeSec: timeSec, maxHeight: 360) {
                await MainActor.run { self.previewImage = ui }
            }
        }
    }

    nonisolated private static func decodeUiImage(path: String, timeSec: Double, maxHeight: UInt32) -> UIImage? {
        guard let raw = ClypraEngineHost.extractThumbnailRgba(path: path, timeSecs: timeSec, maxHeight: maxHeight),
              let provider = CGDataProvider(data: raw.data as CFData),
              let cg = CGImage(
                width: raw.width,
                height: raw.height,
                bitsPerComponent: 8,
                bitsPerPixel: 32,
                bytesPerRow: raw.width * 4,
                space: CGColorSpaceCreateDeviceRGB(),
                bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                provider: provider,
                decode: nil,
                shouldInterpolate: true,
                intent: .defaultIntent
              ) else { return nil }
        return UIImage(cgImage: cg)
    }
}
