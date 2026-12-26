import SwiftUI

struct PreviewCanvasView: View {
    @ObservedObject var store: PrototypeStore
    let project: Project
    @State private var lastRenderKey: String = ""
    @State private var textDragOffsets: [String: CGSize] = [:]

    var body: some View {
        let p = store.palette
        let ratio: CGFloat = project.aspectRatio == "16:9" ? 16.0/9.0 : (project.aspectRatio == "21:9" ? 21.0/9.0 : (project.aspectRatio == "1:1" ? 1.0 : 9.0/16.0))
        let active = store.activeClipsAt(store.playheadSec)
        let base = active.first { $0.kind == .video || $0.kind == .image }
        let overlays = active.filter { ($0.kind == .video || $0.kind == .image) && $0.id != base?.id }
        let texts = active.filter { $0.kind == .text }
        let captions = active.filter { $0.kind == .caption }
        let hasRealMedia = active.contains { $0.mediaAssetId?.hasPrefix("/") == true }

        ZStack {
            if hasRealMedia && store.engineBridge.isEngineReady {
                MetalSurfaceRepresentable(
                    onAttach: { layer, w, h in store.engineBridge.attach(metalLayer: layer, width: w, height: h) },
                    onResize: { w, h in store.engineBridge.resize(width: w, height: h) }
                )
            }
            if project.clips.isEmpty {
                Color(hex: 0x0A0D12)
                VStack(spacing: 8) {
                    ClypraIcon(name: .launchPlus, size: 20)
                        .foregroundColor(p.accentPrimary)
                        .frame(width: 44, height: 44)
                        .background(p.accentPrimary.opacity(0.16))
                        .clipShape(Circle())
                    Text("Start your cut").font(ClypraFont.sans(13, weight: .semibold)).foregroundColor(.white)
                    Text("Tap canvas to add clips").font(ClypraFont.sans(11)).foregroundColor(.white.opacity(0.55))
                }
            } else if base != nil, hasRealMedia && store.engineBridge.isEngineReady {
                // Real Metal wgpu frame rendered directly by Rust clypra-engine behind overlays
                Color.clear
                // Rule-of-thirds guides when any clip is selected
                if store.selectedClipId != nil {
                    Rectangle().fill(Color.white.opacity(0.12)).frame(width: 0.5)
                    Rectangle().fill(Color.white.opacity(0.12)).frame(height: 0.5)
                }
            } else if let b = base {
                let baseColor = Color(hex: b.colorSeedHex)
                LinearGradient(
                    colors: [baseColor.blended(with: .white, fraction: 0.14), baseColor, baseColor.blended(with: .black, fraction: 0.52)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                LinearGradient(
                    colors: [Color.black.opacity(0.24), .clear, Color.black.opacity(0.34)],
                    startPoint: .top,
                    endPoint: .bottom
                )

                // Rule-of-thirds guides when any clip is selected
                if store.selectedClipId != nil {
                    Rectangle().fill(Color.white.opacity(0.12)).frame(width: 0.5)
                    Rectangle().fill(Color.white.opacity(0.12)).frame(height: 0.5)
                }

                // Center tap-to-play affordance + clip name
                VStack(spacing: 6) {
                    if !store.isPlaying {
                        ClypraIcon(name: .play, size: 16)
                            .foregroundColor(.white.opacity(0.92))
                            .frame(width: 38, height: 38)
                            .background(Color.black.opacity(0.44))
                            .overlay(Circle().stroke(Color.white.opacity(0.18), lineWidth: 0.75))
                            .clipShape(Circle())
                    }
                    Text(b.isMissing ? "MISSING MEDIA" : b.name)
                        .font(ClypraFont.sans(11.5, weight: .semibold))
                        .foregroundColor(b.isMissing ? p.danger : .white.opacity(0.9))
                        .lineLimit(1)
                        .padding(.horizontal, 10)
                }

                // Bottom-right FX / speed pill
                let badges = [
                    b.speed != 1.0 ? String(format: "%.1fx", b.speed) : nil,
                    b.filterPreset != "None" ? b.filterPreset : nil,
                    b.effectKind != "None" ? b.effectKind : nil
                ].compactMap { $0 }
                if !badges.isEmpty {
                    VStack {
                        Spacer()
                        HStack {
                            Spacer()
                            Text(badges.joined(separator: " · "))
                                .font(ClypraFont.sans(9, weight: .medium))
                                .foregroundColor(.white.opacity(0.9))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(Color.black.opacity(0.62))
                                .clipShape(RoundedRectangle(cornerRadius: 5))
                        }
                    }
                    .padding(8)
                }
            }

            // Top-left live engine & playback badges (shown for both real Metal and fallback preview)
            if let b = base {
                VStack {
                    HStack(spacing: 4) {
                        if store.engineBridge.isEngineReady {
                            HStack(spacing: 4) {
                                Circle().fill(Color(hex: 0x22C55E)).frame(width: 5, height: 5)
                                Text("RUST v\(store.engineBridge.apiMajorVersion)").font(ClypraFont.sans(8.5, weight: .bold)).tracking(0.5).foregroundColor(.white)
                            }
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Color.black.opacity(0.58))
                            .clipShape(RoundedRectangle(cornerRadius: 5))
                        }
                        if store.isPlaying {
                            HStack(spacing: 4) {
                                Circle().fill(p.accentPrimary).frame(width: 5, height: 5)
                                Text("LIVE").font(ClypraFont.sans(8.5, weight: .bold)).tracking(0.6).foregroundColor(.white)
                            }
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Color.black.opacity(0.58))
                            .clipShape(RoundedRectangle(cornerRadius: 5))
                        }
                        if b.isMissing {
                            HStack(spacing: 3) {
                                Image(systemName: "exclamationmark.triangle").font(.system(size: 9)).foregroundColor(p.warning)
                                Text("Missing").font(ClypraFont.sans(9, weight: .semibold)).foregroundColor(p.warning)
                            }
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .background(Color.black.opacity(0.72))
                            .clipShape(RoundedRectangle(cornerRadius: 5))
                        }
                        Spacer()
                    }
                    Spacer()
                }
                .padding(8)
            }

            ForEach(overlays) { ov in
                let isSel = store.selectedClipId == ov.id
                let ovColor = Color(hex: ov.colorSeedHex)
                ZStack {
                    RoundedRectangle(cornerRadius: 7)
                        .fill(LinearGradient(colors: [ovColor.blended(with: .white, fraction: 0.14), ovColor.blended(with: .black, fraction: 0.35)], startPoint: .topLeading, endPoint: .bottomTrailing))
                    VStack {
                        HStack {
                            Text("PIP").font(ClypraFont.sans(7.5, weight: .bold)).foregroundColor(.white)
                                .padding(.horizontal, 4).padding(.vertical, 1)
                                .background(Color.black.opacity(0.55))
                                .clipShape(RoundedRectangle(cornerRadius: 3))
                            Spacer()
                        }
                        Spacer()
                    }
                    .padding(4)
                    Text(ov.name).font(ClypraFont.sans(9.5, weight: .semibold)).foregroundColor(.white).lineLimit(1).padding(.horizontal, 6)
                }
                .frame(width: CGFloat(140 * ov.scale), height: CGFloat(100 * ov.scale))
                .opacity(Double(ov.opacity))
                .scaleEffect(x: ov.flipX ? -1 : 1, y: ov.flipY ? -1 : 1)
                .rotationEffect(.degrees(Double(ov.rotationDeg)))
                .overlay(RoundedRectangle(cornerRadius: 7).stroke(isSel ? p.accentPrimary : Color.white.opacity(0.25), lineWidth: isSel ? 1.75 : 0.75))
                .offset(x: CGFloat(ov.offsetX * 160), y: CGFloat(ov.offsetY * 220))
                .onTapGesture { store.selectedClipId = ov.id }
                .gesture(
                    DragGesture().onEnded { val in
                        store.selectedClipId = ov.id
                        let nx = ov.offsetX + Float(val.translation.width / 160.0)
                        let ny = ov.offsetY + Float(val.translation.height / 220.0)
                        store.updateSelectedTransform(
                            offsetX: abs(nx) < 0.04 ? 0 : nx,
                            offsetY: abs(ny) < 0.04 ? 0 : ny,
                            label: "Move Overlay"
                        )
                    }
                )
            }

            ForEach(texts) { t in
                let isSel = store.selectedClipId == t.id
                let drag = textDragOffsets[t.id] ?? .zero
                styledTextOverlay(t, isSelected: isSel, accent: p.accentPrimary)
                    .opacity(Double(t.opacity))
                    .rotationEffect(.degrees(Double(t.rotationDeg)))
                    .offset(
                        x: CGFloat(t.offsetX * 160) + drag.width,
                        y: CGFloat(t.offsetY * 220) + drag.height
                    )
                    .onTapGesture {
                        if store.selectedClipId == t.id {
                            store.activeSheet = .text
                        } else {
                            store.selectedClipId = t.id
                            store.haptic(0)
                        }
                    }
                    .gesture(
                        DragGesture(minimumDistance: 3)
                            .onChanged { val in
                                store.selectedClipId = t.id
                                textDragOffsets[t.id] = val.translation
                            }
                            .onEnded { val in
                                textDragOffsets[t.id] = nil
                                let nx = t.offsetX + Float(val.translation.width / 160.0)
                                let ny = t.offsetY + Float(val.translation.height / 220.0)
                                store.updateSelectedTransform(
                                    offsetX: abs(nx) < 0.04 ? 0 : nx,
                                    offsetY: abs(ny) < 0.04 ? 0 : ny,
                                    label: "Move Text"
                                )
                            }
                    )
            }

            if let cap = captions.first {
                VStack {
                    Spacer()
                    Text(cap.textContent).font(ClypraFont.sans(11.5, weight: .semibold)).foregroundColor(Color(hex: 0xFACC15))
                        .padding(.horizontal, 9).padding(.vertical, 4)
                        .background(Color.black.opacity(0.78))
                        .clipShape(RoundedRectangle(cornerRadius: 6))
                        .padding(.bottom, 14)
                }
            }

            if store.isComparingOriginal {
                VStack {
                    Text("ORIGINAL")
                        .font(ClypraFont.sans(10.5, weight: .bold))
                        .tracking(0.6)
                        .foregroundColor(.white)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Color.black.opacity(0.68))
                        .clipShape(Capsule())
                        .padding(.top, 10)
                    Spacer()
                }
                .allowsHitTesting(false)
            } else if store.activeSheet == .filters, let b = base, b.filterPreset != "None" {
                VStack {
                    HStack {
                        Text("\(b.filterPreset) · \(Int((b.effectiveFilterIntensity * 100).rounded()))%")
                            .font(ClypraFont.sans(10.5, weight: .semibold))
                            .foregroundColor(.white)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 4)
                            .background(Color.black.opacity(0.62))
                            .clipShape(Capsule())
                        Spacer()
                        Text("Hold to compare")
                            .font(ClypraFont.sans(10, weight: .medium))
                            .foregroundColor(.white.opacity(0.8))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(Color.black.opacity(0.5))
                            .clipShape(Capsule())
                    }
                    .padding(10)
                    Spacer()
                }
                .allowsHitTesting(false)
            }

            if store.isFullscreen {
                VStack {
                    Spacer()
                    HStack {
                        Spacer()
                        Button { store.isFullscreen = false } label: {
                            ClypraIcon(name: .exitFullscreen, size: 18)
                                .foregroundColor(.white)
                                .frame(width: 38, height: 38)
                                .background(Color.black.opacity(0.58))
                                .clipShape(Circle())
                        }
                    }
                }
                .padding(12)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.white.opacity(0.08), lineWidth: 0.75))
        .shadow(color: .black.opacity(0.55), radius: 10, y: 4)
        .aspectRatio(ratio, contentMode: .fit)
        .padding(8)
        .onAppear { renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia) }
        .onChange(of: store.engineBridge.isSurfaceReady) { _, ready in
            if ready { renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia) }
        }
        .onChange(of: project.clips) { _, _ in
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: project.aspectRatio) { _, _ in
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: store.catalogRevision) { _, _ in
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: store.isComparingOriginal) { _, _ in
            renderCurrentFrame(at: store.playheadSec, hasRealMedia: hasRealMedia)
        }
        .onChange(of: store.playheadSec) { _, newSec in
            renderCurrentFrame(at: newSec, hasRealMedia: hasRealMedia)
        }
        .onTapGesture {
            if project.clips.isEmpty {
                store.pendingImportAsOverlay = false
                store.activeSheet = .mediaPicker
            } else {
                if !store.isPlaying && store.playheadSec >= project.totalDurationSec - 0.05 {
                    store.playheadSec = 0
                }
                store.isPlaying.toggle()
                store.haptic(0)
            }
        }
        .onLongPressGesture(minimumDuration: 0.14, maximumDistance: 40, pressing: { pressing in
            if store.isComparingOriginal != pressing {
                store.isComparingOriginal = pressing
            }
        }, perform: {})
    }

    @ViewBuilder
    private func styledTextOverlay(_ t: Clip, isSelected: Bool, accent: Color) -> some View {
        let styleId = (t.textEffectStyle ?? "none").lowercased()
        let fgColor: Color = {
            if styleId == "gold" { return Color(hex: 0xFCD34D) }
            if styleId == "pill-yellow" { return Color(hex: 0x0B0E12) }
            return Color(hex: t.textColorHex ?? 0xFFFFFF)
        }()
        let fontSz = CGFloat(max(11, min(30, (t.textFontSize ?? 22) * 0.72)))
        let tracking: CGFloat = styleId == "cinema" ? 2.4 : 0
        let hAlign: HorizontalAlignment = t.textAlign == "left" ? .leading : (t.textAlign == "right" ? .trailing : .center)
        let mAlign: TextAlignment = t.textAlign == "left" ? .leading : (t.textAlign == "right" ? .trailing : .center)
        let rawHeadline = t.textContent.isEmpty ? "Title" : t.textContent
        let headline = styleId == "cinema" ? rawHeadline.uppercased() : rawHeadline
        let subtitle = t.textSubtitle ?? ""
        let isTemplateCard = !(t.textTemplateId ?? "").isEmpty

        let content = VStack(alignment: hAlign, spacing: 2) {
            if styleId == "glitch" {
                ZStack {
                    Text(headline)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(Color(hex: 0x22D3EE).opacity(0.85))
                        .offset(x: -2, y: -0.5)
                    Text(headline)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(Color(hex: 0xF43F5E).opacity(0.85))
                        .offset(x: 2, y: 0.5)
                    Text(headline)
                        .font(ClypraFont.sans(fontSz, weight: .heavy))
                        .foregroundColor(fgColor)
                }
                .multilineTextAlignment(mAlign)
            } else if styleId == "outline" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: .black, width: 2.0, tracking: tracking)
                    .multilineTextAlignment(mAlign)
            } else if styleId == "outline-light" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: .white, width: 2.0, tracking: tracking)
                    .multilineTextAlignment(mAlign)
            } else if styleId == "gold" {
                MultiPassStrokedText(text: headline, font: ClypraFont.sans(fontSz, weight: .heavy), fill: fgColor, strokeColor: Color(hex: 0xB45309), width: 1.6, tracking: tracking)
                    .shadow(color: Color(hex: 0xF59E0B).opacity(0.55), radius: 5, y: 2)
                    .multilineTextAlignment(mAlign)
            } else {
                Text(headline)
                    .font(ClypraFont.sans(fontSz, weight: .bold))
                    .tracking(tracking)
                    .foregroundColor(fgColor)
                    .multilineTextAlignment(mAlign)
                    .shadow(
                        color: styleId == "neon"
                            ? Color(hex: 0x7CC4E8).opacity(0.95)
                            : (styleId == "retro"
                                ? Color(hex: 0xE11D48)
                                : (styleId == "shadow-hard"
                                    ? .black
                                    : (styleId == "shadow-soft"
                                        ? Color.white.opacity(0.72)
                                        : ((styleId == "pill-yellow" || styleId == "pill-dark") ? .clear : Color.black.opacity(0.45))))),
                        radius: styleId == "neon" ? 10 : ((styleId == "retro" || styleId == "shadow-hard") ? 0 : (styleId == "shadow-soft" ? 8 : 2)),
                        x: (styleId == "retro" || styleId == "shadow-hard") ? 2.5 : 0,
                        y: (styleId == "retro" || styleId == "shadow-hard") ? 2.5 : ((styleId == "neon" || styleId == "shadow-soft") ? 0 : 2)
                    )
                    .shadow(
                        color: styleId == "neon" ? Color(hex: 0xA855F7).opacity(0.7) : .clear,
                        radius: styleId == "neon" ? 16 : 0
                    )
            }
            if !subtitle.isEmpty {
                Text(subtitle)
                    .font(ClypraFont.sans(10.5, weight: .medium))
                    .foregroundColor(.white.opacity(0.8))
                    .multilineTextAlignment(mAlign)
                    .lineLimit(1)
            }
        }

        Group {
            if isTemplateCard {
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 2)
                        .fill(styleId == "gold" ? Color(hex: 0xFBBF24) : accent)
                        .frame(width: 3.5, height: subtitle.isEmpty ? 18 : 32)
                    content
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(Color.black.opacity(0.72))
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.white.opacity(0.16), lineWidth: 0.75))
            } else if t.textBgEnabled == true || styleId == "pill-dark" || styleId == "pill-yellow" {
                content
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(styleId == "pill-yellow" ? Color(hex: 0xFACC15) : Color.black.opacity(0.74))
                    .clipShape(RoundedRectangle(cornerRadius: 7))
            } else {
                content
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
            }
        }
        .frame(maxWidth: 260)
        .overlay(
            RoundedRectangle(cornerRadius: 8)
                .stroke(isSelected ? accent : .clear, lineWidth: 1.5)
        )
    }

    private func renderCurrentFrame(at timeSec: Double, hasRealMedia: Bool) {
        guard hasRealMedia, store.engineBridge.isSurfaceReady else { return }
        let frameIdx = max(0, Int(timeSec * Double(project.fps)))
        let activeSig = project.clips
            .filter { timeSec >= $0.startTimeSec && timeSec < $0.startTimeSec + $0.durationSec }
            .map { "\($0.id):\($0.fitMode):\($0.scale):\($0.offsetX):\($0.offsetY):\($0.rotationDeg):\($0.opacity):\($0.blendMode):\($0.filterPreset):\(String(format: "%.2f", $0.effectiveFilterIntensity)):\($0.effectKind):\(String(format: "%.2f,%.2f,%.2f", $0.exposure, $0.contrast, $0.saturation))" }
            .joined(separator: ",")
        let key = "\(project.id)|\(project.aspectRatio)|\(frameIdx)|\(store.catalogRevision)|\(store.isComparingOriginal)|\(activeSig)"
        guard key != lastRenderKey else { return }
        lastRenderKey = key
        let json = SceneJsonBuilder.buildFrameRequestJson(
            project: project,
            timeSec: timeSec,
            generation: store.engineBridge.nextGeneration(),
            catalogRepo: store.catalogRepo,
            bypassGrades: store.isComparingOriginal
        )
        store.engineBridge.renderSceneAsync(sceneJson: json)
    }
}
